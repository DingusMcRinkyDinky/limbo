/* limbo: the tool column and the options bar: which tool is selected, its everyday controls, tooltips. */
(function () {
  'use strict';
  const { $, KEY_PREFIX, store } = limbo.Core;
  const { Windows } = limbo;   // the other parts this one uses

  // The options bar shows the selected tool's everyday controls. They are mirrors: each element with data-m="id"
  // shows the state of the control #id in the tool's window and passes the user's changes on to it, so every tool
  // keeps one set of real controls (and one set of listeners). data-m-hide="id" hides an element while #id is
  // hidden, data-m-show="id" while it is shown; data-m-text copies a button's words.
  const UI_KEY = KEY_PREFIX + 'ui';
  const TOOLS = ['adj', 'skip', 'floor', 'seam', 'mot'];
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
    saveUi(); sync(); Windows.syncTools();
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
  }
  function sync() {
    const box = $('ob-' + selected); if (!box || bar.classList.contains('off')) return;
    box.querySelectorAll('[data-m]').forEach(syncOne);
    box.querySelectorAll('[data-m-hide]').forEach(e => { const h = $(e.dataset.mHide).hidden; if (e.hidden !== h) e.hidden = h; });
    box.querySelectorAll('[data-m-show]').forEach(e => { const h = !$(e.dataset.mShow).hidden; if (e.hidden !== h) e.hidden = h; });
  }
  // the side panel button shares the bar's bottom line, so it is as tall as the bar
  new ResizeObserver(() => $('app').style.setProperty('--bar-h', bar.offsetHeight + 'px')).observe(bar);
  setInterval(sync, 150);   // the windows' controls also change without events (a new clip, undo); a few reads, cheap
  // the user's change goes to the real control, as the user's own (its listeners may check for that)
  const userEvent = (type, from) => new CustomEvent(type, { bubbles: true, detail: { user: true, from } });   // from: the bar's copy (a popup hangs under it)
  bar.addEventListener('change', e => {
    const m = e.target.closest('[data-m]'); if (!m) return; const o = $(m.dataset.m);
    if (m.type === 'checkbox') o.checked = m.checked; else o.value = m.value;
    if (m.tagName === 'INPUT' && m.type !== 'checkbox') o.dispatchEvent(userEvent('input'));
    o.dispatchEvent(userEvent('change')); sync();
  });
  bar.addEventListener('click', e => { const m = e.target.closest('button[data-m]'); if (!m) return; $(m.dataset.m).dispatchEvent(userEvent('click', m)); sync(); });

  Object.assign(limbo.Tools, { select, mark, setEnabled, sync });
  Object.defineProperties(limbo.Tools, {   // read only: change it with select
    selected: { get: () => selected, enumerable: true },
  });
  select(ui.tool);
})();
