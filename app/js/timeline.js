/* limbo: the timeline: track, range handles, key ticks, key lane, curves, scrubbing. */
(function () {
  'use strict';
  const { $, num, onEdit, onUi, edited } = limbo.Core;
  const { R, rangeEnd, MIN_SPAN } = limbo.State;
  const { V } = limbo.Viewer;
  const { Playback, Seam, Limbs, Tools } = limbo;   // the other parts this one uses
  // the joint the curves and the key lane show: the selected tool's (Adjust a limb's selected limb, Motion's joint,
  // Locate frame's when it finds one; none for Set floor and Loop seam). Only Adjust a limb moves keys in the lane.
  const shownJoint = () => { const fo = V.P.focusOf && V.P.focusOf(); return fo ? fo.joint : V.P.selected; };
  const movesKeys = () => Tools.selected === 'adj';

  function resetRange() { R.a = 0; R.b = null; R.keys = V.D ? V.keyTimes() : []; drawTicks(); updateRange(false); }
  function drawTicks() {
    const cv = $('ticks'), tr = $('track'); if (!V.D) return;
    drawCurves();
    const w = tr.clientWidth, h = tr.clientHeight, dpr = window.devicePixelRatio || 1;
    cv.width = Math.max(1, Math.round(w * dpr)); cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(141,153,171,.75)'; const dur = V.duration, seen = new Set();
    for (const k of R.keys) { const x = Math.round(k / dur * w); if (seen.has(x)) continue; seen.add(x); g.fillRect(x, 15, 1, 5); }
    drawLane();
  }
  function drawLane() {   // the selected limb's keys and corrections, above the track; the track itself only scrubs
    const cv = $('keylane'), w = cv.clientWidth, h = cv.clientHeight, dpr = window.devicePixelRatio || 1; if (!V.D || w < 10) return;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const dur = V.duration, sel = shownJoint();
    g.fillStyle = 'rgba(141,153,171,.12)'; g.fillRect(0, h / 2 - 0.5, w, 1);
    const say = (txt) => { g.fillStyle = 'rgba(141,153,171,.75)'; g.font = '10px system-ui, sans-serif'; g.textBaseline = 'middle'; g.fillText(txt, 4, h / 2 + 0.5); };
    if (!sel) { say(Tools.selected === 'adj' ? 'click a joint to see and move its keys here' : 'the selected tool has no joint: its keys would show here'); return; }
    if (!V.moves(sel)) { say(sel + ' has no keys: this sequence does not move it'); return; }
    if (movesKeys() && !$('limb-panel').hidden) {   // what the open tab reaches
      if (Limbs.panelTab === 'global') { g.fillStyle = 'rgba(242,177,52,.16)'; g.fillRect(R.a / dur * w, 0, (rangeEnd() - R.a) / dur * w, h); }
      else if (Limbs.keyMode()) { const k = Limbs.nearestKey(sel, Playback.t * 1000); if (k) { const lo = (k.aLo != null ? k.aLo : k.at) / 1000, hi = (k.aHi != null ? k.aHi : k.at) / 1000;
        g.fillStyle = 'rgba(127,212,255,.2)'; g.fillRect(lo / dur * w, 0, (hi - lo) / dur * w, h); } }
      else { const wd = num('lp-nw', 200) / 1000; g.fillStyle = 'rgba(127,212,255,.2)'; g.fillRect((Playback.t - wd) / dur * w, 0, 2 * wd / dur * w, h); }
    }
    g.fillStyle = LIMB_COLOR;   // the selected limb's own keyframes, in the limb panel's colour
    for (const k of V.limbKeyTimes(sel)) g.fillRect(Math.round(k / dur * w) - 1, 3, 3, h - 6);
    const a = V.P.limbAdj[sel];
    if (movesKeys() && a && a.nudges) for (const n of a.nudges) {   // its corrections: a diamond and the fade span
      const x = V.unwarp(sel, n.t) / 1000 / dur * w, half = (n.w || 0) / 1000 / dur * w;
      g.fillStyle = 'rgba(127,212,255,.25)'; g.fillRect(x - half, h / 2 - 2, 2 * half, 4);
      g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(x, h / 2 - 5); g.lineTo(x + 5, h / 2); g.lineTo(x, h / 2 + 5); g.lineTo(x - 5, h / 2); g.closePath(); g.fill();
    }
  }
  new ResizeObserver(drawTicks).observe($('track'));
  new ResizeObserver(drawLane).observe($('keylane'));
  // curves: the selected limb over the clip (tilt red, yaw green, roll blue; or position), keys as dots, the original faint
  function drawCurves() {
    const box = $('curves'), c = shownJoint();
    if (!V.D || !c) { box.hidden = true; return; }
    box.hidden = false;
    const cv = $('curve-cv'), w = cv.clientWidth, h = cv.clientHeight, dpr = window.devicePixelRatio || 1; if (w < 10) return;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const dur = V.duration, N = Math.min(400, Math.max(60, Math.round(w / 2)));
    const sample = (orig) => V.withP({ showOriginal: orig }, () => { const out = [];
      for (let i = 0; i <= N; i++) { const n = V.limbNow(c, dur * 1000 * i / N); out.push(n ? [n.fwd, n.turn, n.side, n.left, n.up, n.ahead] : null); }
      return out; });
    const cur = sample(false); if (!cur[0]) { box.hidden = true; return; }
    const adjusted = !!V.P.limbAdj[c], orig = adjusted ? sample(true) : null;
    const range = (arr, i) => { let lo = Infinity, hi = -Infinity; for (const v of arr) { lo = Math.min(lo, v[i]); hi = Math.max(hi, v[i]); } return hi - lo; };
    const rotSpan = Math.max(range(cur, 0), range(cur, 1), range(cur, 2)), posSpan = Math.max(range(cur, 3), range(cur, 4), range(cur, 5));
    const usePos = rotSpan < 1 && posSpan > 0.5, idx = usePos ? [3, 4, 5] : [0, 1, 2];
    const cols = ['#ef6b6b', '#6fcf73', '#6aa8ff'];   // x red, y green, z blue: tilt, yaw, roll / left, up, forward
    let m = usePos ? 1 : 5; for (const arr of [cur, orig]) if (arr) for (const v of arr) for (const i of idx) m = Math.max(m, Math.abs(v[i]));
    const X = (i) => i / N * w, Y = (v) => h / 2 - v / m * (h / 2 - 4);
    g.fillStyle = 'rgba(10,13,19,.35)';   // outside the brackets
    g.fillRect(0, 0, R.a / dur * w, h); g.fillRect(rangeEnd() / dur * w, 0, w - rangeEnd() / dur * w, h);
    g.strokeStyle = 'rgba(141,153,171,.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
    const line = (arr, i, col, alpha, dash) => { g.strokeStyle = col; g.globalAlpha = alpha; g.setLineDash(dash); g.lineWidth = 1.5; g.beginPath();
      arr.forEach((v, k) => { const x = X(k), y = Y(v[i]); if (k) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); g.globalAlpha = 1; g.setLineDash([]); };
    if (orig) idx.forEach((i, j) => line(orig, i, cols[j], 0.35, [3, 3]));
    idx.forEach((i, j) => line(cur, i, cols[j], 1, []));
    g.fillStyle = LIMB_COLOR;   // the limb's keys, on its curves
    for (const kt of V.limbKeyTimes(c)) { const n = V.limbNow(c, kt * 1000); if (!n) continue; const vals = [n.fwd, n.turn, n.side, n.left, n.up, n.ahead];
      for (const i of idx) { g.beginPath(); g.arc(kt / dur * w, Y(vals[i]), 1.8, 0, 2 * Math.PI); g.fill(); } }
    $('curve-legend').innerHTML = (usePos ? '<span style="color:#ef6b6b">left</span> <span style="color:#6fcf73">up</span> <span style="color:#6aa8ff">fwd</span> · ±' + m.toFixed(1) + ' cm'
                                          : '<span style="color:#6fcf73">yaw</span> <span style="color:#ef6b6b">tilt</span> <span style="color:#6aa8ff">roll</span> · ±' + m.toFixed(0) + '°') + (orig ? ' · faint: original' : '');
  }
  new ResizeObserver(() => drawCurves()).observe($('timeline'));
  const LIMB_COLOR = '#7fd4ff';
  // the key lane: drag one of the selected limb's keys to move it in time; click anywhere else to go there
  $('keylane').addEventListener('pointerdown', e => {
    if (!V.D || e.button !== 0) return; e.preventDefault();
    const lane = $('keylane'), r = lane.getBoundingClientRect(), dur = V.duration, c = movesKeys() ? V.P.selected : null;   // keys move in Adjust a limb only
    let hit = -1, bd = 6;
    if (c) V.limbKeyTimes(c).forEach((k, i) => { const d = Math.abs(r.left + k / dur * r.width - e.clientX); if (d < bd) { bd = d; hit = i; } });
    lane.setPointerCapture(e.pointerId);
    if (hit >= 0) {
      const orig = V.keyTimesOrig(c)[hit];
      const mv = (ev) => { Limbs.moveKey(c, orig, timeAt(ev.clientX) * 1000); showTip(ev.clientX, 'key → ' + Math.round(V.unwarp(c, orig)) + ' ms'); };
      showTip(e.clientX, 'key ' + Math.round(V.unwarp(c, orig)) + ' ms');
      const up = () => { hideTip(); lane.removeEventListener('pointermove', mv); lane.removeEventListener('pointerup', up);
        if (document.activeElement) document.activeElement.blur(); seek(V.unwarp(c, orig) / 1000); Limbs.showMoment(); drawTicks(); };   // the playhead follows the dragged key
      lane.addEventListener('pointermove', mv); lane.addEventListener('pointerup', up);
      return;
    }
    const go = (ev) => { seek(timeAt(ev.clientX)); if (c) Limbs.showMoment(); drawTicks(); showTip(ev.clientX, timeTip()); };   // empty lane: scrub like the track
    go(e);
    const up = () => { hideTip(); lane.removeEventListener('pointermove', go); lane.removeEventListener('pointerup', up); };
    lane.addEventListener('pointermove', go); lane.addEventListener('pointerup', up);
  });
  function updateRange(changed = true) {
    if (!V.D) return;
    const dur = V.duration, a = R.a, b = rangeEnd(), pct = (x) => (x / dur * 100) + '%';
    $('h-in').style.left = pct(a); $('h-out').style.left = pct(b);
    $('cut-l').style.width = pct(a); $('cut-r').style.width = ((dur - b) / dur * 100) + '%';
    $('span').style.left = pct(a); $('span').style.width = ((b - a) / dur * 100) + '%';
    if (document.activeElement !== $('r-in')) $('r-in').value = Math.round(a * 1000);
    if (document.activeElement !== $('r-out')) $('r-out').value = Math.round(b * 1000);
    $('r-in').max = $('r-out').max = Math.round(dur * 1000);
    $('r-dur').textContent = Math.round(dur * 1000);
    const full = a <= 1e-6 && b >= dur - 1e-6;
    $('r-reset').hidden = full;
    if (V.P.bridge && (Math.abs(V.P.bridge.a - a) > 1e-6 || Math.abs(V.P.bridge.b - b) > 1e-6)) V.P.bridge = null;   // moved a bracket: the bridge no longer fits
    Seam.renderSeam();
    $('h-in').setAttribute('aria-valuenow', Math.round(a * 1000)); $('h-out').setAttribute('aria-valuenow', Math.round(b * 1000));
    if (Playback.t < a || Playback.t > b) Playback.setTime(Math.min(Math.max(Playback.t, a), b));
    if (changed) edited('range');
  }
  function timeAt(clientX) { const r = $('track').getBoundingClientRect(); return Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * V.duration; }
  function snap(ts, free) {
    if (free || !R.keys.length) return ts;
    const pxPerS = $('track').clientWidth / V.duration; let best = ts, bd = 8 / pxPerS;
    for (const k of R.keys) { const d = Math.abs(k - ts); if (d < bd) { bd = d; best = k; } }
    return best;
  }
  function setEdge(which, ts) {
    const dur = V.duration;
    if (which === 'in') R.a = Math.min(Math.max(0, ts), rangeEnd() - MIN_SPAN);
    else { const b = Math.max(Math.min(dur, ts), R.a + MIN_SPAN); R.b = b >= dur - 1e-6 ? null : b; }
    updateRange();
  }
  function seek(ts) { Seam.stopSeamModes(); Playback.setTime(Math.min(Math.max(ts, R.a), rangeEnd())); Playback.pause(); }
  // a label above the timeline, centred on the pointer while dragging; its width is fixed for the clip (equal-width digits)
  function showTip(clientX, text) {
    const tip = $('scrubtip'), tr = $('track').getBoundingClientRect(), digits = String(Math.round(V.duration * 1000)).length;
    tip.style.width = (2 * digits + 9) + 'ch'; tip.textContent = text; tip.hidden = false;
    const w = tip.offsetWidth, x = Math.min(window.innerWidth - w - 6, Math.max(6, clientX - w / 2));
    tip.style.left = x + 'px'; tip.style.top = (tr.top - tip.offsetHeight - 30) + 'px';
  }
  function hideTip() { $('scrubtip').hidden = true; }
  const timeTip = () => (outsidePress ? 'Shift+click: play all' : Math.round(Playback.t * 1000) + ' / ' + Math.round(V.duration * 1000) + ' ms');
  let outsidePress = false;   // the pointer is outside the part that plays (the playhead stops at its nearest end)
  $('track').addEventListener('pointermove', e => { if (V.D && e.buttons) { const x = timeAt(e.clientX); outsidePress = x < R.a - 1e-3 || x > rangeEnd() + 1e-3; } }, true);
  $('track').addEventListener('pointerdown', e => { if (V.D) { const x = timeAt(e.clientX); outsidePress = !e.shiftKey && (x < R.a - 1e-3 || x > rangeEnd() + 1e-3); } }, true);
  function dragWith(el, onMove, onEnd, label) {
    el.addEventListener('pointerdown', e => {
      if (!V.D || e.button !== 0) return; e.preventDefault(); e.stopPropagation();
      el.setPointerCapture(e.pointerId); el.classList.add('drag'); onMove(e); if (label) showTip(e.clientX, label());
      const mv = (ev) => { onMove(ev); if (label) showTip(ev.clientX, label()); }, up = () => { hideTip(); el.classList.remove('drag'); el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); if (onEnd) onEnd(); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
  }
  dragWith($('h-in'), e => setEdge('in', snap(timeAt(e.clientX), e.altKey)), null, () => 'start ' + Math.round(R.a * 1000) + ' ms');
  dragWith($('h-out'), e => setEdge('out', snap(timeAt(e.clientX), e.altKey)), null, () => 'end ' + Math.round(rangeEnd() * 1000) + ' ms');
  dragWith($('playhead'), e => seek(timeAt(e.clientX)), null, timeTip);
  dragWith($('track'), e => seek(timeAt(e.clientX)), null, timeTip);
  function stepKey(ts, dir) {   // next keyframe after (dir 1) or before (dir -1) ts
    if (dir > 0) { for (const k of R.keys) if (k > ts + 1e-6) return k; return V.duration; }
    for (let i = R.keys.length - 1; i >= 0; i--) if (R.keys[i] < ts - 1e-6) return R.keys[i]; return 0;
  }
  for (const [id, which] of [['h-in', 'in'], ['h-out', 'out']]) $(id).addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault();
    const dir = e.key === 'ArrowRight' ? 1 : -1, cur = which === 'in' ? R.a : rangeEnd();
    setEdge(which, e.altKey ? cur + dir * 0.01 : stepKey(cur, dir));
  });
  $('playhead').addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault();
    seek(Playback.t + (e.key === 'ArrowRight' ? 1 : -1) / 30);
  });
  $('r-in').addEventListener('change', e => setEdge('in', (parseFloat(e.target.value) || 0) / 1000));
  $('r-out').addEventListener('change', e => setEdge('out', (parseFloat(e.target.value) || 0) / 1000));
  // dragging the words 'Plays' and 'to' moves the brackets live (typing still waits for Enter or leaving the box)
  $('r-in').addEventListener('input', e => { if (!e.isTrusted) setEdge('in', (parseFloat(e.target.value) || 0) / 1000); });
  $('r-out').addEventListener('input', e => { if (!e.isTrusted) setEdge('out', (parseFloat(e.target.value) || 0) / 1000); });
  // Shift + drag on the timeline selects the part that plays (snapping to keys; Alt for any time)
  $('track').addEventListener('pointerdown', e => {
    if (!V.D || e.button !== 0 || !e.shiftKey) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const tr = $('track'); tr.setPointerCapture(e.pointerId);
    const anchor = snap(timeAt(e.clientX), e.altKey), dur = V.duration, x0 = e.clientX; let dragged = false;
    const mv = (ev) => {
      if (Math.abs(ev.clientX - x0) > 3) dragged = true; if (!dragged) { showTip(ev.clientX, 'play all'); return; }
      const cur = snap(timeAt(ev.clientX), ev.altKey), lo = Math.min(anchor, cur), hi = Math.max(anchor, cur);
      showTip(ev.clientX, 'plays ' + Math.round(lo * 1000) + '–' + Math.round(hi * 1000) + ' ms');
      if (hi - lo < MIN_SPAN) return;
      R.a = lo; R.b = hi >= dur - 1e-6 ? null : hi; updateRange();
    };
    const up = () => {
      hideTip(); tr.removeEventListener('pointermove', mv); tr.removeEventListener('pointerup', up); tr.removeEventListener('pointercancel', up);
      if (!dragged) { R.a = 0; R.b = null; updateRange(); }   // Shift+click without dragging: the whole clip again
    };
    tr.addEventListener('pointermove', mv); tr.addEventListener('pointerup', up); tr.addEventListener('pointercancel', up);
    mv(e);
  }, true);
  $('r-reset').addEventListener('click', () => { R.a = 0; R.b = null; updateRange(); });

  onEdit((kind) => {
    if (kind === 'restore') updateRange(false);   // 'restore' already covers the range
    if (['adjust', 'feet', 'original', 'restore', 'motions'].includes(kind)) drawTicks();   // (motions: added, removed, previewed)
  });
  onUi(() => drawTicks());   // another tool, or its joint changed: the curves follow

  Object.assign(limbo.Timeline, { drawTicks, resetRange, seek, setEdge, updateRange });
})();
