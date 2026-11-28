/* limbo: history: undo and redo of every edit. */
(function () {
  'use strict';
  const { $, status } = limbo.Core;
  const { S, R } = limbo.State;
  const { V } = limbo.Viewer;
  const { Timeline, Seam, Limbs, Feet, Floor, Motions, Clip } = limbo;   // the other parts this one uses

  // The final pose is a stack of layers (the clip's keys and applied bridges; limb adjustments and corrections; Motion;
  // the fit and Set floor). The history watches that state rather than the code that changes it: after each action
  // of yours it takes a snapshot, and a different snapshot becomes an undo step. Automatic foot corrections are left
  // out (they follow from their settings and are recomputed); display preferences are not part of it.
  const HIST_CONTROLS = ['height', 'bob', 'lift', 'snap-on', 'mode', 'a-part', 'a-threshold', 'a-measure', 'level-toes', 'level-heels', 'toes-sink',
                         'bounce-on', 'bounce-cm', 'bounce-how', 'level-on', 'level-deg', 'level-ease', 'level-gap'];
  const hist = { undo: [], redo: [], last: null, timer: null, quietUntil: 0 };
  function snapshot() {
    const hand = JSON.parse(JSON.stringify(V.P.limbAdj, (k, v) => (k === 'nudges' && Array.isArray(v) ? v.filter(n => !n.auto) : v)));
    return {
      controls: Object.fromEntries(HIST_CONTROLS.map(id => [id, $(id).type === 'checkbox' ? $(id).checked : $(id).value])),
      floorOff: V.P.floorOff, range: [R.a, R.b], limbAdj: hand, motions: V.P.motions,
      ops: (S.ops || []).map(o => ({ a: o.a, b: o.b, ms: o.ms })), bridge: V.P.bridge,
    };
  }
  function histRecord() {
    if (!V.D || performance.now() < hist.quietUntil) return;
    const cur = JSON.stringify(snapshot());
    if (hist.last === null) { hist.last = cur; return; }
    if (cur === hist.last) return;
    hist.undo.push(hist.last); if (hist.undo.length > 200) hist.undo.shift();
    hist.redo = []; hist.last = cur; syncHistButtons();
  }
  function histSoon() { clearTimeout(hist.timer); hist.timer = setTimeout(histRecord, 450); }
  function histReset() { hist.undo = []; hist.redo = []; hist.last = null; clearTimeout(hist.timer); syncHistButtons(); setTimeout(histRecord, 600); }
  for (const ev of ['change', 'pointerup', 'keyup']) document.addEventListener(ev, e => { if (e.isTrusted) histSoon(); }, true);
  function histRestore(json) {
    const st = JSON.parse(json);
    hist.quietUntil = performance.now() + 1500;   // what the restore itself sets off is not a new step
    const sameOps = JSON.stringify((S.ops || []).map(o => ({ a: o.a, b: o.b, ms: o.ms }))) === JSON.stringify(st.ops);
    if (!sameOps && S.baseD) {   // applied bridges differ: rebuild the clip from the original and those bridges
      S.ops = st.ops.map(o => ({ ...o })); V.load(structuredClone(S.baseD)); let D = V.D;
      for (const op of S.ops) { D = Clip.bakeOne(D, op); V.load(D); }
      Clip.show(D, true);
    }
    for (const id of HIST_CONTROLS) {
      const el = $(id), v = st.controls[id]; if (v === undefined) continue;
      if (el.type === 'checkbox') { if (el.checked !== v) { el.checked = v; el.dispatchEvent(new Event('change')); } }
      else if (el.value !== v) { el.value = v; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); }
    }
    V.P.floorOff = st.floorOff; V.P.limbAdj = st.limbAdj; V.P.motions = st.motions; V.P.bridge = st.bridge;
    R.a = st.range[0]; R.b = st.range[1];
    Timeline.updateRange(); Floor.syncFloor(); Floor.syncHere(); Motions.renderMotions(); Limbs.renderLimbList(); Seam.renderSeam();
    if (V.P.selected) { Limbs.selectLimb(V.P.limbAdj[V.P.selected] || V.limbs.includes(V.P.selected) ? V.P.selected : null); if (V.P.selected && Limbs.panelTab === 'key') Limbs.showMoment(); }
    Timeline.drawTicks(); Floor.resetWorst(); if (Floor.plantOn()) Floor.computePlant(); Floor.scheduleVerdict(); Feet.scheduleLevel();
    hist.last = json; syncHistButtons();
  }
  function histUndo() { histRecord(); if (!hist.undo.length) return; const prev = hist.undo.pop(); hist.redo.push(hist.last); histRestore(prev); status('Undone.'); }
  function histRedo() { if (!hist.redo.length) return; const next = hist.redo.pop(); hist.undo.push(hist.last); histRestore(next); status('Redone.'); }
  function syncHistButtons() {
    $('h-undo').disabled = !hist.undo.length; $('h-redo').disabled = !hist.redo.length;
    $('h-undo').title = 'undo (Ctrl+Z)' + (hist.undo.length ? ` — ${hist.undo.length} step${hist.undo.length === 1 ? '' : 's'}` : '');
    $('h-redo').title = 'redo (Ctrl+Shift+Z)' + (hist.redo.length ? ` — ${hist.redo.length} step${hist.redo.length === 1 ? '' : 's'}` : '');
  }
  $('h-undo').addEventListener('click', histUndo); $('h-redo').addEventListener('click', histRedo);
  window.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (e.target && (e.target.type === 'text' || e.target.tagName === 'TEXTAREA')) return;   // the formula box keeps its own undo
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); histUndo(); }
    else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); histRedo(); }
  });

  Object.assign(limbo.Hist, { hist, histReset });
})();
