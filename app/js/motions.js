/* limbo: Motion: added motion on joints: an amount (three turns or three distances), shaped over a stretch of time. */
(function () {
  'use strict';
  const { $, num, onEdit, edited, onUi, uiChanged, status, store, KEY_PREFIX } = limbo.Core;
  const { S, R, rangeEnd } = limbo.State;
  const { V } = limbo.Viewer;
  const { Ask, Picker, Tools, Turns, Windows } = limbo;   // the other parts this one uses

  // ---- Motion: add a rotation or an offset to a joint (and its twin), shaped over a stretch of time ----
  // The amount is three numbers, in the joint's own frame: [tilt, roll, yaw] degrees or [left, up, fwd] cm, as the
  // viewer takes them (viewer.js, Motion). The shape (a formula in u) says how much of it applies at each moment, 1 = all.
  const SHAPES = { steady: () => 'u', wave: (N) => `sin(2*pi*${N}*u)`, bob: (N) => `(1-cos(2*pi*${N}*u))/2`, ease: () => '(1-cos(pi*u))/2' };
  const SHAPE_NAMES = { steady: 'a steady change', wave: 'a wave', bob: 'a bob', ease: 'an ease in and out', custom: 'custom' };
  const FIELDS = { rot: ['m-tilt', 'm-roll', 'm-yaw'], pos: ['m-left', 'm-up', 'm-fwd'] };   // in the amount's order
  const kind = () => $('m-kind').value;
  const amount = () => FIELDS[kind()].map(id => num(id, 0));
  const r1 = (x) => Math.round(x * 10) / 10;
  function setAmount(v) { FIELDS[kind()].forEach((id, i) => { $(id).value = String(r1(v[i])); }); }
  let motionEdit = null, motionSeq = 0;

  // ---- the joints: picked from the same searchable list as Locate frame's (with their own favourites) ----
  let joint = 'pelvis', twin = null;
  const jointRows = () => [
    ...(V.limbs.includes('pelvis') ? [{ id: 'pelvis', name: 'Pelvis', tag: 'pelvis: moves the whole avatar', section: 'Joints' }] : []),
    ...V.limbs.filter(c => c !== 'pelvis' && V.moves(c)).map(c => ({ id: c, name: Picker.nice(c), tag: c, section: 'Joints' })),
  ];
  const nameOf = (id) => { const r = jointRows().find(x => x.id === id); return r ? r.name : Picker.nice(id); };
  const picker = Picker.make({
    title: 'Which joint', sections: ['Joints'], favKey: KEY_PREFIX + 'motion-favs', favDefault: [],
    rows: jointRows, value: () => joint, pick: (id) => { setJoint(id); updatePreview(); }, changed: () => setJoint(joint),
  });
  Picker.opener($('m-joint'), picker);
  const twinPicker = Picker.make({
    title: 'And which joint', sections: ['Joints'], favKey: KEY_PREFIX + 'motion-favs', favDefault: [],
    rows: () => jointRows().filter(r => r.id !== joint), value: () => twin,
    pick: (id) => { twin = id; $('m-twin-on').checked = true; renderTwin(); updatePreview(); }, changed: () => renderTwin(),
  });
  Picker.opener($('m-twin'), twinPicker);
  function setJoint(id) {
    const wasMirror = twin == null || twin === Turns.mirrorJoint(joint);
    joint = id;
    $('m-joint').textContent = (picker.isFav(id) ? '★ ' : '') + nameOf(id) + ' ▾';
    const mir = Turns.mirrorJoint(id);   // the twin follows along while it is the mirror (or not chosen yet)
    if (wasMirror) twin = mir && V.limbs.includes(mir) ? mir : null;
    if (twin === joint) twin = null;
    renderTwin(); warnStill();
    uiChanged('focus');   // the timeline's curves follow the selected tool's joint
  }
  function renderTwin() {
    $('m-twin').textContent = twin ? (twinPicker.isFav(twin) ? '★ ' : '') + nameOf(twin) + ' ▾' : 'pick a joint ▾';
    if (!twin) $('m-twin-on').checked = false;
    $('m-mirrorw').hidden = !twin;
    for (const id of ['m-twin', 'm-mirrorw']) $(id).classList.toggle('dim', !$('m-twin-on').checked);   // greyed while "and" is off: it does not apply (the bar's copy too)
  }
  $('m-twin-on').addEventListener('change', (e) => {   // ticked with no joint chosen yet: the list opens, under the box ticked
    if ($('m-twin-on').checked && !twin) { $('m-twin-on').checked = false; $('m-twin').dispatchEvent(new CustomEvent('click', { detail: { user: true, from: (e.detail && e.detail.from) || null } })); }
    renderTwin(); updatePreview();
  });
  $('m-mirror').addEventListener('change', updatePreview);
  function warnStill() {   // turning a joint with nothing on it shows nothing: say so (it is still allowed)
    if (V.D && kind() === 'rot' && !V.attached(joint)) status('Turning ' + nameOf(joint) + ' changes nothing you can see: nothing is attached to it.');
  }
  function motionJoints() {   // a new clip, or the tool opened: keep the joints if this clip has them
    const rows = jointRows();
    if (twin && !rows.some(r => r.id === twin)) twin = null;
    setJoint(rows.some(r => r.id === joint) ? joint : (rows[0] ? rows[0].id : 'pelvis'));
  }

  // ---- the shape: built in (they take the repeats), your own named formulas, or 'custom' (typed) ----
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
          mine = mine.filter(x => x !== f); saveMine(); if (shape === 'user:' + f.name) shape = 'custom'; renderShape(); renderMotions(); status('Removed "' + f.name + '" from your formulas.'); } })),
      ...Object.keys(SHAPES).map(k => ({ id: k, name: SHAPE_NAMES[k], tag: SHAPES[k]('N'), section: 'Built in' })),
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
    saveMine(); shape = 'user:' + name; closeSave(); syncMotionForm(false); renderMotions(); status('Saved "' + name + '" in your formulas.');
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
    const rot = kind() === 'rot';
    if (shape !== 'custom' && !SHAPES[shape] && !myFormula(shape)) shape = 'custom';
    $('m-rotf').hidden = !rot; $('m-posf').hidden = rot;
    $('m-repw').hidden = !(shape === 'wave' || shape === 'bob');
    $('m-timesw').hidden = $('m-span').value !== 'times';
    if (fromShape && SHAPES[shape]) $('m-expr').value = SHAPES[shape](num('m-reps', 1));
    else if (fromShape && myFormula(shape)) $('m-expr').value = myFormula(shape).expr;
    renderShape(); checkMotionExpr(); updatePreview();
  }
  function checkMotionExpr() {
    const none = amount().every(v => !v);
    try { V.compileExpr($('m-expr').value); $('m-err').textContent = ''; }
    catch (e) { $('m-err').textContent = 'The formula: ' + e.message + '.'; $('m-add').disabled = true; return false; }
    $('m-add').disabled = none; $('m-add').title = none ? 'every amount is 0: nothing to add yet' : '';
    return true;
  }
  $('m-kind').addEventListener('change', () => { if (armed) arm(null); warnStill(); syncMotionForm(false); });
  $('m-span').addEventListener('change', () => {
    if ($('m-span').value === 'times') { $('m-from').value = String(Math.round(R.a * 1000)); $('m-to').value = String(Math.round(rangeEnd() * 1000)); }
    syncMotionForm(false);
  });
  for (const id of ['m-from', 'm-to', 'm-after', 'm-mirror']) $(id).addEventListener('input', () => updatePreview());
  $('m-after').addEventListener('change', () => updatePreview());
  for (const id of [...FIELDS.rot, ...FIELDS.pos]) $(id).addEventListener('input', () => { checkMotionExpr(); updatePreview(); });
  $('m-reps').addEventListener('input', () => syncMotionForm(true));
  // a typed formula that is one of the shapes (a built-in one with any repeats, or one of your own) shows its name
  function shapeOf(expr) {
    const e = expr.replace(/\s+/g, ''), f = mine.find(x => x.expr.replace(/\s+/g, '') === e); if (f) return ['user:' + f.name];
    for (const k of Object.keys(SHAPES)) {
      const re = new RegExp('^' + SHAPES[k]('N').replace(/[()*^.+]/g, '\\$&').replace('N', '([0-9]*\\.?[0-9]+)') + '$'), m = e.match(re);
      if (m) return [k, m[1]];
    }
    return ['custom'];
  }
  $('m-expr').addEventListener('input', () => {
    const [k, reps] = shapeOf($('m-expr').value); shape = k; if (reps != null) $('m-reps').value = reps;
    syncMotionForm(false);
  });
  function span() {   // [a, b] in seconds
    const v = $('m-span').value;
    if (v === 'all') return [0, V.duration];
    if (v === 'times') { const a = Math.max(0, num('m-from', 0) / 1000), b = Math.min(V.duration, num('m-to', 0) / 1000); return [Math.min(a, b), Math.max(a, b)]; }
    return [R.a, rangeEnd()];
  }

  // ---- picking the joint in the view: with Motion selected a click on a joint picks it; the pick button says so
  // (and waits for the click, with a cross-hair; the joint under it lights up). Escape stops. ----
  let armed = false;
  function arm(on) { armed = !!on; $('m-jpick').setAttribute('aria-pressed', String(armed)); V.P.pickCursor = armed ? 'crosshair' : null; }
  $('m-jpick').addEventListener('click', () => arm(!armed));
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && armed) { arm(false); e.preventDefault(); } });
  window.addEventListener('limbo-pick', e => {
    if (Tools.selected !== 'mot' && !armed) return;
    const id = e.detail;
    if (!jointRows().some(r => r.id === id)) { status(Picker.nice(id) + ' does not move in this clip, so Motion has nothing to add to.'); return; }
    setJoint(id); updatePreview(); if (armed) arm(false);
  });
  const inUse = () => !!V.D && (Tools.selected === 'mot' || Windows.isOpen('g-mot'));
  onUi((what) => { if (armed && (!inUse() || (what === 'tool' && Tools.selected !== 'mot'))) arm(false); });   // left Motion: a waiting pick stops

  // ---- the handles in the view (gizmos.js): while Motion is the tool and its rings are on (not while a pick waits) ----
  let drag = null;   // { start, prev } amounts while a handle is dragged
  V.P.handlesOf = () => (Tools.selected === 'mot' && V.D && !armed && $('m-handles').checked
    ? { joint, kind: kind(), amt: drag ? drag.prev.slice() : amount(), a: span()[0], replaces: motionEdit, drag: onHandle } : null);
  const IDX = { tilt: 0, roll: 1, yaw: 2, left: 0, up: 1, fwd: 2 };
  function onHandle(phase, info) {
    if (phase === 'start') { drag = { start: amount(), prev: amount() }; return; }
    if (!drag) return;
    if (phase === 'cancel') { setAmount(drag.start); drag = null; checkMotionExpr(); updatePreview(); return; }
    if (phase === 'end') { drag = null; return; }
    const v = drag.prev.slice();
    if (info.deg != null) v[IDX[info.k]] += info.deg;                      // round a ring: that number alone
    else if (info.pre || info.post) {                                      // the arrow: aim it (or twist it), the three together
      const M = Turns.toQ(v); const M2 = info.pre ? info.pre.clone().multiply(M) : M.multiply(info.post);
      const out = Turns.near(M2, v, $('m-aim').value === 'count' ? v : drag.start); v.splice(0, 3, ...out);
    } else if (Array.isArray(info.cm)) info.cm.forEach((c, i) => { v[i] += c; });   // the offset's tip
    else if (info.cm != null) v[IDX[info.k]] += info.cm;                   // along one of its arrows
    drag.prev = v; setAmount(v); checkMotionExpr(); updatePreview();
  }

  // ---- the motion the form describes (null while its formula does not read) ----
  function formMotion() {
    if (!V.D || !checkMotionExpr()) return null;
    const [a, b] = span();
    return { on: true, joint, kind: kind(), amt: drag ? drag.prev.map(r1) : amount(), expr: $('m-expr').value.trim(), shape, reps: num('m-reps', 1), a, b,
             after: $('m-after').value, twin: $('m-twin-on').checked && twin ? { joint: twin, mirror: $('m-mirror').checked } : null };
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
  const amountText = (m) => (m.kind === 'rot'
    ? `yaw ${r1(m.amt[2])}°, tilt ${r1(m.amt[0])}°, roll ${r1(m.amt[1])}°` : `left ${r1(m.amt[0])}, up ${r1(m.amt[1])}, forward ${r1(m.amt[2])} cm`);
  // a motion's shape in words: the shape's name when its formula is one of the shapes (read from the formula, so it
  // is never a stale name), else the formula; exact: always the formula (a saved file's note, read elsewhere)
  function shapeText(m, exact) {
    const [k, n] = exact ? ['custom'] : shapeOf(m.expr), times = (one, many) => (Number(n) === 1 ? one : n + ' ' + many);
    if (k.startsWith('user:')) return '“' + k.slice(5) + '”';
    return { steady: 'steady', ease: 'ease in and out', wave: times('a wave', 'waves'), bob: times('a bob', 'bobs') }[k] || m.expr;
  }
  const motionText = (m, exact) => `${m.joint}${m.twin ? ' and ' + m.twin.joint + (m.twin.mirror ? ' (mirrored)' : '') : ''} · ${m.kind === 'rot' ? 'rotation' : 'offset'} ${amountText(m)} · ${shapeText(m, exact)} · ${Math.round(m.a * 1000)}–${Math.round(m.b * 1000)} ms${m.after === 'stay' ? ', then stays' : ''}`;
  function renderMotions() {   // the list, with "remove all" over it (the main undo brings them back)
    const el = $('m-list'); el.innerHTML = '';
    if (V.P.motions.length) {
      const head = document.createElement('div'); head.className = 'm-listhead';
      const b = document.createElement('button'); b.className = 'linkbtn'; b.textContent = 'remove all';
      b.title = 'remove every added motion (undo, Ctrl+Z, brings them back)'; b.onclick = removeAll;
      head.append(b); el.append(head);
    }
    for (const m of V.P.motions) {
      const row = document.createElement('div'); row.className = 'm-row' + (motionEdit === m.id ? ' on' : '');
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = m.on; cb.title = 'on or off (kept in the list)';
      cb.onchange = () => { m.on = cb.checked; afterMotions(); };
      const txt = document.createElement('span'); txt.textContent = motionText(m); txt.title = 'the formula: ' + m.expr;
      const ed = document.createElement('button'); ed.className = 'linkbtn'; ed.textContent = 'edit'; ed.onclick = () => editMotion(m);
      const x = document.createElement('button'); x.className = 'linkbtn'; x.textContent = 'remove';
      x.onclick = () => { V.P.motions = V.P.motions.filter(y => y !== m); if (motionEdit === m.id) cancelEdit(); afterMotions(); status('Removed ' + motionText(m) + '.'); };
      row.append(cb, ' ', txt, ' ', ed, ' ', x); el.append(row);
    }
    const n = V.P.motions.filter(m => m.on).length;
    $('g-mot').classList.toggle('changing', n > 0); Tools.mark('mot', n > 0 ? 'changing' : '', n ? String(n) : '', n ? (n === 1 ? 'One added motion is on.' : n + ' added motions are on.') : '');
  }
  function afterMotions() { renderMotions(); edited('motions'); }
  function removeAll() { V.P.motions = []; cancelEdit(); afterMotions(); status('Removed every added motion. Undo (Ctrl+Z) brings them back.'); }
  function addMotion(m) { m.id = ++motionSeq; V.P.motions.push(m); afterMotions(); }
  function editMotion(m) {
    motionEdit = m.id; motionJoints(); twin = m.twin ? m.twin.joint : null; setJoint(m.joint); if (m.twin) twin = m.twin.joint;
    $('m-twin-on').checked = !!m.twin; $('m-mirror').checked = m.twin ? m.twin.mirror : true; renderTwin();
    $('m-kind').value = m.kind; setAmount(m.amt); $('m-after').value = m.after || 'back';
    shape = m.shape || 'custom'; if (m.reps != null) $('m-reps').value = m.reps; $('m-expr').value = m.expr;
    $('m-span').value = 'times'; $('m-from').value = String(Math.round(m.a * 1000)); $('m-to').value = String(Math.round(m.b * 1000));
    $('m-add').textContent = 'Update'; $('m-cancel').hidden = false; syncMotionForm(false); renderMotions();
  }
  function reset() { previewOff(); arm(false); V.P.motions = []; cancelEdit(); motionJoints(); renderMotions(); }   // a new animation: no motions
  function cancelEdit() {
    motionEdit = null; $('m-add').textContent = 'Add'; $('m-cancel').hidden = true;
    if ($('m-span').value === 'times') { $('m-span').value = 'sel'; $('m-timesw').hidden = true; }
    renderMotions(); updatePreview();
  }
  $('m-cancel').addEventListener('click', cancelEdit);
  // Add (or Update) keeps the motion and sets the amounts back to 0: the same one twice is never wanted; preview stays
  // as it was (with no amount it shows nothing until the next change)
  $('m-add').addEventListener('click', () => {
    const m = formMotion(); if (!m) return;
    const old = V.P.motions.find(x => x.id === motionEdit);
    zeroAmounts();
    if (old) { Object.assign(old, m); cancelEdit(); afterMotions(); status('Changed to ' + motionText(old) + '.'); }
    else { addMotion(m); updatePreview(); status('Added ' + motionText(m) + '.'); }
    checkMotionExpr();
  });
  function zeroAmounts() { for (const id of [...FIELDS.rot, ...FIELDS.pos]) $(id).value = '0'; }
  // reset: the window's choices back to how they start (the joint, the list, preview and rings are left as they are)
  $('mo-reset').addEventListener('click', () => {
    cancelEdit(); zeroAmounts(); $('m-kind').value = 'rot'; shape = 'steady'; $('m-reps').value = '1'; $('m-span').value = 'sel';
    $('m-after').value = 'back'; $('m-twin-on').checked = false; $('m-mirror').checked = true; $('m-aim').value = 'aim'; renderTwin();
    syncMotionForm(true); status('Motion\'s choices are back to how they start.');
  });
  for (const b of [$('t-mot'), document.querySelector('[data-win="g-mot"]')]) b.addEventListener('click', () => { motionJoints(); syncMotionForm(true); });   // the tool or its window opened: this clip's joints

  checkMotionExpr();   // at load (the window may open by itself, restored): Add is off while every amount is 0
  onEdit((kind) => { if (kind === 'restore') renderMotions(); if (kind === 'range' || kind === 'restore') updatePreview(); });   // the selected part moved: so does a previewed motion over it

  Object.assign(limbo.Motions, { motionJoints, motionText, renderMotions, reset });
  Object.defineProperties(limbo.Motions, { joint: { get: () => joint, enumerable: true } });   // read only: the joint the form is on
})();
