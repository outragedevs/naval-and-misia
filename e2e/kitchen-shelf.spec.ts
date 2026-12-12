import { expect, test } from '@playwright/test';
import kitchenLayout from '../art/kitchen/layout.json' with { type: 'json' };
import { KITCHEN_PATH } from '../playwright.config';
import type { PropSpot } from '../src/game/props';
import { captureGame, pauseClock } from './game';
import { finishDoorTravel, waitForLivingRoom } from './kitchen-clock';

interface ShelfProbe {
  readonly scene: {
    getScene(name: 'Room' | 'Kitchen'):
      | {
          readonly props?: { spots(): readonly PropSpot[] };
          readonly kitchenDoorReady?: boolean;
        }
      | undefined;
  };
}

test('the preview shelf leaves the doorway clear for taps', async ({ page }) => {
  const { safeArea, livingRoomDoor, livingRoomShelf } = kitchenLayout;
  await page.setViewportSize({ width: safeArea.width, height: safeArea.height });
  await captureGame(page);
  await page.clock.install();
  await page.goto(KITCHEN_PATH);
  await waitForLivingRoom(page);

  const shelfTarget = () =>
    page.evaluate(() => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Read the running room's test-only view.
      const game = Reflect.get(window, 'capturedGame') as ShelfProbe | undefined;
      const room = game?.scene.getScene('Room');
      const shelf = room?.props?.spots().find(({ id }) => id === 'shelf');
      return (
        shelf && {
          bounds: shelf.bounds,
          right: shelf.target.x + shelf.target.width,
          kitchenDoorReady: room?.kitchenDoorReady,
        }
      );
    });
  await expect.poll(shelfTarget, { timeout: 30_000 }).toMatchObject({
    bounds: { width: livingRoomShelf.paintedWidth },
    right: livingRoomDoor.x - 1,
    kitchenDoorReady: true,
  });

  await pauseClock(page);
  // The original shelf was painted here and would have intercepted the door tap.
  await page.locator('#game canvas').click({
    position: { x: livingRoomDoor.x + 17 - safeArea.x, y: 346 - safeArea.y },
  });
  await finishDoorTravel(page, 'Kitchen');
});
