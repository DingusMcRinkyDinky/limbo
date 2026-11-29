/* limbo: shared helpers: elements, status line, number formatting, browser storage. */
(function () {
  'use strict';
  const limbo = window.limbo = { Core: {}, Ask: {}, Splash: {}, Py: {}, State: {}, Formula: {}, Turns: {}, Gizmos: {}, Skeleton: {}, Viewer: {}, Playback: {}, Timeline: {}, Seam: {}, Limbs: {}, Windows: {}, Feet: {}, Floor: {}, Picker: {}, Locate: {}, Settings: {}, Fitting: {}, Motions: {}, Clip: {}, Files: {}, Save: {}, Library: {}, Hist: {}, Tools: {}, Main: {} };   // one object per part, filled as each loads

  const $ = (id) => document.getElementById(id);
  const PYODIDE_URL = new URL('vendor/pyodide/', location.href).href;
  const BUILD = (document.querySelector('meta[name="limbo-build"]') || {}).content || '';
  const versioned = (path) => BUILD ? path + '?v=' + BUILD : path;   // the build stamps bundle and data fetches so a cached copy never pairs with a new page
  // a message over the view: it fades after a few seconds, unless something is still working (it ends in "…") or it
  // is an error (it stays until clicked or replaced)
  let statusTimer = null;
  const status = (msg, isError) => {
    const el = $('status'); clearTimeout(statusTimer);
    el.textContent = msg || ''; el.className = isError ? 'error' : ''; el.title = isError ? 'click to dismiss' : '';
    if (msg && !isError && !/…$/.test(msg)) statusTimer = setTimeout(() => { el.classList.add('gone'); statusTimer = setTimeout(() => { el.textContent = ''; el.className = ''; }, 450); }, 4000);
  };
  $('status').addEventListener('click', () => { if ($('status').classList.contains('error')) status(''); });
  const sg = (x) => (x >= 0 ? '+' : '\u2212') + Math.abs(x).toFixed(3);   // a signed length: +0.012 / −0.012
  const num = (id, dflt = 0) => { const v = parseFloat($(id).value); return isFinite(v) ? v : dflt; };   // a number field's value, or a default
  const r1 = (v) => Math.round(v * 10) / 10, r2 = (v) => Math.round(v * 100) / 100;
  // settings kept in this browser: skeleton and how it stands, joint axes, overlay, lock in place, window positions
  const KEY_PREFIX = /\/alpha\//.test(location.pathname) ? 'limbo-alpha-' : 'limbo-';   // the alpha keeps its own, so it never changes the stable site's
  const SETTINGS_KEY = KEY_PREFIX + 'settings', POS_KEY = KEY_PREFIX + 'window-positions';
  const store = { get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* not kept */ } }, del(k) { try { localStorage.removeItem(k); } catch (e) { /* nothing */ } } };
  // After an edit, the part that made it says what kind it was; each part that shows or derives something from it
  // refreshes itself. Kinds: 'adjust' (the user's limb changes and corrections), 'feet' (the automatic foot fixes),
  // 'motions', 'fit' (bounce, lift, lock), 'height', 'range' (the part that plays), 'bridge', 'original' (a Show
  // original switch), 'restore' (undo or redo: anything may have changed). The foot fixes re-run on the user's
  // edits but never on 'feet', so they cannot set themselves off.
  // Parts that recompute something (where the feet land) listen with onEdit(fn, 'compute') and run first; parts
  // that only show things listen with onEdit(fn) and see the recomputed state.
  const editListeners = { compute: [], show: [] };
  const onEdit = (fn, stage = 'show') => { editListeners[stage].push(fn); };
  const edited = (kind) => { for (const fn of [...editListeners.compute, ...editListeners.show]) fn(kind); };
  // the interface changed: another tool selected ('tool'), a window opened or closed ('window'), or the joint a tool is
  // on changed ('focus'); for parts that keep something going only while their tool is in use (a pick waiting for a
  // click), or show the selected tool's joint (the timeline's curves)
  const uiListeners = [];
  const onUi = (fn) => { uiListeners.push(fn); };
  const uiChanged = (what) => { for (const fn of uiListeners) fn(what); };
  // a control changed by the user directly or through its mirror in the options bar (which passes the change on)
  const byUser = (e) => e.isTrusted || !!(e.detail && e.detail.user);
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

  Object.assign(limbo.Core, { onEdit, edited, onUi, uiChanged, byUser, $, el, status, num, sg, r1, r2, versioned, store, KEY_PREFIX, SETTINGS_KEY, POS_KEY, BUILD, PYODIDE_URL });
})();
