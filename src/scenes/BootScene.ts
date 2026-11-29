import Phaser from 'phaser';
import { SceneKey } from './keys';

/** First scene. Will load shared assets later; for now it starts the room. */
export class BootScene extends Phaser.Scene {
  constructor() {
    super(SceneKey.Boot);
  }

  create(): void {
    this.scene.start(SceneKey.Room);
  }
}
