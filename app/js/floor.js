/* limbo: Set floor: the floor at a moment, snapping footfalls, the bounce guess. */
(function () {
  'use strict';
  const { $, onEdit, byUser } = limbo.Core;
  const { S, R, rangeEnd } = limbo.State;
  const { V } = limbo.Viewer;
  const { Playback, Feet, Fitting, Tools } = limbo;   // the other parts this one uses

  let plantTimer = null, hintTimer = null, hintValue = null;
  // 'here' works on the moment shown (playing or not); the preview beside it follows that moment, live
  function syncHere() { const auto = isAuto(); $('setfloor').disabled = auto; updateHereHint(true); }
  let hintAt = 0, hintT = -1;
  function updateHereHint(force = false) {
    const hint = $('here-hint');
    if (isAuto()) { hint.textContent = 'not used while snapping'; return; }
    if (($('g-floor').hidden && Tools.selected !== 'floor') || (!force && (Playback.t === hintT || performance.now() - hintAt < 80))) return;
    hintAt = performance.now(); hintT = Playback.t;
    const ch = floorGap(); if (!isFinite(ch)) { hint.textContent = ''; return; }
    hint.textContent = Math.abs(ch) < 0.0005 ? 'on the floor here' : 'moves the floor ' + (ch > 0 ? 'up ' : 'down ') + Math.abs(ch * 100).toFixed(1) + ' cm';
  }
  const plantOn = () => isAuto();
  function readWords() {   // the snapping sentence
    V.P.plantPart = $('a-part').value; V.P.plantMeasure = $('a-measure').value;
    V.P.plantThreshold = Math.max(0, parseFloat($('a-threshold').value) || 0) / 100;
  }
  function schedulePlant() { clearTimeout(plantTimer); plantTimer = setTimeout(() => { if (plantOn()) computePlant(); }, 150); }   // where the feet land, after an edit
  function clearanceSpread(factor) {
    const saved = V.P.bob, savedPlant = V.P.plantCurve; V.P.bob = factor; V.P.plantCurve = null;
    const n = 45, a0 = R.a, dur = rangeEnd() - R.a; let s1 = 0, s2 = 0;
    for (let i = 0; i <= n; i++) { V.update(a0 + dur * i / n); const c = V.clearanceOf('either', 'joint', 'lowest'); s1 += c; s2 += c * c; }
    V.P.bob = saved; V.P.plantCurve = savedPlant; const m = s1 / (n + 1); return Math.sqrt(Math.max(0, s2 / (n + 1) - m * m));
  }
  function computeHint() {
    const el = $('hint'); if (!V.D || !V.D.seq.limbs.length) return;
    if (!V.pelvisMoves) { el.textContent = 'no up-and-down motion in this clip'; hintValue = null; Fitting.setBobEnabled(false); return; }
    if (!plantOn()) Fitting.setBobEnabled(true);
    let best = 1, bestS = Infinity;
    for (let f = 0.2; f <= 3.0001; f += 0.1) { const s = clearanceSpread(f); if (s < bestS) { bestS = s; best = f; } }
    const lo = Math.max(0, best - 0.1), hi = Math.min(3, best + 0.1);   // fixed bounds: the loop must not chase its own best
    for (let f = lo; f <= hi + 1e-4; f += 0.02) { const s = clearanceSpread(f); if (s < bestS) { bestS = s; best = f; } }
    V.update(Playback.t); hintValue = best; el.textContent = 'Guess x' + best.toFixed(2) + ' keeps the feet steadiest (±' + (bestS * 100).toFixed(1) + ' cm).';
  }
  function scheduleHint() { clearTimeout(hintTimer); hintTimer = setTimeout(computeHint, 200); }
  function computePlant() {
    if (!V.D) return;
    if (!plantOn()) { V.P.plantCurve = null; V.P.srcBob = 1; Fitting.setBobEnabled(V.pelvisMoves); return; }
    V.P.plantCurve = null;
    const keepLift = [V.P.lift, V.P.hideFloor, V.P.floorOff]; V.P.lift = 0; V.P.hideFloor = false; V.P.floorOff = 0;   // the snap puts the feet on the file's floor; the lift goes on top (the offset is for the other modes)
    // plant exactly as the snapping sentence says; the Skip sentence's words must not leak in
    const savedPart = V.P.part, savedMeasure = V.P.measure, savedExtreme = V.P.extreme;
    V.P.part = V.P.plantPart; V.P.measure = V.P.plantMeasure; V.P.extreme = 'lowest';
    const n = V.P.PLANT_N, dur = V.duration;
    const useSrc = V.hasSource;
    if (useSrc) {  // fit the source figure's own amplitude so its stance plateaus sit at the minimum
      const spread = (f) => { V.P.srcBob = f; let s1 = 0, s2 = 0; const m = 35; for (let i = 0; i <= m; i++) { V.update(dur * i / m); const c = V.srcLowest(); s1 += c; s2 += c * c; } const mean = s1 / (m + 1); return Math.sqrt(Math.max(0, s2 / (m + 1) - mean * mean)); };
      let bestF = 1, bestS = Infinity; for (let f = 0.2; f <= 3.0001; f += 0.1) { const s = spread(f); if (s < bestS) { bestS = s; bestF = f; } } V.P.srcBob = bestF;
    }
    // footfalls are found by the joint (the flat-foot measure, whose lowest moments are real footfalls;
    // the geometry's lowest moments are pitched toes mid-swing); the snap then uses the chosen measure
    const ref = [], need = [];
    for (let i = 0; i <= n; i++) {
      V.update(dur * i / n);
      if (useSrc) ref.push(V.srcLowest());
      else { V.P.measure = 'joint'; ref.push(V.clearance()); V.P.measure = V.P.plantMeasure; }
      V.update(dur * i / n); need.push(-V.clearance());
    }
    const thr = isFinite(V.P.plantThreshold) ? V.P.plantThreshold : 0.03;
    const lo = Math.min(...ref), contact = ref.map(v => v - lo <= thr), idx = contact.map((c, i) => c ? i : -1).filter(i => i >= 0);
    const curve = new Array(n + 1).fill(0);
    for (let i = 0; i <= n && idx.length; i++) {
      if (contact[i]) { curve[i] = need[i]; continue; }
      let prev = -1, next = -1; for (const j of idx) { if (j < i) prev = j; if (j > i && next < 0) next = j; }
      if (prev < 0) prev = idx[idx.length - 1]; if (next < 0) next = idx[0];
      let t0 = prev, t1 = next; if (prev > i) t0 -= n; if (next < i) t1 += n;
      const u = t1 > t0 ? (i - t0) / (t1 - t0) : 0; curve[i] = need[prev] + (need[next] - need[prev]) * u;
    }
    V.P.plantCurve = curve; V.P.part = savedPart; V.P.measure = savedMeasure; V.P.extreme = savedExtreme; V.P.lift = keepLift[0]; V.P.hideFloor = keepLift[1]; V.P.floorOff = keepLift[2]; V.update(Playback.t);
    Fitting.setBobEnabled(idx.length < n + 1 && V.pelvisMoves);
  }

  function isAuto() { return $('snap-on').checked; }   // snapping footfalls: its own switch
  function applyAuto() {
    const auto = isAuto();
    $('auto-sentence').hidden = !auto; $('level-line').hidden = !auto; $('bounce-line').hidden = !auto; $('toes-line').hidden = !auto; $('g-floor').classList.toggle('wide', auto); $('here-line').classList.toggle('off', auto); $('mode').disabled = auto || $('here-part').value === 'all'; $('here-part').disabled = auto; syncHere();
    syncFloor(); computePlant();
  }
  for (const id of ['a-part', 'a-measure', 'a-threshold']) $(id).addEventListener('change', () => { readWords(); computePlant(); });
  let wasAuto = false;
  function resetForNewClip() {   // a new animation: Set floor back to measuring the joints, every fix off
    $('mode').value = 'joint'; $('here-part').value = 'either'; $('snap-on').checked = false; $('mode').disabled = false; $('here-line').classList.remove('off'); wasAuto = false; $('auto-sentence').hidden = true; $('level-line').hidden = true; $('bounce-line').hidden = true; $('toes-line').hidden = true; $('g-floor').classList.remove('wide'); $('level-note').textContent = '';
    for (const id of ['level-toes', 'level-heels', 'bounce-on', 'level-on']) $(id).checked = false;
    syncFloor(); syncHere();
  }
  $('mode').addEventListener('change', () => { readWords(); applyAuto(); });
  $('snap-on').addEventListener('change', () => { wasAuto = isAuto(); readWords(); applyAuto(); });
  // how far the measured point (the lower foot, or the whole avatar) is above the floor here, without the user's lift
  function floorGap() {
    const part = $('here-part').value, saved = [V.P.lift, V.P.hideFloor];
    V.P.lift = 0; V.P.hideFloor = false; V.update(Playback.t); const c = V.clearanceOf(part, part === 'all' ? 'geometry' : $('mode').value, 'lowest');
    V.P.lift = saved[0]; V.P.hideFloor = saved[1]; V.update(Playback.t); return c;
  }
  $('here-part').addEventListener('change', () => { $('mode').disabled = isAuto() || $('here-part').value === 'all'; updateHereHint(true); });
  $('setfloor').addEventListener('click', () => {
    const c = floorGap(); if (!isFinite(c)) return;
    V.P.floorOff -= c; syncFloor(); updateHereHint(true); schedulePlant();
  });
  // reset: back to the file's own floor (no snapping, no offset, no foot fixes); undo brings the settings back
  const FLOOR_BOXES = ['level-toes', 'level-heels', 'bounce-on', 'level-on'];
  function floorState() { return { snap: $('snap-on').checked, mode: $('mode').value, part: $('here-part').value, off: V.P.floorOff, boxes: FLOOR_BOXES.map(id => $(id).checked) }; }
  function setFloorState(st) {
    V.P.floorOff = st.off;
    $('mode').value = st.mode; $('here-part').value = st.part || 'either'; if ($('snap-on').checked !== st.snap) { $('snap-on').checked = st.snap; $('snap-on').dispatchEvent(new Event('change')); } else applyAuto();
    FLOOR_BOXES.forEach((id, i) => { $(id).checked = st.boxes[i]; });
    Feet.autoLevel(); syncFloor(); syncHere(); schedulePlant();
  }
  $('g-reset').addEventListener('click', () => {
    S.floorUndo = floorState(); setFloorState({ snap: false, mode: 'joint', part: 'either', off: 0, boxes: FLOOR_BOXES.map(() => false) }); $('g-undo').hidden = false;
  });
  $('g-undo').addEventListener('click', () => { if (S.floorUndo) setFloorState(S.floorUndo); S.floorUndo = null; $('g-undo').hidden = true; });
  for (const id of ['mode', 'snap-on', 'setfloor', ...FLOOR_BOXES]) $(id).addEventListener(id === 'setfloor' ? 'click' : 'change', e => { if (byUser(e)) $('g-undo').hidden = true; });
  // what Set floor is doing: its offset line, and an orange edge while it changes the clip
  function syncFloor() {
    const auto = isAuto(), off = V.P.floorOff;
    $('floor-off').hidden = Math.abs(off) < 1e-6;
    $('floor-off-v').textContent = (off <= 0 ? 'up ' : 'down ') + Math.abs(off * 100).toFixed(1) + ' cm';   // lowering the avatar = raising its floor
    const changing = auto || Math.abs(off) >= 1e-6;
    $('g-floor').classList.toggle('changing', changing);
    Tools.mark('floor', changing ? 'changing' : '', auto ? 'snapping' : (changing ? 'offset' : ''), auto ? 'Snapping the footfalls onto the floor.' : (changing ? 'The floor is moved ' + $('floor-off-v').textContent + '.' : ''));
  }

  onEdit((kind) => {
    if (kind === 'restore') { syncFloor(); syncHere(); }
    if (['adjust', 'feet', 'motions', 'original', 'restore'].includes(kind) && plantOn()) computePlant();   // the pose changed: where the feet land
    else schedulePlant();
    if (['adjust', 'feet', 'height', 'range'].includes(kind)) scheduleHint();   // the bounce guess: not on bounce or lift, it does not depend on them
  }, 'compute');

  Object.assign(limbo.Floor, { applyAuto, computeHint, isAuto, plantOn, resetForNewClip, syncFloor, syncHere, updateHereHint });
  Object.defineProperties(limbo.Floor, {   // read only
    hintValue: { get: () => hintValue, enumerable: true },
  });
})();
