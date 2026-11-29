# The browser app's code

The app is plain JavaScript with no build step: `app/index.html` loads the parts in
`app/js/` in the order of `app/js/ORDER.txt`. Each part is one file that wraps itself in a
function and puts what it offers on the shared `limbo` object.

## The rules between parts

- A part names the other parts it uses at its top: `const { Floor, Timeline } = limbo;`.
  Every use of another part is then written out as `Floor.computePlant()`, so a reader sees
  at a glance where a part reaches outside itself.
- A few things everyone uses are taken directly: `$`, `el`, `status` and the number helpers
  (Core), `S` and `R` (State), `V` (the viewer).
- What a part offers is listed at its end: `Object.assign(limbo.Floor, { ... })`.
- A part does not change another part's variables or what they hold. It calls a function of
  that part instead. The shared data model is the exception, written by everyone on purpose:
  `S` (what is loaded), `R` (the part that plays) and `V.P` (the layers of edits).
  Variables a part shares are read-only for the others; `tools/check.sh` fails if a part
  writes into another (`node tools/parts.js --check`).
- After an edit, the part that made it only says what kind of edit it was:
  `edited('adjust')` (or `'feet'`, `'motions'`, `'fit'`, `'range'`, `'bridge'`, `'original'`,
  `'restore'`). Each part that shows or derives something listens with `onEdit` and
  refreshes itself: Floor re-checks the verdict and where the feet land, Timeline redraws
  the key marks, and so on. The foot fixes re-run on edits but never on their own `'feet'`.
- Nothing runs before every part has loaded: Main starts the frame loop and the start-up.
- The options bar holds no controls of its own. Each element in it with `data-m="id"` mirrors
  the real control `#id` in the tool's window: it shows that control's state and passes the
  user's changes on to it (marked as the user's, see `byUser` in Core). So each setting has
  one control and one set of listeners, wherever it is shown. `data-m-hide` / `data-m-show`
  follow another element's visibility, `data-win` opens a window.
- A tool says what it is doing to the clip with `Tools.mark(tool, 'changing' | 'warn' | '',
  note, title)`, never by changing the tool column itself.

## The parts

| File | What it is |
|---|---|
| core.js | elements, messages over the view (status), number formatting, browser storage |
| ask.js | the confirmation window: `Ask.confirm({ title, text, ok, cancel, danger })` resolves true or false; use it before removing something the user made |
| splash.js | the start-up splash |
| py.js | Python in the page (Pyodide) and the limbo package |
| state.js | what is loaded (`S`) and the part that plays (`R`) |
| formula.js | Motion's formula reader (pure: the joints a formula may name are given to it) |
| turns.js | the app's rotation words: [tilt, roll, yaw] to and from a quaternion (yaw, then tilt, then roll), the gimbal axes, the reading nearest a given one (for drags that count turns or not), mirroring |
| gizmos.js | the view's gizmos: the direction gizmo in the corner and Motion's handles (rings, arrows: drawing, picking, what a drag changes; the viewer says where a joint's frames are) |
| skeleton.js | the joint dots, bones and Adjust a limb's rings over the avatar, and which dot is under the pointer |
| viewer.js | the 3D view: the figures, posing, corrections, Motion's maths, measuring, the camera |
| playback.js | the playhead, speed, the frame loop |
| timeline.js | track, range handles, key ticks, key lane, curves |
| seam.js | Loop seam and bridges |
| limbs.js | Adjust a limb |
| windows.js | tool windows: opening, stacking, placing; Show original |
| feet.js | the automatic foot fixes |
| floor.js | Set floor: the floor at a moment, snapping, the bounce guess |
| picker.js | the searchable joint list with favourites, shared by Locate frame and Motion (one popup) |
| locate.js | Locate frame: lowest, highest and halfway moments of a foot or any joint |
| settings.js | the settings window |
| fitting.js | the Fit section: height, bounce, lift, and Fit as a walk |
| motions.js | the Motion tool |
| clip.js | showing a conversion; cutting and bridging |
| files.js | reading and dropping files, converting |
| save.js | saving |
| library.js | the object library and the picker |
| hist.js | undo and redo |
| tools.js | the tool column, the options bar and its mirrors, the view toolbar's names, tooltips |
| main.js | start-up |

## Tools for working on it

- `tools/check.sh`: all tests, the Python ones and the browser ones (headless Chromium).
- `node tools/parts.js` (after `npm install` once): what each part uses from the others,
  and every place one changes another's variable. `--uses` lists the names.

## Tool windows: the layout

Motion's window is the template for every tool window: a column of muted words on the left, the choices on the
right, the sentence split into its logical parts, one to three a line (room beside a part for extras such as a pick
button); the action row (Add, preview) under the sentence; a line before the formula and before any list. The CSS is
`.m-form` (generalise it, rather than copying, when another window takes it up). A part's line never breaks
depending on what is picked in it: what follows a choice that changes length gets its own line ("and then").

The options bar stays on one line on a 1080p screen (1920 px wide, side panel open; a test checks every tool's): it holds what you use while working in the view (for Motion: the joint, its
pick and the second joint, rotation or offset, the three numbers, the shape and range, Add, preview, the rings);
everything else is in the window, opened from "More options…", which follows the controls (at the far right it is
easy to miss). A choice that does not apply now (its tick box off) is greyed (`.dim`), not hidden. On a
narrower screen the bar leaves out words, least needed first (`data-drop="1"`, then `"2"`, ...; tools.js `fitBar`),
until it fits; they come back when there is room. Anything the bar forwards to the window carries the bar's copy as
`detail.from` (clicks and changes alike), and code that opens a popup for the user passes it on, so the popup opens
where the user clicked.

## The viewer's settings (`V.P`)

`V.P` holds what the view and the saved file depend on (the motions, the limb adjustments, the snap curve, what is
hidden by "show original", ...). Each setting has one owner, the part that sets it; a few others may write it for a
stated reason (undo restores, a new clip resets, an applied bridge cuts). The table is `P_OWNERS` in
`tools/parts.js`, and `tools/check.sh` fails when a part writes a setting it does not own, or a new setting has no
owner.

A part that must measure with other settings for a while (the pose without the snap, without the user's lift, as it
will be saved) never changes and restores them by hand: `V.withP({ plantCurve: null }, () => ...)` sets them, runs,
and puts them back whatever happens. What goes into the file is measured as saved: no Motion preview
(`preview: null`), the motions shown (`hideMotions: false`).

What the viewer asks while it draws (which joint is white, where Motion's handles are and what their drags do) is a function the owner sets
once (`P.focusOf`, `P.handlesOf`), not a value another part keeps up to date on a timer.

## Signals

- `edited(kind)` / `onEdit(fn)`: after an edit (see above).
- `uiChanged(what)` / `onUi(fn)`: another tool was selected (`'tool'`) or a window opened or closed (`'window'`);
  for a part that keeps something going only while its tool is in use (a pick waiting for a click).
- The options bar's mirrors are the one deliberate poll (every 150 ms): the windows' controls also change without
  events (a new clip, undo), and reading a few of them is cheap.

## The stylesheet

`app/style.css` is in sections, each headed `/* ---- ... ---- */`: the page and shared controls, the layout, the side
panel, the tool column, the options bar, the view toolbar, the view, the timeline, tool windows in general, then one
section per tool (Adjust a limb, Locate frame, Set floor, Loop seam, Motion, settings), the pop-ups and the start-up
screen. A new rule goes in its part's section, after the rules it builds on (the order within a section matters where
two rules are equally specific).
