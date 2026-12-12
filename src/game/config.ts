import Phaser from 'phaser';
import { BootScene } from '../scenes/BootScene';
import { GardenScene } from '../scenes/GardenScene';
import { KitchenScene } from '../scenes/KitchenScene';
import { OrchardScene } from '../scenes/OrchardScene';
import { RoomScene } from '../scenes/RoomScene';
import { KITCHEN_ENABLED } from './kitchen';
import type { Layout } from './layout';

/**
 * Touch pointers Phaser tracks at once. With Phaser's default of one, a palm or
 * thumb resting on the screen holds the only pointer and every later tap is
 * dropped; with several, each new finger gets a pointer of its own, and the
 * room scene plays every touch-down as a tap of its own.
 *
 * Ten is both Phaser's maximum (InputManager.addPointer caps the total at 10)
 * and the usual number of touches a device reports, so a whole resting hand
 * still leaves pointers for the other hand's taps.
 */
export const TOUCH_POINTERS = 10;

/**
 * GPU textures one WebGL draw call may sample. Phaser 4's multi-texture
 * shader picks a texture by comparing an interpolated vertex value for exact
 * equality (`outTexDatum == float(INDEX)`, shaders/GetTexture.glsl). On a
 * rotated quad that value can come out a hair off its index on some renderers
 * (seen with headless Chromium's software WebGL), and those pixels draw
 * nothing: a rotated cat part whose atlas is not the batch's first texture
 * shows torn, as Naval's tail did mid-flick while the held glasses (another
 * atlas) were drawn just before him. With one texture per draw call the shader
 * samples without that comparison; the room uses a handful of atlases, so
 * the extra draw calls cost nothing noticeable.
 */
export const MAX_TEXTURES = 1;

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
    input: {
      activePointers: TOUCH_POINTERS,
      // preventDefault on touches over the canvas: no emulated mouse events,
      // no click delay, no scrolling, zooming or callout started from the game.
      touch: { capture: true },
    },
    scale: {
      parent,
      mode: Phaser.Scale.FIT,
      autoCenter: Phaser.Scale.CENTER_BOTH,
      width: layout.canvas.width,
      height: layout.canvas.height,
      // index.html sizes the container; Phaser must not touch body styles.
      expandParent: false,
    },
    // Sound is played by src/sound/engine.ts, which owns the only audio context.
    audio: { noAudio: true },
    render: {
      antialias: true,
      powerPreference: 'low-power',
      maxTextures: MAX_TEXTURES,
    },
    scene: KITCHEN_ENABLED
      ? [BootScene, RoomScene, KitchenScene, GardenScene, OrchardScene]
      : [BootScene, RoomScene],
  };
}
