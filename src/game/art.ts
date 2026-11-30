/**
 * Typed access to the art data the game consumes: the room layout and the
 * exported rigs and poses of the characters (the cats and Mrs Helenka). The
 * JSON files are read as they are; nothing here changes the art.
 */
import roomLayoutJson from '../../art/room/layout.json';
import helenkaPosesJson from '../../art/helenka/export/helenka/poses.json';
import helenkaRigJson from '../../art/helenka/export/helenka/rig.json';
import misiaPosesJson from '../../art/cats/export/misia/poses.json';
import misiaRigJson from '../../art/cats/export/misia/rig.json';
import navalPosesJson from '../../art/cats/export/naval/poses.json';
import navalRigJson from '../../art/cats/export/naval/rig.json';
import type { Poses, Rig, Vec2 } from './rig';

/** Names of the two cats, in the order compose.py places them. */
export const CAT_NAMES = ['naval', 'misia'] as const;
export type CatName = (typeof CAT_NAMES)[number];

/** Every rigged character: the two cats and Mrs Helenka. */
export type CharacterName = CatName | 'helenka';

/**
 * Where each character's export lives under `art/`: `<dir>/rig.json`,
 * `<dir>/poses.json` and `<dir>/parts/*.png`.
 */
export const EXPORT_DIR: Readonly<Record<CharacterName, string>> = {
  naval: 'cats/export/naval',
  misia: 'cats/export/misia',
  helenka: 'helenka/export/helenka',
};

/** Bounds and edge paint of a full-scene layer (background or light). */
export interface LayerBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Width of the unchanging margin at the left and right edges. */
  readonly side_margin: number;
}

/** Flat paint used above or below a layer's bounds. */
export interface EdgePaint {
  /** `#rrggbb` */
  readonly color: string;
  readonly opacity: number;
}

export interface PropPlacement {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly relative_to_cats: 'behind' | 'front';
  readonly tappable: boolean;
  /** Optional per-state positions, e.g. `sunny`. */
  readonly positions?: Readonly<Record<string, Vec2>>;
}

export interface RoomLayout {
  /** Art canvas size; the safe area is centred in it. */
  readonly canvas: Vec2;
  readonly background: LayerBounds & {
    readonly edge: { readonly top: string; readonly bottom: string };
  };
  readonly light: LayerBounds & {
    readonly edge: Readonly<
      Record<string, { readonly top: EdgePaint; readonly bottom: EdgePaint }>
    >;
  };
  readonly cat_z: number;
  readonly props: Readonly<Record<string, PropPlacement>>;
  /**
   * Props drawn only while someone holds them (not placed in the room, not
   * tappable): `grip` is where the hand or mouth holds the drawing, in the
   * prop's own units from its top-left corner, for a right-facing holder.
   */
  readonly held?: Readonly<Record<string, { readonly grip: Vec2 }>>;
}

type Json = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isVec2(value: unknown): value is Vec2 {
  return Array.isArray(value) && value.length === 2 && value.every(isNumber);
}

function isLayer(value: unknown): value is LayerBounds & Json {
  return (
    isRecord(value) &&
    isNumber(value.x) &&
    isNumber(value.y) &&
    isNumber(value.width) &&
    isNumber(value.height) &&
    isNumber(value.side_margin)
  );
}

function isEdgePaint(value: unknown): value is EdgePaint {
  return isRecord(value) && typeof value.color === 'string' && isNumber(value.opacity);
}

function isProp(value: unknown): value is PropPlacement {
  return (
    isRecord(value) &&
    isNumber(value.x) &&
    isNumber(value.y) &&
    isNumber(value.z) &&
    (value.relative_to_cats === 'behind' || value.relative_to_cats === 'front') &&
    typeof value.tappable === 'boolean' &&
    (value.positions === undefined ||
      (isRecord(value.positions) && Object.values(value.positions).every(isVec2)))
  );
}

/** Checks the room layout the game relies on. */
function isRoomLayout(value: unknown): value is RoomLayout {
  if (!isRecord(value) || !isVec2(value.canvas) || !isNumber(value.cat_z)) {
    return false;
  }
  const { background, light, props } = value;
  return (
    isLayer(background) &&
    isRecord(background.edge) &&
    typeof background.edge.top === 'string' &&
    typeof background.edge.bottom === 'string' &&
    isLayer(light) &&
    isRecord(light.edge) &&
    Object.values(light.edge).every(
      (edge) => isRecord(edge) && isEdgePaint(edge.top) && isEdgePaint(edge.bottom),
    ) &&
    isRecord(props) &&
    Object.values(props).every(isProp) &&
    (value.held === undefined ||
      (isRecord(value.held) &&
        Object.values(value.held).every((held) => isRecord(held) && isVec2(held.grip))))
  );
}

function isRigPart(value: unknown): value is Rig['parts'][number] {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    (value.parent === null || typeof value.parent === 'string') &&
    typeof value.image === 'string' &&
    isNumber(value.z) &&
    isVec2(value.pivot) &&
    isVec2(value.origin) &&
    isVec2(value.size) &&
    typeof value.visible === 'boolean'
  );
}

/** Checks an exported rig. */
function isRig(value: unknown): value is Rig {
  return (
    isRecord(value) &&
    isVec2(value.size) &&
    isNumber(value.ground) &&
    isNumber(value.standingHeight) &&
    isNumber(value.pixelRatio) &&
    isRecord(value.variants) &&
    Array.isArray(value.variants.eyes) &&
    value.variants.eyes.every((eye) => typeof eye === 'string') &&
    Array.isArray(value.parts) &&
    value.parts.every(isRigPart)
  );
}

function isMotion(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value.rotate === undefined || isNumber(value.rotate)) &&
    (value.translate === undefined || isVec2(value.translate)) &&
    (value.scale === undefined || isVec2(value.scale)) &&
    (value.front === undefined || typeof value.front === 'boolean') &&
    (value.visible === undefined || typeof value.visible === 'boolean')
  );
}

/** Checks exported poses. */
function isPoses(value: unknown): value is Poses {
  return (
    isRecord(value) &&
    Object.values(value).every(
      (pose) =>
        isRecord(pose) &&
        typeof pose.eyes === 'string' &&
        isRecord(pose.parts) &&
        Object.values(pose.parts).every(isMotion),
    )
  );
}

function checked<T>(value: unknown, guard: (value: unknown) => value is T, file: string): T {
  if (!guard(value)) {
    throw new Error(`art data: unexpected shape of ${file}`);
  }
  return value;
}

export const ROOM_LAYOUT: RoomLayout = checked(roomLayoutJson, isRoomLayout, 'room/layout.json');

export const RIGS: Readonly<Record<CatName, Rig>> = {
  naval: checked(navalRigJson, isRig, 'naval/rig.json'),
  misia: checked(misiaRigJson, isRig, 'misia/rig.json'),
};

export const POSES: Readonly<Record<CatName, Poses>> = {
  naval: checked(navalPosesJson, isPoses, 'naval/poses.json'),
  misia: checked(misiaPosesJson, isPoses, 'misia/poses.json'),
};

/** Mrs Helenka's exported rig and poses (art/helenka/REPORT.md). */
export const HELENKA_RIG: Rig = checked(helenkaRigJson, isRig, 'helenka/rig.json');
export const HELENKA_POSES: Poses = checked(helenkaPosesJson, isPoses, 'helenka/poses.json');

/** The rig of any character. */
export function rigOf(name: CharacterName): Rig {
  return name === 'helenka' ? HELENKA_RIG : RIGS[name];
}
