/* limbo: Motion: added motion on joints, by shape or formula. */
(function () {
  'use strict';
  const { $, num, onEdit, edited, onUi, uiChanged, status, store, KEY_PREFIX } = limbo.Core;
  const { S, R, rangeEnd } = limbo.State;
  const { V } = limbo.Viewer;
  const { Ask, Picker, Tools, Windows } = limbo;   // the other parts this one uses

  // ---- Motion: add a rotation or offset to a joint, as a formula over a stretch of time ----
  // the shape choices write the formula; typing in the formula makes it 'custom'
  const SHAPES = { steady: (A) => `${A}*u`, wave: (A, N) => `${A}*sin(2*pi*${N}*u)`, bob: (A, N) => `${A}*(1-cos(2*pi*${N}*u))/2`, ease: (A) => `${A}*(1-cos(pi*u))/2` };
  const SHAPE_NAMES = { steady: 'a steady change', wave: 'a wave', bob: 'a bob', ease: 'an ease in and out', custom: 'custom' };
  const KIND_WORD = { rot: 'rotation', pos: 'offset' };
  const AXIS_WORD = { up: 'up', left: 'left', fwd: 'fwd', bone: 'its bone', view: 'a set view direction' };
  let motionEdit = null, motionSeq = 0;
  // the joint: picked from the same searchable list as Locate frame's (with its own favourites)
  let joint = 'pelvis';
  const jointRows = () => [
    ...(V.limbs.includes('pelvis') ? [{ id: 'pelvis', name: 'Pelvis', tag: 'pelvis: moves the whole avatar', section: 'Joints' }] : []),
    ...V.limbs.filter(c => c !== 'pelvis' && V.moves(c)).map(c => ({ id: c, name: Picker.nice(c), tag: c, section: 'Joints' })),
  ];
  const picker = Picker.make({
    title: 'Which joint', sections: ['Joints'], favKey: KEY_PREFIX + 'motion-favs', favDefault: [],
    rows: jointRows, value: () => joint, pick: (id) => { setJoint(id); syncAxis(); updatePreview(); }, changed: () => setJoint(joint),
  });
  Picker.opener($('m-joint'), picker);
  function setJoint(id) {
    if (id !== joint && $('m-axis').value === 'view' && axisWorldDir) axisVec = V.axisFromWorld(id, axisWorldDir) || axisVec;   // the same direction, for this joint
    joint = id;
    const r = jointRows().find(x => x.id === id);
    $('m-joint').textContent = (picker.isFav(id) ? '★ ' : '') + (r ? r.name : Picker.nice(id)) + ' ▾';
    uiChanged('focus');   // the timeline's curves follow the selected tool's joint
  }
  function motionJoints() {   // a new clip, or the tool opened: keep the joint if this clip has it
    const rows = jointRows();
    setJoint(rows.some(r => r.id === joint) ? joint : (rows[0] ? rows[0].id : 'pelvis'));
  }

  // the shape: built in (they take the amount and repeats), your own named formulas, or 'custom' (typed)
  const FORMULAS_KEY = KEY_PREFIX + 'motion-formulas';
  let shape = 'steady', mine = (store.get(FORMULAS_KEY) || []).filter(f => f && f.name && f.expr);
  const saveMine = () => store.set(FORMULAS_KEY, mine);
  const myFormula = (id) => mine.find(f => 'user:' + f.name === id);
  const shapeName = (id) => (myFormula(id) ? myFormula(id).name : SHAPE_NAMES[id] || 'custom');
  const shapePicker = Picker.make({
    title: 'Which shape', placeholder: 'Search shapes and formulas…', sections: ['Your formulas', 'Built in'], favKey: KEY_PREFIX + 'motion-shape-favs', favDefault: [],
    rows: () => [
      ...mine.map(f => ({ id: 'user:' + f.name, name: f.name, tag: f.expr, section: 'Your formulas',
        remove: async () => {
          const sure = await Ask.confirm({ title: 'Remove "' + f.name + '"?', text: 'The formula ' + f.expr + ' leaves your formulas. Motions already added with it keep it.', ok: 'Remove', danger: true });
          if (!sure) return;
          mine = mine.filter(x => x !== f); saveMine(); if (shape === 'user:' + f.name) shape = 'custom'; renderShape(); status('Removed "' + f.name + '" from your formulas.'); } })),
      ...Object.keys(SHAPES).map(k => ({ id: k, name: SHAPE_NAMES[k], tag: SHAPES[k]('A', 'N'), section: 'Built in' })),
    ],
    value: () => shape, pick: (id) => { shape = id; syncMotionForm(true); }, changed: () => renderShape(),
  });
  Picker.opener($('m-shape'), shapePicker);
  function renderShape() { $('m-shape').textContent = (shapePicker.isFav(shape) ? '★ ' : '') + shapeName(shape) + ' ▾'; }
  $('m-save').addEventListener('click', () => { $('m-savew').hidden = false; $('m-save').hidden = true; $('m-save-name').value = myFormula(shape) ? myFormula(shape).name : ''; $('m-save-name').focus(); });
  const closeSave = () => { $('m-savew').hidden = true; $('m-save').hidden = false; };
  function saveFormula() {
    const name = $('m-save-name').value.trim(), expr = $('m-expr').value.trim(); if (!name || !checkMotionExpr()) return;
    const f = mine.find(x => x.name === name); if (f) f.expr = expr; else mine.push({ name, expr });
    saveMine(); shape = 'user:' + name; closeSave(); syncMotionForm(false); status('Saved "' + name + '" in your formulas.');
  }
  $('m-save-ok').addEventListener('click', saveFormula);
  $('m-save-x').addEventListener('click', closeSave);
  $('m-save-name').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveFormula(); } if (e.key === 'Escape') closeSave(); });

  // the words a formula understands, to insert where the cursor is; each with what it means
  const WORDS = [
    ['u', 'Time', '0 at the start of the part, 1 at its end'], ['t', 'Time', 'the time in seconds'],
    ['tilt', 'This joint', '°: its own tilt at that moment (before Motion)'], ['roll', 'This joint', '°: its own roll'], ['yaw', 'This joint', '°: its own yaw'],
    ['left', 'This joint', 'cm: its own position, to the left'], ['up', 'This joint', 'cm: its own height'], ['fwd', 'This joint', 'cm: its own position, forward'],
    ['pi', 'Numbers', '3.14159…'], ['e', 'Numbers', '2.71828…'],
    ['sin()', 'Functions', 'a wave (in radians): sin(2*pi*u) is one full wave over the part'], ['cos()', 'Functions', 'a wave like sin, starting at its top'],
    ['tan()', 'Functions', 'tangent (radians)'], ['abs()', 'Functions', 'the size without the sign'], ['sqrt()', 'Functions', 'square root'],
    ['exp()', 'Functions', 'e to the power of'], ['log()', 'Functions', 'natural logarithm'], ['floor()', 'Functions', 'rounded down'],
    ['round()', 'Functions', 'the nearest whole number'], ['min()', 'Functions', 'the smaller: min(a, b)'], ['max()', 'Functions', 'the larger: max(a, b)'],
    ['pow()', 'Functions', 'pow(a, b) is a to the power b'], ['sign()', 'Functions', '−1, 0 or 1'],
    ['+', 'Signs', 'plus'], ['-', 'Signs', 'minus'], ['*', 'Signs', 'times'], ['/', 'Signs', 'divided by'], ['^', 'Signs', 'to the power: u^2'],
  ];
  const wordPicker = Picker.make({
    title: 'Insert into the formula', placeholder: 'Search words and what they mean…', sections: ['Time', 'This joint', 'Numbers', 'Functions', 'Signs', 'Other joints'], favKey: KEY_PREFIX + 'motion-word-favs', favDefault: [],
    rows: () => [
      ...WORDS.map(([w, sec, what]) => ({ id: w, name: w, tag: what, section: sec })),
      ...V.limbs.filter(c => V.moves(c)).flatMap(c => ['tilt', 'roll', 'yaw', 'left', 'up', 'fwd'].map(k => ({ id: c + '.' + k, name: c + '.' + k, tag: Picker.nice(c) + ', its ' + k, section: 'Other joints' }))),
    ],
    value: () => null, pick: (w) => insertWord(w),
  });
  Picker.opener($('m-insert'), wordPicker);
  function insertWord(w) {
    const f = $('m-expr'), a = f.selectionStart ?? f.value.length, b = f.selectionEnd ?? a;
    const pad = /^[-+*/^]$/.test(w) ? ' ' + w + ' ' : w;
    f.value = f.value.slice(0, a) + pad + f.value.slice(b);
    const at = a + (w.endsWith('()') ? pad.length - 1 : pad.length);   // a function: the cursor goes inside its brackets
    f.focus(); f.setSelectionRange(at, at); f.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function syncMotionForm(fromShape = true) {
    const kind = $('m-kind').value, unit = kind === 'rot' ? '°' : 'cm';
    if (shape !== 'custom' && !SHAPES[shape] && !myFormula(shape)) shape = 'custom';
    $('m-axword').textContent = kind === 'rot' ? 'around' : 'along'; $('m-unit').textContent = unit; $('m-unit2').textContent = unit;
    $('m-amtw').hidden = !SHAPES[shape]; $('m-repw').hidden = !(shape === 'wave' || shape === 'bob');
    if (fromShape && SHAPES[shape]) $('m-expr').value = SHAPES[shape](num('m-amt', 10), num('m-reps', 1));
    else if (fromShape && myFormula(shape)) $('m-expr').value = myFormula(shape).expr;
    syncAxis(); renderShape(); checkMotionExpr(); updatePreview();
  }
  function checkMotionExpr() {
    try { V.compileExpr($('m-expr').value); $('m-err').textContent = ''; $('m-add').disabled = false; return true; }
    catch (e) { $('m-err').textContent = 'The formula: ' + e.message + '.'; $('m-add').disabled = true; return false; }
  }
  $('m-kind').addEventListener('change', () => syncMotionForm(true));
  $('m-span').addEventListener('change', () => updatePreview());

  // the axis: up / left / fwd, its bone (a twist), or a direction taken from the view (the way you look along, kept
  // in the joint's frame); picked here or by clicking a ring round the joint in the view (the viewer draws them while
  // Motion is in use)
  let axisVec = null, axisWorldDir = null;   // a set direction: in the joint's frame, and in the world (for another joint)
  function setAxis(k) {
    if (k === 'view') { axisWorldDir = V.viewDirection(joint); axisVec = V.axisFromWorld(joint, axisWorldDir); if (!axisVec) k = 'up'; }
    $('m-axis').value = k; syncAxis(); updatePreview();
  }
  function syncAxis() {   // the bone only for a rotation of a joint that has one; "take it again" for a set direction
    const bone = $('m-axis').querySelector('option[value=bone]'), canBone = $('m-kind').value === 'rot' && V.D && V.hasBone(joint);
    bone.hidden = !canBone; if (!canBone && $('m-axis').value === 'bone') $('m-axis').value = 'up';
    if ($('m-axis').value === 'view' && !axisVec) $('m-axis').value = 'up';
    $('m-reaim').hidden = $('m-axis').value !== 'view';
    $('m-apick').disabled = $('m-kind').value !== 'rot';   // the rings are for rotations
    if (armed === 'axis' && $('m-kind').value !== 'rot') arm(null);
  }
  $('m-axis').addEventListener('change', () => setAxis($('m-axis').value));
  $('m-reaim').addEventListener('click', () => setAxis('view'));
  window.addEventListener('limbo-axis', e => { setAxis(e.detail); arm(null); });

  // picking in the view: with Motion selected a click on a joint picks it; the pick buttons say so (and wait for the
  // click, with a cross-hair); the axis button shows the rings round the joint until one is picked. Escape stops.
  let armed = null;   // 'joint' | 'axis' | null
  function arm(k) {
    armed = k; $('m-jpick').setAttribute('aria-pressed', String(k === 'joint')); $('m-apick').setAttribute('aria-pressed', String(k === 'axis'));
    V.P.pickCursor = k ? 'crosshair' : null;
  }
  $('m-jpick').addEventListener('click', () => arm(armed === 'joint' ? null : 'joint'));
  $('m-apick').addEventListener('click', () => arm(armed === 'axis' ? null : 'axis'));
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && armed) { arm(null); e.preventDefault(); } });
  window.addEventListener('limbo-pick', e => {
    if (Tools.selected !== 'mot' && armed !== 'joint') return;
    const id = e.detail;
    if (!jointRows().some(r => r.id === id)) { status(Picker.nice(id) + ' does not move in this clip, so Motion has nothing to add to.'); return; }
    setJoint(id); syncAxis(); updatePreview(); if (armed === 'joint') arm(null);
  });
  const inUse = () => !!V.D && (Tools.selected === 'mot' || Windows.isOpen('g-mot'));
  onUi((what) => { if (armed && (!inUse() || (what === 'tool' && Tools.selected !== 'mot'))) arm(null); });   // left Motion: a waiting pick stops
  // the rings in the view: while the axis pick button waits, for a rotation (the viewer asks while drawing)
  V.P.axisPickOf = () => (armed === 'axis' && inUse() && $('m-kind').value === 'rot' ? { joint, axis: $('m-axis').value } : null);
  for (const id of ['m-amt', 'm-reps']) $(id).addEventListener('input', () => syncMotionForm(true));
  $('m-expr').addEventListener('input', () => { if (!myFormula(shape) || myFormula(shape).expr !== $('m-expr').value.trim()) shape = 'custom'; syncMotionForm(false); });

  // the motion the form describes (null while its formula does not read)
  function formMotion() {
    if (!V.D || !checkMotionExpr()) return null;
    const span = $('m-span').value, old = V.P.motions.find(m => m.id === motionEdit);
    const [a, b] = span === 'keep' && old ? [old.a, old.b] : (span === 'all' ? [0, V.duration] : [R.a, rangeEnd()]);
    const axis = $('m-axis').value;
    return { on: true, joint, kind: $('m-kind').value, axis, ...(axis === 'view' ? { vec: axisVec.slice() } : {}), expr: $('m-expr').value.trim(), shape, amount: num('m-amt', 10), reps: num('m-reps', 1), a, b };
  }
  // preview: the form's motion is shown as it changes (in place of the one being edited); Add keeps it
  let previewTimer = null;
  function updatePreview() {
    const m = $('m-preview').checked ? formMotion() : null;
    if (!m && !V.P.preview) return;
    V.P.preview = m ? { motion: Object.assign(m, { id: -1 }), replaces: motionEdit } : null;
    clearTimeout(previewTimer); previewTimer = setTimeout(() => edited('motions'), 60);
  }
  $('m-preview').addEventListener('change', updatePreview);
  function previewOff() { $('m-preview').checked = false; V.P.preview = null; }
  const motionText = (m) => `${m.joint} · ${KIND_WORD[m.kind]} ${m.kind === 'rot' ? 'around' : 'along'} ${AXIS_WORD[m.axis] || m.axis} · ${m.expr} ${m.kind === 'rot' ? '°' : 'cm'} · ${Math.round(m.a * 1000)}–${Math.round(m.b * 1000)} ms`;
  function renderMotions() {
    const el = $('m-list'); el.innerHTML = '';
    for (const m of V.P.motions) {
      const row = document.createElement('div'); row.className = 'm-row' + (motionEdit === m.id ? ' on' : '');
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = m.on; cb.title = 'on or off (kept in the list)';
      cb.onchange = () => { m.on = cb.checked; afterMotions(); };
      const txt = document.createElement('span'); txt.textContent = motionText(m);
      const ed = document.createElement('button'); ed.className = 'linkbtn'; ed.textContent = 'edit'; ed.onclick = () => editMotion(m);
      const x = document.createElement('button'); x.className = 'linkbtn'; x.textContent = 'remove';
      x.onclick = () => { V.P.motions = V.P.motions.filter(y => y !== m); if (motionEdit === m.id) cancelEdit(); afterMotions(); status('Removed ' + motionText(m) + '.'); };
      row.append(cb, ' ', txt, ' ', ed, ' ', x); el.append(row);
    }
    const n = V.P.motions.filter(m => m.on).length;
    $('g-mot').classList.toggle('changing', n > 0); Tools.mark('mot', n > 0 ? 'changing' : '', n ? String(n) : '', n ? (n === 1 ? 'One added motion is on.' : n + ' added motions are on.') : '');
  }
  function afterMotions() { $('mo-undo').hidden = true; renderMotions(); edited('motions'); }
  function addMotion(m) { m.id = ++motionSeq; V.P.motions.push(m); afterMotions(); }
  function editMotion(m) {
    motionEdit = m.id; motionJoints(); setJoint(m.joint); $('m-kind').value = m.kind; axisVec = m.vec ? m.vec.slice() : null; axisWorldDir = m.vec ? V.axisToWorld(m.joint, m.vec) : null; $('m-axis').value = m.axis; syncAxis();
    shape = m.shape || 'custom'; if (m.amount != null) $('m-amt').value = m.amount; if (m.reps != null) $('m-reps').value = m.reps; $('m-expr').value = m.expr;
    let keep = $('m-span').querySelector('option[value=keep]'); if (!keep) { keep = document.createElement('option'); keep.value = 'keep'; $('m-span').prepend(keep); }
    keep.textContent = `its own time (${Math.round(m.a * 1000)}–${Math.round(m.b * 1000)} ms)`; $('m-span').value = 'keep';
    $('m-add').textContent = 'Update'; $('m-cancel').hidden = false; syncMotionForm(false); renderMotions();
  }
  function reset() { previewOff(); arm(null); V.P.motions = []; cancelEdit(); motionJoints(); renderMotions(); }   // a new animation: no motions
  function cancelEdit() { motionEdit = null; $('m-add').textContent = 'Add'; $('m-cancel').hidden = true; const k = $('m-span').querySelector('option[value=keep]'); if (k) k.remove(); renderMotions(); updatePreview(); }
  $('m-cancel').addEventListener('click', cancelEdit);
  $('m-add').addEventListener('click', () => {
    const m = formMotion(); if (!m) return;
    const old = V.P.motions.find(x => x.id === motionEdit);
    previewOff();
    if (old) { Object.assign(old, m); cancelEdit(); afterMotions(); status('Changed to ' + motionText(old) + '.'); }
    else { addMotion(m); status('Added ' + motionText(m) + '.'); }
  });
  $('mo-reset').addEventListener('click', () => { if (!V.P.motions.length) return; S.motUndo = V.P.motions; V.P.motions = []; cancelEdit(); afterMotions(); $('mo-undo').hidden = false; status('Removed every added motion.'); });
  $('mo-undo').addEventListener('click', () => { if (S.motUndo) V.P.motions = S.motUndo; S.motUndo = null; afterMotions(); status('Brought the motions back.'); });
  for (const b of [$('t-mot'), document.querySelector('[data-win="g-mot"]')]) b.addEventListener('click', () => { motionJoints(); syncMotionForm(true); });   // the tool or its window opened: this clip's joints

  onEdit((kind) => { if (kind === 'restore') renderMotions(); if (kind === 'range' || kind === 'restore') updatePreview(); });   // the selected part moved: so does a previewed motion over it

  Object.assign(limbo.Motions, { motionJoints, motionText, renderMotions, reset });
  Object.defineProperties(limbo.Motions, { joint: { get: () => joint, enumerable: true } });   // read only: the joint the form is on
})();
