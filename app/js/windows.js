/* limbo: tool windows: opening and closing, stacking, placing, positions; Show original. */
(function () {
  'use strict';
  const { $, status, KEY_PREFIX, POS_KEY, store, edited } = limbo.Core;
  const { V } = limbo.Viewer;
  const { Seam, Floor, Tools } = limbo;   // the other parts this one uses

  // Each tool's window opens from a button with data-win (in the options bar, or the settings button); a window's own
  // hidden attribute is the truth, and which windows are open is remembered in this browser.
  const WINDOWS = ['g-skip', 'g-floor', 'seam-panel', 'g-mot', 'g-set'];
  const isOpen = (id) => !$(id).hidden;
  function openWin(id, on) {
    $(id).hidden = !on;
    if (on) winOrder = [id, ...winOrder.filter(x => x !== id)];
    try { localStorage.setItem(KEY_PREFIX + 'win-' + id, on ? '1' : '0'); } catch (e) { /* not remembered */ }
    syncTools();
  }
  function syncTools() {
    document.querySelectorAll('[data-win]').forEach(b => b.setAttribute('aria-pressed', String(isOpen(b.dataset.win))));
    if (isOpen('seam-panel')) Seam.renderSeamPanel(); else if (Tools.selected !== 'seam') Seam.stopSeamModes();   // the seam modes live in the panel and the seam tool's bar
    Floor.syncFloor();
    placeWindows();
  }
  // the floor and skip windows stack under their buttons; the limb panel opens beside them (or below, if there is no room);
  // a window that was dragged stays where it was put
  let winOrder = ['g-skip', 'g-floor', 'seam-panel', 'g-mot', 'g-set'];
  // the window opened or clicked last is drawn in front of the others
  let zTop = 10;
  function raise(w) { if (w && w.style.zIndex != zTop) w.style.zIndex = ++zTop; }
  document.querySelectorAll('.floatpanel').forEach(w => w.addEventListener('pointerdown', () => raise(w), true));
  new MutationObserver(ms => { for (const m of ms) if (!m.target.hidden && m.target.classList.contains('floatpanel')) raise(m.target); })   // windows only: a raised container would trap its windows in its own layer
    .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });   // top to bottom: the one opened last goes on top
  function placeWindows() {
    const Y0 = 10; let y = Y0, right = 0;
    for (const w of winOrder.map(id => $(id))) {
      if (w.hidden || w.dataset.moved) continue;
      w.style.left = '14px'; w.style.top = y + 'px'; y += w.offsetHeight + 6; right = Math.max(right, 14 + w.offsetWidth);
    }
    const lp = $('limb-panel'); if (lp.hidden || lp.dataset.moved) return;
    // the limb panel: beside the tool windows, else below them if it fits above the timeline, else at the right edge
    // (in front of the direction gizmo) - never running off the bottom of the view
    const st = $('stage').getBoundingClientRect(), y0 = Y0;
    const floor = st.height - ($('transport').hidden ? 0 : $('transport').offsetHeight) - 8, w = lp.offsetWidth, h = lp.offsetHeight;
    let L, T;
    if (!right) { L = 14; T = y0; }
    else if (right + 8 + w <= st.width - 14) { L = right + 8; T = y0; }
    else if (y + h <= floor) { L = 14; T = y; }
    else { L = Math.max(14, st.width - w - 14); T = y0; }
    lp.style.left = L + 'px'; lp.style.top = Math.max(y0, Math.min(T, floor - h)) + 'px';
  }
  for (const id of [...WINDOWS, 'limb-panel']) new ResizeObserver(() => placeWindows()).observe($(id));
  document.querySelectorAll('[data-close-win]').forEach(b => b.addEventListener('click', () => openWin(b.dataset.closeWin, false)));
  document.querySelectorAll('[data-win]').forEach(b => b.addEventListener('click', () => openWin(b.dataset.win, !isOpen(b.dataset.win))));
  document.querySelectorAll('.fp-head[data-drag]').forEach(h => {
    const w = $(h.dataset.drag); let d = null;
    h.addEventListener('pointerdown', e => { if (e.target.tagName === 'BUTTON') return; d = { x: e.clientX - w.offsetLeft, y: e.clientY - w.offsetTop }; h.setPointerCapture(e.pointerId); });
    h.addEventListener('pointermove', e => { if (!d) return; const st = $('stage').getBoundingClientRect(); w.dataset.moved = '1';
      w.style.left = Math.min(Math.max(0, e.clientX - d.x), st.width - w.offsetWidth) + 'px'; w.style.top = Math.min(Math.max(0, e.clientY - d.y), st.height - 60) + 'px'; });
    h.addEventListener('pointerup', () => { d = null; });
  });
  for (const id of WINDOWS) {   // open as they were last time (the clip's first showing places them)
    try { if (localStorage.getItem(KEY_PREFIX + 'win-' + id) === '1') $(id).hidden = false; } catch (e) { /* no storage: start closed */ }
  }
  $('mode').addEventListener('change', syncTools); $('snap-on').addEventListener('change', syncTools);
  // 'show original': in Adjust a limb all limb adjustments are hidden (yours and the automatic foot fixes); in Set floor
  // only the automatic foot fixes. Each is its own switch (both may be on); the banner says what is hidden.
  // O flips the switch of the window used last (or the one that is open).
  function syncOriginal() {
    const limbs = V.P.showOriginal, auto = V.P.hideAuto, bridge = V.P.hideBridge, mots = V.P.hideMotions;
    for (const [id, on] of [['lp-orig', limbs], ['g-orig', auto], ['sp-orig', bridge], ['mo-orig', mots]]) { $(id).setAttribute('aria-pressed', String(on)); $(id).textContent = on ? 'showing original' : 'show original'; }
    $('orig-banner').hidden = !(limbs || auto || bridge || mots);
    const parts = [limbs && 'limb adjustments', auto && 'Set floor', bridge && 'the bridge', mots && 'added motions'].filter(Boolean);
    $('orig-text').textContent = 'Original: ' + (parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0] || '') + ' hidden';
    $('orig-banner').title = [limbs && 'all limb adjustments are hidden (yours and the automatic foot fixes)',
      auto && 'what Set floor does is hidden: its floor offset or snapping, and the foot fixes; your Lift and your own corrections stay',
      bridge && 'the loop bridge is hidden: a previewed one is skipped, an applied one is cut off when playing to the end, so you see the seam as it was',
      mots && 'the motions added in Motion are hidden'].filter(Boolean).join('; ');
    edited('original');
  }
  function setOriginal(which) { V.P.showOriginal = which === 'limbs' || which === 'both'; V.P.hideAuto = V.P.hideFloor = which === 'auto' || which === 'both'; V.P.hideBridge = false; V.P.hideMotions = false; syncOriginal(); }
  $('orig-back').addEventListener('click', () => setOriginal(null));
  $('lp-orig').addEventListener('click', () => { V.P.showOriginal = !V.P.showOriginal; syncOriginal(); });
  $('g-orig').addEventListener('click', () => { V.P.hideAuto = V.P.hideFloor = !V.P.hideAuto; syncOriginal(); });
  $('sp-orig').addEventListener('click', () => { V.P.hideBridge = !V.P.hideBridge; syncOriginal(); });
  $('mo-orig').addEventListener('click', () => { V.P.hideMotions = !V.P.hideMotions; syncOriginal(); });
  let lastWin = 'limb';
  $('limb-panel').addEventListener('pointerdown', () => { lastWin = 'limb'; }, true);
  $('g-floor').addEventListener('pointerdown', () => { lastWin = 'floor'; }, true);
  $('seam-panel').addEventListener('pointerdown', () => { lastWin = 'seam'; }, true);
  $('g-mot').addEventListener('pointerdown', () => { lastWin = 'motion'; }, true);
  window.addEventListener('limbo-origkey', () => {
    const open = { limb: !$('limb-panel').hidden, floor: !$('g-floor').hidden, seam: !$('seam-panel').hidden, motion: !$('g-mot').hidden };
    const win = open[lastWin] ? lastWin : ['limb', 'floor', 'seam', 'motion'].find(w => open[w]);
    if (win) $({ limb: 'lp-orig', floor: 'g-orig', seam: 'sp-orig', motion: 'mo-orig' }[win]).click();
    else status('O compares with the original in Adjust a limb, Set floor, Loop seam or Motion: open one of them first.');
  });
  // window positions: kept when a window is dragged (if wanted), put back on the next visit
  function saveWindowPos(w) {
    if (!$('remember-pos').checked || !w || !w.dataset.moved || !w.id) return;
    const all = store.get(POS_KEY) || {}; all[w.id] = { left: w.style.left, top: w.style.top }; store.set(POS_KEY, all);
  }
  document.addEventListener('pointerup', e => { const hd = e.target.closest && e.target.closest('.fp-head'); if (hd) saveWindowPos(hd.closest('.floatpanel')); }, true);
  function restoreWindowPos() {   // Main calls it once every part (the settings too) has loaded
    if (!$('remember-pos').checked) return;
    for (const [id, pos] of Object.entries(store.get(POS_KEY) || {})) { const w = $(id); if (w && pos) { w.style.left = pos.left; w.style.top = pos.top; w.dataset.moved = '1'; } }
  }
  $('forget-pos').addEventListener('click', () => {
    store.del(POS_KEY);
    document.querySelectorAll('.floatpanel').forEach(w => { delete w.dataset.moved; w.style.left = ''; w.style.top = ''; });
    placeWindows(); status('Window positions forgotten: windows open in their usual places again.');
  });

  Object.assign(limbo.Windows, { setOriginal, syncTools, restoreWindowPos, openWin, isOpen });
})();
