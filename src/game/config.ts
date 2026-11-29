import Phaser from 'phaser';
import { BootScene } from '../scenes/BootScene';
import { RoomScene } from '../scenes/RoomScene';
import type { Layout } from './layout';

/** Colour behind the canvas; matches the page background in index.html. */
export const BACKGROUND_COLOR = '#1b1c1e';

/**
 * Builds the Phaser game config.
 *
 * The game size is the canvas backing store in device pixels (see
 * `Layout.canvas`). FIT mode only stretches it via CSS to fill the container,
 * whose aspect ratio it already matches. Scenes work in design units by
 * zooming their camera by `Layout.renderScale`.
 */
export function createGameConfig(
  parent: HTMLElement,
  layout: Layout,
): Phaser.Types.Core.GameConfig {
  return {
    type: Phaser.AUTO,
    backgroundColor: BACKGROUND_COLOR,
    banner: false,
    disableContextMenu: true,
    scale: {
      parent,
      mode: Phaser.Scale.FIT,
      autoCenter: Phaser.Scale.CENTER_BOTH,
      width: layout.canvas.width,
      height: layout.canvas.height,
      // index.html sizes the container; Phaser must not touch body styles.
      expandParent: false,
    },
    render: {
      antialias: true,
      powerPreference: 'low-power',
    },
    scene: [BootScene, RoomScene],
  };
}
