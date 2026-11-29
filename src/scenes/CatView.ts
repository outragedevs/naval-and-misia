import Phaser from 'phaser';
import type { CatName } from '../game/art';
import type { Point } from '../game/play';
import { rigAnchor, SHADOW_ALPHA, SHADOW_COLOR, shadowOffset } from '../game/play';
import { childOrder, isPartShown, type PoseState, type Rig } from '../game/rig';

/** Texture key of a loaded cat part; also its frame name in the cat's atlas. */
export function partTextureKey(cat: CatName, partId: string): string {
  return `cat:${cat}:${partId}`;
}

/** Texture key of the runtime atlas holding all parts of one cat. */
export function catAtlasKey(cat: CatName): string {
  return `cat:${cat}:atlas`;
}

/**
 * Displays one cat as a cut-out puppet: one container per rig part, nested
 * like the rig, so Phaser composes the same transforms as `rig.ts` computes.
 * The outer container sits on the cat's anchor (its feet on the ground line);
 * flipping its x scale mirrors the cat for facing left.
 */
export class CatView {
  private readonly root: Phaser.GameObjects.Container;
  private readonly shadow: Phaser.GameObjects.Ellipse;
  private readonly groups = new Map<string | null, Phaser.GameObjects.Container>();
  private readonly images = new Map<string, Phaser.GameObjects.Image>();
  private readonly shadowCenter: readonly [number, number];
  private facing: 1 | -1 = 1;
  private squashX = 1;
  private squashY = 1;
  private stacking = '';

  constructor(
    scene: Phaser.Scene,
    private readonly name: CatName,
    private readonly rig: Rig,
  ) {
    const offset = shadowOffset(name, rig);
    this.shadowCenter = offset.center;
    this.shadow = scene.add.ellipse(
      0,
      0,
      offset.size[0],
      offset.size[1],
      SHADOW_COLOR,
      SHADOW_ALPHA,
    );

    this.root = scene.add.container(0, 0);
    const [anchorX, ground] = rigAnchor(name, rig);
    const rigRoot = new Phaser.GameObjects.Container(scene, -anchorX, -ground);
    this.root.add(rigRoot);
    this.groups.set(null, rigRoot);

    // rig.json lists parents before their children.
    for (const part of rig.parts) {
      const parent = this.groups.get(part.parent);
      if (!parent) {
        throw new Error(`${name}: part ${part.id} comes before its parent`);
      }
      const group = new Phaser.GameObjects.Container(scene, part.pivot[0], part.pivot[1]);
      const image = new Phaser.GameObjects.Image(
        scene,
        0,
        0,
        catAtlasKey(name),
        partTextureKey(name, part.id),
      );
      image.setOrigin(part.origin[0], part.origin[1]);
      image.setScale(1 / rig.pixelRatio);
      group.add(image);
      parent.add(group);
      this.groups.set(part.id, group);
      this.images.set(part.id, image);
    }
  }

  /** Moves the cat's anchor and sets its display depth (shadow just below). */
  place({ x, y }: Point, depth: number): void {
    this.root.setPosition(x, y);
    this.root.setDepth(depth);
    this.shadow.setPosition(x + this.shadowCenter[0], y + this.shadowCenter[1]);
    this.shadow.setDepth(depth - 0.25);
  }

  /** 1 faces right (as drawn), -1 faces left. */
  setFacing(facing: 1 | -1): void {
    this.facing = facing;
    this.updateScale();
  }

  getFacing(): 1 | -1 {
    return this.facing;
  }

  /** Squash and stretch around the feet, e.g. for a happy hop. */
  setSquash(x: number, y: number): void {
    this.squashX = x;
    this.squashY = y;
    this.updateScale();
  }

  private updateScale(): void {
    this.root.setScale(this.facing * this.squashX, this.squashY);
  }

  /** Shows a resolved pose. */
  show(pose: PoseState): void {
    for (const part of this.rig.parts) {
      const state = pose.parts[part.id];
      const group = this.groups.get(part.id);
      if (!state || !group) {
        throw new Error(`${this.name}: pose lacks part ${part.id}`);
      }
      group.setPosition(state.x, state.y);
      group.setAngle(state.angle);
      group.setScale(state.scaleX, state.scaleY);
      group.setVisible(isPartShown(this.rig, pose, part.id));
    }
    this.restack(pose);
  }

  /** Reorders sibling groups when the pose's `front` parts change. */
  private restack(pose: PoseState): void {
    const key = pose.front.join(',');
    if (key === this.stacking) {
      return;
    }
    this.stacking = key;
    for (const [id, group] of this.groups) {
      const image = id === null ? undefined : this.images.get(id);
      // Own texture first, then the child parts in drawing order.
      if (image) {
        group.bringToTop(image);
      }
      for (const childId of childOrder(this.rig, pose, id)) {
        const child = this.groups.get(childId);
        if (child) {
          group.bringToTop(child);
        }
      }
    }
  }
}
