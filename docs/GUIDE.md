# The browser app in detail

Everything the page can do, in one place. Back to the [overview](../README.md).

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
The tools sit in a column of icons left of the view: Adjust a limb, then Locate frame,
Set floor, Loop seam and Motion. Hover one for what it does (and what it is doing to the
clip: a dot on its icon means it changes the clip, an orange dot that the loop jumps);
the » button at the bottom shows their names, and the top button hides the side panel to
give the view more room. A second column right of the view holds the views (front,
side, top, feet, reset) and "Turn 180°"; its « button shows their names. The timeline runs
under both columns. The bar above the view holds the selected tool's everyday
controls; its "More options…" (or similar) link opens the tool's full window, where every
setting is spelled out. Undo, redo and the settings are at the right end of that bar.
Messages ("Saved…", "Bridge applied…", an error) show for a few seconds just above the
timeline; an error stays until you click it. The selected tool decides what a click on a
joint does: Adjust a limb opens it, Motion takes it as its joint, Locate frame finds it;
Set floor and Loop seam leave joints alone. The joint the selected tool is on is white.
A click inside a tool's window selects that tool, and the selected tool's window has its
title bar lit. Escape (or a right-click) while dragging a value puts it back where the drag
started; Escape in a number box puts back the number it had when you clicked into it.

The timeline under the view has three handles: the round playhead and two brackets
that set the part that plays and is saved (they snap to keyframes; hold Alt for any
time, or type the times). Saving cuts the clip there, with exact keys at the cuts and
time starting at 0. The Loop seam tool says
whether the end pose meets the start pose; its icon gets an orange dot when the loop jumps
and an amber one while a bridge is previewed or applied. Its window lists every
jumping limb with its own estimate of the missing time; jump to the end or start pose,
let it alternate between them, or play the seam slowly (how far each side and how slowly
can be set). When the motion runs on through the loop point but a step is missing (the
limbs skip ahead and agree on how much time is missing), it offers a bridge: a short
stretch after the end in which every limb moves on into the start pose at the speed it
has there. The bridge is first a preview ("remove", "apply"); applying makes it part of
the clip: the clip is cut to the brackets, the bridge is added and the timeline grows;
"undo bridge" restores the clip from before. Its "show original" plays the loop without
the bridge. Adjust a limb, Set floor and Loop seam each have a "show original"; the
banner at the top says what is hidden, and O flips the one in the window used last. Motion (a tool) adds a rotation or an offset to a joint (the joint comes from the same
searchable list as Locate frame's, with its own favourites, or from a click on it in the
view; the pick button waits for that click with a cross-hair and lights up the joint under
it). "and" adds the same motion to a second joint, its mirror at first, "mirrored" with left
and right reversed. The amount is three numbers: yaw, tilt and roll in degrees, applied one
after another in the joint's own frame (as the curves read them back; past 360° it turns
round more than once), or left, up and forward in cm. An offset moves along the directions
the joint faces after the motions before it, so a turn that stays steers the moves after it.
On the joint in the view, rings show the three turns (green yaw, red tilt, blue roll; drag
round one to change that number) and an arrow where the joint's bone points at the full
amount: drag it to aim, Ctrl+drag to twist along the bone; "the arrow aims" keeps whole
turns already typed in and adds none, "counts turns" counts them as it goes round. For an
offset, an arrow along each direction and one to where the joint moves to, all draggable.
Escape or a right-click while dragging puts it back; "rings and arrow" hides them. Add (or Update) keeps the motion and sets the amounts back to 0. "reset" in the window's
title bar sets its choices back to how they start (the added motions stay); "remove all", over the list, removes every
added motion (undo, at the top or Ctrl+Z, brings them back). The shape
says how much of the amount applies at each moment (1 = all of it), over the selected range,
the whole clip or times you type, and then "goes back" (adds nothing after its range) or
"stays": a steady change, a wave, a bob, an ease in and out, your own formulas (saved with
"save as…", listed first, × removes one), or a formula you type in u (0 to 1 across the
range) and t (seconds); a typed formula that is one of the shapes shows its name. "insert ▾"
lists every word a formula understands, each with what it means, and puts the one you pick
where the cursor is. "preview" (in the bar and the window) shows the motion as you change
it, before it is added; Add keeps it. A formula can use the joint's own values at that
moment, tilt, roll, yaw (degrees) and left, up, fwd (cm), as the sequence has them with
the limb adjustments but before Motion, and another joint's as head.tilt, pelvis.up and
the like: with tilt 1° as the amount, 0.5*tilt makes a joint swing half as far again;
with up 1 cm, 0.3*pelvis.up adds a little of
the hips' bob to the head. Each is listed with an on/off box, edit and remove;
the window has reset, "remove all" and its own "show original"; saving bakes them in with a
key every 1/30 s. "Fit as a walk", in the Fit section, does the usual steps for a walk in
one go (bounce from its guess, snapping footfalls, toes kept out of the floor). A click on the view starts and stops playback; a drag turns the camera.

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
a label looks along that axis.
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

Second Life joints without a limb on the avatar (fingers, face, chest and collars
when the avatar lacks them) travel in the `.seq` under their Second Life names, which
Active Worlds ignores, and come back exactly when saving to Second Life. Limbs only
Active Worlds has (hair, glasses, extra spine bones) go into a `.bvh` under their own
names, which the uploader skips; a `.anim` leaves them out, because the uploader
refuses a whole `.anim` if any joint name is unknown to it (the save says which were
left out).

Saving for Second Life follows the viewer's own uploader: hands relaxed, 0.3 s ease
in and out, priority 4. Second Life takes animations of up to 60 seconds; for a
longer one, select a part on the timeline and save that. The neutral key at 0 ms
(the Active Worlds 5.1 habit) is dropped, so Second Life does not flash the standing
pose at the start of every loop.

Skinned avatars are drawn as a mesh that bends with the bones. They stand in a T-pose,
the classic ones with arms down, so a sequence made for one kind holds the arms wrong
on the other.

## Locate frame

Finds the moments something is at its lowest point, its highest point or halfway between
the two, in the part that plays. "Find" opens a list to search: the feet and the whole
avatar (measured as Set floor measures them, by the joint or by the geometry), the toes or
the ankles of either foot (whichever is lower), and every joint of the avatar by name or
tag. Star the ones you use most; the toes and the ankles start as favourites. ◀ and ▶ step
through every time it happens (each footfall, say), Go jumps to the lowest or highest of
all, and "details…" says how high it is at the playhead and over the clip, with every
moment found as a link.

## Set floor

"Floor here" moves the floor so that the lower foot (by its joint or its geometry) or the
lowest point of the whole avatar touches it at the moment shown. Snapping footfalls and
the foot fixes are below.

## Settings

The settings button (the sliders icon, right of undo and redo) opens the display settings: the skeleton (on or off, and
where it stands: on the avatar, beside, behind, or only the skeleton, with the distance),
the joint axes (the small arrows on each joint), the overlay of the Second Life source,
"Lock in place" (auto: locked when the clip travels steadily in one direction; on; off),
and "remember window positions" with a button to forget them. They are kept in this
browser for the next visit. "Turn 180°", in the view toolbar, turns the avatar half a
turn for files that follow the other convention.

## Foot fixes (Set floor, while snapping)

- Keep the toes out of the floor as the foot rolls off behind: the foot is tilted back just
  enough that the toes rest on the floor (letting them sink up to N cm).
- ... and the heel as it lands in front: the hip and knee bend a little so the heel rests on
  the floor while the toes stay up.
- Filter out bounces: a foot that touches down, lifts a little and touches down again stays
  down (or stays up); the hip and knee bend, so the leg keeps its length.
- Level each foot while it is down and nearly flat.
