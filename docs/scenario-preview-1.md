# Scenario preview 1: Morning at Mrs Helenka's

The first playable preview. It follows the
[design principles](design-principles.md) and serves as the reference for
scene structure, hints and pacing.

- **Target length:** 5–7 minutes.
- **Cast:**
  - **Naval** — a big brown tabby, calm and strong.
  - **Misia** — a small black cat, quick and mischievous.
  - **Mrs Helenka** — the elderly neighbour whose flat the cats visit. She
    mumbles, never speaks words.
- **Roles:** the child plays one cat; the other is the companion and follows.
  Every scene works whichever cat the child picks.

## Visits beyond the living room

In the full game, visits to the kitchen, conservatory and orchard
are optional.
The child can try a door even while the cats are asleep. Both wake up,
come down from any perch and follow each other through the opening.
The story in the living room waits while the cats explore.
These visits are free play. They have no countdown and never trigger a
second bedtime or send the child home. The quiet end of the day's story
still happens with Mrs Helenka in the living room. Tapping a sleeping cat
or the door continues play. A return trip
puts both cats on the floor near the door and leaves the room's toys
where the child left them.
While a visit is waiting for a story turn or a jump to finish, a newer
movement tap can replace it. Once the cats start for the door, they cross together.

In the kitchen the child chooses a cat and taps the chestnut to roll it.
Either cat can jump onto the counter. Through the second door is a
conservatory with a bench for two. Tapping the plant first draws attention
to the watering can. Tap the can and then the plant to water it. The buds
open and a butterfly arrives. Either cat can follow it with a gentle paw.
The butterfly always finds another place to land. There is no need to
hurry and the flowers never wilt.

The three hanging chimes sound different notes. At dusk the bird rests
and three fireflies appear. Touching a firefly draws it to the lantern.
The light gets warmer as the visitors gather. Tapping the lantern releases
them, even if only one has arrived. Tapping the moon restores daylight.
This change of light is local to the conservatory and leaves the living
room story alone.

An open gate leads out to the orchard. A paper boat sails between the
banks, the frog jumps from its lily pad and a ripe pear drops into the
basket. A tap on the basket puts the pear back in reach. Both cats can
watch the pond from the log.

During free play a wind-up mouse peeks out. It rolls only when touched.
After its second stop in a room it rolls through a doorway and waits
for the child on the other side. Its trail runs from the living room
through the kitchen to the conservatory and back. The toy has no effect
on the child's choice of cat or on when Mrs Helenka arrives.

## 0. Wake-up

Both cats sleep on the rug. The narrator asks who the child wants to be.
Tapping a cat picks it; the other becomes the companion and follows.

**In the game today** (`WakeBeat` in `src/game/wake.ts`, the story's first
beat): the room opens with both cats lying in `sleep` on the rug, breathing
slowly (a gentle swell of the body; still under reduced motion). The
narrator's greeting (`n-wake`) is asked for until it is heard: browsers
start audio only with the first touch, so it plays as soon as sound can be
heard while the cats still sleep.

- **The first touch belongs to the greeting.** While the game has sound but
  it is still locked (nobody has touched the screen yet), the first touch,
  wherever it lands, also on a sleeping cat, picks no cat: it unlocks sound,
  the cat under the finger (or, elsewhere, the sleeping cat nearest it)
  twitches an ear, and the greeting starts (within about half a second, at
  the narrator's next ask) and is heard in full (`holdsTouch` in
  `src/game/wake.ts`). This happens once per start of the room. The
  greeting then waits at most 8 s for audio, a late index and its file
  (`WakeTiming.greetingGiveUp`); given up, it is dropped. Within that
  wait neither a further touch off the cats nor a pick drops it, also while
  the index is late. Should sound turn out to be missing while the held touch's
  greeting waits (on a touch screen audio starts only as the finger lifts,
  and only then can the browser fail to make it), the held touch picks the
  cat it landed on after all, with no line; off the cats the hold is only
  released, and the next tap on a cat picks it. A tap on a
  sleeping cat after that touch picks it as below, at once, even while the
  greeting is still on its way or speaking: the greeting is heard first and
  the pick line follows when it has ended.
- **When no touch is held:** in a game with no sound at all (no audio
  export, as on a clean checkout and in CI; no Web Audio, or an audio
  context the browser could not make; no such cue; an index request that
  failed; a greeting file that failed to download or decode), when
  the audio index is still on its way after its short wait (5 s from the
  start, `INDEX_WAIT`), and when sound was unlocked before the room started
  (the room starts again), the first tap on a sleeping cat picks it. Sound
  already running plays the greeting at the start of the room. With no
  sound or a late index, a first touch elsewhere drops the greeting too, so
  it is never heard late should the index still arrive (`dropsGreeting`);
  the hint rounds repeat it as usual. What becomes of the greeting is
  decided once per room (`GreetingDecision`: held or dropped): a dropped
  greeting is never ordered again by a later touch, which picks the cat
  (also a second finger landing on a cat once the index has arrived). A
  pick keeps a greeting still on its way by sound as it stands at that
  tap, never by an older ask.
- **Sound as it stands at the touch decides.** The story asks for its lines
  every half second, and sound may change in between (the index request or
  the greeting's file fails, the index becomes late, or arrives): a touch
  reads the greeting's availability at that very moment (the beat's
  `soundNow`, `gameSound.soundAtTouch`), so the first tap picks whenever the
  greeting can no longer play. A mouse press starts audio before the game
  hears its tap, so sound already runs at that tap: the sound engine notes
  which input event set audio starting (`startedByLastGesture`), and the
  press that did is still the one held for the greeting, whatever the
  last ask found (also an index that was late then and has arrived since).
  A touch on a touch screen starts audio only as the finger lifts, after
  its tap, so sound is still locked when its tap is judged.
  The press whose start of audio is still under way stays the one that
  started it (`src/sound/unlock.ts`): a press on a cat that follows before
  it has settled (the first press landed outside the game or while it
  loaded) finds sound already coming, picks the cat, and the greeting is
  heard first.

The first touch, by sound when it comes and where it lands; the last column is the tap that picks a cat (the first
touch itself where it picks, else the next tap on a sleeping cat), by how
the greeting stands then:

| Sound at the first touch | First touch on a sleeping cat                                               | First touch elsewhere                            | The tap that picks, by greeting                                                                                                                                                                                              |
| ------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| none at all              | picks it; every line skipped                                                | the nearest cat stirs; the greeting is dropped   | picks it; no line                                                                                                                                                                                                            |
| locked                   | held: the cat stirs, the greeting starts                                    | held: the nearest cat stirs, the greeting starts | not started yet: picks, greeting first, then the pick line; speaking: picks, pick line after it; ended: picks, pick line at once; failed (given up after 8 s): picks, pick line at once (it waits for audio within its 15 s) |
| index late (over 5 s)    | picks it; the greeting is dropped, the pick line waits for the index (15 s) | the nearest cat stirs; the greeting is dropped   | picks it; greeting dropped, pick line waits for the index                                                                                                                                                                    |
| running (room restarted) | picks it; the greeting started at the room's start                          | the nearest cat stirs                            | not started yet: picks, greeting first (within 8 s), then the pick line; speaking: picks, pick line after it; ended: picks, pick line at once                                                                                |

- **A tap on a sleeping cat** (other than a held first touch) picks it: it yawns (`cat-yawn`), eases up from
  `sleep` into `sit`, holds the yawn and gets up into `stand` (its head,
  drawn mirrored while curled back in sleep, turns round at once halfway,
  never squeezed through zero width; `blendScale` in `src/game/rig.ts`). It is the
  child's cat from then on, and the narrator names it (`n-pick-naval` or
  `n-pick-misia`). A second later the other cat wakes the same way, without
  a line, and free play begins (a tap on it in that second wakes it at
  once). Later a tap on the other cat makes it the child's cat, as in free
  play.
- **A tap anywhere else** while both sleep moves nothing and no toy
  answers: the sleeping cat nearest the finger twitches an ear in its
  sleep. A sleeping cat's touch target is fitted to how it lies (the box
  round its drawn parts plus the usual 32-unit margin), not to the space it
  takes standing, so the bare wall above it stays wall; so is that of a cat
  getting up, until it stands.
- **The narrator's lines never overlap.** When a cat is picked, a greeting
  on its way (asked for after the held touch, or with sound running and its
  file coming) is kept within its 8 s and heard first; the pick line waits
  its turn behind it (`LineAsker.askNext` in `src/game/lines.ts`). A
  greeting that could not start soon (sound still locked with no touch
  held, as at the self-start, or the index late) is dropped, and so is a
  hint round's repeat of the line not started yet, so after a pick the
  narrator never asks who the child wants to be. One already
  speaking plays to its end and the pick line follows it (asked for again
  until the voice is free, given up after 15 s counted from when it is
  asked), as a hint line and the next step do in scene 2.
- **The pick line waits for sound.** While audio is locked (a held touch
  that did not start it, the self-start before any touch) or the index is
  late, the pick line is asked for again until audio has started (within
  its 15 s), so it is heard. In a game with no sound at all every line is
  skipped at once. Free play
  begins, and counts, as soon as both cats are awake, and goes on asking
  for it (`FreePlayBeat.carry`); it is dropped if the child makes the other
  cat theirs before it has started (also while it still waits behind the
  greeting). Helenka's entrance waits for a valid choice announcement to
  start within its existing audio budget and the session deadline. A line
  already speaking runs to its end.
- **Hints** when no cat is tapped (design principle 11: the object moves,
  then the other cat, then the narrator; `WakeTiming`), in rounds: 8 s
  after the start one sleeping cat stirs (an ear twitch); 8 s later the
  other answers, lifting its head with its eyes half open, and settles back
  (under reduced motion both switch at once instead of easing; the answer
  replaces an ear twitch still under way from a tap, and counts only once it
  has really begun: asked for again until then, given up after 6 s); 8 s
  later
  the narrator says `n-wake` once more (skipped when it cannot be heard,
  given up when its file takes longer than 8 s; an `n-wake` heard earlier
  in the same round, after the first touch, counts as it, so the line
  never comes twice in a row); then a quiet 12 s. The held first touch
  changes none of these times. The answering
  cat looks towards the one that stirred, judged by where its drawn head
  looks (its eyes and nose; `headLooks` in `src/game/rig.ts`): asleep, a
  cat's head is curled back and looks left, so only Misia's looks towards
  Naval; Naval stirs and Misia answers in both rounds (were both or neither
  looking towards the other, they would take turns). After two rounds the
  scene starts by itself: Naval wakes as the child's cat with
  `n-pick-naval`, then Misia. That is 64 s with no tap at all, at most 94 s
  (`longestWait()`).

Free play's pacing (three interactions, or a minute) is counted from when
both cats are awake, not from when the room opened.

## 1. Free cat play

Everything reacts to a tap:

- the yarn ball rolls;
- the cat jumps onto the windowsill;
- a cup falls off the shelf with a clink and rolls away — it never breaks;
- a felt toy tail peeks out of the cardboard box, swishes and slips back inside;
- tapping the other cat gives a head bump and a purr.

Mrs Helenka enters after any two or three interactions, or after about a
minute at the latest.

**In the game today:** the yarn, the cup, the windowsill and the head bump
work as described. The cup stays on the floor until the room starts again.
The box rocks as the felt tail rises over the front edge, with the sound of
the tail swishing. With reduced motion, the tail appears in a single pose
and the box rocks a little.

During the first idle stretch, the yarn rocks once if the child has not
tapped it. The other cat then looks at it, and the narrator can invite the
child to roll it. A new touch cancels the remaining clues and any voice
that has yet to start. The yarn can roll while it rocks, and the selected
cat gives a happy look if it is at rest when the child rolls the yarn.
In the full game an idle cat on the floor can follow the ball and give it
one extra push with a paw. The child's next choice takes precedence. The
cat's extra push never counts as a second choice for the story.

Mrs Helenka enters after three interactions (the yarn, the cup, the box, a
jump onto the sill or a head bump; a burst of taps on one thing counts once)
or after a minute of game time, whichever comes first (`src/game/story.ts`).
Game time counts only while the page is shown: while it is hidden (a
background tab, a locked screen) nothing in the room advances, neither the
cats, the props, Mrs Helenka nor the story, and everything goes on from the
same point when the page is shown again (`src/scenes/freeze.ts`). Each frame
adds at most 100 ms to the story, so a stall adds next to nothing
(`src/game/clock.ts`). Taps on one thing with less than two seconds between
them form one run (runs are made of tap times, not of when a play ended), and
a run counts once if anything in it really happened;
every tap keeps the run of the thing the finger hit going, whatever the tap
then does, but only a real interaction counts, once it is over (the yarn has
stopped rolling, the cup has landed and stopped rolling, the box has stopped
wobbling, a cat has landed on the sill, both cats have settled after a head
bump), for the run its tap began, however long it took; a play whose tap is
more than two seconds from every other tap on that thing always counts once.
The count depends only on the tap times and which plays are over, never on
the order the game learns of them; a tap learned late may join two runs into
one. A floor tap whose walk (to the spot the walk really goes to) ends in a
head bump counts as a tap on the head bump once that walk starts (a tap that
finds no way records nothing); if the walk ends without the bump (the child
sends the cat elsewhere, the other cat walks away), that tap is taken back
again (`src/game/bump-walks.ts`). A play replaced by a newer one on the
same thing (the rolling cup tapped again, a second tap on the sill on the
way up, a head bump cut short) is not over either: both are reported when
the thing has come to rest, each for its own tap's run
(`src/game/completions.ts`). So when the cup is the third play, the door is
heard only after the cup lies still, however often it was tapped. A tap on a cat
sitting on the sill belongs to the sill: for the child it is the same place
(`tappedThing` in `src/game/story.ts`).
The door is heard, she walks in from the right edge of the screen on the row
between the furniture and the cats, so the cats stay in front of her, and
are drawn and tapped in front of her in the air and on the windowsill too
(`catBodyDepth` in `src/game/play.ts`), and
stops at the dresser's left end, inside the safe area, left of the red
temple arm under the dresser, which stays in full view in every pose she
takes there. After her greeting scene 2 begins (below). A tap on her gets a
tender hum and a nod. While she searches in scene 2, a tap on her brings
forward the narrator's clue. The room already shows scene
2's start from the beginning: only the red temple arm of the glasses sticks
out from under the dresser (`glasses-peek`), and the basket stands at its
default place in front of the gap, hiding the arm's end (`BLOCKING_PROPS` in
`src/game/room.ts`); the whole glasses are not drawn.

## 2. Glasses (attentiveness, cooperation)

Mrs Helenka touches her nose, pats the empty spot where her glasses usually
lie and bends down by the dresser. A big red temple arm sticks out from under
the dresser; a heavy basket blocks the gap.

- **First tap near the dresser:** Naval pushes the basket aside and the whole
  glasses become visible.
- **Second tap:** Misia crawls in and brings the glasses out in her mouth.
- The cat then carries them to Mrs Helenka automatically.

Each cat does what only it can do, whichever cat the child plays.

**Hints, if the child does not notice the glasses:**

1. The temple arm wiggles.
2. The companion cat looks at the dresser.
3. The narrator says one short line about something red under the dresser.

Tap Mrs Helenka while she searches and she nods. The narrator can give the
spoken clue if the child has yet to hear it during that search.

**In the game today** (`GlassesBeat` in `src/game/glasses.ts`, played out by
`RoomScene` and `DresserView`): while the glasses wait, Mrs Helenka searches
in a sparse loop: she touches her nose, pats the dresser right beside the
geranium and mumbles puzzled, bends down looking the wrong way (towards the
room: bent towards the dresser, her hand would cover the temple arm),
straightens up, turns back and stands still for a while. Under reduced motion
she searches once per wait and then stands still; the steps and hints still
come.

A tap near the dresser is a generous area around the dresser, the basket in
both its places and the glasses (`dresserZone`); only taps there that hit no
cat, no toy and not Mrs Helenka count, so the cats and the toys keep their
own taps, and the floor in front of the dresser (below about y 743) stays for
walking. The story moves on only with such taps:

- First tap: she turns to watch (bent down, turned to the room, she
  straightens up first and turns only once upright). Naval walks to the basket's left, leans into
  it in his `push` pose, and the basket slides to its aside place (its sunny
  layout position); the whole glasses lie in view instead of the temple arm.
  He then steps back towards the viewer, left of the dresser, out of Misia's
  way.
- Second tap: Misia walks in front of the glasses, reaches under the dresser
  (her `reach-under` pose), comes up with them in her mouth (`carry`) and
  walks in her carry gait (`carry-walk-a`/`carry-walk-b`, also under reduced
  motion) to the right of Mrs Helenka's hand, where she holds them up for a
  moment. Where that hand is comes from the way Mrs Helenka faces when she
  takes them (towards the dresser, `handAtHandOver`), worked out each time
  Misia's walk is planned and again when the hand-over starts, never from an
  earlier moment; and the hand-over waits (checking every 150 ms) until she
  stands turned that way with no turn or pose change under way, so a second
  tap while she is bent down never makes the glasses cross her body.
  The glasses she carries are their own drawing, `glasses-held`, at full size:
  its grip (layout.json `held`) lies on her `mouth` anchor (rig.json) as her
  head is drawn in every pose and frame, mirrored with her facing, the temple
  arm in front of her lip. Mrs Helenka takes them (`take`): the same drawing
  moves from Misia's mouth to her `hold-near` anchor, its grip behind her
  fingers. Then Misia steps clear (`stepAwayStance`): to the nearest spot
  towards the viewer or to the right where her standing silhouette covers
  none of the glasses, never in front of the pushed-aside basket, planned
  like every step (`planStep`, a free stance); one rule
  (`stepAwayAllowed`: on the floor band inside the safe area, not before the
  basket, clear of the glasses) decides both that spot and any spot the
  planner falls back to beside it. Mrs Helenka holds them up
  until Misia is clear and puts them on a second later, or after 3 s if
  Misia could not get away (`glassesOnAt`); she is delighted (`delighted`,
  wearing them from then on). Scene 2 is over then; scene 3 goes on from
  there, and the room stays playable.

Whichever cat the child plays, Naval pushes and Misia fetches. A step gets
a turn: from its request (a tap near the dresser, or the step starting by
itself) until its whole visible sequence is over (`STEP_TURN` in
`src/game/glasses.ts`), the story moves both cats. The push's turn ends when
Naval has stepped away, after the basket has slid aside (Mrs Helenka's
search resumes meanwhile: that is already the next wait). The fetch's turn
ends only when both Misia has stepped clear and Mrs Helenka has put the
glasses on, so no cat walks in front of them before. A walk under way stops where it is, a jump lands, and the
step is planned from rest. During the turn every tap that would move either
cat (floor, windowsill, jump down, head bump) is answered at once with its
voice and a happy look and kept as that cat's one pending movement
(`TapQueue` in `src/game/tap-queue.ts`: newest wins, taps numbered in the
order they were made); nothing is carried out until the turn is over. A
movement the turn stops is kept the same way, under its own tap's number:
a floor walk (any leg of it), the walk to the windowsill, the walk after a
jump down, the step to a head bump and a kept tap's walk just started. A
jump and a head bump already under way finish (a jump down's walk on is
kept). A step to a head bump cut short takes its predicted head bump back
off the count; the kept tap predicts it afresh when its walk starts again. After the
turn each cat's pending movement runs once under free play's rules (one cat
moving at a time), the child's cat first, so each cat ends where its newest
movement tap sent it. Toys, Mrs Helenka's hum and taps on a cat keep working
during the turn. Taps near the dresser during a step are heard (the cat at
work's voice) and skip nothing; a step asked for while another step's turn
runs (the fetch, while Naval still steps away) starts with its own turn
when that one is over. Every turn ends within 33 s of play time: 30 s for
the step, plus at most 3 s until she puts the glasses on (the simulation's
longest took 15.7 s).
Every step starts within a bounded time, whatever the cats' places (no
failure). When no ordinary plan fits although the other cat stands still,
the planner escalates, one stage per retry (`StepEscalation` and `planStep`
in `src/game/step-walk.ts`, the stage an input of the pure planner): (a) the
cat at work first moves off its stopping place to a free spot from which the
stance is reachable, or from which the other cat can make room; (b) the
other cat at rest is sent to any free spot that opens the way, however far;
(c) the last resort, after 3 s of play time without progress: the walks
keep only 0.6 of free play's clearance while passing, so the cats may brush
past each other. Relaxed is for passing only: every walk's end point, in
every stage, keeps the full end-point rule (never `tooClose`), and the cat
at work walks to a contact stance (the push, the reach under the dresser,
the hand-over) only while the other cat leaves it free under that stance's
pose rule (`contactStance` in `src/game/heads.ts`): the box round the head
in every pose it takes there (its action pose, standing, answering a tap)
and the box round the other cat's head in every reacting pose, either way
it faces, must not meet. Both come from the rigs' head shapes; the push
reaches further than standing. If the stance is not free, the other cat is
asked to make room (stages a and b). A cat a child keeps tapping cannot hold
the story either: once the step has been blocked for the escalation time
(3 s) by the other cat reacting, that cat is claimed (`claimsOther`): its
taps are answered as a cat at work's are (its voice and happy face only, no
new reaction), so as soon as its current reaction ends it is asked to make
room. Waiting while the other cat holds a pose of its own step is not a
failure (that pose ends within its step's fixed time). A walk cut short by a step can stop where a walk may pass but no walk
may end (inside the end-point spacing rule, outside the clearance the walks
keep); there the ordinary plan once found no way and the scene deadlocked,
with Misia by the right wall and Naval stopped close in front of her. A
property test (`src/game/step-sim.test.ts`) plays both steps and the
stepping clear after the hand-over through the planner and its escalation:
5,000 runs from random places of both cats (anywhere on the floor, in the
corners, by the basket in both its places, on the stances, on the
windowsill, stopped at a random point of a random walk, or on the edge of
the other's clearance where the ordinary plan is blocked) with random tap
moments; in a sixth of them the child taps the other cat every 300 ms for
the whole scene, in a fifth it gives either cat a new floor destination
every 300–800 ms throughout, in a tenth the cat parked on the push stance is
sent back onto it during the turn, and in one in twenty there is no tap near
the dresser at all. It checks that every turn ends within 33 s, that no
free-play movement starts during a turn or between the hand-over and the
put-on, that each cat ends where its
newest floor tap sent it, that the whole scene is over within 60 s of play
time from the first tap (with no tap: within two longest waits and those
60 s), that
the cats keep free play's clearance at every frame (computed exactly along
each walk, not sampled) until a stage-(c) walk and the relaxed clearance
after it, that every walk of a step and every walk made to make room ends
under the full end-point rule, that every contact action starts with its
stance free under its pose rule, and that Misia ends clear of the glasses
in the hand. Every walk of a step keeps free
play's clearance from the other cat (`planStep`):
round it; if the other cat rests on or right by the stance, it is first
asked to walk to a free spot (round the cat at work). An action that must
read as contact (the push, the reach under the dresser, the hand-over)
starts only with the cat standing on its stance (`atStance`, checked in the
one place every step's action starts): while the other cat there is busy
(reacting, walking to make room, landing) the cat waits and plans again
every 150 ms of play time. Only stepping away may end at a free spot
beside its stance. The cats never overlap and never walk through each
other. A cat on the windowsill jumps down onto a free spot first; a step
waits only for motions of the turn itself (a landing, a cat settling, a
walk made to make room).

Hints come only while the story waits for a tap near the dresser, counted
from the start of each wait. A missed choice gently leads onward: each wait
gets two full hint sequences (wiggle, look, narrator's line, quiet pause;
`GlassesTiming.hintRounds`), and when the second sequence's quiet pause ends
with no tap near the dresser, the step starts by itself exactly as a tap
would start it (Naval pushes, or Misia fetches; same start rules and
planner, no extra sound or line, nothing that reads as a timer). A tap near
the dresser at any time still starts it at once, and the next wait counts
its sequences afresh. Hints skipped or given up count, so the sequences end
by time: a wait lasts at most 102 s of play time (`longestWait`: every hint
given up as late as it may be), 59 s when every hint shows at once; play
time does not run while the page is hidden. So with no tap at all the
glasses reach Mrs Helenka within about four minutes of play. The hints: the temple arm (or the glasses, once in view)
wiggles after 7 s, the companion cat (the one the child is not playing) looks
at the dresser 7 s after that, and 7 s later again the
narrator speaks `n-hint-glasses` (it counts once the line has really
started; while its file is on its way the hint is asked for again). Each
hint attempt has its own number: when its wait ends (a tap near the dresser,
a step, a skip) a line asked for and not started yet is dropped, and a late
confirmation never counts for the next wait. After a quiet 12 s they start over. A hint
counts only once it was really given, and the next one is timed from then:
the companion looks only while it rests (on the floor or on the windowsill),
not while it walks, jumps, reacts or twitches; until then the look is asked
for again every half second. The look is always a visible change: the cat
turns to the dresser if it faces away, and in any case holds its look for
1.4 s, then goes back. On the floor that is its `look` pose (head down and to
the side it faces, wide eyes); on the windowsill, where it sits and `look`
(a standing floor pose) would make it stand up, it is wide eyes and pricked
ears over its sitting pose. Under reduced motion the change switches at once
instead of easing, and the temple arm's wiggle is a small
step aside held for half a second. No hint waits longer than 6 s of play
time (`hintGiveUp`, counted in the beat itself), the narrator's line no
longer than its file may take to arrive (8 s, the same number as the sound
engine's wait, `NARRATOR_FILE_WAIT`): then it is asked for one last time,
only to confirm (`answerHint`, the same for every kind: a hint that has
already begun counts, nothing new starts, not even a wiggle or a look the
companion could give now), and if it was not shown it is skipped at once, with whatever
it set going and not started yet dropped, and the next one follows. So a
line whose file arrives in time is heard and counted, one that arrives later
is never heard, and nothing can stall the hints. Hints must never stall, so the narrator's line
waits only for short-lived things (another line playing, the page hidden, the
audio index on its way, at most 5 s; a line whose file never arrives frees
the narrator's channel after 8 s, and a file that arrives within those 8 s
still starts (its start limit is that same wait, not the usual half second;
a dresser tap, a step or leaving the room still cancels it), while the ambience and every ongoing sound
wait for their file as long as it takes) and is skipped when it cannot be heard
now: audio still locked because nobody has tapped yet, or a game without
exported audio (`src/sound/availability.ts`); the wiggle and the look then
come back as usual. All these numbers are in `GlassesTiming`.

## 3. Sun and gust

Mrs Helenka puts the glasses on and is delighted. She strokes the cats, opens
the curtains and the window, and sunlight comes in. A gust tugs the curtain;
the companion cat is startled and hides in the cardboard box, ears flat, eyes
visible.

**In the game today** (`SunBeat` in `src/game/sun.ts`, played out by
`RoomScene` and `WindowView`): the room opens in compose.py's morning (all
of scenes 0 to 2 happen in it): the dim light (`light-dim`), both curtains
closed, the window sash closed, no sun patch, and the morning ambience
(`amb-morning`; `ROOM_PROPS` and `START_LIGHT` in `src/game/room.ts`). What
scenes 0 to 2 show of the glasses is unchanged (`glasses-peek`, the basket
in front of the gap). The bowl and the six treats of compose.py's sunny room
come in scene 6. Where a prop has a position
of its own for a light state in `layout.json`, the room uses it (of the
props shown, only the basket has one; scene 2 pushes it there).

Scene 3 begins the moment she puts the glasses on and plays by itself; it
needs no tap, waits for no sound (it runs the same without audio) and never
for the cats: they play on meanwhile, and the child may still make the other
cat theirs.

Where a stage ends with a sound, it lasts as long as that sound is heard
(its decoded clip, `gameSound.heardLength`), never shorter than the fixed
time given below and never longer than a bound (`clipWait`, `SunWaitMax` in
`src/game/sun.ts`); without audio, or before a file is decoded, the fixed
time applies, so no stage ever waits on audio.

1. She stays delighted (scene 2's `delighted` pose and hum) for 2.6 s, or
   as long as her delighted hum (`hum-helenka-delighted`, 5.4 s, at most
   6 s), so the tender hum at the cats never cuts it short.
2. She walks to the child's cat and strokes it for 2.6 s: `bend-down`
   **stands in** for a pat (a dedicated pat pose is the owner's decision),
   with `hum-stroke` and her tender hum (`hum-helenka-tender`, whose cue is
   made for stroking a cat; the delight itself already has its hum at the
   end of scene 2). Where she stands (`strokeSpot`) puts one of her hands
   on the cat's back in both axes: the stretch between hind legs and
   shoulders and its fur line, measured on the exported art (`CAT_BACK`,
   `onBack`). The stance is planned for a standing cat: one sitting on the
   floor gets up as she bends down, and one coming to rest then stands
   (`cats-upright`), until she straightens up; taps still move it. Whether a
   hand lies on the back is judged in the pose the cat is drawn in, also
   between two poses (its torso carries the back, `onBack`); on a cat curled
   up asleep it never does. From her row she steps forward as far as the hand needs (a cat
   nearer the viewer has its back lower), but stays just behind the cat, so
   it is drawn in front of her. She prefers its tail side, then its head
   side, the near hand before the far one, keeps her whole drawing on the
   stage and never stands where her body would hide the other cat, nor,
   when the other cat sits on the windowsill, where her head and shoulders
   leaning forward would cover more than half of it (`HELENKA_LEAN`; a cat
   up there is never stroked). With the child's cat right below the
   windowsill and the other cat up on it, every stance that reaches the
   child's cat would hide the one on the windowsill: she then stands clear
   of it on her row and strokes nobody. When the
   child's cat cannot be reached that way, or is up on the windowsill or in
   the air, she strokes the other cat; with no cat on the floor she goes
   below the window. She bends down on arrival (her tender hum starts);
   once her hand has come down, when the 0.52 s bend is over
   (`HELENKA_POSE_CHANGE`), the scene checks which cats a hand really lies
   on (they may have walked off, forward or up meanwhile, even during the
   bend, `strokedCats`): those show their happy faces, any other cat at
   rest looks at her hand, and `hum-stroke` starts then, only when a hand
   is on a cat. The 2.6 s of stroking count from that moment; should the
   cat walk away from under her hand meanwhile (nothing holds it), the
   strokes fade then (0.3 s), once. To find her stance she tries both
   sides of the cat, both hands, every 5 units along its back and every 4
   units of depth, and takes the first that reaches the back and hides no
   other cat.
   With the cats where they stand, she reaches nobody only in two rare
   cases (src/game/stroke.test.ts): a cat in the last 32 units by a side
   wall on the back rows with its tail to that wall (her leaning head would
   leave the stage), about 0.3 % of the places a single cat can stand; and
   with both cats on the floor, where in addition the other cat stands in
   the way of every stance, about 0.07 % of their placements (in about 6 %
   she strokes the other cat instead of the child's).
3. She straightens up (0.9 s), walks below the window and reaches up: her
   raised hand (the far one in `reach-up`) ends at the handle of the
   window's right casement as it stands open (`windowSpot`, `SASH_HANDLE`
   from `window-sash-ajar`), so it reads as pulling the window open. 0.8 s
   later the curtains open (`obj-curtains`: the closed drawings cross-fade
   into the open ones in 0.7 s with its first swish; its rings settle while
   they hang open); once the curtains' sound has ended (1 s without audio,
   2.55 s with it, at most 3 s; both share a channel, so the window would
   cut it) the window opens (`obj-window`, started at its latch click 1.95 s
   into the file: closed sash into the ajar one, 0.5 s), and the light
   cross-fades from `light-dim` to `light-sunny` in 1.6 s while the sun patch
   fades in on the floor; the ambience fades from `amb-morning` into `amb-day`
   over 2.5 s, still at half the level of everything else. The morning loop
   plays on until the day loop is ready to start (downloaded and decoded),
   so a slow file leaves no gap; if the day file fails, the morning stays. A
   morning still loading when the window opens may still start until the
   day starts, and never after (`ChannelRequests` in
   `src/sound/handover.ts`).
4. 1.4 s later, or once the window's click and creak are heard out (1.7 s,
   at most 4 s), she lowers her arms, straightens up (0.9 s) and walks back
   to her place by the dresser.
5. 1.2 s after she is back the gust comes (`obj-gust`): both open curtain
   drawings swing a little round their top edge, out and back twice, for as
   long as the gust is heard (1.1 s without audio, 2.75 s with it, at most
   3 s; a small swing held as long under reduced motion).
6. The companion is fixed at this moment: the cat the child does not play
   then. From now on the story has it: whatever it was on its way to do for
   the child (a walk, a kept tap, the floor tap a jump down was for) is
   dropped, and it takes no movement until the comforting is over
   (`TapQueue` rule 5). It is startled (`cat-startled`, started at its mew
   0.95 s into the file and faded out before the clip's own steps, since the
   run has its footsteps; `scared` held for 0.6 s; a cat in the air lands
   first and then startles, so the start is
   always seen; one on the windowsill startles there and jumps down on its
   way), runs to the front of the box as a step of the story (planned like
   scene 2's steps: round the other cat, which is asked to make room if
   needed; movement taps for the child's cat during that turn are kept for
   after it) and hops into the box (`obj-box-in`; the jump's own cue, which
   lands on wood 1.5 s too late, stops as it lands in the cardboard). It jumps in only from the
   front of the box or a short hop beside it on that row (`BOX_LAUNCH_NEAR`,
   40 art units); while the other cat stands or still reacts there, it waits
   for it to make room instead of jumping in from far aside. There it stays in `scared`, facing the room, its
   shadow off, drawn in front of the box and behind the box's front edge
   (`box` and `box-front`), so its paws are hidden and its ears and eyes show
   (`boxSeat`). Both jumps, in and out (scene 4), go over the rim
   (`BOX_JUMP_LIFT`): the cat changes from in front of the front edge to
   behind it, or back, only while its paws are above the rim (`behindRim`).
   The felt toy tail stays out of sight from the gust until the comforting
   ends. Misia fits the box's opening; Naval is bigger than it,
   so his ears and back show over its top and left edge.

From the gust on, a tap on the companion is answered with its voice only,
and it never becomes the child's cat while it hides. Without taps, scene 3
takes about 20 s of play time from the glasses going on (depending on where
the cats are).

## 4. Comforting (empathy)

One tap on the box is enough: the child's cat lies down next to it and purrs.
Keeping the finger down deepens the purr (optional). The companion comes out
and gives a head bump.

**Hints, if the child does not tap the box:**

1. The box trembles slightly.
2. The child's cat looks at the box.
3. The narrator says one short line suggesting the friend is scared.

**In the game today** (`ComfortBeat` in `src/game/sun.ts`): scene 4 begins
as soon as the companion sits in the box. A tap on the box counts when it
lands on the box or its front edge, on the wall or floor around them within
44 art units (`boxZone`, `boxTap`), or on the companion hiding in it; taps on
the child's cat, toys and Mrs Helenka stay theirs.

- The tap starts the comforting, a step of the story for both cats. From
  this moment the story has the child's cat too: what it was on its way to
  do for the child is dropped, and taps during the comforting are answered
  (voice, happy look) but not kept, so nothing sends it away from the box
  once the head bump is over (`TapQueue` rule 5). The child's cat
  (whichever it is, from wherever it is) walks to the front row
  right of the box, facing it, and lies down: `sleep` **stands in** for
  lying down beside it. It purrs (`cat-purr-deep`) for 2.8 s; while the
  finger that tapped the box stays down the purr is louder (settling to its
  softer level within 0.4 s from the release that ends that press) and goes on up to
  3 s longer (`ComfortTiming`; only that press counts, until it is released
  or cancelled, or, with a mouse, until the button that tapped is let go,
  for good, even if it is pressed again while another button stays down,
  `HeldPress`); holding is never needed. Then the companion hops out of the
  box in front of the box (its jump's cue ends as it lands, before the head
  bump), the child's cat gets up (0.3 s),
  and both bump heads (`headbump`, with the head bump's sound and purr),
  then both look happy (`happy`, 1.3 s). Then the room is free play's again
  and both cats take taps.
- Taps on the box while it plays are heard (the companion's voice) and
  change nothing.
- After comforting, a tap on the empty box's opening invites the child's
  current cat to hop in and sit calmly. A tap on the empty box's cardboard
  wall still plays the felt tail. The box holds one cat at a time. A tap on
  the occupied box or the cat inside brings it out. A floor tap while it is
  selected makes it hop out and keep walking to the tap. It can go back in
  on another visit. If the other cat still stands right in front of the box,
  the visitor can start its hop from a clear row farther forward. When the
  story needs a cat, it hops out on its own and joins in.
- Hints while the child does not tap the box, with the hint model and the
  numbers of scene 2 (`HintRounds` and `HINT_TIMING` in `src/game/hints.ts`,
  which `GlassesBeat` uses too): 7 s after the companion is in the box the
  box trembles (`obj-box-tremble`, a small sideways shiver of the box and its
  front edge, as long as its rattle is heard: 0.36 s without audio, 1.8 s
  with it, at most 1.8 s; a small step held as long, half a second at least,
  under reduced motion); 7 s
  later the child's cat looks at the box (only while it rests, as in scene
  2); 7 s later the narrator says `n-hint-scared-<companion>` once: the
  suffix names the cat in the box ("Misiulka" or "Navalek" "seems a little
  scared"), so the line is about the friend who hides. A quiet 12 s follows.
  Each hint counts only once it was really given and is given up after 6 s
  (the line after 8 s, its file's wait); the line is skipped when it cannot
  be heard (no audio, audio still locked). After two full rounds the child's
  cat goes to comfort its friend by itself, exactly as after a tap: no
  failure, no dead end. That is 59 s with every hint shown at once, at most
  102 s (`longestComfortWait()`), play time only.

## 5. Sun patch

A patch of sunlight moves across the floor; both cats chase it on tap. After
three or four catches the sun dims and a bowl is heard being set down.

**In the game today** (`SunPatchBeat` in `src/game/patch.ts`, played out by
`RoomScene` and `PatchView`): scene 5 begins when scene 4 is over; free play
goes on underneath it. The patch is the room's own `sun-patch` drawing, which
came with the sun in scene 3. For 8 s it lies where the window put it, then it
glides along the floor (340 art units per second, at least 0.7 s; at once
under reduced motion) to the first of four places (`PATCH_STOPS`), and after
every catch to the next. At every place both cats have room to run up and
land on either side of it, inside their walk areas.

- **A tap on the patch** counts on its painted pixels, where it is drawn now,
  or on bare floor within 36 art units of it, its transparent corners included
  (`patchTap`). What is painted in front
  of it (a cat, a toy, Mrs Helenka) keeps its own taps; a tap on the patch
  that only fell into the generous margin of a cat or a toy is the patch's.
- **The chase** is a step of the story for both cats (one turn, as in scenes
  2 to 4). It is planned from rest: a cat in the air lands first, a walk
  stops, a cat reacting to a tap settles (both are claimed, so more taps only
  get its voice and a happy look). When both stand on the floor and their
  ways keep free play's clearance from each other all the time (`planChase`,
  worked out along both ways, the arcs of the pounces included), both run at once (420 art units per
  second), each to its own side, the one further left to the left, and pounce
  with a short hop: from 90 units away, or from where they are if that is
  nearer, so no cat ever runs away from the patch first. They land 108 units
  either side of its middle, face each other over it and crouch
  (`reach-under` **stands in** for a cat crouching on its prey). Otherwise
  (one cat is up on the windowsill, or their ways would cross) they go one
  after the other as scene 2's steps do: the first to the patch itself (the
  other makes room if needed), then the second to the free side beside it,
  from the windowsill by jumping down first; each hops on the spot there, only
  where the hop's arc keeps the clearance too (`chaseStance`). So there is always a catch.
- **The catch** counts, and is heard (`obj-sun-catch`, four variants), the
  moment paws land on the patch, checked then where the patch is drawn
  (`onPatch`); the jump's own cue ends there. The patch slips away at once;
  the second cat lands where it was. A chase that touches nothing counts all
  the same, without the sound: there is no miss.
- **Which taps count.** A tap on the patch is each cat's newest movement tap:
  an older walk, climb or kept tap of either is done with (`TapQueue` rule
  6). Movement taps made during the chase are answered and carried out after
  it. A late tap, on the patch while it slips away, is kept and starts the
  next chase as soon as the patch lies still and the cats are free; from the
  moment it is made it is both cats' newest movement tap (`tap-kept`), so an
  older floor tap is done with, and a newer one waits until that chase is over
  (`owesStep`) and follows it. A tap on
  the patch while the cats run is heard (the child's cat's voice and happy
  look) and changes nothing. A tap before the patch has set off starts a
  chase where it lies.
- **Hints** while the child does not tap the patch, with the model and the
  numbers of scene 2 (`HintRounds`): 7 s after the patch has come to rest it
  shimmers (paler and brighter twice, sliding 26 units aside and back in
  1.5 s; its touch area with it; under reduced motion a small step aside,
  paler, held for 0.6 s); 7 s later the companion looks at it (only while it
  rests). There the escalation differs from scenes 2 and 4 on purpose: the
  owner decided that all audio for this preview is already recorded and that
  no new lines are made, and no line is recorded for scenes 5 and 6. So their
  hints have no narrator step: a round ends with its quiet 12 s, and the
  escalation ends with the self-start instead. After two rounds both cats chase by themselves,
  the companion first: 45 s with every hint shown at once, at most 71 s
  (`longestPatchWait()`). From then on, as long as the child does not tap the
  patch, the next chase starts by itself 5 s after the last; a tap on the
  patch gives the next wait its full time again.
- **The end.** After four catches (`CATCHES`), once both cats are free, the
  sun dims: the light turns back to `light-dim` (the room's `cloudy` state:
  the curtains and the window stay open, the ambience stays the day's) while
  the patch fades, in 1.6 s; 2.4 s after it began, scene 6 goes on. The
  bowl's sound comes there, with the bowl.

With no tap at all scene 5 takes about two and a half minutes. Nothing in it
waits for a sound.

## 6. One bowl (sharing)

There is one bowl with six treats. The companion sits at a clear distance and
licks its lips. The child's cat nudges the bowl slightly towards the companion,
hinting at the option.

- **Tap the bowl:** the child's cat takes one bite.
- **Tap the companion:** the cats share. Noses bump, they eat together and the
  narrator counts "one for Naval, one for Misia".

Sharing is possible at any moment, also after a few bites. If the child eats
everything, Mrs Helenka silently gives the companion a treat from her pocket —
nobody goes hungry, and nobody comments.

**In the game today** (`ShareBeat` in `src/game/bowl.ts`, played out by
`RoomScene` and `BowlView`):

1. **Serving.** Mrs Helenka reaches to the dresser (`pat-spot`, 1 s) and the
   bowl with its six treats (placed as `compose.py` places them) appears in
   her near hand: no drawing shows where it comes from, nor her holding it,
   so this **stands in**. She lowers her arm (0.7 s), walks one short step
   forward to the left, the bowl in her hand, and bends down facing the room,
   the bowl passing to her far hand, which reaches the floor (`setDownSpot`).
   While she steps forward she is still drawn behind every cat
   (`behindCats`), so she hides none. When her hand is down (0.52 s) the bowl
   stands on the floor and `obj-bowl-down` is heard, started at its clunk
   (0.08 s into the file); she stays bent as long as it is heard (1 s without
   audio, at most 2.8 s), straightens up (0.9 s) and walks back to her place.
2. **The cats come.** As the bowl appears, the companion (the cat the child
   does not play at that moment, fixed until the scene is over; `TapQueue`
   rule 5) walks to its seat, 370 units right of the bowl (`SEAT`), and sits
   down facing it; then the child's cat walks to the bowl's left. Both are
   steps of the story, planned like scene 2's. From here a tap on the
   companion belongs to the story; the child's cat stays the child's and
   takes every other tap of free play (a walk that ends next to the companion
   leads to no head bump). A floor tap that would end a walk right in front
   of the bowl ends just behind it, and one right in front of the seated
   companion's seat, whatever the companion does there, to its side, so nobody
   hides either (`besideView`); the end a walk or a jump down is planned to is
   worked out when it starts (`clearEnd`), from the tap's own point and the bowl
   as it stands then, also for a tap made before the cats were called.
3. **The opening.** Once the bowl stands, she is upright again and both cats
   are there, the companion licks its lips (`cat-lick`; its head dips a
   little, twice, with happy eyes: no drawing shows a tongue, so this
   **stands in**), and 1.6 s later the child's cat leans into the bowl
   (`push`) and nudges it 24 units towards the companion (`obj-bowl-nudge`),
   then steps after it. At most three nudges move the bowl at all
   (`NUDGE_MAX`).
4. **A tap on the bowl**: on a painted pixel of it or its treats (also where the child's cat's head
   is lowered into it, eating, or anything behind it), or within 44 units, its transparent corners
   included, on bare floor or wall
   (`bowlTap`; whatever else is drawn in front of it, the companion, the yarn
   ball, Mrs Helenka, keeps its taps: `coversBowl`). The child's cat
   comes to the bowl from wherever it is, bends down (`eat`), and the moment
   its mouth is at the bowl's opening (checked then, `mouthAtBowl`) one treat
   is gone and `cat-eat` is heard; its head stays down as long as that is
   heard (1.5 s without audio, at most 2.2 s). Taps on the bowl during a bite
   keep one more bite, never more, however often the child taps; from then on
   it is the child's cat's newest movement tap (`tap-kept`), so an older floor
   tap is done with and a newer one waits until that bite is over. A tap during
   the bite that takes the last treat, or on the bowl once the sharing is kept,
   is heard and changes nothing: no walk is dropped for it. The bowl takes taps from the moment it is seen, in Mrs
   Helenka's hand too; those are kept until it stands.
5. **A tap on the companion**, at any moment until the bowl is empty: both
   cats share. One made during a bite or before the bowl stands is kept and
   comes next. The child's cat comes to the bowl's left, the companion to its
   right, as far apart as their heads touch (`bowlStances`), they bump noses
   (`headbump` with its sound and purr) and eat what is left turn by turn,
   Naval first, 1.25 s each, never two heads down at once; each takes the
   treat nearest to it. An odd last treat is the companion's, so after one
   bite both have had three. `cat-eat-two` is heard from the first bite until
   the last treat disappears (it fades out then, by its own tag). With two treats or
   more the narrator says `n-share` once, with the first pair, so "one for
   Naval, one for Misia" starts with the first bites when the recording is ready. A delayed line
   may start during shared eating, for up to 8 s. The last bite ends that wait. With one treat left nobody
   counts: the companion eats it. Then both are happy (1.3 s).
6. **Everything eaten.** When the child's cat has eaten the sixth treat, Mrs
   Helenka walks over to the companion on her row (behind it), puts her hand
   in her pocket (`pocket`, `hum-pocket`, as long as it is heard: 1.8 s
   without audio, at most 4 s) and holds it out (`give`); a treat falls in
   front of the companion (`obj-treat-drop` as it lands), which eats it
   (`cat-eat`) and is happy. She straightens up and goes back to her place.
   No hum, no narrator.
7. **Hints** while the child taps neither, with the model and the numbers of
   scene 2: 7 s after the wait began the child's cat nudges the bowl again
   (only while it rests at the bowl); 7 s later the companion licks its lips.
   As in scene 5, and by the same decision of the owner, there is no
   narrator step: `n-share` is the only line of scenes 5 and 6, and no new
   ones are made; the escalation ends with the self-start. After two rounds
   the cats share by themselves: 45 s with every hint shown at once, at most 71 s
   (`longestBowlWait()`). Every bite starts the wait afresh.

Both cats are the child's again as soon as they have eaten and been happy
(after the sharing, or after the treat from Mrs Helenka's pocket), also while
she is still on her way back; from then on the empty bowl stays on the floor
and answers no taps, and cats may stand in front of it again. The scene is
over once she is back at her place too. The room stays cloudy, and scene 7
begins.

No step waits for a sound, every stance is a contact stance under the
planner's escalation (scene 2), and the tests play both scenes' steps from
random places of both cats (`src/game/patch.test.ts`, `src/game/bowl.test.ts`).

## 7. Good night

Evening light. The cats return to the rug, Naval puts a paw on Misia and both
purr. Mrs Helenka puts a cardboard box with two holes on the windowsill. The
narrator says good night.

On the next launch that box stands in the room as a new toy. There is no other
memory across days in this preview.

**In the game today** (`GoodNightBeat` in `src/game/night.ts`, played out by
`RoomScene` and `KeepsakeView`):

1. **Free play** goes on for 20 s after scene 6, longer while the child goes
   on playing, and never ends before 4:36 of play time, so that no session
   ends before five minutes (the session budget, "How long it all takes");
   nothing announces what comes.
2. **Evening** comes by itself: the light cross-fades into `light-evening` in
   6 s (at once under reduced motion), the ambience into `amb-evening`. 1.5 s
   later Mrs Helenka walks below the window, reaches up (0.8 s) and closes it
   (`window-sash-closed`, as `compose.py`'s evening has it; `obj-window`, the
   cue of its opening, **stands in**), lowers her arms and walks to the spot
   from which she will place the box, a step from her place by the dresser.
   She walks behind the cats, also behind one on the windowsill.
3. **The cats go to the rug** by themselves 10 s after the evening began, or
   at once with a tap on a cat (its voice and a happy look) or on the rug
   (`onRug`, its drawn ellipse; the child's cat answers). Until then every
   other tap is free play's. It is a step of the story for both cats: the
   child's cat first, which sits down at its place, then the other
   (`REST_STANCES`, planned like scene 2's steps, from the windowsill, out of
   a jump, round each other). The story keeps both until they wake again
   (`TapQueue` rule 5): what they were on their way to do is dropped, and a
   tap that would move one is answered with its voice and a happy look, never
   kept. The toys go on answering.
4. **They lie down together**, sliding against each other as they do
   (`SLEEP_SPOTS`, nearer than any walk may end; Naval's row in front, so he
   hides nothing of Misia), and breathe as in scene 0. Then Naval's paw
   reaches over onto her side: no exported pose shows it, so `sleep` with the
   foreleg of `push` and half the paw bend of `reach-under` **stands in**
   (`pawPose`). Both purr (`cat-purr-two`, softly, until she has gone).
5. **The box.** 2 s later, both asleep and she at her spot (should the cats
   not have settled 10 s after they were sent to the rug, she does not wait
   longer), she reaches to
   the dresser (`pat-spot`, 1 s), turns to the window and the box with two
   holes (`box-two-holes`) is in her hands (`carry`): as with the bowl, no
   drawing shows where it comes from, so this **stands in**. She lifts it
   (`place-high`) and lowers it: the moment its bottom meets the windowsill at
   its place (layout.json; `placeSpot` works out where she must stand) it
   stands there and `obj-box-windowsill` is heard; should the scene never tell
   that moment, it is put there once her hands are down, 0.9 s later at the
   earliest. In her hands a tap on it is one on her; on the windowsill it is
   nobody's. It stays in
   front of her arms until her hand has left it.
6. **Good night.** She lets go once the box is heard out (1 s, at most 2.4 s),
   straightens up (0.9 s), nods and hums her two bars
   (`hum-helenka-goodnight`, as long as it is heard: 3 s without audio, at
   most 10.5 s); then the narrator says `n-goodnight`. The time available for
   optional humming leaves room for the spoken goodbye. Nothing in this scene cuts
   her voice or talks over it: the hum waits for a tender hum still heard, and
   the line for the hum as really played, also one that started late; a hum
   still not started 5 s after its turn is dropped, never heard late, and so is
   one that stands still (audio suspended while the page is shown) or has
   outlived its file, once its stalls add up to 5 s however often it resumes
   in between: it is stopped, so it cannot resume over the line. A voice that
   plays on is never cut. While
   a hum of hers is heard or on its way, a tap on her gets only the nod. A line that cannot be
   heard (no audio, still locked) is skipped at once; one whose file does not
   arrive within 8 s is dropped, never said late. 0.9 s after it has ended (4.2 s, at most 6 s; never before the line as
   really heard is over, and a line that stands still is dropped after 5 s)
   she walks out to the right, as she came in. When she is out of sight, past
   the edge of the view as it is then (should it have grown as she went, she
   walks on), she has left the room and the purring fades over 5 s. She never
   walks further than just past the right edge of the room art: where a very
   wide screen still shows her there, she walks on a few steps and fades out
   as she goes (0.8 s), so her exit takes the same time at most on every
   screen (`helenkaExit` in `src/game/helenka.ts`).
7. **The end.** The room stays quiet in the evening, both cats asleep and the
   box on the windowsill. While Mrs Helenka is still there, a tap on a sleeping
   cat gets a sleepy answer (it lifts its head with its eyes half open and
   sinks back, trilling softly). A tap elsewhere makes the nearest one twitch
   an ear, as in scene 0. No text or button asks the child to do anything.
   A tap on Mrs Helenka gets her tender hum and a nod until the box stands,
   then only the nod, so nothing cuts her good night short (a tender hum still
   heard plays out first). After she leaves, a tap on a sleeping cat wakes
   both cats and selects the one tapped. The box moves to the dresser as a
   toy, freeing the windowsill, and free play resumes in the evening light.
   The day starts anew on a new launch or reload.

Each of her steps waits until the one before has been seen through (her
change of pose, the closing sash, the box appearing), however late the frames
come: with frames over half a second game time runs ahead of the animations,
and the box would stand before she had lifted it.

With no tap at all scene 7 takes about 50 s, its 20 s of free play included,
and about a minute with sound. Nothing in it waits for a sound or a tap.

**The next launch.** The moment the box stands on the windowsill the device
remembers it: one value in local storage (`naval-i-misia:box`,
`src/game/keepsake.ts`), nothing else, which never leaves the device. Where
the storage cannot be used the game plays the same and remembers nothing. At
the next start the box stands on the dresser, right of the geranium
(`toyBox`): on the windowsill it would stand on the cats' perch, and the floor
belongs to the cats and the story. It hides a little of the pear print behind
it and is in no one's way. A tap on its drawing, or within 24 units of it on
the bare wall (not on the dresser or the geranium, and not where the story
takes the tap, as scene 2 does near the dresser), makes it rock (4 degrees, 1 under reduced motion) with the
sound of a tail swishing inside (`obj-box-tail`), and the child's cat, if it
rests and no step of the story needs it, looks up at it; while both cats sleep
in scene 0 it stays quiet like every toy. It does not count towards scene 1's
pacing. In the evening Mrs Helenka takes it from there and puts it back onto
the windowsill.

**Art still to come** (until then the stand-ins above): Naval asleep with a
paw on Misia; a cat peeking out of the box with two holes, for the toy.

**How long it all takes.** The session length aimed at is 5 to 10 minutes
(design principle 7), on every path. One session budget sees to it (the
lead's decision; `src/game/session.ts`), counted in play time since the room
started, which stands still while the page is hidden like everything else.

**Free play between scenes lasts while the child plays.** There are three
stretches of it: scene 1 before Mrs Helenka comes, the moments after the
comforting before the sun patch wanders, and those after the bowl before the
evening (`PlayStretch` in `src/game/story.ts`). Each real interaction, a tap
on a thing or a play that is over (the same ones scene 1 counts), moves the
stretch's end to its quiet time after it (10 s, 8 s and 20 s). When the child
stops tapping the story goes on after the quiet time, and with no tap at all
each stretch lasts as it always did. Nothing blocks a tap, nothing shows that
the story waits, and the hints and their escalation are as they were.

**One time for everything.** The story's clock, the room's animations
(tweens) and its timers all advance by the same step each frame: the frame
time Phaser hands the room, at most 0.1 s (`frameStep` in
`src/game/clock.ts`, wired in `src/scenes/frame-time.ts`). So every bound
below holds in the time the child sees the animations in, whatever the frame
rate: slow frames slow the whole room alike.

**The upper bound: nothing ends after 9:45.** One gate, the same for every
wait of the story (the wake-up's, both of the glasses, the box's, each wait
at the sun patch and at the bowl) and every stretch of free play: each ends
by itself at the latest when its end, plus what the rest of the story takes
from there with no tap, would no longer fit in 9:45 (`latestEnd` in
`src/game/session.ts`). The waits check it every moment (`HintRounds`), so
nothing that delays their hints can hold them past it: a narrator's file that
is slow or never arrives, a busy cat, a hint asked again while a file loads.
When it passes, the scene goes on exactly as it does with no tap. A request
the child made that would make a scene longer obeys the same gate: past it,
a tap on the bowl or the sun patch, also one made while a bite or a glide is
under way, is only answered (the cat's voice); it keeps nothing, starts
nothing and drops none of the cat's walks, and the scene's step comes by
itself, as with no tap. A request kept before the gate is carried out (the
budget leaves room for one bite after it). One rule decides every kept tap
(`keptTap` in `src/game/story.ts`): a tap is kept only when the story will
really carry it out. Late answers to hints therefore eat the
time left for play, and 20 s of the budget are kept for what sound adds, so
even then a session stays under ten minutes. The no-tap path is not cut
anywhere: every gate comes after the moment it reaches that point.

**The finale fits its 50 s.** From the evening on scene 7 has the 50 s the
budget gives it, whatever the screen and whatever the clips' lengths. Every
voice in it (her tender hum at a tap, her good night hum, the narrator's
line) is started only if it ends early enough that what must follow still
fits: a voice still on its way waited for (5 s), her pause before she goes
and her exit at its longest. The sound engine checks this the moment the
file is there to start, with its real length (`longest` in
`src/sound/events.ts`); a voice that would end later is not started at all,
never cut once audible, and a hum that does not fit leaves only her nod.

**The lower bound: nothing ends before 5:00.** The evening does not come
before 4:36 of play time, 5:00 less scene 7 at its shortest (24 s); the last
stretch of free play simply lasts until then, the cats playful, nothing
shown, every tap answered. With it the earlier rule that held a stretch only
after a scene the child had played is gone: the budget bounds every path, so
it has nothing left to do.

The rests the budget works with (`NO_TAP_REST`) are the no-tap per-scene
table below plus 20 s for sound. Paths in play time (`src/game/session.test.ts`
runs them through a pure model of the story built from the timings, from
`PlayStretch` and from the gates themselves, and checks 5,000 random paths
besides: slow or never-arriving narrator files, busy cats, late answers,
constant play, kept bites, taps before, at and after each gate; the shortest
and mixed paths were measured once in e2e on the stopped clock, without
sound). Every path must end at 5:00 or later and leave the 20 s for sound
within 9:45:

| Path               | The child                                                                                                   |        Model | Measured |
| ------------------ | ----------------------------------------------------------------------------------------------------------- | -----------: | -------: |
| No tap             | taps nothing                                                                                                |        548 s |  545.3 s |
| Shortest           | does every ask at once, three quick taps in scene 1, no play                                                |        300 s |  302.3 s |
| Always playing     | does every ask at once and never stops playing                                                              |        559 s |        – |
| Late, then playing | answers every ask just before it would go on by itself, plays all the time                                  |        564 s |  568.8 s |
| Play, slow glasses | plays until the gate in scene 1, then ignores the glasses, whose hint lines never arrive; the rest at once  |        413 s |        – |
| Around each gate   | hints never end; answers every wait just before, at or after its gate, keeps every bite, plays all the time |        564 s |        – |
| 5,000 random paths | any mix of the above                                                                                        | 300 to 565 s |        – |

With sound the finale takes some 12 s longer: her hum and the narrator's line
are heard to their end.

The no-tap path, scene by scene, in seconds of play time: the waits the story
times by the clock (every hint shown or skipped at once), what walks and
animations add to them, and what the stopped-clock run measured:

| Scene                                                 | Waits by the clock | Walks and animations |  Measured |
| ----------------------------------------------------- | -----------------: | -------------------: | --------: |
| 0 Wake-up (two hint rounds, then it starts by itself) |               65.0 |                  0.0 |      64.5 |
| 1 Free play (until Mrs Helenka comes at the latest)   |               60.0 |                  0.0 |      60.0 |
| 1 Mrs Helenka enters                                  |                2.7 |                  6.0 |       8.5 |
| 2 The glasses (two waits of two hint rounds)          |              118.0 |                 10.0 |     128.0 |
| 3 Sun and gust                                        |               10.5 |                 14.0 |      24.0 |
| 4 Comforting (one wait of two hint rounds)            |               63.4 |                  4.0 |      67.0 |
| 5 The sun patch (two hint rounds, then four catches)  |               70.4 |                 12.0 |      81.5 |
| 6 One bowl (two hint rounds, then the sharing)        |               50.2 |                 12.0 |      62.0 |
| 7 Good night (until she has gone)                     |               40.4 |                  9.0 |      48.5 |
| **All**                                               |          **480.6** |             **67.0** | **544.8** |

The hints are what was shortened to fit (7 s to the first, 7 s between,
12 s quiet after a round, where it was 9, 9 and 24 s); every hint step, the
order they escalate in and both rounds stayed, and a child who taps meets
the same timings as before.
