import Phaser from 'phaser';
import {
  JumpComparisonScene,
  SHOT,
  type JumpVariant,
  type PreviewStatus,
} from './JumpComparisonScene';

const stage = document.getElementById('jump-stage');
const status = document.getElementById('jump-status');
const a = document.getElementById('jump-a');
const b = document.getElementById('jump-b');
const replay = document.getElementById('jump-replay');
if (
  !stage ||
  !status ||
  !(a instanceof HTMLButtonElement) ||
  !(b instanceof HTMLButtonElement) ||
  !(replay instanceof HTMLButtonElement)
) {
  throw new Error('Missing jump preview controls');
}

const buttons = { a, b };
let selected: JumpVariant | undefined;
const describe: Record<JumpVariant, string> = { a: 'A', b: 'B' };
const messages: Record<PreviewStatus, string> = {
  ready: 'Wybierz wariant',
  playing: 'Trwa skok',
  finished: 'Skok zakończony',
  error: 'Nie udało się wczytać podglądu',
};
const comparison = new JumpComparisonScene((state) => {
  const label =
    selected && (state === 'playing' || state === 'finished') ? `${describe[selected]} · ` : '';
  status.textContent = label + messages[state];
  for (const [variant, button] of Object.entries(buttons)) {
    button.disabled = state === 'error';
    button.setAttribute('aria-pressed', String(variant === selected));
  }
  replay.disabled = selected === undefined || state === 'error';
});

a.addEventListener('click', () => {
  selected = 'a';
  comparison.play(selected);
});
b.addEventListener('click', () => {
  selected = 'b';
  comparison.play(selected);
});
replay.addEventListener('click', () => {
  if (selected) {
    comparison.play(selected);
  }
});

const game = new Phaser.Game({
  type: Phaser.AUTO,
  banner: false,
  backgroundColor: '#d7bc94',
  audio: { noAudio: true },
  render: {
    antialias: true,
    // The game also samples one texture per draw call to avoid torn rotated parts on WebGL.
    maxTextures: 1,
  },
  scale: {
    parent: stage,
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: SHOT.width,
    height: SHOT.height,
    expandParent: false,
  },
  scene: comparison,
});

window.addEventListener('pagehide', (event) => {
  if (!event.persisted) {
    game.destroy(true);
  }
});
