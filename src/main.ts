import Phaser from 'phaser';
import { createGameConfig } from './game/config';
import { attachResponsiveLayout, measureLayout } from './game/responsive';
import { gameSound } from './sound/sound';

const container = document.getElementById('game');
if (!container) {
  throw new Error('Missing #game container in index.html');
}

const layout = measureLayout(container);
const game = new Phaser.Game(createGameConfig(container, layout));
const detachLayout = attachResponsiveLayout(game, container, layout);
game.events.once(Phaser.Core.Events.DESTROY, detachLayout);
gameSound.init();
