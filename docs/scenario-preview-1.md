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

## 0. Wake-up

Both cats sleep on the rug. The narrator asks who the child wants to be.
Tapping a cat picks it; the other becomes the companion and follows.

## 1. Free cat play

Everything reacts to a tap:

- the yarn ball rolls;
- the cat jumps onto the windowsill;
- a cup falls off the shelf with a clink and rolls away — it never breaks;
- a tail sticks out of a cardboard box and wags;
- tapping the other cat gives a head bump and a purr.

Mrs Helenka enters after any two or three interactions, or after about a
minute at the latest.

**In the game today:** the yarn, the cup, the windowsill and the head bump
work as described. The cup stays on the floor until the room starts again.
The box answers with a wobble and the tail sound, because there is no art yet
for a tail sticking out of it: the cats' own tails would show a third Naval or
Misia while both stand in the room.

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
takes there. There she opens scene 2 as quiet acting until the glasses play
exists: she touches her nose, pats the dresser right beside the geranium
where her glasses usually lie, mumbles
puzzled, and stands still for a while before the next round. When the
device asks for reduced motion she searches once and then stands still, as
the cats leave out their decorative idles then. A tap on her
gets a tender hum and a nod. Bending down by the dresser is left to scene 2
proper. Until then the room already shows scene 2's start: only the red
temple arm of the glasses sticks out from under the dresser (`glasses-peek`),
and the basket stands at its default place in front of the gap, hiding the
arm's end (`BLOCKING_PROPS` in `src/game/room.ts`); the whole glasses are not
drawn.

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

## 3. Sun and gust

Mrs Helenka puts the glasses on and is delighted. She strokes the cats, opens
the curtains and the window, and sunlight comes in. A gust tugs the curtain;
the companion cat is startled and hides in the cardboard box, ears flat, eyes
visible.

## 4. Comforting (empathy)

One tap on the box is enough: the child's cat lies down next to it and purrs.
Keeping the finger down deepens the purr (optional). The companion comes out
and gives a head bump.

**Hints, if the child does not tap the box:**

1. The box trembles slightly.
2. The child's cat looks at the box.
3. The narrator says one short line suggesting the friend is scared.

## 5. Sun patch

A patch of sunlight moves across the floor; both cats chase it on tap. After
three or four catches the sun dims and a bowl is heard being set down.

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

## 7. Good night

Evening light. The cats return to the rug, Naval puts a paw on Misia and both
purr. Mrs Helenka puts a cardboard box with two holes on the windowsill. The
narrator says good night.

On the next launch that box stands in the room as a new toy. There is no other
memory across days in this preview.
