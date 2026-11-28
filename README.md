# limbo

Converts Second Life animations (`.anim`, `.bvh`) to Active Worlds sequences (`.seq`),
fits the pelvis motion to the avatar that will play them, and writes an HTML preview
that shows the Second Life source next to the Active Worlds result.

Status: early. The axis mapping and limb folding are verified against the source
material and the preview, not yet in-world. See `PLAN.md`.

## Browser app (offline, both directions)

```sh
.venv/bin/python tools/fetch_vendor.py   # once: downloads Pyodide, three.js and the font into app/vendor (15 MB)
.venv/bin/python tools/build_app.py      # packs the Python package into app/limbo.zip
limbo serve                           # opens http://127.0.0.1:8765/ in your browser
```

The app runs entirely in the browser: the Python package runs as WebAssembly
through Pyodide, nothing is uploaded anywhere, and once `app/vendor` is in place
no network is used at all. The local server exists only because browsers refuse to
load WebAssembly from a bare `file://` page. The same folder can be put on any
static web host for others to use.

In the app: drop a `.anim`, `.bvh` or `.seq`, or pick an avatar and a sequence from the
Active Worlds object paths hosted at
[limbo-objects](https://github.com/DingusMcRinkyDinky/limbo-objects) (the official path and
the megapath): the pickers follow the object path's `avatars.dat`, with its sections (the
browser's submenus), each avatar's own motions and gesture groups, and a search box. Everything fetched from the library is kept in the browser's own storage, so
each file comes over the network once. Skinned avatars (.x) wear their own images from the
object path (Texture: its own images / checkered / none, under the avatar); the bundled
OCM avatars carry their images; a model you add can bring its own: drop its images
together with it, or a zip of the model with its images (those are used first, and only
missing ones are looked up online). .rwx textures are not read yet. An "OCM (bundled)" tab offers the OCM material
that ships with limbo (it is on neither path). "This
avatar" lists everything the object path's `avatars.dat` assigns to the chosen avatar
(motions such as walk and wait, and gestures in their groups). Then
choose an avatar (nine from the official set are bundled, the hoverbike and
two skinned ones among them, or add your own `.rwx` or `.x`), adjust the fit, and save as Active Worlds `.seq` (text,
binary or DirectX) or as Second Life `.anim` or `.bvh`. A `.seq` loaded on the
Active Worlds side can be saved to Second Life, which undoes the avatar fit.

Avatars: classic tagged RenderWare `.rwx`, and skinned DirectX `.x` in all its forms
(text, binary and both compressed variants). Sequences: text, binary and DirectX `.seq`
(as exported from Blender for skinned avatars). Some OCM avatars and sequences
(arcticice.net/Mirror) are bundled for now, among them a horse, a cat, dances and a sit. The official skinned avatars are served
under `.x` names but are really Assimp binary dumps (`.assbin`), which are read too.
The timeline under the view has three handles: the round playhead and two brackets
that set the part that plays and is saved (they snap to keyframes; hold Alt for any
time, or type the times). Saving cuts the clip there, with exact keys at the cuts and
time starting at 0. The Loop seam tool (top left, next to Set floor and Skip to) says
whether the end pose meets the start pose; its button turns yellow when the loop jumps
and gets an orange edge while a bridge is previewed or applied. Its window lists every
jumping limb with its own estimate of the missing time; jump to the end or start pose,
let it alternate between them, or play the seam slowly (how far each side and how slowly
can be set). When the motion runs on through the loop point but a step is missing (the
limbs skip ahead and agree on how much time is missing), it offers a bridge: a short
stretch after the end in which every limb moves on into the start pose at the speed it
has there. The bridge is first a preview ("remove", "apply"); applying makes it part of
the clip: the clip is cut to the brackets, the bridge is added and the timeline grows;
"undo bridge" restores the clip from before. Its "show original" plays the loop without
the bridge. Adjust a limb, Set floor and Loop seam each have a "show original"; the
banner at the top says what is hidden, and O flips the one in the window used last. Motion (a tool) adds rotations or offsets to a joint (or the whole avatar) over the
selected part or the whole clip, each defined by a formula in u (0 to 1 across the part)
and t (seconds): pick a shape (a steady change, a wave, a bob, an ease in and out) with an
amount and repeats and it writes the formula, or type your own (+ - * / ^, brackets, pi,
sin, cos, abs, min, max, sqrt, ...). A formula can use the joint's own values at that
moment, tilt, roll, yaw (degrees) and left, up, fwd (cm), as the sequence has them with
the limb adjustments but before Motion, and another joint's as head.tilt, pelvis.up and
the like: 0.5*tilt makes a joint swing half as far again, 0.3*pelvis.up adds a little of
the hips' bob to the head. Each is listed with an on/off box, edit and remove;
the window has reset with undo and its own "show original"; saving bakes them in with a
key every 1/30 s. Actions (a tool) are one-click changes: "Fit as a walk" (bounce from
its guess, snapping footfalls, toes kept out of the floor). A click on the view starts and stops playback; a drag turns the camera.

The avatar's skeleton is drawn on it (a dot per joint with small red, green and blue
axis arrows; "on the avatar" puts it on the avatar instead; "joints only" hides the
surface); with a Second Life file the three stand in a row: source, avatar, skeleton.
Clicking a dot opens the limb panel, and the selected joint gets three rings in the axis
colours. The panel has two tabs: "Whole clip" (amber, the whole timeline tinted) and
"This key" (cyan, only that key's reach tinted); fields are coloured by axis (red
side-to-side: tilt, left; green up: yaw, up; blue front-to-back: roll, forward). Above
the timeline, the selected limb's tilt, yaw and roll are drawn as curves with its keys
as dots and the original faint behind any adjustment. PageUp and PageDown step to the
previous or next key (the selected limb's, or any key), wrapping round; the scroll wheel
zooms. While "show original" is on, a striped banner at the top says so. A small direction gizmo
in the top-right corner turns with the camera (red left, green up, blue forward); clicking
a label looks along that axis, and the view buttons sit under it.
"texture: checkered" draws a checker pattern stuck to the surface, so turning parts such
as eyes show.
Clicking a dot opens a small panel over the view: the limb (and, ticked by default, its
mirror, with left and right reversed) turns [×0.6] times as far around its average or
standing pose, then tilted by fixed angles; and moves [×1] times as far around its average
or standing place, then shifted by fixed centimetres. Each scale can also be set per axis (yaw, tilt, roll; left, up,
forward) by unticking "same for all axes". A weight slider under each scale moves the scaling toward
one end of the limb's main swing (forward or back, left or right; the middle scales evenly).
The two scale groups are global (the whole clip). While paused, "At this moment" rotates
and/or offsets the limb at one moment: smooth (fading out over
±N ms, ignoring where the keys are) or keyframe (on one of the limb's keys, blending to the
neighbouring keys, so only that key changes). Keyframe mode is the default; in it a key can
also be moved in time (typed, by dragging "Move this key to", or by dragging its tick),
between its neighbours, for that limb only. The selected limb's keys show as cyan ticks on
the timeline, matching the panel's cyan edge, and its corrections as diamonds. "show original" flips the view to the
unadjusted clip. Every value can also be changed by dragging its word (yaw, tilt, Scale, …)
left or right; Shift is finer, Ctrl coarser, double-click resets.
Switching to another avatar keeps the adjustments and the cut; a new animation starts clean. Adjusted limbs are listed in the panel,
drawn in blue, and baked into the saved file.

Nothing is dropped between the two worlds: Second Life joints without a limb on
the avatar (fingers, face, chest and collars when the avatar lacks them) travel in
the `.seq` under their Second Life names, which Active Worlds ignores, and come back
exactly when saving to Second Life; limbs only Active Worlds has (hair, props) are
written into the Second Life file under their own names. Whether the Second Life
uploader accepts such names is still to be tested.

Skinned avatars are drawn as a mesh that bends with the bones. They stand in a T-pose,
the classic ones with arms down, so a sequence made for one kind holds the arms wrong
on the other.

## Setup

```sh
uv venv .venv && uv pip install -e . pytest
.venv/bin/python -m pytest -q
```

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
"Skip to [either foot | the left foot | the right foot | the whole avatar] at its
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

Frame: avatar files face +Z with the left arm at +X, and text sequences use that same
frame. Binary (LifeForms) sequences are left-handed, z mirrored; they are converted
when read and written. This was established on 14 official walks: only this reading
gives forward-bending knees, hips twisting with the leg swing, the swing-side hip
dropping and the pelvis swaying over the standing foot, for both formats. "turn 180°"
in the transport bar shows the other reading anyway, and "lock in place" drops the
horizontal pelvis travel so a walk stays on the spot (baked into the saved file too).

Name styles: `auto` (default: `classic` for `.rwx` avatars, `cav` otherwise),
`classic` (`lfshoulder`), `aw_classic` (`aw_lfshoulder`), `cav` (`aw_shoulderl`),
`dx` (`aw_shoulder_l`).

Defaults assume an Active Worlds browser from 5.1 on: a neutral key at 0 ms with the
first pose at 1 ms, CAV names unless the avatar is a classic `.rwx`. For older
browsers use `--no-neutral-first --names classic`.
