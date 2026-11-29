/* limbo: the tool column and the options bar: which tool is selected, its everyday controls, tooltips. */
(function () {
  'use strict';
  const { $, KEY_PREFIX, store, uiChanged } = limbo.Core;
  const { Windows } = limbo;   // the other parts this one uses
  const { V } = limbo.Viewer;

  // The options bar shows the selected tool's everyday controls. They are mirrors: each element with data-m="id"
  // shows the state of the control #id in the tool's window and passes the user's changes on to it, so every tool
  // keeps one set of real controls (and one set of listeners). data-m-hide="id" hides an element while #id is
  // hidden, data-m-show="id" while it is shown; data-m-text copies a button's words.
  const UI_KEY = KEY_PREFIX + 'ui';
  const TOOLS = ['adj', 'skip', 'floor', 'seam', 'mot'];
  const JOINT_TOOLS = ['adj', 'skip', 'mot'];   // the tools a click on a joint means something to
  const NAMES = { adj: 'Adjust a limb', skip: 'Locate frame', floor: 'Set floor', seam: 'Loop seam', mot: 'Motion' };
  const TIPS = {
    'r-side': () => [$('app').classList.contains('side-off') ? 'Show the side panel' : 'Hide the side panel', 'Avatar, animation, fit and save. Hide it to give the view more room.'],
    't-adj': () => [NAMES.adj, 'Click a joint to change how it moves, for the whole clip or at one key.'],
    't-skip': () => [NAMES.skip, 'Jump to the moment a foot (or the whole avatar) is at its lowest or highest, and see how high it is.'],
    't-floor': () => [NAMES.floor, 'Put the floor where the feet are, snap footfalls onto it and keep the toes out of it.'],
    't-seam': () => [NAMES.seam, 'See where the end of the clip meets its start, and bridge a jump between them.'],
    't-mot': () => [NAMES.mot, 'Add a turn, wave or bob to a joint over the clip, picked from a list or typed as a formula.'],
    'r-expand': () => [$('app').classList.contains('rail-wide') ? 'Hide the names' : 'Show the names', 'Show the tools with their names beside the icons.'],
    'v-front': () => ['Front view', 'Look at the avatar from the front.'],
    'v-side': () => ['Side view', 'Look at the avatar from its side.'],
    'v-top': () => ['Top view', 'Look down on the avatar from above.'],
    'v-feet': () => ['Feet', 'Look closely at the feet, down by the floor.'],
    'v-reset': () => ['Reset the view', 'Back to the usual view of the whole avatar.'],
    'turn-btn': () => [$('turn').checked ? 'Turn back' : 'Turn 180°', 'Turn the avatar half a turn, for a file that faces the other way.'],
    'v-expand': () => [$('app').classList.contains('vrail-wide') ? 'Hide the names' : 'Show the names', 'Show the views with their names beside the icons.'],
  };
  let selected = 'adj';
  const ui = Object.assign({ tool: 'adj', side: true, wide: false, vwide: false }, store.get(UI_KEY) || {});
  const saveUi = () => store.set(UI_KEY, { tool: selected, side: !$('app').classList.contains('side-off'), wide: $('app').classList.contains('rail-wide'), vwide: $('app').classList.contains('vrail-wide') });

  function select(tool) {
    if (!TOOLS.includes(tool)) tool = 'adj';
    selected = tool;
    for (const t of TOOLS) { $('t-' + t).setAttribute('aria-pressed', String(t === tool)); $('ob-' + t).hidden = t !== tool; }
    $('ob-name').textContent = NAMES[tool];
    V.P.jointClick = JOINT_TOOLS.includes(tool);   // a click on a joint goes to the selected tool; the others leave it alone
    saveUi(); sync(); lightWindows(); Windows.syncTools(); uiChanged('tool');
  }
  for (const t of TOOLS) $('t-' + t).addEventListener('click', () => select(t));
  $('r-side').addEventListener('click', () => { $('app').classList.toggle('side-off'); $('r-side').setAttribute('aria-pressed', String(!$('app').classList.contains('side-off'))); saveUi(); showTip(null); });
  function setWide(on) { $('app').classList.toggle('rail-wide', on); $('r-expand').querySelector('.rl').textContent = on ? 'Hide names' : 'Show names'; $('r-expand').setAttribute('aria-label', on ? 'Hide names' : 'Show names'); }
  $('r-expand').addEventListener('click', () => { setWide(!$('app').classList.contains('rail-wide')); saveUi(); showTip(null); });
  function setVWide(on) { $('app').classList.toggle('vrail-wide', on); $('v-expand').querySelector('.rl').textContent = on ? 'Hide names' : 'Show names'; $('v-expand').setAttribute('aria-label', on ? 'Hide names' : 'Show names'); }
  $('v-expand').addEventListener('click', () => { setVWide(!$('app').classList.contains('vrail-wide')); saveUi(); showTip(null); });
  setVWide(!!ui.vwide);
  $('app').classList.toggle('side-off', !ui.side); $('r-side').setAttribute('aria-pressed', String(ui.side)); setWide(!!ui.wide);

  // what a tool is doing to the clip: a dot on its icon, and a note in its tooltip and bar
  const marks = {};
  function mark(tool, state, note, title) {
    const b = $('t-' + tool); marks[tool] = { note: note || '', title: title || '' };
    b.classList.toggle('changing', state === 'changing'); b.classList.toggle('warn', state === 'warn'); b.dataset.note = note || '';
    const st = $('ob-' + tool).querySelector('.ob-state'); if (st) { st.textContent = title || ''; st.title = title || ''; }
  }
  function setEnabled(on) { $('rail').classList.toggle('off', !on); $('optbar').classList.toggle('off', !on); }

  // tooltips on the tool column and the view toolbar
  let tipTimer = null;
  function showTip(btn) {
    clearTimeout(tipTimer); if (!btn) { $('tip').hidden = true; return; }
    tipTimer = setTimeout(() => {
      const [title, text] = TIPS[btn.id](), m = btn.dataset.tool ? marks[btn.dataset.tool] : null;
      $('tip-title').textContent = title; $('tip-text').textContent = text; $('tip-note').textContent = m && m.title ? m.title : '';
      $('tip-help').hidden = !btn.dataset.tool;
      const r = btn.getBoundingClientRect(); $('tip').hidden = false;
      $('tip').style.left = (btn.closest('#vrail') ? r.left - 8 - $('tip').offsetWidth : r.right + 8) + 'px';   // beside the button, towards the view
      $('tip').style.top = Math.min(r.top - 2, innerHeight - $('tip').offsetHeight - 8) + 'px';
    }, 350);
  }
  document.querySelectorAll('#rail .rail-btn, #vrail .rail-btn').forEach(b => {
    b.addEventListener('pointerenter', () => showTip(b)); b.addEventListener('pointerleave', () => showTip(null));
    b.addEventListener('focus', () => showTip(b)); b.addEventListener('blur', () => showTip(null)); b.addEventListener('click', () => showTip(null));
  });

  // the mirrors
  const bar = $('optbar');
  function syncOne(m) {
    const o = $(m.dataset.m); if (!o) return;
    if (m.tagName === 'SELECT') {
      if (m.dataset.src !== o.innerHTML) { m.innerHTML = o.innerHTML; m.dataset.src = o.innerHTML; }
      if (m.value !== o.value) m.value = o.value;
    } else if (m.tagName === 'INPUT' && m.type === 'checkbox') { if (m.checked !== o.checked) m.checked = o.checked; }
    else if (m.tagName === 'INPUT') { if (document.activeElement !== m && m.value !== o.value) m.value = o.value; }
    else if (m.tagName === 'BUTTON') {
      const on = o.getAttribute('aria-pressed') ?? o.getAttribute('aria-selected');
      if (on != null && m.getAttribute('aria-pressed') !== on) m.setAttribute('aria-pressed', on);
      if ('mText' in m.dataset && m.textContent !== o.textContent) m.textContent = o.textContent;
      if (o.title && m.title !== o.title) m.title = o.title;
    } else if (m.textContent !== o.textContent) m.textContent = o.textContent;
    if ('disabled' in o && m.disabled !== o.disabled) m.disabled = o.disabled;
    if (m.classList.contains('dim') !== o.classList.contains('dim')) m.classList.toggle('dim');   // greyed: does not apply now
  }
  let shownText = '';
  function sync() {
    const box = $('ob-' + selected); if (!box || bar.classList.contains('off')) return;
    box.querySelectorAll('[data-m]').forEach(syncOne);
    let shown = false;
    box.querySelectorAll('[data-m-hide]').forEach(e => { const h = $(e.dataset.mHide).hidden; if (e.hidden !== h) { e.hidden = h; shown = true; } });
    box.querySelectorAll('[data-m-show]').forEach(e => { const h = !$(e.dataset.mShow).hidden; if (e.hidden !== h) { e.hidden = h; shown = true; } });
    if (shown || box.textContent !== shownText) { shownText = box.textContent; fitBar(); }   // a part shown or hidden, longer words: fit again
  }
  // a bar that would need a second line drops words, least needed first (data-drop="1", then "2", ...), until it
  // fits; wider again, they come back. A line is broken when an item starts below the first item's bottom.
  function fitBar() {
    const box = $('ob-' + selected); if (!box || box.hidden) return;
    const drops = [...box.querySelectorAll('[data-drop]')]; drops.forEach(e => e.classList.remove('dropped'));
    const broken = () => { const kids = [...box.children].filter(e => e.getClientRects().length); if (kids.length < 2) return false;
      const first = kids[0].getBoundingClientRect(); return kids.some(e => e.getBoundingClientRect().top >= first.bottom - 1); };
    for (const n of [...new Set(drops.map(e => +e.dataset.drop))].sort((a, b) => a - b)) {   // words of one number go together
      if (!broken()) break; drops.filter(e => +e.dataset.drop === n).forEach(e => e.classList.add('dropped'));
    }
  }
  let barWidth = 0;   // refit when the bar's width changes (not its height: that is what fitting changes)
  new ResizeObserver(() => { if (bar.clientWidth !== barWidth) { barWidth = bar.clientWidth; requestAnimationFrame(fitBar); } }).observe(bar);
  // the side panel button shares the bar's bottom line, so it is as tall as the bar
  new ResizeObserver(() => $('app').style.setProperty('--bar-h', bar.offsetHeight + 'px')).observe(bar);
  // the joint the selected tool is on, white in the view: Adjust a limb's selected limb (with its rings), Motion's
  // joint, Locate frame's when it finds a joint; Set floor and Loop seam: none. Each tool keeps its own.
  // (the viewer asks while drawing, so it is never out of date)
  V.P.focusOf = () => (selected === 'adj' ? null : { joint: selected === 'mot' ? limbo.Motions.joint : (selected === 'skip' ? limbo.Locate.joint : null) });
  // a tool's window: a click inside it selects its tool; the selected tool's window has its title bar lit
  const WIN_TOOL = { 'limb-panel': 'adj', 'g-skip': 'skip', 'g-floor': 'floor', 'seam-panel': 'seam', 'g-mot': 'mot' };
  document.addEventListener('pointerdown', e => {
    const w = e.target.closest && e.target.closest(Object.keys(WIN_TOOL).map(id => '#' + id).join(', '));
    if (w && e.target.closest('[data-close-win], .win-close')) return;   // closing it is not using it
    if (w && WIN_TOOL[w.id] !== selected && !$('rail').classList.contains('off')) select(WIN_TOOL[w.id]);
  }, true);
  function lightWindows() { for (const [id, t] of Object.entries(WIN_TOOL)) $(id).classList.toggle('active', t === selected); }
  setInterval(sync, 150);   // the windows' controls also change without events (a new clip, undo); a few reads, cheap
  // the user's change goes to the real control, as the user's own (its listeners may check for that)
  const userEvent = (type, from) => new CustomEvent(type, { bubbles: true, detail: { user: true, from } });   // from: the bar's copy (a popup hangs under it)
  bar.addEventListener('change', e => {
    const m = e.target.closest('[data-m]'); if (!m) return; const o = $(m.dataset.m);
    if (m.type === 'checkbox') o.checked = m.checked; else o.value = m.value;
    if (m.tagName === 'INPUT' && m.type !== 'checkbox') o.dispatchEvent(userEvent('input'));
    o.dispatchEvent(userEvent('change', m)); sync();   // from: the bar's copy, for anything the change opens
  });
  bar.addEventListener('click', e => { const m = e.target.closest('button[data-m]'); if (!m) return; $(m.dataset.m).dispatchEvent(userEvent('click', m)); sync(); });

  // every window's (and the bar's) number words: drag one left/right to change its number (Shift: finer, Ctrl: coarser; double-click: back to the default)
  document.querySelectorAll('.scrub').forEach(w => {
    const inp = $(w.dataset.scrub), step = parseFloat(w.dataset.step), dflt = w.dataset.default;
    const decimals = (String(w.dataset.step).split('.')[1] || '').length;
    const fire = (type) => inp.dispatchEvent(new Event(type, { bubbles: true }));
    let d = null;
    w.title = (w.title ? w.title + ' · ' : '') + 'drag left or right to change; Shift finer, Ctrl coarser; Escape or a right-click while dragging puts it back; double-click resets';
    w.addEventListener('pointerdown', e => { if (e.button !== 0) return; e.preventDefault(); d = { x: e.clientX, v: parseFloat(inp.value) || 0, moved: false }; w.setPointerCapture(e.pointerId); w.classList.add('drag'); });
    w.addEventListener('pointermove', e => {
      if (!d) return; const k = e.shiftKey ? 0.1 : (e.ctrlKey ? 10 : 1);
      let v = d.v + (e.clientX - d.x) * step * k;
      if (inp.min !== '') v = Math.max(parseFloat(inp.min), v); if (inp.max !== '') v = Math.min(parseFloat(inp.max), v);
      v = parseFloat(v.toFixed(Math.max(decimals, e.shiftKey ? decimals + 1 : decimals)));
      if (w.dataset.int) v = Math.round(v);   // whole numbers (keys)
      if (String(v) !== inp.value) { inp.value = v; d.moved = true; fire('input'); }
    });
    const end = () => { if (!d) return; w.classList.remove('drag'); if (d.moved) fire('change'); d = null; };
    w.addEventListener('pointerup', end); w.addEventListener('pointercancel', end);
    const cancel = (e) => {   // Escape or a right-click while dragging: back to where the drag started
      if (!d) return; e.preventDefault(); e.stopImmediatePropagation();   // (the number box's own Escape must not run too)
      if (d.moved) { inp.value = d.v; fire('input'); fire('change'); }
      w.classList.remove('drag'); d = null;
    };
    window.addEventListener('keydown', e => { if (e.key === 'Escape') cancel(e); }, true);
    window.addEventListener('contextmenu', cancel, true);
    w.addEventListener('dblclick', () => { const dv = w.dataset.default; if (dv === '' || dv == null) return; inp.value = dv; fire('input'); fire('change'); });
  });
  // for power users: Escape (or a right-click) while dragging a slider puts it back where the drag started, and
  // Escape in a number box puts back the number it had when you went in
  let slide = null;   // { el, v } while a slider is held
  document.addEventListener('pointerdown', e => { const r = e.target; if (e.button === 0 && r.matches && r.matches('input[type=range]')) slide = { el: r, v: r.value }; }, true);
  window.addEventListener('pointerup', () => { if (slide && slide.el.disabled && slide.off) slide.el.disabled = false; slide = null; }, true);
  function putBack(el, v) { if (el.value === v) return; el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
  function cancelSlide(e) {
    if (!slide) return false; e.preventDefault(); e.stopPropagation();
    putBack(slide.el, slide.v); slide.el.disabled = true; slide.off = true;   // let go of the drag (enabled again on release)
    const el = slide.el; setTimeout(() => { if (!slide || slide.el !== el) el.disabled = false; }, 800);   // in case the release never reaches us
    return true;
  }
  window.addEventListener('contextmenu', e => { cancelSlide(e); }, true);
  const typedFrom = new WeakMap();   // number box -> its value when you went in
  document.addEventListener('focusin', e => { if (e.target.matches && e.target.matches('input[type=number]')) typedFrom.set(e.target, e.target.value); });
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (cancelSlide(e)) return;
    const t = e.target; if (t.matches && t.matches('input[type=number]') && typedFrom.has(t)) { putBack(t, typedFrom.get(t)); t.blur(); }
  }, true);

  Object.assign(limbo.Tools, { select, mark, setEnabled, sync });
  Object.defineProperties(limbo.Tools, {   // read only: change it with select
    selected: { get: () => selected, enumerable: true },
  });
  select(ui.tool);
})();
