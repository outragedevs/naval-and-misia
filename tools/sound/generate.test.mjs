import { describe, expect, it } from 'vitest';
import {
  exhaustedEntry,
  expandCues,
  fileStatus,
  forcedRegenerationFailed,
  generationInputs,
  parseCliArgs,
  renderListeningSheet,
  replacesMaster,
  requestOptions,
  shouldGenerate,
  sortByScene,
} from './generate.mjs';

const settings = {
  narrator: { voiceId: 'narrator-id', model: 'speech-model', languageCode: 'pl' },
  helenka: { voiceId: 'helenka-id', model: 'speech-model', languageCode: 'pl' },
  effects: { model: 'effect-model' },
  master: { format: 'flac', sampleRate: 48000 },
};

const cueList = {
  cues: [
    { id: 'n-late', kind: 'speech', scene: 3, text: 'Dobranoc.' },
    { id: 'cat-meow', kind: 'cat', scene: 1, variants: 2, description: 'A soft meow.' },
    { id: 'n-early', kind: 'speech', scene: 1, text: 'Dzień dobry.', speak: 'Dźeń dobry.' },
    { id: 'amb-room', kind: 'ambience', description: 'A quiet room.', loop: true },
    {
      id: 'hum-hello',
      kind: 'human',
      scene: 0,
      description: 'A kind mumble.',
      voice: 'helenka',
      performance: 'hmm-hm',
    },
  ],
};

/**
 * A manifest entry as the script writes it for the given file.
 * @param {import('./generate.mjs').CueFile} f
 */
function entryFor(f) {
  const inputs = generationInputs(f, settings);
  /** @type {Record<string, unknown>} */
  const entry = { id: f.id, cue: f.cueId, variant: f.variant, kind: f.kind, loop: f.loop };
  if (f.speech) {
    entry.text = f.words;
    entry.speak = f.speak;
  } else {
    entry.description = f.words;
    if (f.voice !== null) entry.performance = f.performance;
  }
  /** @type {Record<string, unknown>} */
  const request = {
    endpoint: inputs.endpoint,
    modelId: inputs.modelId,
    outputFormat: inputs.outputFormat,
  };
  if (f.voice !== null) request.voice = f.voice;
  if (inputs.voiceId !== null) request.voiceId = inputs.voiceId;
  if (inputs.languageCode !== null) request.languageCode = inputs.languageCode;
  if (!f.speech && f.voice === null) request.loop = f.loop;
  return { ...entry, request, take: 1, takesUsed: 1, measurements: {}, open: false };
}

/** @param {string} id */
function fileById(id) {
  const f = expandCues(cueList).find((x) => x.id === id);
  if (!f) throw new Error(`no file ${id}`);
  return f;
}

describe('expandCues', () => {
  it('keeps the scene on every file, variants included', () => {
    const files = expandCues(cueList);
    expect(files.map((f) => [f.id, f.scene])).toEqual([
      ['n-late', 3],
      ['cat-meow-1', 1],
      ['cat-meow-2', 1],
      ['n-early', 1],
      ['amb-room', null],
      ['hum-hello', 0],
    ]);
  });

  it('rejects a scene that is not a number', () => {
    expect(() =>
      expandCues({ cues: [{ id: 'x', kind: 'cat', scene: 'one', description: 'd' }] }),
    ).toThrow(/scene must be a number/);
  });
});

describe('sortByScene', () => {
  it('orders by scene, keeps cue-list order within a scene, puts no scene last', () => {
    expect(sortByScene(expandCues(cueList)).map((f) => f.id)).toEqual([
      'hum-hello',
      'cat-meow-1',
      'cat-meow-2',
      'n-early',
      'n-late',
      'amb-room',
    ]);
  });
});

describe('fileStatus', () => {
  it('is current when the entry records the same inputs', () => {
    for (const f of expandCues(cueList)) {
      expect(fileStatus({ file: f, settings, entry: entryFor(f), hasMaster: true })).toEqual({
        status: 'current',
        changed: [],
        reason: null,
      });
    }
  });

  it('treats a missing speak field in an older entry as no respelling', () => {
    const f = fileById('n-late');
    const { speak: _speak, ...older } = entryFor(f);
    expect(fileStatus({ file: f, settings, entry: older, hasMaster: true }).status).toBe('current');
  });

  it('is missing without a master and unknown without an entry', () => {
    const f = fileById('n-late');
    expect(fileStatus({ file: f, settings, entry: entryFor(f), hasMaster: false }).status).toBe(
      'missing',
    );
    expect(fileStatus({ file: f, settings, entry: undefined, hasMaster: true }).status).toBe(
      'unknown',
    );
  });

  it.each([
    ['text', 'n-early', { text: 'Inny tekst.' }],
    ['speak', 'n-early', { speak: null }],
    ['text', 'cat-meow-2', { description: 'A loud meow.' }],
    ['loop', 'amb-room', { loop: false }],
    ['kind', 'cat-meow-1', { kind: 'object' }],
    ['performance', 'hum-hello', { performance: 'mm' }],
  ])('is stale when %s differs (%s)', (field, id, override) => {
    const f = fileById(id);
    const result = fileStatus({
      file: f,
      settings,
      entry: { ...entryFor(f), ...override },
      hasMaster: true,
    });
    expect(result.status).toBe('stale');
    expect(result.changed).toContain(field);
  });

  it.each([
    ['voiceId', 'n-early', { voiceId: 'other' }],
    ['modelId', 'cat-meow-1', { modelId: 'old-effect-model' }],
    ['languageCode', 'hum-hello', { languageCode: 'en' }],
    ['voice', 'hum-hello', { voice: 'narrator' }],
    ['endpoint', 'hum-hello', { endpoint: 'POST /v1/sound-generation' }],
    ['outputFormat', 'cat-meow-1', { outputFormat: 'wav_44100' }],
  ])('is stale when the request %s differs (%s)', (field, id, override) => {
    const f = fileById(id);
    const entry = entryFor(f);
    const result = fileStatus({
      file: f,
      settings,
      entry: { ...entry, request: { ...entry.request, ...override } },
      hasMaster: true,
    });
    expect(result.status).toBe('stale');
    expect(result.changed).toEqual([field]);
  });
});

describe('fileStatus with a recorded hash', () => {
  const f = fileById('cat-meow-1');

  it('is current when the master hash matches the recorded one', () => {
    const entry = { ...entryFor(f), sha256: 'aa' };
    expect(fileStatus({ file: f, settings, entry, hasMaster: true, sha256: 'aa' }).status).toBe(
      'current',
    );
  });

  it('is unknown when the master hash differs from the recorded one', () => {
    const entry = { ...entryFor(f), sha256: 'aa' };
    expect(fileStatus({ file: f, settings, entry, hasMaster: true, sha256: 'bb' })).toEqual({
      status: 'unknown',
      changed: [],
      reason: 'file does not match its manifest entry',
    });
  });

  it('does not hash-check an entry without a recorded hash', () => {
    expect(
      fileStatus({ file: f, settings, entry: entryFor(f), hasMaster: true, sha256: null }).status,
    ).toBe('current');
  });
});

describe('exhausted files', () => {
  const f = fileById('cat-meow-2');
  const entry = exhaustedEntry(f, 3, 3, new Date('2026-01-02T03:04:05Z'));

  it('records no file, open, with the reason', () => {
    expect(entry).toMatchObject({
      id: 'cat-meow-2',
      file: null,
      sha256: null,
      open: true,
      openReason: 'all 3 takes unusable on 2026-01-02T03:04:05.000Z',
    });
  });

  it('is reported as exhausted and not regenerated without --force', () => {
    const st = fileStatus({ file: f, settings, entry, hasMaster: false });
    expect(st.status).toBe('exhausted');
    expect(shouldGenerate(st.status, false)).toBe(false);
    expect(shouldGenerate(st.status, true)).toBe(true);
  });

  it('is unknown if a master appears next to an exhausted entry', () => {
    expect(fileStatus({ file: f, settings, entry, hasMaster: true }).status).toBe('unknown');
  });
});

describe('shouldGenerate', () => {
  it('generates only missing files without --force', () => {
    expect(
      /** @type {const} */ (['missing', 'current', 'stale', 'unknown', 'exhausted']).map((st) =>
        shouldGenerate(st, false),
      ),
    ).toEqual([true, false, false, false, false]);
  });
});

describe('replacesMaster', () => {
  it('under --force, a passing take replaces the existing master', () => {
    expect(replacesMaster({ hadMaster: true, passed: true })).toBe(true);
  });

  it('under --force, a failing take keeps the existing master', () => {
    expect(replacesMaster({ hadMaster: true, passed: false })).toBe(false);
  });

  it('a file without a master keeps its best take even when it failed', () => {
    expect(replacesMaster({ hadMaster: false, passed: false })).toBe(true);
  });
});

describe('parseCliArgs', () => {
  const base = ['--cues', 'c.json', '--out', 'out'];

  it('rejects --force without --id', () => {
    expect(() => parseCliArgs([...base, '--force'])).toThrow(/--force needs at least one --id/);
  });

  it('accepts --force with --id', () => {
    expect(parseCliArgs([...base, '--force', '--id', 'obj-door']).id).toEqual(['obj-door']);
  });

  it('rejects --force with --recheck', () => {
    expect(() => parseCliArgs([...base, '--force', '--id', 'x', '--recheck'])).toThrow(
      /exclude each other/,
    );
  });
});

describe('renderListeningSheet', () => {
  const files = expandCues(cueList);
  const entries = new Map(files.map((f) => [f.id, entryFor(f)]));
  /** @type {Map<string, { status: string, changed: string[], reason?: string | null }>} */
  const statuses = new Map(files.map((f) => [f.id, { status: 'current', changed: [] }]));

  it('lists files in scene order with audio paths relative to the sheet', () => {
    const html = renderListeningSheet(files, entries, statuses);
    const ids = [...html.matchAll(/src="([^"]+)\.flac"/g)].map((m) => m[1]);
    expect(ids).toEqual(['hum-hello', 'cat-meow-1', 'cat-meow-2', 'n-early', 'n-late', 'amb-room']);
  });

  it('shows a stale badge, the recorded text and the current text', () => {
    const f = fileById('n-late');
    const stale = new Map(statuses).set(f.id, { status: 'stale', changed: ['text'] });
    const old = new Map(entries).set(f.id, { ...entryFor(f), text: 'Stary tekst.' });
    const html = renderListeningSheet(files, old, stale);
    expect(html).toContain('<strong class="flag">stale</strong>');
    expect(html).toContain('<div class="text">Stary tekst.</div>');
    expect(html).toContain('Cue list now (text changed): Dobranoc.');
  });

  it('shows an exhausted file without a player and an unknown file with its reason', () => {
    const ex = fileById('n-late');
    const un = fileById('cat-meow-1');
    const st = new Map(statuses)
      .set(ex.id, { status: 'exhausted', changed: [], reason: 'all 3 takes unusable' })
      .set(un.id, {
        status: 'unknown',
        changed: [],
        reason: 'file does not match its manifest entry',
      });
    const html = renderListeningSheet(files, entries, st);
    expect(html).not.toContain('src="n-late.flac"');
    expect(html).toContain('<strong class="flag">exhausted</strong>');
    expect(html).toContain('src="cat-meow-1.flac"');
    expect(html).toContain(
      '<strong class="flag">unknown</strong> <span class="reason">file does not match its manifest entry</span>',
    );
  });

  it('gives only loop files a repeat toggle', () => {
    const html = renderListeningSheet(files, entries, statuses);
    expect(html.match(/<label class="repeat">/g)).toHaveLength(1);
  });
});

describe('forcedRegenerationFailed', () => {
  it('keeps the entry but marks it open with the date', () => {
    const before = { id: 'x', take: 2, open: false, openReason: null };
    const after = forcedRegenerationFailed(
      before,
      new Date('2026-01-02T03:04:05Z'),
      'no usable take',
    );
    expect(after).toEqual({
      id: 'x',
      take: 2,
      open: true,
      openReason:
        'forced regeneration failed on 2026-01-02T03:04:05.000Z: no usable take; the previous master is kept',
    });
  });
});

describe('requestOptions', () => {
  it('refuses redirects for JSON and form requests', () => {
    expect(requestOptions('k', { json: { a: 1 } }).redirect).toBe('error');
    expect(requestOptions('k', { form: new FormData() }).redirect).toBe('error');
  });
});
