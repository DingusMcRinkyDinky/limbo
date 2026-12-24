# The command line in detail

Convert files from a terminal, with the same rules the page uses. Back to the [overview](../README.md).

## Setup

```sh
uv venv .venv && uv pip install -e . pytest
.venv/bin/python -m pytest -q
```

Tests: `tools/check.sh` runs everything, the Python tests and then the browser tests in
`tests/browser` (a real page in headless Chromium through Playwright, about 80 seconds on 8
workers; they serve the object library from a local copy in `~/src/limbo-objects` when there is
one). The deploy runs them too, on the alpha, and leaves /alpha/ out if any fail.

## Usage

```sh
# what is in a file (.anim, .bvh, text or binary .seq, .rwx)
limbo inspect samples/angry_walk.anim samples/helmut.rwx

# convert for a specific avatar: limb set, size and ground fit come from the .rwx
limbo convert samples/angry_walk.anim --avatar samples/helmut.rwx -o out --preview --ground plant

# every format (text, binary, DirectX-text in subfolders)
limbo convert walk.anim --avatar hero.rwx --format all -o out

# no avatar file: stick figure of a given height, or a series of heights
limbo convert walk.bvh --height 1.6 --ground offset -o out
limbo convert walk.bvh --heights 1.4:2.2:0.1 -o out
```

Open `out/<name>.preview.html` in a browser (needs internet access for three.js).
Drag to orbit, right-drag or shift-drag to pan, wheel to zoom, arrow keys pan,
PageUp/PageDown zoom, space plays or pauses; the view buttons (front, back, side,
top, feet, reset) line the camera up quickly. The notes box collapses on click. The height slider rescales the
translation live; the clearance readout shows how far the lowest point is above
the floor and turns red when the avatar goes through it.

`--floor-ref all|stance|flat` chooses what touches the floor (default: the lowest
point of anything; the foot rules ignore a rigid swing foot's toe dip).

Ground modes: `none` leaves the pelvis as converted, `offset` lifts the whole
sequence so the lowest point just touches the floor, `flat` lifts by a constant
taken where a foot is flattest, `plant` glues the lowest point
to the floor at every key (right for walks and idles, wrong for jumps), `contact`
does the same only while the Second Life figure has a foot on the ground and lets
flight phases keep their arc (the recommended mode), `fit` finds the up/down
amplitude that keeps the feet steadiest and then lifts.

Why scaling alone is not enough: the pelvis height that keeps a foot on the floor
is the leg's forward kinematics, which depends on the avatar's thigh, shin and foot
proportions. `plant` and `contact` derive the pelvis curve from the target avatar's
own geometry instead of scaling the source curve; the page's "plant feet" box does
the same live. With "plant feet" on, the up/down factor still shapes flight phases
(runs, jumps); it is grayed out when the whole sequence is in contact. `--bob 1.3`
scales the up/down motion by taste; `--guess-source` estimates the leg length the
animation was made for (walks/idles only). The page checks the whole sequence and
shows one verdict (through the floor / never touches / grounded) and the two
extremes, the deepest and the highest moment, each with a button that jumps there. The page also guesses the bounce scale that keeps the
feet steadiest ("Use guess" applies it). The floor is set in the Set floor window. A tick box, "Snap footfalls onto the floor", turns
snapping on for the whole clip (its options follow below); otherwise "[by joint | by geometry]
here" sets the floor once, from one moment: by joint puts a foot's ankle at the height it has
above the floor when the avatar stands at rest (the foot as if flat, so a pitched toe
may still dip and the result line says so); by geometry puts the lowest vertex on the
floor (a pitched toe counts); "here" does it at the current moment by setting Set
floor's own floor offset (shown in the window, with a reset), separate from the Lift
slider. Snapping: "Each footfall of [either foot | the left foot | the right
foot], found where its joint comes within [3] cm of its lowest point in the clip, is
snapped onto the floor by its [joint | geometry]; between footfalls the snap fades
from one to the next"; footfalls are always found by the joint (the lowest moments
of a pitched toe are mid-swing, not footfalls); "here" is grayed. Below that, three
foot fixes, each a tick box that stays live while the numbers change: keep the toes
out of the floor as the foot rolls off behind (letting them sink up to N cm), filter
out bounces (a foot that touches down, lifts a little and touches down again stays
down, or stays up), and level each foot while it is down and nearly flat. The Lift
slider is the user's own extra on top of whatever Set floor does, in every mode. Set
floor's "show original" hides everything it does (the offset or the snapping, and the
foot fixes); the Lift and hand-made corrections stay. The window and its button get
an orange edge while Set floor is changing the clip.
"Locate frame": "[either foot | the left foot | the right foot | the whole avatar] at its
[lowest | highest] point, measured by [joint | geometry], now" scrubs there and
pauses, always, whatever the floor mode; a result line says what you are looking at,
naming the foot that is actually down, with the clip's extremes as links; "either
foot" always means the foot whose joint is lower at that moment (the down foot), and
with "highest" the foot that is up. Moments within 0.5 mm of an extreme count as
equal; that happens when snapping holds a foot on the floor for a whole footfall,
and then Skip takes the moment where that foot is flattest (then the one lowest
without snapping, then the earliest). Changing a word changes nothing by itself. A clip whose pelvis travels steadily in
one direction is locked in place on load. When the result looks right, "download .seq"
writes the file straight from the page with height, up/down, lift and the plant
curve baked into the pelvis, as text AWSQ, LifeForms binary or DirectX text
(same limb names); "command" shows the
`limbo convert` flags that reproduce the same settings for a scripted run.

Formats: `text` (AWSQ, AW 3.3+), `binary` (LifeForms, 30 fps, pelvis translation only),
`dx` (DirectX-text, AW 5.1+ skinned avatars; the first key is always neutral; try
`--dx-conjugate` if rotations come out mirrored in-world).

Files are read as the original Active Worlds program reads them. Where that program would refuse a
sequence or play it wrong, Limbo opens it all the same and says why: beside the file's name in the
app, and as `PROBLEM` in `limbo inspect`.

Frame: avatar files face +Z with the left arm at +X, and text sequences use that same
frame. Binary (LifeForms) sequences are left-handed, z mirrored; they are converted
when read and written. This was established on 14 official walks: only this reading
gives forward-bending knees, hips twisting with the leg swing, the swing-side hip
dropping and the pelvis swaying over the standing foot, for both formats. the "⟲ 180°"
button beside the view buttons shows the other reading anyway, and "Lock in place" (in
the settings, ⚙: auto, on or off) drops the
horizontal pelvis travel so a walk stays on the spot (baked into the saved file too).

Name styles: `auto` (default: `classic` for `.rwx` avatars, `cav` otherwise),
`classic` (`lfshoulder`), `aw_classic` (`aw_lfshoulder`), `cav` (`aw_shoulderl`),
`dx` (`aw_shoulder_l`).

Defaults assume an Active Worlds browser from 5.1 on: a neutral key at 0 ms with the
first pose at 1 ms, CAV names unless the avatar is a classic `.rwx`. For older
browsers use `--no-neutral-first --names classic`.
