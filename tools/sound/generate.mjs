#!/usr/bin/env node
// Turns cues from the cue list into checked lossless masters, following
// "The loop" in docs/sound/sound-guide.md: generate a take, measure it,
// transcribe speech and compare it word for word, trim, fade and normalise,
// retry within the take limit, and record everything in manifest.json.
// A non-speech cue with `voice` and `performance` is performed by that
// character voice through text-to-speech, then handled like an effect of its
// kind (no transcription: the performance is wordless).
//
// Usage:
//   node tools/sound/generate.mjs --cues sound/cues-preview-1.json --out sound/audio/preview-1 \
//     [--kind speech] [--id n-share ...] [--dry-run] [--force --id <id> ... | --recheck]
//
// The take limit `takes.maxPerFile` in sound/settings.json applies per
// generated file (a cue with N variants has N files).
//
// A file whose master and manifest entry exist is skipped. Before that, the
// inputs the manifest entry records (kind, loop, text or description,
// respelling, performance, endpoint, voice key, voice id, model, language,
// output format) are compared with the current cue list and settings: a file
// made from other inputs is reported as `stale`; a master without a manifest
// entry, or whose SHA-256 differs from the one its entry records, as
// `unknown` (entries without a recorded hash are not hash-checked); a new
// file whose takes were all unusable, recorded with `file: null`, as
// `exhausted`. None is regenerated without --force (every take spends
// credits); a normal run or --recheck that selects one exits with code 3.
//
// --force needs at least one --id. Under --force an existing master is
// replaced only by a take that passed every check; otherwise the old master
// and entry stay and the entry is marked open. A replacement is renamed from
// <out>/.work/ over the master before the manifest is written.
//
// --recheck measures and transcribes existing masters again and updates their
// manifest entries; it never generates a new take and skips files that are
// not current.
//
// A real run holds the lock <out>/.lock/ (pid and start time) from before it
// reads the manifest until its last write, removed also on failure, SIGINT
// and SIGTERM; an existing lock stops the run. Work files go to <out>/.work/
// (removed at the end of the run, also on failure); the listening sheet goes
// to <out>/listen.html, in scene order. --dry-run takes no lock, sends no
// request and writes nothing.
//
// Plain Node ESM with no npm dependencies. Needs ffmpeg and ffprobe on PATH.
// The API key is read only from the environment variable named by `keyEnv`
// in sound/settings.json; it is never printed or written anywhere.

/* oxlint-disable no-await-in-loop -- takes and files run one after another on purpose: every request spends credits */

import { spawn } from 'node:child_process';
import { createHash, randomInt } from 'node:crypto';
import { rmSync } from 'node:fs';
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SETTINGS_PATH = path.join(REPO_ROOT, 'sound', 'settings.json');

const API_BASE = 'https://api.elevenlabs.io';
const REQUEST_TIMEOUT_MS = 180_000;

// Defaults for settings that sound/settings.json does not (yet) name.
// Model ids as listed in the ElevenLabs models overview.
const DEFAULT_TRANSCRIPTION_MODEL = 'scribe_v3';
const DEFAULT_EFFECT_MODEL = 'eleven_text_to_sound_v3';

// WAV sample rates the text-to-speech and sound-generation endpoints accept
// as `output_format=wav_<rate>`.
const WAV_RATES = new Set([8000, 16000, 22050, 24000, 32000, 44100, 48000]);

const KINDS = new Set(['speech', 'cat', 'human', 'object', 'ambience']);

const SPEECH_ENDPOINT = 'POST /v1/text-to-speech/{voice_id}';
const EFFECT_ENDPOINT = 'POST /v1/sound-generation';

// Measuring and processing constants.
const SILENCE_DBFS = -55; // a window whose peak stays below this is silence
const SILENCE_WINDOW_SEC = 0.005;
const LEAD_PAD_SEC = 0.03; // silence kept before the first sound
const TAIL_PAD_SEC = 0.08; // silence kept after the last sound (lets decays finish)
const FADE_IN_SEC = 0.005;
const FADE_OUT_SEC = 0.01;
const CLIP_LEVEL = 0.9999; // |sample| at or above this counts as clipped
const LOUDNESS_TOLERANCE_LU = 1;
const TRUE_PEAK_MARGIN_DB = 0.5; // headroom below the ceiling when limiting
const MIN_LOUDNESS_SEC = 0.5; // shorter clips are measured repeated (EBU R128 gating)
const SEAM_MIN_JUMP = 0.02; // a loop seam jump below this is never a click

// Exit codes of a run that finished: 2 when this run left a file open,
// 3 when a selected file is stale, unknown or exhausted (3 wins over 2).
// Usage errors, a held lock and other failures exit with 1.
const EXIT_OPEN = 2;
const EXIT_STALE = 3;

// ---------------------------------------------------------------------------
// Errors

class UsageError extends Error {}

class ApiError extends Error {
  /**
   * @param {string} message
   * @param {number} status
   */
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// Output helpers (stdout only; nothing secret ever reaches them)

/** @param {string} line */
function say(line) {
  process.stdout.write(`${line}\n`);
}

/** @param {string} line */
function warn(line) {
  process.stderr.write(`${line}\n`);
}

// ---------------------------------------------------------------------------
// Cue list: expansion, selection, naming

/**
 * One output file: a cue, or one variant of a cue.
 * `speak` (speech only, optional) is a respelling sent to text-to-speech instead of `words`.
 * `voice` and `performance` (non-speech only, together or not at all): the settings key
 * of a character voice and the wordless text that voice performs through text-to-speech
 * instead of the sound-generation endpoint.
 * `scene` is the cue's scene number (null when the cue names none); the listening sheet is
 * ordered by it.
 * @typedef {{ id: string, cueId: string, variant: number | null, kind: string, scene: number | null, speech: boolean, words: string, speak: string | null, voice: string | null, performance: string | null, loop: boolean }} CueFile
 */

/**
 * Expands the cue list into one file per cue and variant, in cue-list order.
 * A cue with `variants: n` (n > 1) becomes `<id>-1` … `<id>-n`; otherwise `<id>`.
 * `words` is the text to speak (speech) or the sound description (others).
 * @param {unknown} cueList
 * @returns {CueFile[]}
 */
export function expandCues(cueList) {
  const cues =
    cueList && typeof cueList === 'object' && 'cues' in cueList ? cueList.cues : undefined;
  if (!Array.isArray(cues)) throw new UsageError('cue list has no "cues" array');
  /** @type {CueFile[]} */
  const files = [];
  const seen = new Set();
  for (const cue of cues) {
    const {
      id,
      kind,
      scene = null,
      text,
      speak = null,
      description,
      voice = null,
      performance = null,
      variants = 1,
      loop = false,
    } = cue ?? {};
    if (typeof id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
      throw new UsageError(`invalid cue id: ${JSON.stringify(id)}`);
    }
    if (typeof kind !== 'string' || !KINDS.has(kind)) {
      throw new UsageError(`cue ${id}: unknown kind ${JSON.stringify(kind)}`);
    }
    if (scene !== null && (typeof scene !== 'number' || !Number.isFinite(scene))) {
      throw new UsageError(`cue ${id}: scene must be a number`);
    }
    const speech = kind === 'speech';
    const words = speech ? text : description;
    if (typeof words !== 'string' || words.trim() === '') {
      throw new UsageError(`cue ${id}: missing "${speech ? 'text' : 'description'}"`);
    }
    if (!Number.isInteger(variants) || variants < 1) {
      throw new UsageError(`cue ${id}: invalid variants ${JSON.stringify(variants)}`);
    }
    if (typeof loop !== 'boolean') throw new UsageError(`cue ${id}: loop must be true or false`);
    if (speak !== null && (!speech || typeof speak !== 'string' || speak.trim() === '')) {
      throw new UsageError(`cue ${id}: "speak" must be a non-empty text on a speech cue`);
    }
    if (voice !== null || performance !== null) {
      if (speech) {
        throw new UsageError(
          `cue ${id}: "voice" and "performance" are not allowed on a speech cue (speech uses the narrator)`,
        );
      }
      if (typeof voice !== 'string' || voice.trim() === '') {
        throw new UsageError(`cue ${id}: "performance" needs "voice", a key in the settings`);
      }
      if (typeof performance !== 'string' || performance.trim() === '') {
        throw new UsageError(`cue ${id}: "voice" needs "performance", the text the voice performs`);
      }
      if (loop) throw new UsageError(`cue ${id}: a voiced cue cannot loop`);
    }
    /** @type {Array<[string, number | null]>} */
    const names = [];
    if (variants === 1) names.push([id, null]);
    else for (let i = 1; i <= variants; i++) names.push([`${id}-${i}`, i]);
    for (const [fileId, variant] of names) {
      if (seen.has(fileId)) throw new UsageError(`duplicate file id: ${fileId}`);
      seen.add(fileId);
      files.push({
        id: fileId,
        cueId: id,
        variant,
        kind,
        scene,
        speech,
        words,
        speak,
        voice,
        performance,
        loop,
      });
    }
  }
  return files;
}

/**
 * The settings entry of a named voice, checked: an object with non-empty
 * `voiceId`, `model` and `languageCode` strings. Errors name the cue.
 * @param {any} settings
 * @param {string} voiceKey
 * @param {string} cueId
 * @returns {{ voiceId: string, voiceName?: string, model: string, languageCode: string }}
 */
export function voiceSettings(settings, voiceKey, cueId) {
  const v = Object.hasOwn(settings ?? {}, voiceKey) ? settings[voiceKey] : undefined;
  if (!v || typeof v !== 'object') {
    throw new UsageError(`cue ${cueId}: voice "${voiceKey}" is not in sound/settings.json`);
  }
  for (const field of ['voiceId', 'model', 'languageCode']) {
    if (typeof v[field] !== 'string' || v[field].trim() === '') {
      throw new UsageError(`cue ${cueId}: voice "${voiceKey}" in the settings has no ${field}`);
    }
  }
  return v;
}

/**
 * Checks every voiced file against the settings, so a bad voice key fails
 * before anything is generated (dry runs included).
 * @param {CueFile[]} files
 * @param {any} settings
 */
export function checkVoices(files, settings) {
  for (const f of files) if (f.voice !== null) voiceSettings(settings, f.voice, f.cueId);
  return files;
}

/**
 * Filters files by kind and by cue id or file id. Empty filters select all.
 * Unknown kinds or ids are an error, so a typo never silently selects nothing.
 * @param {CueFile[]} files
 * @param {{ kinds: string[], ids: string[] }} filter
 */
export function selectFiles(files, { kinds, ids }) {
  for (const kind of kinds) {
    if (!KINDS.has(kind)) throw new UsageError(`unknown kind: ${kind}`);
  }
  for (const id of ids) {
    if (!files.some((f) => f.id === id || f.cueId === id)) {
      throw new UsageError(`unknown cue or file id: ${id}`);
    }
  }
  return files.filter(
    (f) =>
      (kinds.length === 0 || kinds.includes(f.kind)) &&
      (ids.length === 0 || ids.includes(f.id) || ids.includes(f.cueId)),
  );
}

/**
 * Files ordered by scene; within a scene (and among files without a scene,
 * which come last) the cue-list order is kept.
 * @param {CueFile[]} files
 */
export function sortByScene(files) {
  return files.toSorted((a, b) => {
    const x = a.scene ?? Infinity;
    const y = b.scene ?? Infinity;
    if (x === y) return 0;
    return x < y ? -1 : 1;
  });
}

// ---------------------------------------------------------------------------
// Stale detection: current inputs against what the manifest entry records

/**
 * The inputs a file is generated from, in the form the manifest records them:
 * the entry's kind, loop flag, text (speech) or description (others),
 * respelling, performance, and the request's endpoint, voice key, voice id,
 * model, language and output format.
 * @typedef {{ kind: unknown, loop: unknown, text: unknown, speak: unknown, performance: unknown, endpoint: unknown, voice: unknown, voiceId: unknown, modelId: unknown, languageCode: unknown, outputFormat: unknown }} GenerationInputs
 */

/** @type {ReadonlyArray<keyof GenerationInputs>} */
const INPUT_FIELDS = [
  'kind',
  'loop',
  'text',
  'speak',
  'performance',
  'endpoint',
  'voice',
  'voiceId',
  'modelId',
  'languageCode',
  'outputFormat',
];

/**
 * Output format requested from the service, from the master sample rate.
 * @param {any} settings
 */
export function outputFormatOf(settings) {
  return `wav_${String(settings.master?.sampleRate)}`;
}

/**
 * Inputs the current cue list and settings give a file.
 * @param {CueFile} file
 * @param {any} settings
 * @returns {GenerationInputs}
 */
export function generationInputs(file, settings) {
  const base = {
    kind: file.kind,
    loop: file.loop,
    text: file.words,
    speak: file.speak,
    performance: file.performance,
    outputFormat: outputFormatOf(settings),
  };
  if (file.speech) {
    const n = settings.narrator ?? {};
    return {
      ...base,
      endpoint: SPEECH_ENDPOINT,
      voice: null,
      voiceId: n.voiceId ?? null,
      modelId: n.model ?? null,
      languageCode: n.languageCode ?? null,
    };
  }
  if (file.voice !== null) {
    const v = voiceSettings(settings, file.voice, file.cueId);
    return {
      ...base,
      endpoint: SPEECH_ENDPOINT,
      voice: file.voice,
      voiceId: v.voiceId,
      modelId: v.model,
      languageCode: v.languageCode,
    };
  }
  return {
    ...base,
    endpoint: EFFECT_ENDPOINT,
    voice: null,
    voiceId: null,
    modelId: settings.effects?.model ?? DEFAULT_EFFECT_MODEL,
    languageCode: null,
  };
}

/**
 * Inputs a manifest entry records. A field the entry does not have counts as
 * no value (null), e.g. `speak` in entries written before respellings existed.
 * @param {Record<string, any>} entry
 * @returns {GenerationInputs}
 */
export function recordedInputs(entry) {
  const req = entry.request ?? {};
  return {
    kind: entry.kind ?? null,
    loop: entry.loop ?? null,
    text: (entry.kind === 'speech' ? entry.text : entry.description) ?? null,
    speak: entry.speak ?? null,
    performance: entry.performance ?? null,
    endpoint: req.endpoint ?? null,
    voice: req.voice ?? null,
    voiceId: req.voiceId ?? null,
    modelId: req.modelId ?? null,
    languageCode: req.languageCode ?? null,
    outputFormat: req.outputFormat ?? null,
  };
}

const MISMATCH = 'file does not match its manifest entry';

/**
 * @typedef {{ status: 'missing' | 'exhausted' | 'unknown' | 'stale' | 'current', changed: string[], reason: string | null }} FileStatus
 */

/**
 * Status of one file against its manifest entry:
 * - `missing`: no master and no exhausted entry; to generate,
 * - `exhausted`: the entry records that every take was unusable (no file),
 * - `unknown`: a master without a manifest entry, or one whose SHA-256
 *   differs from the hash the entry records (entries without a recorded hash
 *   are not hash-checked),
 * - `stale`: made from other inputs (`changed` names them),
 * - `current`.
 * `sha256` is the master's hash, or null when it was not computed.
 * @param {{ file: CueFile, settings: any, entry: Record<string, any> | undefined, hasMaster: boolean, sha256?: string | null }} o
 * @returns {FileStatus}
 */
export function fileStatus({ file, settings, entry, hasMaster, sha256 = null }) {
  if (entry && entry.file === null) {
    return hasMaster
      ? { status: 'unknown', changed: [], reason: MISMATCH }
      : { status: 'exhausted', changed: [], reason: String(entry.openReason ?? '') };
  }
  if (!hasMaster) return { status: 'missing', changed: [], reason: null };
  if (!entry) return { status: 'unknown', changed: [], reason: 'no manifest entry' };
  if (typeof entry.sha256 === 'string' && sha256 !== entry.sha256) {
    return { status: 'unknown', changed: [], reason: MISMATCH };
  }
  const now = generationInputs(file, settings);
  const then = recordedInputs(entry);
  const changed = INPUT_FIELDS.filter((k) => now[k] !== then[k]);
  return { status: changed.length ? 'stale' : 'current', changed, reason: null };
}

/**
 * Whether a run generates a file: always with --force (which needs --id),
 * otherwise only a missing one. Stale, unknown and exhausted files are never
 * regenerated on their own: every take spends credits.
 * @param {FileStatus['status']} status
 * @param {boolean} force
 */
export function shouldGenerate(status, force) {
  return force || status === 'missing';
}

// ---------------------------------------------------------------------------
// Transcription comparison

/**
 * Splits text into comparable words: Unicode NFC, Polish lower case,
 * punctuation removed, diacritics kept.
 * @param {string} text
 */
export function normalizeWords(text) {
  return text
    .normalize('NFC')
    .toLocaleLowerCase('pl')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/**
 * Compares expected and transcribed text word for word.
 * `errors` counts missing plus added words (a substituted word counts twice).
 * @param {string} expectedText
 * @param {string} actualText
 */
export function compareWords(expectedText, actualText) {
  const a = normalizeWords(expectedText);
  const b = normalizeWords(actualText);
  // Longest common subsequence table.
  const dp = Array.from({ length: a.length + 1 }, () =>
    Array.from({ length: b.length + 1 }, () => 0),
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const missing = [];
  const added = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      missing.push(a[i++]);
    } else {
      added.push(b[j++]);
    }
  }
  while (i < a.length) missing.push(a[i++]);
  while (j < b.length) added.push(b[j++]);
  return {
    match: missing.length === 0 && added.length === 0,
    errors: missing.length + added.length,
    missing,
    added,
  };
}

/**
 * Text sent to text-to-speech: the cue's `speak` respelling if present,
 * otherwise its canonical `text`.
 * @param {{ words: string, speak: string | null }} file
 */
export function speechInput(file) {
  return file.speak ?? file.words;
}

/**
 * Key terms for speech-to-text: the words of the cue text that begin with one
 * of the name stems (case-insensitive), in their spelling in the cue text,
 * without punctuation, de-duplicated, in text order.
 * @param {string} text
 * @param {string[]} stems
 */
export function nameKeyterms(text, stems) {
  const lowerStems = stems.map((st) => st.normalize('NFC').toLocaleLowerCase('pl'));
  const terms = [];
  for (const word of text.normalize('NFC').split(/[^\p{L}\p{N}]+/u)) {
    if (!word) continue;
    const lower = word.toLocaleLowerCase('pl');
    if (lowerStems.some((st) => st && lower.startsWith(st)) && !terms.includes(word)) {
      terms.push(word);
    }
  }
  return terms;
}

/**
 * Validates key terms against the documented batch speech-to-text limits:
 * at most 1000 terms, 50 characters and 5 words each, none of < > { } [ ] \.
 * @param {string[]} terms
 */
export function validateKeyterms(terms) {
  if (terms.length > 1000) throw new UsageError('more than 1000 speech-to-text key terms');
  for (const term of terms) {
    if (term.length === 0 || term.length > 50) throw new UsageError(`key term length: ${term}`);
    if (term.trim().split(/\s+/).length > 5) throw new UsageError(`key term over 5 words: ${term}`);
    if (/[<>{}[\]\\]/.test(term))
      throw new UsageError(`unsupported character in key term: ${term}`);
  }
  return terms;
}

/**
 * True when a failed transcription repeats one of the earlier failed
 * transcriptions word for word: then the checker, not the take, is the
 * likely problem, and another take would waste credits.
 * @param {string[]} earlierFailed transcripts of earlier takes that failed the comparison
 * @param {{ match: boolean, text: string } | null} transcription
 */
export function repeatsFailedTranscript(earlierFailed, transcription) {
  if (!transcription || transcription.match) return false;
  const words = normalizeWords(transcription.text).join(' ');
  return earlierFailed.some((t) => normalizeWords(t).join(' ') === words);
}

/**
 * Comparison result in manifest form.
 * @param {string} expected
 * @param {string} text
 * @param {{ model: string, keyterms: string[], source: string }} o
 */
export function transcriptionResult(expected, text, o) {
  const cmp = compareWords(expected, text);
  return {
    model: o.model,
    keyterms: o.keyterms.join(', '),
    source: o.source,
    text,
    match: cmp.match,
    missingWords: cmp.missing.join(' '),
    addedWords: cmp.added.join(' '),
    errors: cmp.errors,
  };
}

// ---------------------------------------------------------------------------
// Process helpers

/**
 * Runs a command and collects its output. Arguments never contain secrets.
 * @param {string} cmd
 * @param {string[]} args
 * @returns {Promise<{ stdout: Buffer, stderr: string }>}
 */
function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    /** @type {Buffer[]} */
    const out = [];
    /** @type {Buffer[]} */
    const err = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', (e) => reject(new Error(`cannot run ${cmd}: ${e.message}`)));
    child.on('close', (code) => {
      const stderr = Buffer.concat(err).toString('utf8');
      if (code === 0) resolve({ stdout: Buffer.concat(out), stderr });
      else
        reject(
          new Error(
            `${cmd} exited with ${code}: ${stderr.trim().split('\n').slice(-5).join(' | ')}`,
          ),
        );
    });
  });
}

/** @param {number} x @param {number} digits */
function round(x, digits) {
  if (x === null || x === undefined || !Number.isFinite(x)) return null;
  const r = Number(x.toFixed(digits));
  return Object.is(r, -0) ? 0 : r;
}

/** @param {number} linear */
function toDb(linear) {
  return linear > 0 ? 20 * Math.log10(linear) : -Infinity;
}

// ---------------------------------------------------------------------------
// Measuring

/**
 * Reads stream facts with ffprobe.
 * @param {string} file
 */
export async function probe(file) {
  const { stdout } = await run('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'stream=codec_name,sample_rate,channels:format=duration',
    '-of',
    'json',
    file,
  ]);
  const info = JSON.parse(stdout.toString('utf8'));
  const stream = info.streams?.[0];
  if (!stream) throw new Error(`no audio stream in ${path.basename(file)}`);
  return {
    codec: String(stream.codec_name),
    sampleRate: Number(stream.sample_rate),
    channels: Number(stream.channels),
    duration: Number(info.format?.duration),
  };
}

/**
 * Decodes a file to interleaved 32-bit float samples.
 * @param {string} file
 */
async function decode(file) {
  const { stdout } = await run('ffmpeg', [
    '-v',
    'error',
    '-i',
    file,
    '-f',
    'f32le',
    '-c:a',
    'pcm_f32le',
    '-',
  ]);
  const copy = stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.byteLength);
  return new Float32Array(copy);
}

/**
 * Sample-domain measurements: duration, leading and trailing silence, sample
 * peak, clipped samples and the loop seam. Pure, so it can be tested offline.
 * @param {Float32Array} samples interleaved
 * @param {number} channels
 * @param {number} sampleRate
 */
export function analyseSamples(samples, channels, sampleRate) {
  const frames = Math.floor(samples.length / channels);
  const duration = frames / sampleRate;
  let peak = 0;
  let clipped = 0;
  for (let k = 0; k < frames * channels; k++) {
    const v = Math.abs(samples[k]);
    if (v > peak) peak = v;
    if (v >= CLIP_LEVEL) clipped++;
  }

  const threshold = 10 ** (SILENCE_DBFS / 20);
  const win = Math.max(1, Math.round(SILENCE_WINDOW_SEC * sampleRate));
  let firstLoud = -1;
  let lastLoud = -1;
  for (let start = 0; start < frames; start += win) {
    const end = Math.min(frames, start + win);
    let loud = false;
    for (let f = start; f < end && !loud; f++) {
      for (let c = 0; c < channels; c++) {
        if (Math.abs(samples[f * channels + c]) >= threshold) {
          loud = true;
          break;
        }
      }
    }
    if (loud) {
      if (firstLoud < 0) firstLoud = start;
      lastLoud = end;
    }
  }
  const silent = firstLoud < 0;
  const leading = silent ? duration : firstLoud / sampleRate;
  const trailing = silent ? duration : (frames - lastLoud) / sampleRate;

  // Loop seam: the step from the last frame back to the first, compared with
  // the largest ordinary steps inside the file (99th percentile).
  let seamJump = 0;
  const steps = [];
  if (frames > 1) {
    for (let c = 0; c < channels; c++) {
      seamJump = Math.max(seamJump, Math.abs(samples[c] - samples[(frames - 1) * channels + c]));
    }
    const stride = Math.max(1, Math.floor(frames / 20000));
    for (let f = 1; f < frames; f += stride) {
      for (let c = 0; c < channels; c++) {
        steps.push(Math.abs(samples[f * channels + c] - samples[(f - 1) * channels + c]));
      }
    }
  }
  const sortedSteps = steps.toSorted((x, y) => x - y);
  const p99Step = sortedSteps.length ? sortedSteps[Math.floor(sortedSteps.length * 0.99)] : 0;

  return {
    durationSec: duration,
    leadingSilenceSec: leading,
    trailingSilenceSec: trailing,
    silent,
    samplePeakDbfs: toDb(peak),
    clippedSamples: clipped,
    seamJump,
    p99Step,
  };
}

/**
 * Integrated loudness (LUFS) and true peak (dBTP) with ffmpeg's EBU R128 filter.
 * @param {string} file
 * @param {number} duration
 */
export async function measureLoudness(file, duration) {
  // EBU R128 integrates over 400 ms blocks, so a very short clip would be
  // averaged with silence and under-read. Such a clip is measured repeated
  // back to back until it lasts at least MIN_LOUDNESS_SEC: the loudness of
  // the sound itself. The true peak is unaffected by the repetition.
  const repeat =
    duration > 0 && duration < MIN_LOUDNESS_SEC ? Math.ceil(MIN_LOUDNESS_SEC / duration) - 1 : 0;
  const input = repeat > 0 ? ['-stream_loop', String(repeat), '-i', file] : ['-i', file];
  const { stderr } = await run('ffmpeg', [
    '-hide_banner',
    '-nostats',
    ...input,
    '-af',
    'ebur128=peak=true:framelog=quiet',
    '-f',
    'null',
    '-',
  ]);
  const summary = stderr.slice(stderr.lastIndexOf('Summary:'));
  const i = /I:\s+(-?[\d.]+|-inf)\s+LUFS/.exec(summary);
  const tp = /True peak:\s+Peak:\s+(-?[\d.]+|-inf)\s+dBFS/.exec(summary);
  if (!i || !tp) throw new Error(`cannot read loudness of ${path.basename(file)}`);
  return { integratedLufs: parseDb(i[1]), truePeakDbtp: parseDb(tp[1]) };
}

/** @param {string | undefined} s */
function parseDb(s) {
  return s === '-inf' ? -Infinity : Number(s);
}

/**
 * All measurements of one audio file.
 * @param {string} file
 */
export async function measure(file) {
  const info = await probe(file);
  const samples = await decode(file);
  const s = analyseSamples(samples, info.channels, info.sampleRate);
  const l = await measureLoudness(file, s.durationSec);
  return { ...info, ...s, ...l };
}

/**
 * Rounded measurements for the manifest, in a fixed key order.
 * @param {Awaited<ReturnType<typeof measure>>} m
 * @param {boolean} loop
 */
function manifestMeasurements(m, loop) {
  const out = {
    durationSec: round(m.durationSec, 3),
    leadingSilenceSec: round(m.leadingSilenceSec, 3),
    trailingSilenceSec: round(m.trailingSilenceSec, 3),
    samplePeakDbfs: round(m.samplePeakDbfs, 2),
    truePeakDbtp: round(m.truePeakDbtp, 2),
    integratedLufs: round(m.integratedLufs, 2),
    clippedSamples: m.clippedSamples,
    sampleRate: m.sampleRate,
    channels: m.channels,
  };
  if (loop) {
    return { ...out, loopSeamJump: round(m.seamJump, 4), loopP99Step: round(m.p99Step, 4) };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Processing

/**
 * Loudness target for a cue kind.
 * @param {string} kind
 * @param {{ speechLufs: number, effectLufs: number, ambienceLufs: number }} loudness
 */
export function loudnessTarget(kind, loudness) {
  if (kind === 'speech') return loudness.speechLufs;
  if (kind === 'ambience') return loudness.ambienceLufs;
  return loudness.effectLufs;
}

/**
 * Trim and fade window for a one-shot sound, from its measurements.
 * @param {{ durationSec: number, leadingSilenceSec: number, trailingSilenceSec: number }} m
 */
export function trimWindow(m) {
  const start = Math.max(0, m.leadingSilenceSec - LEAD_PAD_SEC);
  const end = Math.min(m.durationSec, m.durationSec - m.trailingSilenceSec + TAIL_PAD_SEC);
  return { start, end };
}

/**
 * Trims, fades and normalises one take into a FLAC master.
 * One-shots: trim silence (keeping a short pad), fade both ends.
 * Loops: no trim and no fade, so the seam stays as generated.
 * Then gain to the loudness target. If the true peak would pass the ceiling,
 * a one-shot gets a limiter; a loop never does (a limiter shifts samples at
 * the boundary and breaks the seam), so its gain is lowered until the true
 * peak sits under the ceiling, and its loudness may then stay below the
 * target (the loudness check of the take reports that).
 * @param {string} rawFile
 * @param {Awaited<ReturnType<typeof measure>>} raw
 * @param {{ loop: boolean, target: number, ceiling: number, sampleRate: number, workDir: string, outFile: string }} o
 */
export async function processTake(rawFile, raw, o) {
  const shaped = path.join(o.workDir, `${path.basename(o.outFile, '.flac')}-shaped.wav`);
  const shape = [];
  let trim = { start: 0, end: raw.durationSec };
  if (!o.loop) {
    trim = trimWindow(raw);
    const len = trim.end - trim.start;
    shape.push(
      `atrim=start=${trim.start.toFixed(5)}:end=${trim.end.toFixed(5)}`,
      'asetpts=PTS-STARTPTS',
      `afade=t=in:st=0:d=${FADE_IN_SEC}`,
      `afade=t=out:st=${Math.max(0, len - FADE_OUT_SEC).toFixed(5)}:d=${FADE_OUT_SEC}`,
    );
  } else {
    shape.push('anull');
  }
  await run('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-i',
    rawFile,
    '-af',
    shape.join(','),
    '-c:a',
    'pcm_f32le',
    shaped,
  ]);

  const len = trim.end - trim.start;
  const before = await measureLoudness(shaped, len);
  if (!Number.isFinite(before.integratedLufs))
    throw new Error(`${path.basename(o.outFile)}: loudness not measurable`);
  let gainDb = o.target - before.integratedLufs;
  const peakLimitDb = o.ceiling - TRUE_PEAK_MARGIN_DB;
  const overCeiling = before.truePeakDbtp + gainDb > peakLimitDb;
  if (overCeiling && o.loop) gainDb = peakLimitDb - before.truePeakDbtp;
  const limit = overCeiling && !o.loop;
  const limitLinear = 10 ** (peakLimitDb / 20);
  // Plain gain hits the target in one pass. With the limiter, the limiter
  // lowers the loudness, so the gain is corrected up to two more times.
  let appliedGainDb = gainDb;
  for (let pass = 0; pass < (limit ? 3 : 1); pass++) {
    appliedGainDb = gainDb;
    const gainFilters = [`volume=${gainDb.toFixed(3)}dB`];
    if (limit)
      gainFilters.push(`alimiter=limit=${limitLinear.toFixed(5)}:level=false:attack=1:release=50`);
    gainFilters.push(`aresample=${o.sampleRate}`);
    await run('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-i',
      shaped,
      '-af',
      gainFilters.join(','),
      '-ar',
      String(o.sampleRate),
      '-c:a',
      'flac',
      '-sample_fmt',
      's32',
      '-bits_per_raw_sample',
      '24',
      '-map_metadata',
      '-1',
      '-fflags',
      '+bitexact',
      '-flags:a',
      '+bitexact',
      o.outFile,
    ]);
    if (!limit) break;
    const after = await measureLoudness(o.outFile, len);
    const miss = o.target - after.integratedLufs;
    if (!Number.isFinite(miss) || Math.abs(miss) <= 0.3) break;
    gainDb += miss;
  }
  return {
    trimStartSec: round(trim.start, 3),
    trimEndSec: round(raw.durationSec - trim.end, 3),
    fadeInMs: o.loop ? 0 : FADE_IN_SEC * 1000,
    fadeOutMs: o.loop ? 0 : FADE_OUT_SEC * 1000,
    // The gain of the last pass that ran, not a correction computed after it.
    gainDb: round(appliedGainDb, 2),
    limiter: limit,
  };
}

/**
 * Checks of one take. Returns the list of failed checks (empty = passed).
 * @param {{ raw: { silent: boolean, clippedSamples: number }, master: Awaited<ReturnType<typeof measure>> | null, transcription: { match: boolean } | null, loop: boolean, target: number, ceiling: number }} t
 */
export function evaluateTake(t) {
  const failed = [];
  if (t.raw.silent) failed.push('no audible sound');
  if (t.raw.clippedSamples > 0) failed.push('clipping in the generated take');
  if (t.transcription && !t.transcription.match)
    failed.push('transcription does not match the cue text');
  const m = t.master;
  if (m) {
    if (
      !Number.isFinite(m.integratedLufs) ||
      Math.abs(m.integratedLufs - t.target) > LOUDNESS_TOLERANCE_LU
    ) {
      failed.push('loudness off target');
    }
    if (!(m.truePeakDbtp <= t.ceiling)) failed.push('true peak above ceiling');
    if (m.clippedSamples > 0) failed.push('clipping in the master');
    if (t.loop && m.seamJump > Math.max(SEAM_MIN_JUMP, 4 * m.p99Step))
      failed.push('click at the loop seam');
  }
  return failed;
}

// ---------------------------------------------------------------------------
// ElevenLabs API

/**
 * Options of a request that carries the API key. Redirects are an error, so
 * the key is never sent on to another address.
 * @param {string} key
 * @param {{ json?: unknown, form?: FormData }} body
 */
export function requestOptions(key, body) {
  /** @type {Record<string, string>} */
  const headers = { 'xi-api-key': key };
  let payload;
  if (body.form) {
    payload = body.form;
  } else {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body.json);
  }
  return { method: 'POST', headers, body: payload, redirect: /** @type {const} */ ('error') };
}

/**
 * POSTs to the API and returns the response body. The key goes only into
 * the request header; error messages carry status and body, never headers.
 * @param {string} key
 * @param {string} urlPath
 * @param {{ json?: unknown, form?: FormData }} body
 */
async function apiPost(key, urlPath, body) {
  const endpoint = urlPath.split('?')[0];
  let res;
  try {
    res = await fetch(`${API_BASE}${urlPath}`, {
      ...requestOptions(key, body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const cause = e instanceof Error && e.cause instanceof Error ? e.cause.message : '';
    if (/redirect/i.test(`${message} ${cause}`)) {
      throw new ApiError(
        `${endpoint} answered with a redirect; redirects are refused so the API key is not sent to another address`,
        0,
      );
    }
    throw new ApiError(`request to ${endpoint} failed: ${message}${cause ? ` (${cause})` : ''}`, 0);
  }
  if (!res.ok) {
    const text = (await res.text()).slice(0, 2000);
    const hint =
      res.status === 401 || res.status === 403 ? ' (authentication or permission error)' : '';
    throw new ApiError(
      `${urlPath.split('?')[0]} returned HTTP ${res.status}${hint}: ${text}`,
      res.status,
    );
  }
  return res;
}

/**
 * Text-to-speech request description of a narrator line (what is sent, minus the text).
 * @param {{ narrator: { voiceId: string, voiceName?: string, model: string, languageCode: string } }} settings
 * @param {string} outputFormat
 * @param {number} seed
 */
export function speechRequest(settings, outputFormat, seed) {
  return {
    endpoint: SPEECH_ENDPOINT,
    voiceId: settings.narrator.voiceId,
    voiceName: settings.narrator.voiceName ?? null,
    modelId: settings.narrator.model,
    languageCode: settings.narrator.languageCode,
    outputFormat,
    seed,
    voiceSettings: 'stored voice settings',
  };
}

/**
 * Text-to-speech request description of a voiced non-speech cue: the named
 * voice from the settings performs the cue's `performance` (recorded in the
 * manifest entry next to the description).
 * @param {CueFile} file
 * @param {any} settings
 * @param {string} outputFormat
 * @param {number} seed
 */
export function voicedRequest(file, settings, outputFormat, seed) {
  if (file.speech || file.voice === null) {
    throw new UsageError(`${file.id}: not a voiced non-speech cue`);
  }
  const v = voiceSettings(settings, file.voice, file.cueId);
  return {
    endpoint: SPEECH_ENDPOINT,
    voice: file.voice,
    voiceId: v.voiceId,
    voiceName: v.voiceName ?? null,
    modelId: v.model,
    languageCode: v.languageCode,
    outputFormat,
    seed,
    voiceSettings: 'stored voice settings',
  };
}

/**
 * @param {string} key
 * @param {string} text
 * @param {{ voiceId: string, outputFormat: string, modelId: string, languageCode: string, seed: number }} req
 */
async function generateSpeech(key, text, req) {
  const res = await apiPost(
    key,
    `/v1/text-to-speech/${encodeURIComponent(req.voiceId)}?output_format=${req.outputFormat}`,
    { json: { text, model_id: req.modelId, language_code: req.languageCode, seed: req.seed } },
  );
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Sound-generation request description (what is sent, minus the prompt).
 * @param {CueFile} file
 * @param {string} model
 * @param {string} outputFormat
 */
function effectRequest(file, model, outputFormat) {
  return {
    endpoint: EFFECT_ENDPOINT,
    modelId: model,
    loop: file.loop,
    outputFormat,
    promptInfluence: 'service default',
    durationSeconds: 'guessed by the service',
  };
}

/**
 * @param {string} key
 * @param {string} description
 * @param {ReturnType<typeof effectRequest>} req
 */
async function generateEffect(key, description, req) {
  const res = await apiPost(key, `/v1/sound-generation?output_format=${req.outputFormat}`, {
    json: { text: description, model_id: req.modelId, loop: req.loop },
  });
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Speech-to-text of a take or master. Sends only the generated audio, the
 * settings and the key terms taken from the cue text. `keyterms` is a list
 * field; in multipart form data each term is sent as its own `keyterms` part.
 * @param {string} key
 * @param {string} file
 * @param {string} model
 * @param {string} languageCode
 * @param {string[]} keyterms
 */
async function transcribe(key, file, model, languageCode, keyterms) {
  const form = new FormData();
  form.append('model_id', model);
  form.append('language_code', languageCode);
  form.append('tag_audio_events', 'false');
  for (const term of keyterms) form.append('keyterms', term);
  const flac = file.endsWith('.flac');
  form.append(
    'file',
    new Blob([await readFile(file)], { type: flac ? 'audio/flac' : 'audio/wav' }),
    flac ? 'audio.flac' : 'audio.wav',
  );
  const res = await apiPost(key, '/v1/speech-to-text', { form });
  const json = await res.json();
  if (typeof json.text !== 'string')
    throw new ApiError('speech-to-text returned no text', res.status);
  return json.text.trim();
}

// ---------------------------------------------------------------------------
// Manifest and listening sheet

/** @param {string} file */
async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

/** @param {string} file */
async function sha256Of(file) {
  return createHash('sha256')
    .update(await readFile(file))
    .digest('hex');
}

/** @param {string} p */
function repoRelative(p) {
  return path.relative(REPO_ROOT, p).split(path.sep).join('/');
}

/** @param {string} file @param {string} content */
async function writeIfChanged(file, content) {
  try {
    if ((await readFile(file, 'utf8')) === content) return false;
  } catch {
    // missing file: write it
  }
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, content);
  await rename(tmp, file);
  return true;
}

/** @param {string} manifestPath */
async function loadManifest(manifestPath) {
  if (!(await exists(manifestPath))) return new Map();
  const json = JSON.parse(await readFile(manifestPath, 'utf8'));
  return new Map((json.entries ?? []).map((/** @type {{ id: string }} */ e) => [e.id, e]));
}

/**
 * Serialises the manifest: entries sorted by id, keys in a fixed order,
 * no account data, and no timestamps except in the open reason of a failed
 * forced regeneration.
 * @param {string} cuesPath
 * @param {Map<string, Record<string, unknown>>} entries
 */
export function renderManifest(cuesPath, entries) {
  const sorted = [...entries.values()].toSorted((x, y) => (String(x.id) < String(y.id) ? -1 : 1));
  return `${JSON.stringify({ cueList: repoRelative(cuesPath), settings: repoRelative(SETTINGS_PATH), entries: sorted }, null, 2)}\n`;
}

/** @param {string} s */
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * Self-contained local page, written as `listen.html` next to the masters,
 * that plays the generated files in scene order (cue-list order within a
 * scene). Each row shows the text the file was made from, as its manifest
 * entry records it. A stale, unknown or exhausted file carries a badge with
 * its status (and reason); a stale file also shows the current cue-list text;
 * an exhausted file has no player. A loop gets a "repeat" toggle for its own
 * player; "Play all" plays every file once.
 * A review tool for the adult; not part of the game.
 * @param {CueFile[]} files
 * @param {Map<string, Record<string, any>>} entries
 * @param {Map<string, { status: string, changed: string[], reason?: string | null }>} statuses
 */
export function renderListeningSheet(files, entries, statuses) {
  const rows = [];
  for (const f of sortByScene(files)) {
    const e = entries.get(f.id);
    const st = statuses.get(f.id);
    if (!st || st.status === 'missing') continue;
    const m = e?.measurements ?? {};
    const madeFrom = e
      ? String((e.kind === 'speech' ? e.text : e.description) ?? '')
      : `(no manifest entry; cue list now) ${f.words}`;
    const flag =
      st.status === 'current'
        ? ''
        : ` <strong class="flag">${escapeHtml(st.status)}</strong>${st.reason ? ` <span class="reason">${escapeHtml(st.reason)}</span>` : ''}`;
    const badges = `${e?.open ? ' <strong class="open">open</strong>' : ''}${flag}`;
    const now =
      st.status === 'stale'
        ? `\n      <div class="now">Cue list now (${escapeHtml(st.changed.join(', '))} changed): ${escapeHtml(f.words)}</div>`
        : '';
    const meta =
      e && st.status !== 'exhausted'
        ? `\n      <div class="meta">${String(m.durationSec)} s · ${String(m.integratedLufs)} LUFS · ${String(m.truePeakDbtp)} dBTP · take ${String(e.take)} of ${String(e.takesUsed)}</div>`
        : '';
    // An exhausted file has no master, so no player.
    const player =
      st.status === 'exhausted'
        ? ''
        : `\n      <audio controls preload="none" src="${escapeHtml(encodeURIComponent(`${f.id}.flac`))}"></audio>`;
    const repeat =
      player && e?.loop === true
        ? '\n      <label class="repeat"><input type="checkbox"> repeat</label>'
        : '';
    rows.push(
      `    <li>
      <div class="id">${escapeHtml(f.id)} <span class="kind">${escapeHtml(f.kind)} · scene ${String(f.scene ?? '–')}</span>${badges}</div>
      <div class="text">${escapeHtml(madeFrom)}</div>${now}${meta}${player}${repeat}
    </li>`,
    );
  }
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Listening sheet</title>
<style>
  body { font: 16px/1.4 system-ui, sans-serif; margin: 0 auto; max-width: 52rem; padding: 1rem; background: #fff; color: #222; }
  ol { padding-left: 1.5rem; }
  li { margin: 0 0 1.25rem; }
  .id { font-weight: 600; font-family: ui-monospace, monospace; }
  .kind { font-weight: 400; color: #666; }
  .open { color: #a40; }
  .flag { color: #fff; background: #a40; padding: 0 0.3rem; border-radius: 0.2rem; }
  .reason { color: #a40; font-size: 0.85rem; }
  .now { color: #a40; font-size: 0.9rem; }
  .meta { color: #666; font-size: 0.85rem; }
  audio { width: 100%; margin-top: 0.25rem; }
  li.playing { background: #fff6d6; }
</style>
</head>
<body>
<h1>Listening sheet</h1>
<p>Generated cues in scene order. The text is what each file was made from, for the reviewing adult only.</p>
<p><button id="all" type="button">Play all in order</button></p>
<ol>
${rows.join('\n')}
</ol>
<script>
  const players = [...document.querySelectorAll('audio')];
  function repeatOf(p) {
    const box = p.closest('li').querySelector('.repeat input');
    return box ? box.checked : false;
  }
  document.querySelectorAll('.repeat input').forEach((box) => {
    box.addEventListener('change', () => {
      const p = box.closest('li').querySelector('audio');
      if (!p.dataset.playlist) p.loop = box.checked;
    });
  });
  function stopAll() {
    players.forEach((p) => {
      p.pause();
      p.onended = null;
      delete p.dataset.playlist;
      p.loop = repeatOf(p);
      p.closest('li').classList.remove('playing');
    });
  }
  function playFrom(i) {
    if (i >= players.length) return;
    const p = players[i];
    // The playlist plays every file once, whatever its repeat toggle says.
    p.dataset.playlist = '1';
    p.loop = false;
    p.closest('li').classList.add('playing');
    p.currentTime = 0;
    p.onended = () => {
      p.closest('li').classList.remove('playing');
      p.onended = null;
      delete p.dataset.playlist;
      p.loop = repeatOf(p);
      playFrom(i + 1);
    };
    p.play();
  }
  document.getElementById('all').addEventListener('click', () => { stopAll(); playFrom(0); });
</script>
</body>
</html>
`;
}

/**
 * Status of every file against the manifest (see fileStatus).
 * @param {CueFile[]} files
 * @param {Map<string, Record<string, any>>} entries
 * @param {any} settings
 * @param {string} outDir
 */
async function statusesOf(files, entries, settings, outDir) {
  /** @type {Map<string, FileStatus>} */
  const statuses = new Map();
  for (const file of files) {
    const master = path.join(outDir, `${file.id}.flac`);
    const hasMaster = await exists(master);
    const entry = entries.get(file.id);
    // Only entries that record a hash are hash-checked.
    const sha256 = hasMaster && typeof entry?.sha256 === 'string' ? await sha256Of(master) : null;
    statuses.set(file.id, fileStatus({ file, settings, entry, hasMaster, sha256 }));
  }
  return statuses;
}

// ---------------------------------------------------------------------------
// Generation of one file

/**
 * Runs the loop for one file: up to maxTakes takes (the limit is per file),
 * keeps the best. Returns the best take's master in the work folder and its
 * manifest entry (`sha256` still null), or `entry: null` when no take was
 * usable. It never touches the output folder: the caller decides whether the
 * take replaces a master (see replacesMaster).
 * @param {{ key: string, file: CueFile, settings: any, workDir: string, outputFormat: string }} ctx
 * @returns {Promise<{ entry: Record<string, unknown> | null, masterFile: string | null, takesUsed: number }>}
 */
async function generateFile({ key, file, settings, workDir, outputFormat }) {
  const { kind, speech, loop } = file;
  const maxTakes = settings.takes.maxPerFile;
  const target = loudnessTarget(kind, settings.loudness);
  const ceiling = settings.loudness.truePeakDb;
  const sttModel = settings.transcription?.model ?? DEFAULT_TRANSCRIPTION_MODEL;
  const effectModel = settings.effects?.model ?? DEFAULT_EFFECT_MODEL;
  const keyterms = speech ? speechKeyterms(file, settings) : [];

  let best = null;
  let takesUsed = 0;
  let openReason = null;
  /** @type {string[]} */
  const failedTranscripts = [];
  for (let take = 1; take <= maxTakes; take++) {
    takesUsed = take;
    const rawFile = path.join(workDir, `${file.id}-take${take}.wav`);
    const masterFile = path.join(workDir, `${file.id}-take${take}.flac`);

    // 1. Generate one take.
    let request;
    let audio;
    if (speech) {
      request = speechRequest(settings, outputFormat, randomInt(0, 2 ** 32));
      // The voice gets the respelling when there is one; the check uses the line.
      audio = await generateSpeech(key, speechInput(file), request);
    } else if (file.voice !== null && file.performance !== null) {
      // A character voice performs a wordless text; a fresh seed per take,
      // as for the narrator. No transcription follows: there are no words.
      request = voicedRequest(file, settings, outputFormat, randomInt(0, 2 ** 32));
      audio = await generateSpeech(key, file.performance, request);
    } else {
      request = effectRequest(file, effectModel, outputFormat);
      audio = await generateEffect(key, file.words, request);
    }
    await writeFile(rawFile, audio);

    // 2. Measure the take as generated.
    const raw = await measure(rawFile);
    if (!raw.codec.startsWith('pcm') || raw.sampleRate !== settings.master.sampleRate) {
      throw new Error(
        `${file.id}: expected PCM at ${settings.master.sampleRate} Hz, got ${raw.codec} at ${raw.sampleRate} Hz`,
      );
    }

    // 3. Speech: transcribe and compare word for word.
    let transcription = null;
    if (speech && !raw.silent) {
      const text = await transcribe(
        key,
        rawFile,
        sttModel,
        settings.narrator.languageCode,
        keyterms,
      );
      transcription = transcriptionResult(file.words, text, {
        model: sttModel,
        keyterms,
        source: 'take',
      });
    }

    // 4. Trim, fade, normalise; measure the result.
    let processing = null;
    let master = null;
    if (!raw.silent) {
      processing = await processTake(rawFile, raw, {
        loop,
        target,
        ceiling,
        sampleRate: settings.master.sampleRate,
        workDir,
        outFile: masterFile,
      });
      master = await measure(masterFile);
    }

    // 5. Checks.
    const failed = evaluateTake({ raw, master, transcription, loop, target, ceiling });
    const score = failed.length * 1000 + (transcription?.errors ?? 0) + (master ? 0 : 100000);
    say(
      `  ${file.id} take ${take}/${maxTakes}: ${failed.length ? `failed (${failed.join('; ')})` : 'all checks passed'}`,
    );
    if (transcription) say(`    transcription: ${transcription.text}`);
    if (!best || score < best.score)
      best = { take, score, failed, request, raw, master, processing, transcription, masterFile };
    if (failed.length === 0) break;
    if (repeatsFailedTranscript(failedTranscripts, transcription)) {
      // Decision of the project lead: two identical failed transcripts point
      // at the checker, so no further take is generated.
      openReason = `two takes gave the identical transcript "${transcription?.text ?? ''}", which does not match the cue text; the transcription check, not the take, is the likely problem`;
      say(`  ${file.id}: identical failed transcript twice; no further take`);
      break;
    }
    if (transcription && !transcription.match) failedTranscripts.push(transcription.text);
  }

  if (!best || !best.master) {
    // Nothing usable (every take silent).
    warn(`  ${file.id}: no usable take after ${takesUsed} takes`);
    return { entry: null, masterFile: null, takesUsed };
  }

  const open = best.failed.length > 0;
  if (open && !openReason)
    openReason = `take limit of ${maxTakes} reached: ${best.failed.join('; ')}`;
  /** @type {Record<string, unknown>} */
  const entry = {
    id: file.id,
    cue: file.cueId,
    variant: file.variant,
    kind,
    loop,
    file: `${file.id}.flac`,
    sha256: null,
  };
  if (speech) {
    entry.text = file.words;
    entry.speak = file.speak;
  } else {
    entry.description = file.words;
    if (file.voice !== null) entry.performance = file.performance;
  }
  Object.assign(entry, {
    request: best.request,
    take: best.take,
    takesUsed,
    maxTakes,
    loudnessTargetLufs: target,
    truePeakCeilingDbtp: ceiling,
    processing: best.processing,
    measurements: manifestMeasurements(best.master, loop),
    transcription: manifestTranscription(best.transcription),
    failedChecks: best.failed.join('; '),
    open,
    openReason: open ? openReason : null,
  });
  return { entry, masterFile: best.masterFile, takesUsed };
}

/**
 * Whether the best take of a run becomes the master. A file without a
 * master keeps its best take even when it failed a check (flagged open);
 * an existing master is replaced only by a take that passed every check.
 * @param {{ hadMaster: boolean, passed: boolean }} o
 */
export function replacesMaster({ hadMaster, passed }) {
  return !hadMaster || passed;
}

/**
 * Manifest entry of a file whose forced regeneration gave no replacement:
 * the previous master and its entry stay, but the entry is marked open.
 * @param {Record<string, unknown>} previous
 * @param {Date} when
 * @param {string} why what went wrong, e.g. "no usable take"
 */
export function forcedRegenerationFailed(previous, when, why) {
  return {
    ...previous,
    open: true,
    openReason: `forced regeneration failed on ${when.toISOString()}: ${why}; the previous master is kept`,
  };
}

/**
 * Manifest entry of a new file for which every take was unusable: no file,
 * open. A normal run reports it as `exhausted` and buys no more takes.
 * @param {CueFile} file
 * @param {number} takesUsed
 * @param {number} maxTakes
 * @param {Date} when
 */
export function exhaustedEntry(file, takesUsed, maxTakes, when) {
  /** @type {Record<string, unknown>} */
  const entry = {
    id: file.id,
    cue: file.cueId,
    variant: file.variant,
    kind: file.kind,
    loop: file.loop,
    file: null,
    sha256: null,
  };
  if (file.speech) {
    entry.text = file.words;
    entry.speak = file.speak;
  } else {
    entry.description = file.words;
    if (file.voice !== null) entry.performance = file.performance;
  }
  return {
    ...entry,
    take: null,
    takesUsed,
    maxTakes,
    open: true,
    openReason: `all ${takesUsed} takes unusable on ${when.toISOString()}`,
  };
}

/**
 * Transcription in manifest form (without the internal error count).
 * @param {ReturnType<typeof transcriptionResult> | null} t
 */
function manifestTranscription(t) {
  if (!t) return null;
  return {
    model: t.model,
    keyterms: t.keyterms,
    source: t.source,
    text: t.text,
    match: t.match,
    missingWords: t.missingWords,
    addedWords: t.addedWords,
  };
}

/**
 * Key terms for a speech cue from `transcription.nameStems` in the settings.
 * @param {CueFile} file
 * @param {any} settings
 */
function speechKeyterms(file, settings) {
  const stems = settings.transcription?.nameStems ?? [];
  if (!Array.isArray(stems) || !stems.every((st) => typeof st === 'string')) {
    throw new UsageError('settings.transcription.nameStems must be a list of strings');
  }
  return validateKeyterms(nameKeyterms(file.words, stems));
}

/**
 * Checks that cannot be repeated on a master because they belong to the
 * generated take; a recheck carries them over from the manifest.
 */
const TAKE_ONLY_CHECKS = new Set(['clipping in the generated take']);

/**
 * --recheck: measures and (for speech) transcribes the existing master again
 * and returns the updated manifest entry. Never generates a take.
 * @param {{ key: string, file: CueFile, entry: Record<string, any>, settings: any, outDir: string }} ctx
 */
async function recheckFile({ key, file, entry, settings, outDir }) {
  const { kind, speech, loop } = file;
  const target = loudnessTarget(kind, settings.loudness);
  const ceiling = settings.loudness.truePeakDb;
  const masterFile = path.join(outDir, `${file.id}.flac`);
  const master = await measure(masterFile);
  let transcription = null;
  if (speech && !master.silent) {
    const model = settings.transcription?.model ?? DEFAULT_TRANSCRIPTION_MODEL;
    const keyterms = speechKeyterms(file, settings);
    const text = await transcribe(key, masterFile, model, settings.narrator.languageCode, keyterms);
    transcription = transcriptionResult(file.words, text, { model, keyterms, source: 'master' });
    say(`    transcription: ${text}`);
  }
  const carried = String(entry.failedChecks ?? '')
    .split('; ')
    .filter((c) => TAKE_ONLY_CHECKS.has(c));
  const failed = [
    ...carried,
    ...evaluateTake({
      raw: { silent: master.silent, clippedSamples: 0 },
      master,
      transcription,
      loop,
      target,
      ceiling,
    }),
  ];
  const open = failed.length > 0;
  return {
    ...entry,
    loudnessTargetLufs: target,
    truePeakCeilingDbtp: ceiling,
    measurements: manifestMeasurements(master, loop),
    transcription: speech ? manifestTranscription(transcription) : null,
    failedChecks: failed.join('; '),
    open,
    openReason: open ? `recheck of the master failed: ${failed.join('; ')}` : null,
  };
}

// ---------------------------------------------------------------------------
// Lock: one run per output folder

/**
 * Takes the lock of an output folder: creates `<out>/.lock` (which fails if
 * it exists) with `owner.json` (pid and start time) inside. There is no
 * takeover and no stale detection: a lock left by a crashed run is removed by
 * hand.
 * @param {string} outDir
 */
export async function acquireLock(outDir) {
  const lockDir = path.join(outDir, '.lock');
  try {
    await mkdir(lockDir);
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'EEXIST') {
      let owner = 'owner unknown';
      try {
        const o = JSON.parse(await readFile(path.join(lockDir, 'owner.json'), 'utf8'));
        owner = `pid ${String(o.pid)}, started ${String(o.startedAt)}`;
      } catch {
        // owner file missing or unreadable: report the lock without it
      }
      throw new UsageError(
        `another run holds the lock on this output folder (${owner}); if no run is active, delete the folder ${lockDir}`,
      );
    }
    throw e;
  }
  await writeFile(
    path.join(lockDir, 'owner.json'),
    `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`,
  );
  return lockDir;
}

// ---------------------------------------------------------------------------
// CLI

/** @param {{ status: string, changed: string[], reason?: string | null }} p */
function changedNote(p) {
  if (p.status === 'stale') return ` (changed: ${p.changed.join(', ')})`;
  return p.reason ? ` (${p.reason})` : '';
}

/** @param {Array<{ file: CueFile }>} list */
function heldHint(list) {
  return `${list.length} selected file(s) stale, unknown or exhausted, not regenerated: ${list.map((p) => p.file.id).join(', ')}; to regenerate one (it spends credits), rerun with --force --id <id>`;
}

function usage() {
  return 'usage: node tools/sound/generate.mjs --cues <cue-list.json> --out <folder> [--kind <kind> ...] [--id <id> ...] [--dry-run] [--force --id <id> ... | --recheck]';
}

/**
 * Parses and checks the command line. --force needs at least one --id.
 * @param {string[]} argv
 */
export function parseCliArgs(argv) {
  let args;
  try {
    args = parseArgs({
      args: argv,
      options: {
        cues: { type: 'string' },
        out: { type: 'string' },
        kind: { type: 'string', multiple: true, default: [] },
        id: { type: 'string', multiple: true, default: [] },
        'dry-run': { type: 'boolean', default: false },
        force: { type: 'boolean', default: false },
        recheck: { type: 'boolean', default: false },
        help: { type: 'boolean', default: false },
      },
      strict: true,
    }).values;
  } catch (e) {
    throw new UsageError(`${e instanceof Error ? e.message : String(e)}\n${usage()}`);
  }
  if (args.help) return args;
  if (!args.cues || !args.out) throw new UsageError(usage());
  if (args.force && args.recheck) throw new UsageError('--force and --recheck exclude each other');
  if (args.force && args.id.length === 0) {
    throw new UsageError(
      '--force needs at least one --id: name the files to regenerate (every take spends credits)',
    );
  }
  return args;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    say(usage());
    return;
  }
  const dryRun = args['dry-run'];
  const cuesPath = path.resolve(String(args.cues));
  const outDir = path.resolve(String(args.out));
  const settings = JSON.parse(await readFile(SETTINGS_PATH, 'utf8'));
  if (settings.service !== 'elevenlabs')
    throw new UsageError(`unsupported service: ${settings.service}`);
  if (settings.master?.format !== 'flac')
    throw new UsageError(`unsupported master format: ${settings.master?.format}`);
  if (!WAV_RATES.has(settings.master?.sampleRate)) {
    throw new UsageError(
      `master sample rate ${settings.master?.sampleRate} is not one the API delivers as WAV`,
    );
  }
  const maxTakes = settings.takes?.maxPerFile;
  if (!Number.isInteger(maxTakes) || maxTakes < 1) {
    throw new UsageError('settings.takes.maxPerFile must be a positive integer');
  }
  const outputFormat = outputFormatOf(settings);

  const cueList = JSON.parse(await readFile(cuesPath, 'utf8'));
  const allFiles = checkVoices(expandCues(cueList), settings);
  const selected = selectFiles(allFiles, { kinds: args.kind, ids: args.id });

  // A real run needs the key and the folder's lock before it reads the
  // manifest; a dry run needs neither and writes nothing.
  let key = '';
  let lockDir = null;
  const workDir = path.join(outDir, '.work');
  /** @param {NodeJS.Signals} signal */
  const onSignal = (signal) => {
    rmSync(workDir, { recursive: true, force: true });
    if (lockDir) rmSync(lockDir, { recursive: true, force: true });
    warn(`interrupted by ${signal}: work files and lock removed`);
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  if (!dryRun) {
    const keyEnv = settings.keyEnv;
    if (typeof keyEnv !== 'string' || !/^[A-Z_][A-Z0-9_]*$/.test(keyEnv))
      throw new UsageError('settings.keyEnv is not a valid variable name');
    key = (process.env[keyEnv] ?? '').trim();
    if (key === '') {
      throw new UsageError(
        `missing API key: the environment variable ${keyEnv} is not set (for example: node --env-file=<path to .env> tools/sound/generate.mjs …)`,
      );
    }
    await mkdir(outDir, { recursive: true });
    lockDir = await acquireLock(outDir);
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
  }
  try {
    await runLocked();
  } finally {
    if (lockDir) {
      await rm(workDir, { recursive: true, force: true });
      await rm(lockDir, { recursive: true, force: true });
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
    }
  }

  async function runLocked() {
    const manifestPath = path.join(outDir, 'manifest.json');
    const listenPath = path.join(outDir, 'listen.html');
    const entries = await loadManifest(manifestPath);
    const startStatuses = await statusesOf(selected, entries, settings, outDir);
    const plan = selected.map((f) => {
      const st = startStatuses.get(f.id) ?? { status: 'missing', changed: [], reason: null };
      return {
        file: f,
        status: st.status,
        changed: st.changed,
        reason: st.reason,
        generate: shouldGenerate(st.status, args.force),
      };
    });
    const todo = plan.filter((p) => p.generate);
    /** @param {string} status */
    const held = (status) => plan.filter((p) => !p.generate && p.status === status);
    const heldAll = () => [...held('stale'), ...held('unknown'), ...held('exhausted')];
    const heldCounts = () =>
      `${held('stale').length} stale, ${held('unknown').length} unknown, ${held('exhausted').length} exhausted`;

    if (dryRun && args.recheck) {
      for (const p of plan) {
        const label =
          p.status === 'current'
            ? 'recheck'
            : p.status === 'missing'
              ? 'no master, skip'
              : `${p.status}, skip`;
        say(`${label}  ${p.file.id.padEnd(24)} ${p.file.kind}${changedNote(p)}`);
      }
      say(
        `dry run: ${plan.length} files selected, ${plan.filter((p) => p.status === 'current').length} to recheck, ${heldCounts()}; no request sent`,
      );
      return;
    }

    if (dryRun) {
      for (const p of plan) {
        const label = p.generate
          ? p.status === 'missing'
            ? 'generate'
            : 'regenerate'
          : p.status === 'current'
            ? 'skip'
            : p.status;
        say(
          `${label.padEnd(10)}  ${p.file.id.padEnd(24)} ${p.file.kind.padEnd(9)} ${p.file.voice === null ? '' : `[voice ${p.file.voice}] `}${p.file.words}${changedNote(p)}`,
        );
      }
      say(
        `dry run: ${plan.length} files selected, ${todo.length} to generate, ${held('current').length} current, ${heldCounts()}; no request sent`,
      );
      return;
    }

    const writeManifest = () => writeIfChanged(manifestPath, renderManifest(cuesPath, entries));
    const writeSheet = async () =>
      writeIfChanged(
        listenPath,
        renderListeningSheet(
          allFiles,
          entries,
          await statusesOf(allFiles, entries, settings, outDir),
        ),
      );
    const finish = (/** @type {number} */ openCount) => {
      if (heldAll().length > 0) {
        warn(heldHint(heldAll()));
        process.exitCode = EXIT_STALE;
      } else if (openCount > 0) {
        // This run left at least one file open (e.g. the take limit was reached).
        process.exitCode = EXIT_OPEN;
      }
    };
    let openCount = 0;

    if (args.recheck) {
      let rechecked = 0;
      for (const p of plan) {
        const entry = entries.get(p.file.id);
        if (p.status !== 'current' || !entry) {
          say(
            p.status === 'missing'
              ? `skip ${p.file.id}: no master to recheck (recheck never generates)`
              : `skip ${p.file.id}: ${p.status}${changedNote(p)}; recheck only checks current files`,
          );
          continue;
        }
        say(`recheck ${p.file.id} (${p.file.kind})`);
        const updated = await recheckFile({ key, file: p.file, entry, settings, outDir });
        rechecked++;
        if (updated.open) openCount++;
        say(
          `  ${p.file.id}: ${updated.open ? `open (${updated.failedChecks})` : 'all checks passed'}`,
        );
        entries.set(p.file.id, updated);
        await writeManifest();
      }
      await writeSheet();
      say(`done: ${rechecked} rechecked, ${openCount} still open, ${heldCounts()}`);
      finish(openCount);
      return;
    }

    await rm(workDir, { recursive: true, force: true });
    await mkdir(workDir, { recursive: true });
    let written = 0;
    try {
      for (const p of plan) {
        const id = p.file.id;
        if (!p.generate) {
          say(
            p.status === 'current'
              ? `skip ${id}: master and manifest entry exist`
              : `${p.status} ${id}${changedNote(p)}: not regenerated (use --force --id ${id})`,
          );
          continue;
        }
        say(`generate ${id} (${p.file.kind})`);
        const hadMaster = p.status !== 'missing' && p.status !== 'exhausted';
        const result = await generateFile({ key, file: p.file, settings, workDir, outputFormat });
        const previous = entries.get(id);
        const now = new Date();
        const passed = result.entry !== null && result.entry.open === false;
        if (!result.entry || !result.masterFile || !replacesMaster({ hadMaster, passed })) {
          openCount++;
          const why = result.entry
            ? `no take passed every check (best take: ${String(result.entry.failedChecks)})`
            : 'no usable take';
          if (!hadMaster) {
            entries.set(id, exhaustedEntry(p.file, result.takesUsed, maxTakes, now));
          } else if (previous) {
            // The previous master stays, but it is no longer closed: the
            // regeneration that was asked for did not happen.
            entries.set(id, forcedRegenerationFailed(previous, now, why));
          } else {
            say(`  ${id}: ${why}; the existing file without a manifest entry is left as it is`);
          }
          say(`  ${id}: ${why}; ${hadMaster ? 'the previous master is kept' : 'no master'}`);
          await writeManifest();
          continue;
        }
        // Replace in this order: hash, rename the take (already a temporary
        // name inside <out>/.work) over the master, then write the manifest.
        // An interruption between the last two steps leaves a master whose
        // hash differs from its entry, which the next run reports as unknown.
        result.entry.sha256 = await sha256Of(result.masterFile);
        await rename(result.masterFile, path.join(outDir, `${id}.flac`));
        written++;
        if (result.entry.open) openCount++;
        entries.set(id, result.entry);
        // Write after every file so an interrupted run keeps what it paid for.
        await writeManifest();
      }
    } finally {
      await rm(workDir, { recursive: true, force: true });
      await writeSheet();
    }
    const openInManifest = plan.filter((p) => entries.get(p.file.id)?.open === true).length;
    say(
      `done: ${todo.length} attempted, ${written} master(s) written, ${plan.length - todo.length} skipped (${heldCounts()}), ${openCount} open from this run, ${openInManifest} of the selected files open in the manifest; listening sheet: ${repoRelative(listenPath)}`,
    );
    finish(openCount);
  }
}

if (import.meta.main) {
  main().catch((e) => {
    if (e instanceof UsageError || e instanceof ApiError) warn(`error: ${e.message}`);
    else warn(`error: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  });
}
