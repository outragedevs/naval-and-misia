import kitchenLayout from '../../art/kitchen/layout.json';
import type { CatName } from './art';
import type { Rect } from './layout';
import type { Point } from './play';

/** Only the prototype build puts a doorway in the living room. */
export const KITCHEN_PREVIEW = import.meta.env.KITCHEN_PREVIEW;
export { kitchenLayout as KITCHEN_LAYOUT };

export const KITCHEN_DOOR_DEPTH = 3;

/** A finger can use either handle, jamb or threshold. Painted furniture takes its own taps. */
export function doorHit(point: Point, door: Rect): boolean {
  return (
    point.x >= door.x &&
    point.x <= door.x + door.width &&
    point.y >= door.y &&
    point.y <= door.y + door.height + 8
  );
}

/** Each end of the lane puts the shell in contact with that cat's extended paw. */
export const CHESTNUT_LANE: Readonly<Record<CatName, { cat: Point; nut: Point; facing: 1 | -1 }>> =
  {
    naval: { cat: { x: 835, y: 792 }, nut: { x: 978, y: 771 }, facing: 1 },
    misia: { cat: { x: 1_340, y: 792 }, nut: { x: 1_225, y: 771 }, facing: -1 },
  };
