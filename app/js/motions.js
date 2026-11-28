/* limbo: Motion: added motion on joints, by shape or formula. */
(function () {
  'use strict';
  const { $, num } = limbo.Core;
  const { S, R, rangeEnd } = limbo.State;
  const { V } = limbo.Viewer;
  const { Feet, Floor } = limbo;   // the other parts this one uses

  // ---- Motion: add a rotation or offset to a joint, as a formula over a stretch of time ----
  // the shape choices write the formula; typing in the formula makes it 'custom'
  const SHAPES = { steady: (A) => `${A}*u`, wave: (A, N) => `${A}*sin(2*pi*${N}*u)`, bob: (A, N) => `${A}*(1-cos(2*pi*${N}*u))/2`, ease: (A) => `${A}*(1-cos(pi*u))/2` };
  const KIND_WORD = { rot: 'rotation', pos: 'offset' };
  let motionEdit = null, motionSeq = 0;
  function motionJoints() {
    const sel = $('m-joint'), keep = sel.value; sel.innerHTML = '';
    const opt = (v, txt) => { const o = document.createElement('option'); o.value = v; o.textContent = txt; sel.append(o); };
    if (V.limbs.includes('pelvis')) opt('pelvis', 'the whole avatar (pelvis)');
    for (const c of V.limbs) if (c !== 'pelvis' && V.moves(c)) opt(c, c);
    if ([...sel.options].some(o => o.value === keep)) sel.value = keep;
  }
  function syncMotionForm(fromShape = true) {
    const kind = $('m-kind').value, shape = $('m-shape').value, unit = kind === 'rot' ? '°' : 'cm';
    $('m-axword').textContent = kind === 'rot' ? 'about' : 'along'; $('m-unit').textContent = unit; $('m-unit2').textContent = unit;
    $('m-amtw').hidden = shape === 'custom'; $('m-repw').hidden = !(shape === 'wave' || shape === 'bob');
    if (fromShape && SHAPES[shape]) $('m-expr').value = SHAPES[shape](num('m-amt', 10), num('m-reps', 1));
    checkMotionExpr();
  }
  function checkMotionExpr() {
    try { V.compileExpr($('m-expr').value); $('m-err').textContent = ''; $('m-add').disabled = false; return true; }
    catch (e) { $('m-err').textContent = 'The formula: ' + e.message + '.'; $('m-add').disabled = true; return false; }
  }
  for (const id of ['m-kind', 'm-shape']) $(id).addEventListener('change', () => syncMotionForm(true));
  for (const id of ['m-amt', 'm-reps']) $(id).addEventListener('input', () => syncMotionForm(true));
  $('m-expr').addEventListener('input', () => { $('m-shape').value = 'custom'; syncMotionForm(false); });
  const motionText = (m) => `${m.joint === 'pelvis' ? 'whole avatar' : m.joint} · ${KIND_WORD[m.kind]} ${m.kind === 'rot' ? 'about' : 'along'} ${m.axis} · ${m.expr} ${m.kind === 'rot' ? '°' : 'cm'} · ${Math.round(m.a * 1000)}–${Math.round(m.b * 1000)} ms`;
  function renderMotions() {
    const el = $('m-list'); el.innerHTML = '';
    for (const m of V.P.motions) {
      const row = document.createElement('div'); row.className = 'm-row' + (motionEdit === m.id ? ' on' : '');
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = m.on; cb.title = 'on or off (kept in the list)';
      cb.onchange = () => { m.on = cb.checked; afterMotions(); };
      const txt = document.createElement('span'); txt.textContent = motionText(m);
      const ed = document.createElement('button'); ed.className = 'linkbtn'; ed.textContent = 'edit'; ed.onclick = () => editMotion(m);
      const x = document.createElement('button'); x.className = 'linkbtn'; x.textContent = 'remove';
      x.onclick = () => { V.P.motions = V.P.motions.filter(y => y !== m); if (motionEdit === m.id) cancelEdit(); afterMotions(); $('m-note').textContent = 'Last action: removed ' + motionText(m) + '.'; };
      row.append(cb, ' ', txt, ' ', ed, ' ', x); el.append(row);
    }
    const n = V.P.motions.filter(m => m.on).length;
    $('t-mot').classList.toggle('changing', n > 0); $('g-mot').classList.toggle('changing', n > 0); $('t-mot').textContent = n ? `Motion (${n})` : 'Motion';
  }
  function afterMotions() { $('mo-undo').hidden = true; renderMotions(); Floor.resetWorst(); if (Floor.plantOn()) Floor.computePlant(); Floor.scheduleVerdict(); Feet.scheduleLevel(); }
  function addMotion(m) { m.id = ++motionSeq; V.P.motions.push(m); afterMotions(); }
  function editMotion(m) {
    motionEdit = m.id; motionJoints(); $('m-joint').value = m.joint; $('m-kind').value = m.kind; $('m-axis').value = m.axis;
    $('m-shape').value = m.shape || 'custom'; if (m.amount != null) $('m-amt').value = m.amount; if (m.reps != null) $('m-reps').value = m.reps; $('m-expr').value = m.expr;
    let keep = $('m-span').querySelector('option[value=keep]'); if (!keep) { keep = document.createElement('option'); keep.value = 'keep'; $('m-span').prepend(keep); }
    keep.textContent = `its own time (${Math.round(m.a * 1000)}–${Math.round(m.b * 1000)} ms)`; $('m-span').value = 'keep';
    $('m-add').textContent = 'Update'; $('m-cancel').hidden = false; syncMotionForm(false); renderMotions();
  }
  function cancelEdit() { motionEdit = null; $('m-add').textContent = 'Add'; $('m-cancel').hidden = true; const k = $('m-span').querySelector('option[value=keep]'); if (k) k.remove(); renderMotions(); }
  $('m-cancel').addEventListener('click', cancelEdit);
  $('m-add').addEventListener('click', () => {
    if (!checkMotionExpr() || !V.D) return;
    const span = $('m-span').value, old = V.P.motions.find(m => m.id === motionEdit);
    const [a, b] = span === 'keep' && old ? [old.a, old.b] : (span === 'all' ? [0, V.duration] : [R.a, rangeEnd()]);
    const m = { on: true, joint: $('m-joint').value, kind: $('m-kind').value, axis: $('m-axis').value, expr: $('m-expr').value.trim(), shape: $('m-shape').value, amount: num('m-amt', 10), reps: num('m-reps', 1), a, b };
    if (old) { Object.assign(old, m); cancelEdit(); afterMotions(); $('m-note').textContent = 'Last action: changed to ' + motionText(old) + '.'; }
    else { addMotion(m); $('m-note').textContent = 'Last action: added ' + motionText(m) + '.'; }
  });
  $('mo-reset').addEventListener('click', () => { if (!V.P.motions.length) return; S.motUndo = V.P.motions; V.P.motions = []; cancelEdit(); afterMotions(); $('mo-undo').hidden = false; $('m-note').textContent = 'Last action: removed every added motion.'; });
  $('mo-undo').addEventListener('click', () => { if (S.motUndo) V.P.motions = S.motUndo; S.motUndo = null; afterMotions(); $('m-note').textContent = 'Last action: brought the motions back.'; });
  $('t-mot').addEventListener('click', () => { motionJoints(); syncMotionForm(true); });

  Object.assign(limbo.Motions, { motionJoints, motionText, renderMotions });
  Object.defineProperties(limbo.Motions, {   // variables other parts read (or change)
    motionEdit: { get: () => motionEdit, set: (v) => { motionEdit = v; }, enumerable: true },
  });
})();
