import type Phaser from 'phaser';
import { GARDEN_BACKGROUND, GARDEN_EDGES, GARDEN_NIGHT_EDGES } from '../game/garden';
import type { Layout, Rect } from '../game/layout';
import { gardenKey } from './garden-art';
import { fitOutdoorCamera, OutdoorBackdrop } from './OutdoorBackdrop';

export class GardenBackdrop {
  private readonly day: OutdoorBackdrop;
  private night: OutdoorBackdrop | undefined;
  private view: Rect | undefined;

  constructor(private readonly scene: Phaser.Scene) {
    this.day = new OutdoorBackdrop(
      scene,
      GARDEN_BACKGROUND,
      [gardenKey('background'), gardenKey('top'), gardenKey('bottom')],
      GARDEN_EDGES,
      -2,
    );
    this.attachArt();
  }

  attachArt(): void {
    if (this.day.attachArt() && this.view) {
      this.day.fit(this.view);
    }
    if (this.night) {
      if (this.night.attachArt() && this.view) {
        this.night.fit(this.view);
      }
    } else if (this.scene.textures.exists(gardenKey('nightBackground'))) {
      this.night = new OutdoorBackdrop(
        this.scene,
        GARDEN_BACKGROUND,
        [gardenKey('nightBackground'), gardenKey('nightTop'), gardenKey('nightBottom')],
        GARDEN_NIGHT_EDGES,
        -1,
      );
      this.night.root.setAlpha(0).setVisible(false);
      if (this.view) {
        this.night.fit(this.view);
      }
    }
  }

  canSwitch(): boolean {
    return this.night !== undefined;
  }

  setNight(night: boolean, reducedMotion: boolean): void {
    const root = this.night?.root;
    if (root) {
      root.setVisible(true);
      this.day.root.setVisible(true);
      this.scene.tweens.killTweensOf(root);
      this.scene.tweens.add({
        targets: root,
        alpha: night ? 1 : 0,
        duration: reducedMotion ? 140 : 490,
        ease: 'Sine.easeInOut',
        onComplete: () => {
          this.day.root.setVisible(!night);
          root.setVisible(night);
        },
      });
    }
  }

  fit(layout: Layout): void {
    const view = fitOutdoorCamera(this.scene, layout, GARDEN_EDGES.bottom.color);
    this.view = view;
    this.day.fit(view);
    this.night?.fit(view);
  }
}
