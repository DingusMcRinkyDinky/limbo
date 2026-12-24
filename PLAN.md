# Plan: Second Life animations → Active Worlds .seq

Status: 2026-11-27. Phase 0 done (parsers, inspect, tests). Phase 1 code done
(convert, preview, ground fitting); in-world calibration still open.

## Goal

A command-line tool (Python, no heavy dependencies) that

1. reads Second Life animations: internal `.anim` (binary) and `.bvh` as exported for SL,
2. writes Active Worlds sequences: HamFon text `.seq` (AWSQ), LifeForms binary `.seq`,
   and later the DirectX-text `.seq` used by newer AW builds,
3. maps bone names to either Active Worlds naming standard (classic `lfshoulder`
   or CAV/Delta `aw_shoulderl`), adapting to what the target avatar actually has,
4. rescales translation so an animation fits an avatar of a given height, and can
   write a whole series of `.seq` files for a range of heights,
5. produces a self-contained HTML preview (three.js) that plays the converted
   sequence on a 3D avatar next to the original, so axis and mapping mistakes are
   caught before testing in-world.

Later: give the project a fun name and add a note to the Obsidian vault (the user
allowed diverging from the vault's project guidelines if sensible). Deferred until
something works.

## What we know about the formats (verified sources)

Reference copies live in the session scratchpad (`ref/`); the facts below are what
matters for implementation.

### Second Life `.anim` (binary, little-endian)

Source: wiki "Internal Animation Format" + the viewer's `scripts/content_tools/anim_tool.py`
and `llkeyframemotion.cpp`.

- Header: `U16 version=1, U16 sub_version=0, S32 base_priority, F32 duration`,
  `emote_name` (NUL-terminated string), `F32 loop_in, F32 loop_out, S32 loop`,
  `F32 ease_in, F32 ease_out, U32 hand_pose, U32 num_joints`.
- Per joint: name (NUL-terminated), `S32 priority`, `S32 num_rot_keys`, rot keys
  `U16 time, U16 x, U16 y, U16 z`; `S32 num_pos_keys`, pos keys `U16 time, U16 x, y, z`.
- Then `S32 num_constraints` and 86-byte constraints (ignored for AW).
- Quantization (llquantize): `value = u16 / 65535 * (hi - lo) + lo`; time range
  `[0, duration]`, rotation `[-1, 1]`, position `[-5, 5]` metres. Values with
  `|v| < (hi-lo)/65535` snap to zero. Encoding is `floor((v - lo) / (hi - lo) * 65535)`.
- Rotation = quaternion (x, y, z) with `w = sqrt(max(0, 1 - x² - y² - z²))`
  (the viewer packs with w ≥ 0). Rotations are joint-local, relative to the rest
  pose. All SL rest rotations are identity, so each joint's rotation axes are the
  avatar axes: +X forward, +Y left, +Z up.
- Position keys are offsets from the rest position in metres. In practice only
  `mPelvis` has them (sample: x≈+0.04 constant, y 0.02–0.10, z −0.16–0.00).
- Checked on the sample `OMY Angry Walk`: 54 joints (Bento hands included),
  1.4 s, looped, 43 keys per joint, 0 constraints, parses to the byte.

### Second Life `.bvh`

Source: `llbvhloader.cpp` (current viewer). The old `anim.ini` table is gone; the
viewer now builds the joint map from the aliases in `avatar_skeleton.xml`.

- Joint names are SL names (`mPelvis`, `mTorso`, …) or aliases (`hip`, `abdomen`,
  `lCollar`, `lShldr`, …). Root must be `hip`/`mPelvis`.
- Y-up, inches. Frame matrix is the same for every joint: rows (0,1,0), (0,0,1), (1,0,0),
  i.e. BVH (x, y, z) → SL (z, x, y): BVH Z → SL X (forward), BVH X → SL Y, BVH Y → SL Z.
- Frame 0 is the reference pose and is dropped; the last frame only terminates
  the interpolation. Pelvis rotation and position are made relative to frame 0.
- `outRot = frameRot⁻¹ · inRot · firstFrameRot⁻¹ · frameRot`, Euler order from
  CHANNELS (sample: `Zrotation Xrotation Yrotation`), positions ×0.02540005.
- Only joints with 6 channels get position keys.
- The sample BVH is the Bento skeleton with `mSpine1..4` and face joints
  (hip offset 42.0079 inches, 0.0333 s frames).

### Second Life skeleton

`avatar_skeleton.xml` (vendor a copy): 133 bones with rest positions, needed to
draw the source avatar in the preview and to compute heights. Default pelvis height
1.067 m; pelvis→skull top ≈ 1.76 m.

### Active Worlds text `.seq` (AWSQ, HamFon, AW 3.3+)

Source: xelagot `seqspecs.html` (fetched), DeltaWorldsTools `seq.py` (in-world calibrated).

```
AWSQ Version=1 Limbs=7 Duration=4633
pelvis frames=4
0 0.000000 0.000000 1.000000 0.0000 0.0153 0.0000 -0.0043
...
```
- Per key: `time_ms  axis_x axis_y axis_z  angle_deg  tx ty tz  [sx sy sz]`.
  Rotation is axis-angle, relative to the limb's rest rotation, applied about
  the limb's own pivot; translation moves the pivot relative to the parent.
- Every limb needs ≥ 2 keys (1000 at most), a key at 0 ms and the last key at 0 < t ≤ Duration.
  The original program moves the first key to 0 and the **last key to the end**, in all three
  formats, so a joint that is done early needs one more key at the end (Limbo writes it).
- `Limbs=` counts the joints Active Worlds knows. It passes over other names, and refuses the file
  when it finds fewer than half (rounded down) of the number promised.
  Limbs may have different key counts and times. CRLF line endings, ASCII,
  comments `#`/`//`, separators space/tab/comma. Scale is parsed but ignored by AW.
- Axes (DeltaWorldsTools calibration, confirmed by Helmut's geometry):
  **+X = avatar's left, +Y = up, +Z = forward.** Translation unit: metres
  (xelagot says metres for binary; DWT's 0.5 "metre" hop test worked. Verify once in-world.)
  The original's own code takes the numbers as they stand, in units of 10 m, on classic `.rwx`
  bodies, and as metres on skinned ones; binary files are in metres on both. Limbo reads and writes
  metres everywhere, see the open questions.
- Working convention from DWT: key at 0 ms is the neutral pose, first real pose at 1 ms.
- Limb names, classic standard (no prefix): `pelvis back neck head rtsternum rtshoulder
  rtelbow rtwrist rtfingers lfsternum lfshoulder lfelbow lfwrist lffingers rthip rtknee
  rtankle rttoes lfhip lfknee lfankle lftoes neck2 tail..tail4 obj1..3 hair..hair4
  rtbreast lfbreast rteye lfeye lips nose rtear lfear`, later `back2 chest`,
  per-finger `lf1finger1`… AW ignores unknown names; missing limbs just don't move.
- CAV/Delta standard: `aw_` prefix and side suffix (`aw_shoulderl`, `aw_hipr`).
  Alias table is on the AW wiki "Skinned avatars" page (DWT `_CAV_TO_SEQ` has it).
  DX exporter example uses a third spelling `aw_shoulder_l`. In-world (DWT notes):
  a CAV avatar played both `lfshoulder` and `aw_shoulderl`; a "Sile"-template
  avatar only `aw_shoulderl`-style/`aw_lf…` names. So: output naming must be a switch.

### Active Worlds binary `.seq` (LifeForms)

Source: xelagot. Big-endian. Header `7F7F7F79|7A`, `U16 total_frames` (30 fps),
`U32 num_joints`, model name and root-joint name (U16 length incl. NUL + bytes).
Per joint: name, `U32 16`, `U32 nframes`, then `U32 frame, F32 w, x, y, z`
(quaternion relative to rest; frames start at 1). Then `U32 num_blocks` and blocks:
1–3 = pelvis location X, Y, Z (`U32 4, U32 n, {U32 frame, F32 v}`), 4 = facing
quaternion (ignored by AW), 5–9 unused. Lossy vs text: 30 fps timing and pelvis-only
translation. Must contain location for frame 1 or positioning is random.

### Active Worlds DirectX-text `.seq` (AW 5.1 build 1172+)

Source: AW wiki "DX Animation". `xof 0303txt 0032` header, one `AnimationSet`,
`AnimTicksPerSecond { 30; }`, per bone `Animation { {aw_name} AnimationKey {…} }`
with key type 0 = quaternion (4 floats, example starts `1.0;0;0;0` so w first),
type 2 = position (3 floats). First key must be the neutral pose, linear
interpolation only, right-handed Y-up, ≤ 250 chars per line, CRLF.

### RWX avatars (Helmut)

`helmut.rwx` (1996): `modelbegin`, nested `transformbegin/transform/jointtransformbegin/
clumpbegin`, `vertex`, `triangle`, `quad`, `tag N`, colours, no textures/protos.
417 vertices, 465 faces, tags 1–4, 6–8, 11–13, 15–17, 19–21 (no sternums, no fingers,
no toes). Units are decametres: height 0.19 → 1.9 m. Left arm at +X, feet toward +Z.
Tag numbers ↔ classic limb names per xelagot's table (1 pelvis, 2 back, 3 neck, 4 head,
5/10 sternum, 6/11 shoulder, 7/12 elbow, 8/13 wrist, 9/14 fingers, 15/19 hip,
16/20 knee, 17/21 ankle, 18/22 toes, 23 neck2, 24–27 tail, 28–30 obj, 31–34 hair, …).

## Core conversion rules

Internal representation ("Clip"): per joint, a list of keys `(t_seconds, quaternion
in SL joint-local convention, position offset in metres)`, plus duration/loop flags.
Both readers produce a Clip; all writers consume a retargeted Clip.

1. **Axis change** SL → AW: SL (x fwd, y left, z up) → AW text frame
   (x left, y up, z fwd): `(x, y, z)_SL → (y, z, x)_AW`, a cyclic permutation. Text
   sequences use the avatar file's frame; binary LifeForms sequences are left-handed
   (z mirrored: q → (w, −x, −y, z), t → (x, y, −z)), converted in seq_binary.
   Established 2026-11-27 on 14 official walks (11 binary, 3 text) on a skinned and a
   classic avatar: only this reading gives natural gait signs for both formats (knee
   ahead, hip twist with the leg swing, swing-side hip drop, pelvis sway over the
   standing foot). An earlier "half turn for everything" fix, made from one binary
   walk, was wrong and has been removed.
2. **Both formats are rest-relative, parent-frame, identity rest orientation**, but
   the rest *poses* differ: SL is a T-pose, classic AW avatars hang their arms.
   So each limb gets a compensation `R(j)` = shortest arc from the avatar's rest
   bone direction to SL's (AW axes), and `q_aw(j) = R(parent)⁻¹ · q_sl(j) · R(j)`.
   Bone directions come from limb pivot to primary-child pivot on both sides.
   Verified in the preview overlay with Helmut (arms 76°/90° compensation) and
   by unit tests on a synthetic arms-down avatar. In-world confirmation still open.
3. **Joint mapping** SL → AW (default table, overridable by a JSON mapping file):
   `mPelvis→pelvis, mTorso→back, mChest→back2, mNeck→neck, mHead→head,
   mCollarL/R→lf/rtsternum, mShoulder→shoulder, mElbow→elbow, mWrist→wrist,
   mHip→hip, mKnee→knee, mAnkle→ankle, mFoot→toes, mHandIndex1…→lf2finger1…`
   (SL thumb=1, index=2 …; AW `lf1finger1` is thumb), `mEyeLeft/Right→lf/rteye`,
   `mSkull`, `mToe`, `mSpine1-4`, face joints → dropped.
4. **Folding for avatars that lack a limb** (Helmut has no sternum, no back2):
   when the target has no `back2`, compose `back = mTorso ⊗ mChest`; no `sternum`:
   fold collar into shoulder; no `toes`: drop mFoot. Composition order is checked
   in the preview by comparing head/hand world positions against the SL source.
   The limb set comes from `--avatar helmut.rwx` (tags present) or `--limbs classic17`.
5. **Timing**: `t_ms = round(u16/65535 * duration * 1000)`. Insert the neutral key
   at 0 ms and shift the first pose to 1 ms (DWT convention, switchable). Make the
   last key equal Duration. For looped SL anims, loop_in/out trimming is an option;
   ease in/out has no AW equivalent (dropped). Optionally reduce keys with a
   tolerance-bounded simplifier (as DWT's `simplify_keys`).
6. **Fitting to the avatar** (main path): with `--avatar x.rwx` the limb set comes
   from the tags, the translation scale from the avatar's pelvis height over SL's
   1.067 m (`--scale-by hip`, default; `height` compares total heights), and a
   ground analysis plays the result on the real mesh: lowest point over time,
   warnings for floor penetration or hovering, and a fix (`--ground offset`:
   constant lift so the lowest point touches; `--ground plant`: lowest point glued
   to the floor at every key, for walks/idles; `--pelvis-offset` for manual nudges).
   Without an avatar file the same runs on a stick figure of `--height`, and a
   series `--heights 1.4:2.2:0.1` is available as a fallback. Rotations are untouched.
   Pelvis offsets are already rest-relative in `.anim`; for BVH we replicate the
   viewer's first-frame subtraction, so they are too. The preview shows the same
   clearance live. `--ground fit` searches the pelvis up/down amplitude that keeps the lowest
   point steadiest (feet planted), `--bob` scales it by taste, `--guess-source`
   runs the same search on the SL skeleton to estimate the leg length the clip was
   made for (sample walk: about 1.19 m hip height, a tall SL avatar). The page
   checks the whole sequence and shows a verdict badge. `--ground contact` plants only
   during source contact phases (SL figure's lowest point within 3 cm of its minimum,
   after fitting the source's own amplitude) and interpolates the lift across flight;
   the page has the same as "plant feet". Reason: the required pelvis curve is the
   target's leg forward kinematics, not a scaled copy of the source curve. Floor reference (2026-11-27): classic avatars have rigid feet, so the swing
   foot pitches its toe through the floor (Helmut's own walk: standing foot within
   2 cm, swing toe 6 cm under). Measurement choices (`--floor-ref`): `all`
   (default, the geometry as seen), `stance` (lower ankle's foot plus body),
   `flat` (the foot whose sole is closest to level plus body); the foot rules
   report the other foot's toe dip. Fit choices add `flat`: a constant lift taken
   at the moment a foot is flattest (Helmut's walk: left foot at 165 ms, 8 mm
   under, versus 62 mm for the lowest-point rule). Page defaults: fit off, measure
   all; the live line shows the absolute lowest point whenever a foot rule is on.
   Later: per-foot contact detection, motion classification. Principle: there is no
   physics in SL or AW; the floor only matters when the user says the clip is
   played standing on it, so every grounding tool stays opt-in and flight arcs
   are kept as authored.
7. **Binary `.seq`**: resample to 30 fps frame numbers from 1, quaternion
   `(w, x, y, z)` with the same AW axes, pelvis location blocks 1–3, facing block
   identity. Write name/root "pelvis".

## Architecture

```
limbo/  (repo folder is still ~/src/animtool)
  pyproject.toml           Python ≥ 3.11, stdlib only (numpy optional later)
  limbo/
    cli.py                 inspect | convert | preview | calib
    sl_anim.py             .anim read/write (+ quantize helpers)
    sl_bvh.py              BVH parse + viewer-equivalent conversion to Clip
    sl_skeleton.py         vendored avatar_skeleton.xml → joints, rests, aliases
    clip.py                Clip / JointTrack / quaternion & axis-angle math
    retarget.py            mapping, folding, axis permutation, scaling, key fix-up
    aw_names.py            classic / aw_classic / cav / dx naming + alias tables
    seq_text.py            AWSQ reader + writer
    seq_binary.py          LifeForms reader + writer
    seq_dx.py              DirectX-text writer (phase 3)
    rwx.py                 minimal RWX reader → clumps, tags, pivots, meshes
    preview.py             builds a self-contained HTML (template + embedded JSON)
    data/avatar_skeleton.xml
  preview/template.html, preview/player.js   three.js (pinned cdnjs), AWSQ player
  tests/                   pytest: byte-exact .anim roundtrip, AWSQ roundtrip,
                           binary roundtrip, known-angle fixtures, mapping tables
  samples/                 local only (gitignored): anim/bvh/rwx test files
```

`inspect` dumps any supported file (joints, key counts, ranges, tags) and is the
first thing built, since it validates every parser on the real samples.

## Preview (HTML)

- One file per conversion, opened locally, no server. three.js pinned from cdnjs.
- Left: SL stick figure from `avatar_skeleton.xml` playing the source Clip.
  Right: the AW avatar (Helmut from RWX, or a stick figure built from classic tags)
  driven by the exact AWSQ data that was written, interpreted with AW semantics
  (axis-angle about the clump's joint pivot, translation of the pivot, Y-up,
  linear time, slerp between keys).
- Controls: play/pause, scrub, speed, loop, height slider (re-scales translation
  live), toggle axes/skeleton, side-by-side or overlay.
- Later: load DirectX `.x` avatars (text `.x` skinned meshes) once samples exist.

## Phases

**Phase 0 – scaffold and inspect (first session of work)**
`sl_anim.py`, `sl_bvh.py` (parse only), `seq_text.py`, `rwx.py` (tags + bbox),
`inspect` command, tests on the samples. Deliverable: `limbo inspect <file>`
works on the walk `.anim`, its `.bvh`, and `helmut.rwx`.

**Phase 1 – first conversion + preview** (code done, in-world test pending)
`.anim → text .seq` with classic names for Helmut's 17 tags, plus the preview and
ground fitting. Then in-world calibration with Helmut, DWT-style:
(a) pelvis hop `.seq` (is +Y up, is 0.5 half a metre), (b) one-limb test clips
(left shoulder +X / +Y / +Z 45°) to confirm the permutation, (c) the walk.
Deliverable: walk plays correctly on Helmut.

**Phase 2 – the rest of the converter**
Mapping-file override, key simplifier, motion classification for the ground mode,
`.x` avatar input, calibration test-clip generator (hop, one-limb). Done already:
height scaling/series, folding, naming styles, BVH input (matches the uploader to
0.01°), binary `.seq` read/write, loop trimming. Deliverable: `limbo convert walk.anim --avatar
x.rwx --heights 1.4:2.2:0.1 --names cav --format text,binary`.

**Phase 3 – extras**
`.x` avatar in the preview (DX `.seq` writer is done, unverified), `.anim` writer (SL-upload
ready) since it is nearly free, batch conversion of folders. Fun project name,
Obsidian vault note, README.

## Browser app (added 2026-11-27)

`app/` is a standalone, fully offline page: the Python package runs in the browser
through Pyodide (WebAssembly), three.js renders, nothing leaves the machine.
`tools/fetch_vendor.py` vendors the runtime (Pyodide 0.26.4, three.js r128, IBM
Plex Sans), `tools/build_app.py` packs the package, `limbo serve` opens it on
127.0.0.1. Both directions work: SL → AW with avatar fitting, AW `.seq` → SL
`.anim`/`.bvh` (`retarget_reverse`, `write_bvh`). Verified headless with all
non-localhost requests blocked. The app opens with Helmut doing his official
walk; six classic avatars and 13 free sequences from objects.activeworlds.com are
bundled (`app/avatars`, `app/seqs`; `.zip` files there are often plain gzip, which
the loaders accept). Pending: `.x`/`.cob` avatars, DirectX-text `.seq` input,
embedding CLI previews in the same page.

Findings from the official material (2026-11-27): the modern "`.x`" avatars in
avatars.dat are distributed as Assimp binary dumps (`.assbin`, sample kept in
`samples/sile_maletourist.assbin.zip`, not committed), so "`.x` support" means an
assbin reader; the 1996 LifeForms sequences carry 44 joints (lumbar/thorax/cervical
segments that AW ignores); Helmut's own walk `helmut01` sinks 6 cm below our floor
model, which makes it a good in-world calibration case for the floor reference
(bounding-box bottom vs origin) and the translation unit.

## Roadmap (2026-11-28, agreed order pending)

1. Code health, before anything big. (Done so far: a browser test suite, tools/check.sh;
   one history with undo and redo for every edit; app.js split into 22 parts in app/js,
   docs/CODE.md, tools/parts.js. No part changes another's variables any more (checked by
   tools/check.sh); after an edit one signal, edited(kind), and each part refreshes itself.) app/app.js is one 2,600-line closure where parts
   reach into each other (floor, corrections, motions, bridges, windows), so a change in
   one place has broken another several times. Split it into modules with small, named
   interfaces (viewer, timeline and key lane, windows and tools, floor and foot fixes,
   limb panel, Motion, Actions, settings and storage, clip edits); one place that changes
   the clip, with undo and redo; the Playwright checks used during development turned into
   a browser test suite in the repo, run before every push. Then a review pass.
2. Keys tool (a window, on top of 1's undo): add a key at the playhead, or click keys onto
   the timeline while a button is held; insert a key halfway between two; double the keys
   (halve the spacing) or halve them; thin out (remove keys where it changes the motion
   least, adjusting the neighbours); delete the selected key (Del); smooth the motion over a
   chosen number of keys (all joints, the selected one, or it and its mirror); start from an
   empty clip with keys every N ms (then build motion with Motion); right-click menus on
   joints and on the timeline. Giving a joint the sequence leaves alone (spine0) a key
   gives it a track, which covers "animate unmoved joints".
2b. A sleek interface (after 1, alongside 2). Done 2026-11-28, agreed from a clickable mockup:
   the tool column (icons, » for names, tooltips with what a tool is doing, the side panel
   hides), the options bar with each tool's everyday controls (mirrors of its window's
   controls), Locate frame with search, favourites, every occurrence (◀ ▶), halfway, any
   joint; Set floor no longer measures what Locate frame is set to. Open: pictures in the
   tooltips; the Keys tool's actions in the bar, maybe tearable into a floating window
   (user: the column may need less padding once there are many tools); a joint click in
   Locate frame could pick what to find. The original wish: tools as small icons by default with an
   "expand" button that shows their names; tooltips that say what a tool does (maybe a small
   picture and a help link); related tools grouped (the key tools); the left sidebar
   (avatar, animation, fit, save) collapsible; Locate frame (was Skip to) able to find any joint by name
   (search), with favourites (toes and ankles by default).
   The model (user, 2026-11-28): a tool palette plus an options bar that changes with the
   selected tool, holding most of what that tool needs; more involved things open in a
   dialog, directly or from a link in the bar. Step 1's module split is shaped for this:
   each tool is one module that gives its icon, name, options bar and dialogs, and talks to
   the rest only through the shared state, the history and the viewer.
   Icons: Locate frame could be a square frame with a magnifier inside; icons may need to be
   a little bigger than usual to carry that much detail.
   While this is under way the public site stays as it was: the stable branch is served at
   the root, main (the work) under /alpha/.
3. Motion: turn the walking path too (walk in a circle); a live preview of the formula
   while typing (sampled at a fixed number of points, so long clips stay quick).
4. Second Life .anim (2026-11-29): the viewer's source settles the earlier refusals. Uploading a
   .anim reads it against the avatar's skeleton and refuses the whole file on any unknown joint
   name (LLKeyframeMotion::deserialize, allow_invalid_joints=false). Done: Active Worlds-only
   limbs are left out of .anim (the .bvh keeps them), hands relaxed and 0.3 s ease as the
   uploader sets them, the 5.1 neutral key dropped, over 60 s refused with a plain message.
   Still open: real uploads to confirm (the server checks again after the viewer); whether
   priority 4 is right (the uploader's default is 2); whether joints folded into a limb
   (chest, collars) should be held at rest rather than left to the animation underneath.
5. Textures: classic .rwx textures and masks; the megapath's zipped textures.
6. Loose ends: the single-file build (tools/build_single.py) builds again but stops at
   'Starting the converter' when opened from disk (start-up expects the online library); the "Using N images" note is overwritten
   (m_ versions) after the frame fix; more Actions (fits for idles, dances).
7. Later, not soon: configurable keybindings and gestures (a shortcut per tool, for power users).
11. Later: a turtle mode for building clips, as in the children's programming exercise: every move goes along the
   way the joint points at that moment (only turn and forward/back commands), not along fixed directions; and
   moves at a set speed, so the distance decides how long it takes.
14. Later, other windows like Motion: "reset" sets the window's choices back to how they start; removing
   everything (where there is a list) sits with the list as "remove all". No undo of their own in the windows: the one at the top
   (Ctrl+Z, Ctrl+Shift+Z) covers it. A list of past actions to go back to: some later version, not now.
12. Undecided: grey out Motion's "and then" while "over the whole clip" is chosen (it has no effect then).
13. Much later, a big one: walking made from motions, worked out for the avatar in question, with sliders for
   the feel of the walk.
10. Later: formula inputs. The user names one or more inputs of their own (a weight, a target time, …),
   each a field in the Motion window, and the formula uses them by name. Replaces the dropped idea of
   aiming a limb "at this moment" (it gave huge amounts near the range's start, and could not change
   when something happens: for timing, end the range at that moment instead).
9. Motion's axes: done (2026-11-29): three amounts with rings and an aim arrow, a twin, goes back or stays, set times.
8. Later: show or hide each of the timeline's curves (yaw, tilt, roll) by clicking its name in the strip above
   them, to look at one alone.

## Operations and where they go (agreed 2026-11-29)

Four kinds, so new operations land somewhere sensible:
1. Time: the clip's length and order (reverse; back and forth, i.e. double the clip and
   play the copy backwards, so half a bounce becomes the whole bounce; repeat; trim to the
   selected part; speed or a set length; hold a pose).
2. Whole body: mirror left and right, turn, move, Set floor.
3. One joint: Adjust a limb, Motion.
4. Keys: add, remove, thin out, smooth (the Keys tool).
Loop seam changes time and pose together, so it stays a special case for now. If more of
that kind come (a fifth group, maybe "Joins": things that join motion to motion), they go
together. In the interface a kind can be one tool: Time as a tool whose bar lists its
operations, each working on the selected part, or the whole clip when nothing is selected.

Ideas, not agreed:
- Time: start the loop at another moment (on a footfall, say); snap keys to a frame rate.
- Whole body: lock in place or add travel; bigger or smaller steps; calm hip jitter.
- One joint: copy a limb's motion to its twin, mirrored (and optionally half a cycle
  later); let a joint trail the body by a few frames (the head, the arms: overlap); scale
  a joint's motion up or down around its average (exaggerate, calm); keep a joint still;
  back to its rest pose; pin a hand or foot to a spot.
- Keys: reduce keys within a tolerance; copy and paste a pose; a small pose library.
- Joins (time and pose): half a walk cycle to a whole one (one step, then the same step
  mirrored half a cycle later); ease in from and out to a rest pose at the ends; blend into
  another clip or join two; take the upper body from another clip.

## Verification so far (2026-11-27)

- 25 unit tests: byte-stable `.anim` roundtrip; BVH path matches the uploader's
  `.anim` to 0.01°; AWSQ and binary roundtrips; Helmut tags/height/axes; axis
  mapping; folding; rest-pose compensation; ground fixes.
- Preview rendered headless (Playwright Chromium via `tools/render_preview.py`):
  no JS errors; overlay of the SL figure on Helmut matches limb for limb.
- Not verified: anything in Active Worlds itself.

## Risks and open questions

- Axis permutation and composition order are hypotheses until the Phase 1
  in-world test. The preview reduces but does not remove this risk.
- Text `.seq` translation unit on classic `.rwx` bodies: the original's code reads units of 10 m, Limbo
  metres, so a body would move ten times too far there. Binary files are right. Settle with the hop test
  before changing it: files already saved would look different.
- Binary `.seq` timing: the original plays frame n at n/30 s and the whole for frames/30 s; Limbo takes
  (n - 1)/30, so there a file is 1/30 s longer and its first step twice as long.
- Target (answered 2026-11-27): a modern-ish AW browser, post-CAV. So CAV names and
  the DirectX-text format matter; classic tagged avatars (Helmut) still use classic names.
  DX writer exists; the quaternion sign convention of DX keys needs the in-world test.
  Pre-5.1 browsers are assumed rare: defaults are neutral-first keys and CAV names
  (classic names for .rwx avatars); every older convention stays available as a flag.
- What avatar height were the SL animations made for? Affects `--source-height`.
- Interpolation in AW between keys (slerp vs axis-angle lerp) is undocumented;
  dense keys (30 fps) make it irrelevant, the key simplifier must stay conservative.
- Licence: DeltaWorldsTools is GPL-2.0-or-later. Plan is to write our own code using
  it only as a behavioural reference (and the public specs), so the project can pick
  its own licence. If code is copied, the project becomes GPL.
- The `.rwx` reader is minimal by design (Helmut's ~20 commands). Newer avatars with
  protos, textures or `axisalignment` may need pointers to existing readers.

## Inputs on hand

- `~/Hämtningar/OMY Angry Walk-….anim` and `.bvh` (same animation, two formats —
  ideal for checking the BVH path against the `.anim` path).
- `samples/helmut.rwx` — an example avatar to fit against, not a target in itself.
- Reference code (scratchpad only): DeltaWorldsTools, anim-hacker (C# `.anim`
  editor, same format), viewer sources `anim_tool.py`, `llbvhloader.cpp`,
  `llkeyframemotion.cpp`, `avatar_skeleton.xml`.
