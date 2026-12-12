import Phaser from 'phaser';
import { createGameConfig } from './game/config';
import { attachResponsiveLayout, measureLayout } from './game/responsive';
import { beginPlay, PLAY_BEGUN } from './pwa/handover';
import { startWithLatestBuild } from './pwa/register';
import { gameSound, listenToSoundEvents } from './sound/sound';
import { installTestHook } from './test-hook';

const splash = document.getElementById('game-loading');
startWithLatestBuild(
  () => {
    if (splash) {
      splash.hidden = true;
    }
    const container = document.getElementById('game');
    if (!container) {
      throw new Error('Missing #game container in index.html');
    }

    const layout = measureLayout(container);
    const game = new Phaser.Game(createGameConfig(container, layout));
    const detachLayout = attachResponsiveLayout(game, container, layout);
    game.events.once(Phaser.Core.Events.DESTROY, detachLayout);
    // A story that starts by itself is play too: no automatic reload any more.
    game.events.once(PLAY_BEGUN, beginPlay);
    gameSound.init();
    // Inert unless the URL asks for it (only the e2e smoke tests do).
    installTestHook(game, listenToSoundEvents);
  },
  () => {
    if (splash) {
      splash.hidden = false;
    }
  },
);
