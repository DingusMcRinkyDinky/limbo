/* limbo: automatic foot fixes: toes, heels, bounces, levelling. */
(function () {
  'use strict';
  const { $, num, r2 } = limbo.Core;
  const { R, rangeEnd } = limbo.State;
  const { V } = limbo.Viewer;
  const { Playback, Timeline, Seam, Limbs, Floor } = limbo;   // the other parts this one uses

  // level the feet at their footfalls, kept up to date while ticked: keys where a foot is down and already nearly flat
  // get a correction (marked auto) that makes the sole level; keys just outside ease out; short gaps are filled.
  // Keys with a correction made by hand are left alone; unticking removes only the automatic ones.
  const levelSettings = () => ({ on: ($('level-on').checked || $('bounce-on').checked || $('level-toes').checked || $('level-heels').checked) && Floor.plantOn(), level: $('level-on').checked,
    bounce: $('bounce-on').checked, bounceCm: Math.max(0, num('bounce-cm', 2.5)), bounceHow: $('bounce-how').value, deg: Math.max(0, num('level-deg', 12)),
    ease: Math.max(0, Math.round(num('level-ease', 1))), gap: Math.max(0, Math.round(num('level-gap', 1))), toes: $('level-toes').checked, heels: $('level-heels').checked, sink: Math.max(0, num('toes-sink', 0)) / 100 });
  const LEG_LIMBS = ['lfhip', 'lfknee', 'lfankle', 'rthip', 'rtknee', 'rtankle'];
  function clearAutoLevel() {
    for (const c of LEG_LIMBS) { const a = V.P.limbAdj[c]; if (!a || !a.nudges) continue; a.nudges = a.nudges.filter(n => !n.auto); if (Limbs.isNeutral(a)) delete V.P.limbAdj[c]; }
  }
  function autoNudge(c, k) {
    const a = V.P.limbAdj[c] = V.P.limbAdj[c] || { ...structuredClone(Limbs.NEUTRAL) }; a.nudges = a.nudges || [];
    let n = a.nudges.find(x => x.auto && x.mode === 'key' && x.t === k.t);
    if (!n) { n = { t: k.t, lo: k.lo, hi: k.hi, rot: [0, 0, 0], pos: [0, 0, 0], mode: 'key', auto: true }; a.nudges.push(n); a.nudges.sort((p1, p2) => p1.t - p2.t); }
    return n;
  }
  // bounces: a foot that comes down (within the snapping distance of its lowest), lifts by a little and comes down again.
  // Its height between the two touches becomes a straight line between them ('down'), or it is held at the top of the
  // lift from the first touch on ('up'). Keys in playing order inside the brackets, wrapping round (the clip loops).
  const LEG = { L: ['lfhip', 'lfknee', 'lfankle'], R: ['rthip', 'rtknee', 'rtankle'] };
  const hasManual = (c, k) => !!(V.P.limbAdj[c] && (V.P.limbAdj[c].nudges || []).some(n => !n.auto && n.mode === 'key' && Math.abs(n.t - k.t) <= Limbs.NUDGE_SNAP / 2 + 0.5));
  function liftLeg(side, ms, dUp, kind) {
    const [hip, knee, ank] = LEG[side]; if (![hip, knee, ank].every(c => V.limbs.includes(c) && V.moves(c))) return null;
    const kh = Limbs.nearestKey(hip, ms), kk = Limbs.nearestKey(knee, ms), ka = Limbs.nearestKey(ank, ms);
    if (!kh || !kk || !ka || Math.abs(kh.at - ms) > 17 || Math.abs(kk.at - ms) > 17 || Math.abs(ka.at - ms) > 17) return null;   // the three need keys at that moment
    if (hasManual(hip, kh) || hasManual(knee, kk) || hasManual(ank, ka)) return null;   // hand-made corrections are left alone
    const ts = ms / 1000, p0 = V.jointPose(ank, ts, 'ground'), keepRot = p0.rot, target = [p0.pos[0], p0.pos[1] + dUp, p0.pos[2]];
    const nh = autoNudge(hip, kh), nk = autoNudge(knee, kk); nh.kind = nk.kind = kind;
    const set = (v) => { nh.rot[0] = v[0]; nk.rot[0] = v[1]; const q = V.jointPose(ank, ts, 'ground').pos; return (q[0] - target[0]) ** 2 + (q[1] - target[1]) ** 2 + (q[2] - target[2]) ** 2; };
    let best = [nh.rot[0], nk.rot[0]], e = set(best);
    for (const step of [8, 4, 2, 1, 0.5, 0.25, 0.1, 0.05]) {   // hip and knee tilt: the leg folds in its own plane
      for (let imp = true, m = 0; imp && m < 30; m++) {
        imp = false;
        for (const d of [[step, 0], [-step, 0], [0, step], [0, -step], [step, -2 * step], [-step, 2 * step]]) { const v = [best[0] + d[0], best[1] + d[1]], ev = set(v); if (ev < e - 1e-6) { e = ev; best = v; imp = true; } }
      }
    }
    set(best);
    const na = autoNudge(ank, ka); na.kind = kind; V.solveCorrection(ank, na, ts, { rot: keepRot }, 'ground');   // the foot keeps its angle
    for (const n of [nh, nk, na]) { n.rot = n.rot.map(r2); n.pos = (n.pos || [0, 0, 0]).map(r2); }
    return Math.sqrt(e);   // cm the ankle is still off its target
  }
  function filterBounces(c, keys, inside, manual, L, thrCm, side) {
    const idx = keys.map((x, i) => i).filter(i => inside[i]), m = idx.length; if (m < 4) return 0;
    const h = idx.map(i => V.jointPose(c, keys[i].ms / 1000, 'ground').pos[1]), lowH = Math.min(...h);
    const target = new Array(m).fill(null);
    const isMin = (j) => h[j] <= h[(j - 1 + m) % m] && h[j] <= h[(j + 1) % m] && h[j] - lowH <= thrCm;
    for (let a = 0; a < m; a++) {
      if (!isMin(a)) continue;
      let top = -Infinity, jTop = -1, b = -1;
      for (let d = 1; d < Math.min(m, 25); d++) { const j = (a + d) % m; if (d > 1 && isMin(j)) { b = j; break; } if (h[j] > top) { top = h[j]; jTop = j; } }
      if (b < 0) continue;
      const bump = top - Math.max(h[a], h[b]); if (bump < 0.3 || bump > L.bounceCm) continue;
      const span = (b - a + m) % m;
      if (L.bounceHow === 'down') for (let d = 1; d < span; d++) { const j = (a + d) % m, v = h[a] + (h[b] - h[a]) * d / span; if (h[j] > v + 0.05) target[j] = Math.min(target[j] ?? Infinity, v); }
      else {   // up: from where the descent reaches the top's height, through the first touch, to the top
        for (let d = 0; d < m; d++) { const j = (a - d + m) % m; if (h[j] >= top) break; target[j] = Math.max(target[j] ?? -Infinity, top); }
        for (let j = (a + 1) % m; j !== jTop; j = (j + 1) % m) if (h[j] < top) target[j] = Math.max(target[j] ?? -Infinity, top);
      }
    }
    let n = 0;
    target.forEach((v, j) => {
      if (v == null || manual[idx[j]]) return;
      const x = keys[idx[j]], ts = x.ms / 1000, cur = V.jointPose(c, ts, 'ground').pos;
      if (liftLeg(side, x.ms, v - h[j], 'bounce') != null) { n++; return; }   // the leg bends: the shin keeps its length
      const nn = autoNudge(c, x.k); nn.kind = 'bounce'; V.solveCorrection(c, nn, ts, { pos: [cur[0], cur[1] + (v - h[j]), cur[2]] }, 'ground'); n++;   // no leg keys there: move the ankle
    });
    return n;
  }
  function autoLevel() {
    if (!V.D) return;
    const shown = [V.P.showOriginal, V.P.hideAuto, V.P.hideFloor, V.P.lift]; V.P.showOriginal = false; V.P.hideAuto = false; V.P.hideFloor = false; V.P.lift = 0;
    try {
      autoLevelNow();
      const L = levelSettings();   // bending the legs moves the snap a little: measure again once against the new snap
      if (L.on && (L.bounce || L.heels)) { V.P.showOriginal = false; V.P.hideAuto = false; V.P.hideFloor = false; V.P.lift = 0; autoLevelNow(); }
    } finally { V.P.showOriginal = shown[0]; V.P.hideAuto = shown[1]; V.P.hideFloor = shown[2]; V.P.lift = shown[3]; V.update(Playback.t); }
  }
  function autoLevelNow() {
    const L = levelSettings(), hadAuto = LEG_LIMBS.some(c => V.P.limbAdj[c] && (V.P.limbAdj[c].nudges || []).some(n => n.auto));
    clearAutoLevel();
    if (!L.on) { $('level-note').textContent = ''; if (hadAuto) afterFeetChanged(); return; }
    const feet = [['L', 'lfankle'], ['R', 'rtankle']].filter(([side, c]) => V.limbs.includes(c) && V.moves(c) && (V.P.plantPart === 'either' || V.P.plantPart === (side === 'L' ? 'left' : 'right')));
    if (!feet.length) { $('level-note').textContent = 'no ankles to level'; afterFeetChanged(); return; }
    const savedCurve = V.P.plantCurve, savedPart = V.P.part, savedMeasure = V.P.measure;
    V.P.plantCurve = null; V.P.part = 'left'; V.P.measure = 'joint';
    const sole = (ts) => { V.update(ts); V.clearance(); return { L: V.last.soleL, R: V.last.soleR }; };
    const thr = isFinite(V.P.plantThreshold) ? V.P.plantThreshold : 0.03, dur = V.duration, N = 120;
    const low = { L: Infinity, R: Infinity };
    for (let i = 0; i <= N; i++) { const h = sole(dur * i / N); low.L = Math.min(low.L, h.L); low.R = Math.min(low.R, h.R); }
    const notes = [];
    for (const [side, c] of feet) {
      const adj = () => V.P.limbAdj[c];
      const keys = Limbs.limbKeysMs(c).map(ms => ({ ms, k: Limbs.nearestKey(c, ms) })).filter(x => x.k);
      const manual = keys.map(x => !!(adj() && (adj().nudges || []).some(n => n.mode === 'key' && Math.abs(n.t - x.k.t) <= Limbs.NUDGE_SNAP / 2 + 0.5)));
      const inside = keys.map(x => x.ms / 1000 >= R.a - 1e-6 && x.ms / 1000 <= rangeEnd() + 1e-6);
      const bounced = L.bounce ? filterBounces(c, keys, inside, manual, L, thr * 100, side) : 0;
      const down = keys.map(x => sole(x.ms / 1000)[side] - low[side] <= thr);
      const offBy = keys.map(x => V.levelError(c, x.ms / 1000));
      const tilt0 = keys.map(x => V.jointPose(c, x.ms / 1000, 'ground').rot[0]);   // + toes up (front of the step), - toes down
      const lev = keys.map((x, i) => L.level && inside[i] && down[i] && !manual[i] && offBy[i] <= L.deg && tilt0[i] <= 0.5);
      let filled = 0;   // gaps: unlevelled keys between levelled ones, the foot still down all the way
      for (let i = 0; i < keys.length; i++) {
        if (!lev[i]) continue;
        let j = i + 1; while (j < keys.length && !lev[j]) j++;
        if (j < keys.length && j - i - 1 > 0 && j - i - 1 <= L.gap) for (let x = i + 1; x < j; x++) if (down[x] && inside[x] && !manual[x]) { lev[x] = true; filled++; }
      }
      const rot = {};
      keys.forEach((x, i) => { if (!lev[i]) return; autoNudge(c, x.k); Limbs.levelKey(c, x.k); const n = (adj() && adj().nudges || []).find(m => m.t === x.k.t && m.mode === 'key'); if (n) { n.auto = true; n.kind = 'level'; rot[i] = n.rot; } });
      // the back of the step: toes down and through the floor -> tilt back until the toes just rest on it
      const toe = keys.map(() => false); let heelN = 0;
      if (L.toes || L.heels) {
        V.P.plantCurve = savedCurve; V.P.part = side === 'L' ? 'left' : 'right'; V.P.measure = 'geometry';
        const geo = (ts) => { V.update(ts); return V.clearance(); };
        keys.forEach((x, i) => {
          // toes: behind the body, the foot tipped toes-down; heels: in front, toes up and the heel in the floor.
          // Either way the foot is tilted toward flat just enough that it rests on the floor (or sinks as allowed).
          if (lev[i] || manual[i] || !inside[i] || tilt0[i] === 0) return;
          if (tilt0[i] < 0 ? !L.toes : !L.heels) return;
          const ts = x.ms / 1000, g0 = geo(ts); if (!(g0 < -L.sink - 0.002)) return;   // only where it is deeper than allowed
          if (tilt0[i] > 0) {   // the heel, landing in front: the leg lifts the ankle, the foot keeps its toes-up angle
            if (liftLeg(side, x.ms, (-g0 - L.sink) * 100, 'heels') != null) { toe[i] = true; heelN++; }
            return;
          }
          const n = autoNudge(c, x.k); n.kind = tilt0[i] < 0 ? 'toes' : 'heels';
          const p0 = V.jointPose(c, ts, 'ground'), roll = p0.rot[1], yaw = p0.rot[2];
          const at = (T) => { V.solveCorrection(c, n, ts, { rot: [T, roll, yaw] }, 'ground'); return geo(ts) + L.sink; };   // 0: the toes exactly as deep as allowed
          let lo = tilt0[i], hi = 0;
          if (at(hi) < 0) { /* even flat the toes are below: flat is the best there is */ }
          else { for (let it = 0; it < 16; it++) { const mid = (lo + hi) / 2; if (at(mid) < 0) lo = mid; else hi = mid; } at(hi); }
          n.rot = n.rot.map(r2); toe[i] = true; rot[i] = n.rot; if (n.kind === 'heels') heelN++;
        });
        V.P.plantCurve = null; V.P.part = 'left'; V.P.measure = 'joint';
      }
      let eased = 0;   // ease out: the nearest corrected key's correction, a share that shrinks with the distance in keys
      if (L.level && L.ease > 0) keys.forEach((x, i) => {   // (toe corrections fade out by themselves as the toes leave the floor)
        if (lev[i] || toe[i] || manual[i] || !inside[i]) return;
        let best = null;
        for (let d = 1; d <= L.ease && !best; d++) for (const j of [i - d, i + d]) if (rot[j] && !best) best = { r: rot[j], f: (L.ease + 1 - d) / (L.ease + 1) };
        if (!best) return;
        const q = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(-best.r[0] * Math.PI / 180, best.r[2] * Math.PI / 180, best.r[1] * Math.PI / 180, 'ZXY')), best.f);
        const e = new THREE.Euler().setFromQuaternion(q, 'ZXY'), dg = 180 / Math.PI;
        const en = autoNudge(c, x.k); en.rot = [r2(-e.x * dg), r2(e.z * dg), r2(e.y * dg)]; en.kind = 'eased'; eased++;
      });
      if (adj()) { adj().nudges = adj().nudges.filter(n => !n.auto || n.rot.some(v => Math.abs(v) >= 0.01) || n.pos.some(v => Math.abs(v) >= 0.01));
        for (const n of adj().nudges) if (n.auto) { n.rot = n.rot.map(r2); n.pos = n.pos.map(r2); }
        adj().nudges.sort((p1, p2) => p1.t - p2.t); }
      if (adj() && Limbs.isNeutral(adj())) delete V.P.limbAdj[c];
      const nLev = lev.filter(Boolean).length, nToe = toe.filter(Boolean).length - heelN;
      const bits = [];
      if (bounced) bits.push(`${bounced} key${bounced === 1 ? '' : 's'} smoothing a bounce`);
      if (L.level) bits.push(`${nLev} key${nLev === 1 ? '' : 's'} levelled` + (filled ? ` (${filled} filling gaps)` : '') + (eased ? `, ${eased} eased` : ''));
      if (L.toes) bits.push(`${nToe} key${nToe === 1 ? '' : 's'} with the toes kept on the floor`);
      if (L.heels) bits.push(`${heelN} key${heelN === 1 ? '' : 's'} with the heel kept on the floor`);
      notes.push(`${side === 'L' ? 'left' : 'right'} foot: ` + (bits.join(', ') || 'nothing to change'));
    }
    V.P.plantCurve = savedCurve; V.P.part = savedPart; V.P.measure = savedMeasure;
    $('level-note').textContent = notes.join('; ');
    afterFeetChanged();
  }
  let levelTimer = null;
  function scheduleLevel() { if (!$('level-on').checked && !$('bounce-on').checked && !$('level-toes').checked && !$('level-heels').checked && !$('level-note').textContent) return; clearTimeout(levelTimer); levelTimer = setTimeout(autoLevel, 150); }
  for (const id of ['level-on', 'bounce-on', 'level-toes', 'level-heels']) $(id).addEventListener('change', () => { if (Playback.playing) $('play').click(); autoLevel(); });
  for (const id of ['level-deg', 'level-ease', 'level-gap', 'a-threshold', 'bounce-cm', 'toes-sink']) $(id).addEventListener('input', scheduleLevel);
  for (const id of ['a-part', 'snap-on', 'bounce-how']) $(id).addEventListener('change', scheduleLevel);
  function afterFeetChanged() {
    Limbs.renderLimbList(); V.drawJoints(); Timeline.drawTicks(); Floor.resetWorst(); Seam.renderSeam();
    if (Floor.plantOn()) Floor.computePlant(); Floor.scheduleVerdict(); Floor.scheduleHint();
    if (V.P.selected) { Limbs.selectLimb(V.P.selected); if (Limbs.panelTab === 'key') Limbs.showMoment(); }
    V.update(Playback.t);
  }

  Object.assign(limbo.Feet, { autoLevel, scheduleLevel });
})();
