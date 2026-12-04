import Phaser from 'phaser';
import type { CharacterName } from '../game/art';
import type { Point } from '../game/play';
import { drawDepth, SHADOW_ALPHA, SHADOW_COLOR } from '../game/play';
import { childOrder, isPartShown, type PoseState, type Rig, type Vec2 } from '../game/rig';
import type { DrawnPart } from '../game/shape';

/** Texture key of a loaded cat part; also its frame name in the cat's atlas. */
export function partTextureKey(cat: CharacterName, partId: string): string {
  return `cat:${cat}:${partId}`;
}

/** Texture key of the runtime atlas holding all parts of one character. */
export function atlasKey(cat: CharacterName): string {
  return `cat:${cat}:atlas`;
}

/**
 * The view showing each character in a scene. Its actor owns the view
 * privately; the scene finds it here to hit-test taps against what is drawn.
 * A new view replaces the old one when the scene starts again.
 */
const VIEWS = new WeakMap<Phaser.Scene, Map<CharacterName, RigView>>();

/** The view that shows a character in a scene. */
export function viewOf(scene: Phaser.Scene, name: CharacterName): RigView {
  const view = VIEWS.get(scene)?.get(name);
  if (!view) {
    throw new Error(`no view of ${name} in this scene`);
  }
  return view;
}

/** Whether an image and all its containers are visible. */
function isShown(image: Phaser.GameObjects.Image): boolean {
  let parent: Phaser.GameObjects.Container | null = image.parentContainer;
  if (!image.visible) {
    return false;
  }
  for (; parent; parent = parent.parentContainer) {
    if (!parent.visible) {
      return false;
    }
  }
  return true;
}

/** Where a character stands in its rig canvas, and its ground shadow relative to that point. */
export interface Footing {
  /** The point of the rig canvas that stands on the floor (`rigAnchor`). */
  readonly anchor: Vec2;
  /** Shadow centre relative to the anchor, and its size. */
  readonly shadow: { readonly center: Vec2; readonly size: Vec2 };
}

/**
 * Displays one character (a cat or Mrs Helenka) as a cut-out puppet: one
 * container per rig part, nested like the rig, so Phaser composes the same
 * transforms as `rig.ts` computes. The outer container sits on the
 * character's anchor (its feet on the ground line); flipping its x scale
 * mirrors it for facing left.
 */
export class RigView {
  private readonly root: Phaser.GameObjects.Container;
  private readonly shadow: Phaser.GameObjects.Ellipse;
  private readonly groups = new Map<string | null, Phaser.GameObjects.Container>();
  private readonly images = new Map<string, Phaser.GameObjects.Image>();
  private readonly shadowCenter: readonly [number, number];
  private facing: 1 | -1 = 1;
  private squashX = 1;
  private squashY = 1;
  private stacking = '';
  /** Scratch matrices for drawnParts(), reused to avoid garbage per tap. */
  private readonly matrix = new Phaser.GameObjects.Components.TransformMatrix();
  private readonly parentMatrix = new Phaser.GameObjects.Components.TransformMatrix();

  constructor(
    scene: Phaser.Scene,
    private readonly name: CharacterName,
    private readonly rig: Rig,
    footing: Footing,
  ) {
    const views = VIEWS.get(scene) ?? new Map<CharacterName, RigView>();
    views.set(name, this);
    VIEWS.set(scene, views);
    const offset = footing.shadow;
    this.shadowCenter = offset.center;
    this.shadow = scene.add.ellipse(
      0,
      0,
      offset.size[0],
      offset.size[1],
      SHADOW_COLOR,
      SHADOW_ALPHA,
    );

    // Named for inspection in tests and the debugger: `rig:<name>`, parts by id.
    this.root = scene.add.container(0, 0).setName(`rig:${name}`);
    const [anchorX, ground] = footing.anchor;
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
      group.setName(part.id);
      const image = new Phaser.GameObjects.Image(
        scene,
        0,
        0,
        atlasKey(name),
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

  /**
   * Moves the cat's anchor and sets its display depth (shadow just below):
   * the draw depth of src/game/play.ts, which breaks ties between the cats
   * the same way the tap rules do.
   */
  place({ x, y }: Point, depth: number): void {
    this.root.setPosition(x, y);
    this.root.setDepth(drawDepth(this.name, depth));
    this.shadow.setPosition(x + this.shadowCenter[0], y + this.shadowCenter[1]);
    this.shadow.setDepth(depth - 0.25);
  }

  /** Shows or hides the whole character with its shadow. */
  setVisible(visible: boolean): void {
    this.root.setVisible(visible);
    this.shadow.setVisible(visible);
  }

  /** How opaque the whole character is with its shadow (1: fully). */
  setAlpha(alpha: number): void {
    this.root.setAlpha(alpha);
    this.shadow.setAlpha(alpha);
  }

  /** Shows or hides the ground shadow (hidden while the cat is in the air). */
  setShadowVisible(visible: boolean): void {
    this.shadow.setVisible(visible);
  }

  /** Kitchen free play marks the selected cat on its ordinary floor shadow. */
  setFocus(focused: boolean, readyToSwat = false): void {
    if (focused) {
      this.shadow.setStrokeStyle(readyToSwat ? 5 : 3, 0x865635, 0.9);
    } else {
      this.shadow.setStrokeStyle();
    }
  }

  /** 1 faces right (as drawn), -1 faces left. */
  setFacing(facing: 1 | -1): void {
    this.facing = facing;
    this.updateScale();
  }

  getFacing(): 1 | -1 {
    return this.facing;
  }

  /**
   * The visible parts with the matrices the renderer draws them with, read
   * from the images themselves: every container's position, rotation and
   * scale (pose, facing, squash) and the image's own origin and scale. The
   * tap rules hit-test against exactly these (see `paintedAt` in
   * src/game/shape.ts), so what is hit is what is on screen.
   */
  drawnParts(): DrawnPart[] {
    const parts: DrawnPart[] = [];
    for (const [id, image] of this.images) {
      if (!isShown(image)) {
        continue;
      }
      const m = image.getWorldTransformMatrix(this.matrix, this.parentMatrix);
      // Texture pixel (0, 0) is drawn at minus the display origin.
      const ox = -image.displayOriginX;
      const oy = -image.displayOriginY;
      parts.push({
        id,
        toArt: [m.a, m.b, m.c, m.d, m.a * ox + m.c * oy + m.tx, m.b * ox + m.d * oy + m.ty],
      });
    }
    return parts;
  }

  /** The middle of a part's texture as drawn now, in art coordinates. */
  partCenter(id: string): Point {
    const image = this.images.get(id);
    if (!image) {
      throw new Error(`${this.name} has no part ${id}`);
    }
    const m = image.getWorldTransformMatrix(this.matrix, this.parentMatrix);
    const { x, y } = m.transformPoint(
      image.width / 2 - image.displayOriginX,
      image.height / 2 - image.displayOriginY,
    );
    return { x, y };
  }

  /**
   * A rig anchor (rig.json `anchors`, e.g. a cat's `mouth`) as drawn now, in
   * art coordinates: its offset carried through its part's container and all
   * the containers above it, so pose, tweens, facing and squash all count.
   */
  anchorPoint(name: string): Point {
    const anchor = this.rig.anchors?.[name];
    const group = anchor ? this.groups.get(anchor.part) : undefined;
    if (!anchor || !group) {
      throw new Error(`${this.name} has no anchor ${name}`);
    }
    const m = group.getWorldTransformMatrix(this.matrix, this.parentMatrix);
    const { x, y } = m.transformPoint(anchor.offset[0], anchor.offset[1]);
    return { x, y };
  }

  /** The depth the character is drawn at now (see place). */
  drawnDepth(): number {
    return this.root.depth;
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
