/* limbo: Set floor and Locate frame: the floor, snapping, the verdict on how feet meet the floor. */
(function () {
  'use strict';
  const { $, onEdit } = limbo.Core;
  const { S, R, rangeEnd } = limbo.State;
  const { V } = limbo.Viewer;
  const { Playback, Feet, Fitting } = limbo;   // the other parts this one uses

  let worstLow = Infinity, worstHigh = -Infinity, lastLow = Infinity, worstT = 0, bestT = 0, verdictTimer = null, hintTimer = null, hintValue = null;
  // 'here' works on the moment shown (playing or not); the preview beside it follows that moment, live
  function syncHere() { const auto = isAuto(); $('setfloor').disabled = auto; updateHereHint(true); }
  let hintAt = 0, hintT = -1;
  function updateHereHint(force = false) {
    const hint = $('here-hint');
    if (isAuto()) { hint.textContent = 'not used while snapping'; return; }
    if ($('g-floor').hidden || (!force && (Playback.t === hintT || performance.now() - hintAt < 80))) return;
    hintAt = performance.now(); hintT = Playback.t;
    readWords(); const ch = floorGap(); if (!isFinite(ch)) { hint.textContent = ''; return; }
    hint.textContent = Math.abs(ch) < 0.0005 ? 'on the floor here' : 'moves the floor ' + (ch > 0 ? 'up ' : 'down ') + Math.abs(ch * 100).toFixed(1) + ' cm';
  }
  function resetWorst() { worstLow = Infinity; worstHigh = -Infinity; }
  function noteClearance(c) { if (isFinite(c)) { worstLow = Math.min(worstLow, c); worstHigh = Math.max(worstHigh, c); } }   // each frame: how high the foot is
  function timeMovedByHand() { justSet = false; renderResult(); }   // the "floor set here" note no longer applies
  const pillValue = (id) => { const b = document.querySelector('#' + id + ' button[aria-pressed="true"]'); return b ? b.dataset.value : null; };
  function setPill(id, value) { document.querySelectorAll('#' + id + ' button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.value === value))); }
  const plantOn = () => isAuto();
  const PART_NAME = { either: 'either foot', left: 'the left foot', right: 'the right foot', all: 'the whole avatar' };
  const FOOT = { L: 'the left foot', R: 'the right foot' };
  function readWords() {
    V.P.part = $('s-part').value; V.P.extreme = $('s-extreme').value; V.P.plantPart = $('a-part').value; V.P.plantMeasure = $('a-measure').value;
    V.P.plantThreshold = Math.max(0, parseFloat($('a-threshold').value) || 0) / 100;
    V.P.measure = V.P.part === 'all' ? 'geometry' : $('s-measure').value;   // Skip measures as its own sentence says
    const all = V.P.part === 'all'; $('s-measure').hidden = all; $('s-measure-fixed').hidden = !all;   // the whole avatar only has geometry
  }
  // which foot is the measured one at this instant (after a clearance() call)
  function footNow() {
    const L = V.last; if (V.P.part === 'left') return 'L'; if (V.P.part === 'right') return 'R'; if (V.P.part === 'all') return null;
    if (!isFinite(L.soleL) || !isFinite(L.soleR)) return null;
    if (Math.abs(L.soleL - L.soleR) < 0.005) return 'both';
    return V.downFoot;
  }
  function subjectAt() {   // "the right foot's geometry" for the current instant
    const f = footNow();
    const who = V.P.part === 'all' ? 'the whole avatar' : f === 'both' ? 'both feet' : f ? FOOT[f] : PART_NAME[V.P.part];
    return V.P.part === 'all' ? 'the lowest point of <b>the whole avatar</b>' : '<b>' + who + "'s " + V.P.measure + '</b>';
  }
  const refName = () => (V.P.measure === 'joint' && V.P.part !== 'all') ? 'its rest height' : 'the floor';
  const rel = (v) => Math.abs(v) < 0.0005 ? 'on ' + refName() : Math.abs(v).toFixed(3) + ' m ' + (v < 0 ? 'below' : 'above') + ' ' + refName();
  const ms = (x) => '<a class="jump" data-t="' + x + '" title="scrub to this moment">' + Math.round(x * 1000) + ' ms</a>';
  let extremes = { low: Infinity, high: -Infinity, lowT: 0, highT: 0 };
  let justSet = false;
  // Find the true lowest (kind 'low') or highest ('high') moment of the selected measurement:
  // coarse scan, then a narrowing search around every candidate that comes close to the best.
  // Moments within 0.5 mm of each other count as equal and the earliest wins (snapped footfalls).
  const TIE = 0.0005;
  function findExtreme(kind) {
    const a0 = R.a, dur = rangeEnd() - R.a, sgn = kind === 'low' ? 1 : -1;   // only the part between the brackets
    const savedExtreme = V.P.extreme; V.P.extreme = kind === 'low' ? 'lowest' : 'highest';   // either foot: down foot vs raised foot
    const val = (ts) => { V.update(ts); return sgn * V.clearance(); };
    const n = Math.min(400, Math.max(60, Math.round(dur * 1000 / 8)));
    const cs = []; for (let i = 0; i <= n; i++) cs.push(val(a0 + dur * i / n));
    const best = Math.min(...cs);
    if (!isFinite(best)) { V.P.extreme = savedExtreme; return { t: 0, v: NaN, ties: 0 }; }
    let cand = [];
    for (let i = 0; i <= n; i++) {
      if (cs[i] > best + 0.004) continue;
      if ((i > 0 && cs[i] > cs[i - 1]) || (i < n && cs[i] > cs[i + 1])) continue;   // local extremes only
      cand.push(i);
    }
    cand.sort((a, b) => cs[a] - cs[b]); cand = cand.slice(0, 16);
    const step = dur / n, found = [];
    for (const i of cand) {
      let lo = a0 + Math.max(0, (i - 1) * step), hi = a0 + Math.min(dur, (i + 1) * step), bt = a0 + i * step, bv = cs[i];
      while (hi - lo > 0.0005) {
        for (let k = 0; k <= 8; k++) { const ts = lo + (hi - lo) * k / 8, v = val(ts); if (v < bv) { bv = v; bt = ts; } }
        const w = (hi - lo) / 8; lo = Math.max(a0, bt - w); hi = Math.min(a0 + dur, bt + w);
      }
      found.push([bt, bv]);
    }
    const vbest = Math.min(...found.map(f => f[1]));
    const ties = found.filter(f => f[1] <= vbest + TIE).sort((a, b) => a[0] - b[0]);
    let pick = ties[0], rule = '';
    // Snapping pins a foot at the floor for a whole footfall, so many moments tie.
    // Lowest: take the one where the measured foot is flattest; among equally flat ones, the one that is
    // lowest without snapping; then the earliest. Highest: the one that is highest without snapping.
    if (V.P.plantCurve && ties.length > 1) {
      const saved = V.P.plantCurve;
      const raw = (ts) => { V.P.plantCurve = null; V.update(ts); const v = sgn * V.clearance(); V.P.plantCurve = saved; return v; };
      const footTilt = () => { const L = V.last; const f = V.P.part === 'left' ? 'L' : V.P.part === 'right' ? 'R' : V.downFoot; return L['tilt' + f]; };
      // candidates: the precisely located tied extremes (sharp peaks) plus every scan sample on a tied plateau
      const win = [];
      const addCand = (ts) => { if (val(ts) > vbest + TIE) return; const tilt = footTilt(); win.push({ ts, tilt, rv: raw(ts) }); };
      for (const f of ties) addCand(f[0]);
      for (let i = 0; i <= n; i++) { if (cs[i] <= vbest + TIE + 0.001) addCand(a0 + dur * i / n); }
      win.sort((a, b) => a.ts - b.ts);
      if (win.length) {
        const lowestRaw = (list) => list.reduce((a, b) => (b.rv < a.rv - 1e-6 ? b : a));   // earliest on equal
        let chosen;
        if (kind === 'low' && V.P.part !== 'all') {
          const minTilt = Math.min(...win.map(w => w.tilt)), FLAT = Math.sin(0.5 * Math.PI / 180);
          chosen = lowestRaw(win.filter(w => w.tilt <= minTilt + FLAT)); rule = 'flat';
        } else { chosen = lowestRaw(win); rule = 'raw'; }
        pick = [chosen.ts, val(chosen.ts)];
      }
    }
    V.P.extreme = savedExtreme;
    return { t: pick[0], v: sgn * pick[1], ties: ties.length, rule };
  }
  function sequenceVerdict() {
    if (!V.D || !V.D.seq.limbs.length) { $('result').textContent = ''; return; }
    readWords();
    const lo = findExtreme('low'), hi = findExtreme('high');
    V.update(Playback.t);
    worstT = lo.t; bestT = hi.t; lastLow = lo.v;
    extremes = { low: lo.v, high: hi.v, lowT: lo.t, highT: hi.t, lowTies: lo.ties, highTies: hi.ties, lowRule: lo.rule, highRule: hi.rule };
    renderResult();
  }
  function renderResult() {
    const el = $('result'); if (!V.D || !V.D.seq.limbs.length) { el.textContent = ''; return; }
    const { low, high, lowT, highT } = extremes;
    if (!isFinite(low)) { el.textContent = 'Nothing to measure for this part.'; el.className = ''; return; }
    V.update(Playback.t); const c = V.clearance(); const subj = subjectAt();
    const here = 'At ' + Math.round(Playback.t * 1000) + ' ms ' + subj + ' is <b>' + rel(c) + '</b>.';
    // with the joint measure, say where the foot's geometry actually is (a pitched foot dips below its rest height)
    let geo = '';
    if (V.P.measure === 'joint' && V.P.part !== 'all') {
      const f = footNow(); const L = V.last; const g = f === 'L' ? L.L : f === 'R' ? L.R : Math.min(L.L, L.R);
      if (isFinite(g) && g < -0.005) geo = ' Its geometry reaches <b>' + Math.abs(g).toFixed(3) + ' m below the floor</b> here, because the foot is pitched.';
    }
    const tie = (k) => {
      if (extremes[k] <= 1) return '';
      const rule = extremes[k === 'lowTies' ? 'lowRule' : 'highRule'];
      if (rule === 'flat') return ' (snapping makes ' + extremes[k] + ' moments equally low; this is the one where the foot is flattest)';
      if (rule === 'raw') return ' (snapping makes ' + extremes[k] + ' moments equal; this is the one that is ' + (k === 'lowTies' ? 'lowest' : 'highest') + ' without snapping)';
      return ' (the first of ' + extremes[k] + ' equal moments)';
    };
    const clip = ' Over the clip: lowest ' + rel(low) + ' at ' + ms(lowT) + tie('lowTies') + ', highest ' + rel(high) + ' at ' + ms(highT) + tie('highTies') + '.';
    const auto = isAuto();
    el.innerHTML = here + geo + clip + (auto ? ' Footfalls are being snapped onto the floor.' : '');
    updateHereHint(true);
    el.className = low < -0.005 ? 'bad' : (low > 0.02 ? 'hover' : 'ok');
    el.querySelectorAll('a.jump').forEach(a => a.addEventListener('click', () => jumpTo(parseFloat(a.dataset.t))));
  }
  function jumpTo(ts) { Playback.setTime(ts); Playback.pause(); }

  function scheduleVerdict() { clearTimeout(verdictTimer); verdictTimer = setTimeout(() => { if (plantOn()) computePlant(); sequenceVerdict(); }, 150); }
  function clearanceSpread(factor) {
    const saved = V.P.bob, savedPlant = V.P.plantCurve; V.P.bob = factor; V.P.plantCurve = null;
    const n = 45, a0 = R.a, dur = rangeEnd() - R.a; let s1 = 0, s2 = 0;
    for (let i = 0; i <= n; i++) { V.update(a0 + dur * i / n); const c = V.clearance(); s1 += c; s2 += c * c; }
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
    $('auto-sentence').hidden = !auto; $('level-line').hidden = !auto; $('bounce-line').hidden = !auto; $('toes-line').hidden = !auto; $('g-floor').classList.toggle('wide', auto); $('here-line').classList.toggle('off', auto); $('mode').disabled = auto; syncHere();
    syncFloor(); computePlant(); resetWorst(); scheduleVerdict();
  }
  function applyPart() { readWords(); scheduleVerdict(); }
  for (const id of ['s-part', 's-extreme', 's-measure', 'a-part', 'a-measure', 'a-threshold']) $(id).addEventListener('change', () => { if (id === 's-part') applyPart(); else { readWords(); if (id.startsWith('a-')) computePlant(); scheduleVerdict(); } });
  let wasAuto = false;
  function resetForNewClip() {   // a new animation: Set floor back to measuring the joints, every fix off
    $('mode').value = 'joint'; $('snap-on').checked = false; $('mode').disabled = false; $('here-line').classList.remove('off'); wasAuto = false; $('auto-sentence').hidden = true; $('level-line').hidden = true; $('bounce-line').hidden = true; $('toes-line').hidden = true; $('g-floor').classList.remove('wide'); $('level-note').textContent = '';
    for (const id of ['level-toes', 'level-heels', 'bounce-on', 'level-on']) $(id).checked = false;
    syncFloor(); syncHere();
  }
  $('mode').addEventListener('change', () => { readWords(); applyAuto(); });
  $('snap-on').addEventListener('change', () => { wasAuto = isAuto(); readWords(); applyAuto(); });
  $('skip').addEventListener('click', () => { readWords(); sequenceVerdict(); jumpTo(V.P.extreme === 'lowest' ? extremes.lowT : extremes.highT); renderResult(); });
  // how far the measured point is above the floor here, by Set floor's own measure and without the user's lift
  function floorGap() {
    const saved = [V.P.measure, V.P.lift, V.P.hideFloor]; if (V.P.part !== 'all') V.P.measure = $('mode').value === 'geometry' ? 'geometry' : 'joint';
    V.P.lift = 0; V.P.hideFloor = false; V.update(Playback.t); const c = V.clearance();
    V.P.measure = saved[0]; V.P.lift = saved[1]; V.P.hideFloor = saved[2]; V.update(Playback.t); return c;
  }
  $('setfloor').addEventListener('click', () => {
    readWords(); const c = floorGap(); if (!isFinite(c)) return;
    V.P.floorOff -= c; justSet = true; syncFloor(); updateHereHint(true); resetWorst(); scheduleVerdict();
  });
  // reset: back to the file's own floor (no snapping, no offset, no foot fixes); undo brings the settings back
  const FLOOR_BOXES = ['level-toes', 'level-heels', 'bounce-on', 'level-on'];
  function floorState() { return { snap: $('snap-on').checked, mode: $('mode').value, off: V.P.floorOff, boxes: FLOOR_BOXES.map(id => $(id).checked) }; }
  function setFloorState(st) {
    V.P.floorOff = st.off; justSet = false;
    $('mode').value = st.mode; if ($('snap-on').checked !== st.snap) { $('snap-on').checked = st.snap; $('snap-on').dispatchEvent(new Event('change')); } else applyAuto();
    FLOOR_BOXES.forEach((id, i) => { $(id).checked = st.boxes[i]; });
    Feet.autoLevel(); syncFloor(); syncHere(); resetWorst(); scheduleVerdict();
  }
  $('g-reset').addEventListener('click', () => {
    S.floorUndo = floorState(); setFloorState({ snap: false, mode: 'joint', off: 0, boxes: FLOOR_BOXES.map(() => false) }); $('g-undo').hidden = false;
  });
  $('g-undo').addEventListener('click', () => { if (S.floorUndo) setFloorState(S.floorUndo); S.floorUndo = null; $('g-undo').hidden = true; });
  for (const id of ['mode', 'snap-on', 'setfloor', ...FLOOR_BOXES]) $(id).addEventListener(id === 'setfloor' ? 'click' : 'change', e => { if (e.isTrusted) $('g-undo').hidden = true; });
  // what Set floor is doing: its offset line, and an orange edge while it changes the clip
  function syncFloor() {
    const auto = isAuto(), off = V.P.floorOff;
    $('floor-off').hidden = Math.abs(off) < 1e-6;
    $('floor-off-v').textContent = (off <= 0 ? 'up ' : 'down ') + Math.abs(off * 100).toFixed(1) + ' cm';   // lowering the avatar = raising its floor
    const changing = auto || Math.abs(off) >= 1e-6;
    $('g-floor').classList.toggle('changing', changing); $('t-floor').classList.toggle('changing', changing);
    $('t-floor').textContent = auto ? 'Set floor (snapping)' : (changing ? 'Set floor (offset)' : 'Set floor');
    $('t-floor').title = auto ? 'Set floor is snapping the footfalls onto the floor' : (changing ? 'Set floor has moved the floor by ' + $('floor-off-v').textContent : 'set where the floor is: at a moment, or by snapping footfalls');
  }
  $('skip').addEventListener('click', () => { justSet = false; });
  for (const id of ['s-part', 's-extreme', 's-measure', 'mode', 'lift']) $(id).addEventListener(id === 'lift' ? 'input' : 'change', () => { justSet = false; });

  onEdit((kind) => {
    if (kind === 'restore') { syncFloor(); syncHere(); }
    if (kind === 'adjust') justSet = false;
    resetWorst();
    if (['adjust', 'feet', 'motions', 'original', 'restore'].includes(kind) && plantOn()) computePlant();   // the pose changed: where the feet land
    scheduleVerdict();
    if (['adjust', 'feet', 'height', 'range'].includes(kind)) scheduleHint();   // the bounce guess: not on bounce or lift, it does not depend on them
  }, 'compute');

  Object.assign(limbo.Floor, { applyAuto, computeHint, isAuto, plantOn, resetWorst, noteClearance, timeMovedByHand, resetForNewClip, sequenceVerdict, syncFloor, syncHere, updateHereHint });
  Object.defineProperties(limbo.Floor, {   // read only
    hintValue: { get: () => hintValue, enumerable: true },
  });
})();
