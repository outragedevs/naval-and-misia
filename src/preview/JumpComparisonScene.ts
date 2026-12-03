import Phaser from 'phaser';
import blenderImage from '../../art/cats/blender-jump/export/naval-box-jump.png?no-inline';
import blenderAtlas from '../../art/cats/blender-jump/export/naval-box-jump.json?url&no-inline';
import { POSES, RIGS, ROOM_LAYOUT } from '../game/art';
import { MAX_RENDER_SCALE } from '../game/layout';
import { POUNCE_TIME } from '../game/patch';
import { drawDepth, startPosition, walkArea } from '../game/play';
import { frontProps } from '../game/props';
import { asidePosition, roomProps, shownIn } from '../game/room';
import { boxLaunch, boxSeat } from '../game/sun';
import { fitTextureScale, textureLimit } from '../game/texture';
import { partUrl, roomUrl } from '../scenes/assets';
import { buildAtlas } from '../scenes/atlas';
import { CatActor } from '../scenes/CatActor';
import { shareFrameTime } from '../scenes/frame-time';
import { atlasKey, partTextureKey, viewOf } from '../scenes/RigView';

export type JumpVariant = 'a' | 'b';
export type PreviewStatus = 'ready' | 'playing' | 'finished' | 'error';

/** A fixed crop of the sunny room, identical for both variants on every device. */
export const SHOT = { x: 300, y: 295, width: 760, height: 560 };

const KEY = {
  room: 'room',
  sunny: 'sunny',
  blender: 'blender-jump',
  prop: (name: string) => `prop:${name}`,
} as const;

const NAVAL = RIGS.naval;
const START = startPosition('naval', NAVAL);
const LAUNCH = boxLaunch(ROOM_LAYOUT, walkArea(ROOM_LAYOUT, 'naval', NAVAL)).at;
const SEAT = boxSeat(ROOM_LAYOUT, 'naval');
const FRONTS = frontProps(ROOM_LAYOUT);
const PROPS = roomProps(ROOM_LAYOUT).filter(
  ({ name, shows }) => shownIn(shows, 'sunny') && name !== 'glasses-peek',
);

/** Frame indices and the foot pivot of the artist's 24 fps atlas. */
const BLENDER = { takeoff: 5, touchdown: 14, last: 17, frameMs: 1_000 / 24, originY: 284 / 320 };

function frameName(index: number): string {
  return `jump-${String(index).padStart(2, '0')}`;
}

/** A standalone comparison. CatActor owns the approach, arc and depth for both takes. */
export class JumpComparisonScene extends Phaser.Scene {
  private cat: CatActor | undefined;
  private render: Phaser.GameObjects.Image | undefined;
  private frames: Phaser.Tweens.Tween | undefined;
  private nextVariant: JumpVariant | undefined;
  private restartQueued = false;
  private landedA = false;
  private loadFailed = false;
  private rasterScale = MAX_RENDER_SCALE;
  private maxTextureSide = 4096;

  constructor(private readonly report: (status: PreviewStatus) => void) {
    super('jump-comparison');
  }

  play(variant: JumpVariant): void {
    this.nextVariant = variant;
    this.report('playing');
    if (!this.restartQueued) {
      this.restartQueued = true;
      this.scene.restart();
    }
  }

  preload(): void {
    // Textures outlive the scene, so replay can rebuild the starting pose immediately.
    if (this.textures.exists(atlasKey('naval'))) {
      return;
    }
    this.load.once(Phaser.Loader.Events.FILE_LOAD_ERROR, () => {
      this.loadFailed = true;
    });
    const renderer = this.game.renderer;
    this.maxTextureSide = textureLimit(
      renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer ? renderer.getMaxTextureSize() : null,
    );
    const { background, light } = ROOM_LAYOUT;
    this.rasterScale = fitTextureScale(MAX_RENDER_SCALE, this.maxTextureSide, [background, light]);
    const options = { scale: this.rasterScale };
    this.load.svg(KEY.room, roomUrl('bg/room-bg.svg'), options);
    this.load.svg(KEY.sunny, roomUrl('light/light-sunny.svg'), options);
    for (const prop of PROPS) {
      this.load.svg(KEY.prop(prop.name), roomUrl(`props/${prop.name}.svg`), options);
    }
    for (const part of NAVAL.parts) {
      this.load.image(partTextureKey('naval', part.id), partUrl('naval', part.image));
    }
    this.load.atlas(KEY.blender, blenderImage, blenderAtlas);
  }

  create(): void {
    const atlas = this.textures.get(KEY.blender);
    const frameNames = Array.from({ length: BLENDER.last + 1 }, (_, index) => frameName(index));
    if (this.loadFailed || !frameNames.every((name) => atlas.has(name))) {
      this.report('error');
      return;
    }
    if (!this.textures.exists(atlasKey('naval'))) {
      buildAtlas(
        this.textures,
        atlasKey('naval'),
        NAVAL.parts.map(({ id }) => partTextureKey('naval', id)),
        this.maxTextureSide,
      );
    }
    shareFrameTime(this);
    this.cameras.main.setScroll(SHOT.x, SHOT.y);
    this.drawRoom();
    const cat = new CatActor(this, 'naval', NAVAL, POSES.naval, START, ROOM_LAYOUT, FRONTS, false);
    this.cat = cat;
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => cat.destroy());
    cat.face(-1);
    this.render = this.add
      .image(0, 0, KEY.blender, frameName(0))
      .setOrigin(0.5, BLENDER.originY)
      .setVisible(false);
    this.frames = undefined;
    this.landedA = false;
    this.restartQueued = false;
    const variant = this.nextVariant;
    this.nextVariant = undefined;
    if (!variant) {
      this.report('ready');
      return;
    }
    cat.walkTo(LAUNCH, () => {
      this.jump(cat, variant);
      return true;
    });
  }

  private drawRoom(): void {
    const { background, light } = ROOM_LAYOUT;
    const draw = (x: number, y: number, key: string, depth: number): void => {
      this.add
        .image(x, y, key)
        .setOrigin(0, 0)
        .setScale(1 / this.rasterScale)
        .setDepth(depth);
    };
    draw(background.x, background.y, KEY.room, -1);
    for (const { name, x, y, z, order } of PROPS) {
      const [left, top] = name === 'basket' ? asidePosition(ROOM_LAYOUT, name) : [x, y];
      draw(left, top, KEY.prop(name), z + order / 1000);
    }
    draw(light.x, light.y, KEY.sunny, 1000);
  }

  private jump(cat: CatActor, variant: JumpVariant): void {
    if (variant === 'a') {
      cat.jumpTo(SEAT, 'box', () => {
        cat.face(1);
        this.landedA = true;
        return false;
      });
      return;
    }
    const rig = viewOf(this, 'naval');
    rig.setVisible(false);
    rig.setShadowVisible(true);
    this.render?.setVisible(true);
    this.animateFrames(0, BLENDER.takeoff, BLENDER.takeoff * BLENDER.frameMs, () => {
      cat.jumpTo(SEAT, 'box', () => {
        cat.face(1);
        this.frames?.stop();
        this.animateFrames(
          BLENDER.touchdown,
          BLENDER.last,
          (BLENDER.last - BLENDER.touchdown) * BLENDER.frameMs,
          () => this.report('finished'),
        );
        return false;
      });
      // Retimes only the rendered flight frames to the existing CatActor hop.
      this.animateFrames(BLENDER.takeoff, BLENDER.touchdown, POUNCE_TIME);
    });
  }

  private animateFrames(from: number, to: number, duration: number, onComplete?: () => void): void {
    this.render?.setFrame(frameName(from));
    this.frames = this.tweens.addCounter({
      from,
      to,
      duration,
      onUpdate: (tween) => this.render?.setFrame(frameName(Math.floor(tween.getValue() ?? from))),
      onComplete: () => {
        this.render?.setFrame(frameName(to));
        this.frames = undefined;
        onComplete?.();
      },
    });
  }

  override update(): void {
    const cat = this.cat;
    if (!cat) {
      return;
    }
    if (this.render?.visible) {
      const { x, y } = cat.getPosition();
      this.render
        .setPosition(x, y)
        .setDepth(drawDepth('naval', cat.depth()))
        .setFlipX(cat.facing() < 0);
    }
    if (this.landedA && cat.isIdle()) {
      this.landedA = false;
      this.report('finished');
    }
  }
}
