/* limbo: the searchable picker for joints and tags, with favourites (Locate frame, Motion). */
(function () {
  'use strict';
  const { $, el, store } = limbo.Core;

  // One popup, shared by every picker: make() returns a picker whose open(button) fills the popup and hangs it
  // under that button. cfg: title (for screen readers), rows() -> [{ id, name, tag, section }] in order,
  // sections (their titles, in order; favourites come first), value() (the id now chosen, shown highlighted),
  // placeholder (the search box's hint), pick(id), favKey and favDefault (where the favourites are kept), changed() (after a star is toggled). A row with
  // remove() gets a × that calls it.
  const pop = $('pick-pop'), search = $('pick-search'), list = $('pick-list');
  let cur = null, anchor = null;
  const nice = (c) => { const m = /^(lf|rt)(.+)$/.exec(c); return m ? (m[1] === 'lf' ? 'Left ' : 'Right ') + m[2] : c.charAt(0).toUpperCase() + c.slice(1); };

  function rowsNow() {
    const q = search.value.trim().toLowerCase();
    return cur.cfg.rows().filter(r => !q || (r.name + ' ' + (r.tag || '')).toLowerCase().includes(q));
  }
  function render() {
    list.innerHTML = '';
    const { cfg } = cur, favs = cur.favs, rows = rowsNow(), now = cfg.value();
    const section = (title, items) => {
      if (!items.length) return;
      list.append(el('div', { className: 'pick-head', textContent: title }));
      for (const r of items) {
        const fav = favs.includes(r.id);
        const b = el('button', { className: 'pick-pick' + (r.id === now ? ' on' : '') }, r.name, ' ', el('span', { className: 'pick-tag', textContent: r.tag || '' }));
        b.addEventListener('click', () => choose(r.id));
        const star = el('button', { className: 'pick-star', textContent: fav ? '★' : '☆', title: fav ? 'remove from favourites' : 'add to favourites' });
        star.setAttribute('aria-pressed', String(fav)); star.setAttribute('aria-label', (fav ? 'Remove ' : 'Add ') + r.name + (fav ? ' from' : ' to') + ' favourites');
        star.addEventListener('click', () => {
          cur.favs = fav ? favs.filter(x => x !== r.id) : [...favs, r.id]; store.set(cfg.favKey, cur.favs);
          render(); if (cfg.changed) cfg.changed();
        });
        const row = el('div', { className: 'pick-row' }, b, star);
        if (r.remove) {   // one of your own: it can be removed
          const x = el('button', { className: 'pick-star', textContent: '×', title: 'remove' }); x.setAttribute('aria-label', 'Remove ' + r.name);
          x.addEventListener('click', async () => { await r.remove(); if (cur) { render(); search.focus(); } }); row.append(x);   // remove() may ask first
        }
        list.append(row);
      }
    };
    section('Favourites', favs.map(id => rows.find(r => r.id === id)).filter(Boolean));
    for (const s of cfg.sections) section(s, rows.filter(r => r.section === s && !favs.includes(r.id)));
    if (!list.children.length) list.append(el('div', { className: 'pick-head', textContent: 'Nothing matches.' }));
  }
  function show(p, from) {
    if (cur === p && !pop.hidden) { close(true); return; }
    close(false);
    cur = p; anchor = from; pop.hidden = false; pop.setAttribute('aria-label', p.cfg.title); from.setAttribute('aria-expanded', 'true');
    search.value = ''; search.placeholder = p.cfg.placeholder || 'Search joints and tags…'; search.setAttribute('aria-label', search.placeholder.replace('…', '')); render();
    const r = from.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + 'px';
    pop.style.top = (r.bottom + 6 + pop.offsetHeight < innerHeight ? r.bottom + 6 : Math.max(8, r.top - 6 - pop.offsetHeight)) + 'px';
    search.focus();
  }
  function close(refocus) {
    if (pop.hidden) return;
    pop.hidden = true;
    if (anchor) { anchor.setAttribute('aria-expanded', 'false'); if (refocus) anchor.focus(); }
    cur = null; anchor = null;
  }
  function choose(id) {   // back to the button, unless picking moved the focus on (into a field, say)
    const p = cur, from = anchor; close(false); p.cfg.pick(id);
    const a = document.activeElement; if (from && from.isConnected && (!a || a === document.body || pop.contains(a))) from.focus();
  }
  search.addEventListener('input', render);
  search.addEventListener('keydown', e => {
    if (e.key === 'Enter') {   // the one named exactly, else the first in the list (no default: the key would click the button that gets focus)
      e.preventDefault();
      const q = search.value.trim().toLowerCase(), exact = rowsNow().find(r => r.id.toLowerCase() === q || r.name.toLowerCase() === q);
      if (exact) choose(exact.id); else { const b = list.querySelector('.pick-pick'); if (b) b.click(); }
    }
    if (e.key === 'Escape') { e.preventDefault(); close(true); }
  });
  document.addEventListener('pointerdown', e => { if (!pop.hidden && !e.target.closest('#pick-pop, #ask') && !(anchor && anchor.contains(e.target))) close(false); }, true);

  function make(cfg) {
    const saved = store.get(cfg.favKey);
    const p = { cfg, favs: Array.isArray(saved) ? saved : (cfg.favDefault || []).slice() };
    return {
      open: (from) => show(p, from),
      isFav: (id) => p.favs.includes(id),
      close: () => { if (cur === p) close(false); },
      refresh: () => { if (cur === p) render(); },
    };
  }
  // a button that opens a picker; a click forwarded from the options bar hangs the popup under the bar's copy
  const opener = (btn, picker) => btn.addEventListener('click', e => picker.open((e.detail && e.detail.from) || btn));

  Object.assign(limbo.Picker, { make, opener, nice });
})();
