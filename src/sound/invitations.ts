import type { LineAvailability } from './availability';
import type { Invitation } from './cues';

/** Toy invitations have a brief window to get a turn. */
const INVITATION_WINDOW = 5_000;
const INVITATION_RETRY = 150;
/** Give story retries precedence even if several frames land late. */
const STORY_PRIORITY_WINDOW = 1_500;

interface InvitationAudio {
  availability(line: Invitation): LineAvailability;
  play(line: Invitation): void;
  dropWaiting(line: Invitation): void;
}

export class ToyInvitations {
  private readonly offered = new Set<Invitation>();
  private current:
    { readonly line: Invitation; readonly expires: number; sent: boolean } | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private storyPriorityUntil = 0;

  constructor(private readonly audio: InvitationAudio) {}

  /** Offer each line once per session, while the scene says it is still relevant. */
  offer(line: Invitation): void {
    if (this.offered.has(line)) {
      return;
    }
    this.offered.add(line);
    this.end();
    this.current = { line, expires: performance.now() + INVITATION_WINDOW, sent: false };
    this.tryPlay();
  }

  /** The child acted or left the room. A voice that already started can finish. */
  end(line?: Invitation): void {
    if (!this.current || (line !== undefined && this.current.line !== line)) {
      return;
    }
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.current.sent) {
      this.audio.dropWaiting(this.current.line);
    }
    this.current = undefined;
  }

  /** An authored line gets the channel ahead of an invitation still downloading. */
  storyTakesPriority(): boolean {
    if (!this.current?.sent) {
      return false;
    }
    this.end();
    return true;
  }

  /** The story is going to ask again soon, even if it has no audio on its channel yet. */
  storyWaiting(waiting: boolean): void {
    this.storyPriorityUntil = waiting ? performance.now() + STORY_PRIORITY_WINDOW : 0;
  }

  /** A known story request suspended in the living room retains precedence. */
  changeRoom(storyWillRetry: boolean): void {
    this.end();
    this.storyPriorityUntil = storyWillRetry ? Infinity : 0;
  }

  reset(): void {
    this.changeRoom(false);
    this.offered.clear();
  }

  private readonly tryPlay = (): void => {
    const request = this.current;
    if (!request) {
      return;
    }
    const now = performance.now();
    const timeLeft = request.expires - now;
    const availability = this.audio.availability(request.line);
    if (timeLeft <= 0 || availability === 'never') {
      this.end();
      return;
    }
    if (!request.sent && availability === 'now' && now >= this.storyPriorityUntil) {
      request.sent = true;
      this.audio.play(request.line);
    }
    this.timer = setTimeout(
      this.tryPlay,
      request.sent ? timeLeft : Math.min(INVITATION_RETRY, timeLeft),
    );
  };
}
