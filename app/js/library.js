/* limbo: the object library: avatars, sequences and textures from the mirror; the picker. */
(function () {
  'use strict';
  const { $, versioned, status, el } = limbo.Core;
  const { S } = limbo.State;
  const { V } = limbo.Viewer;
  const { Py, Files } = limbo;   // the other parts this one uses

  const LIB_BASE = 'https://dingusmcrinkydinky.github.io/limbo-objects/';
  const LIB_SOURCES = [{ id: 'aw', label: 'Official', dir: 'aw/' }, { id: 'mega', label: 'Megapath', dir: 'megapath/' }, { id: 'bundled', label: 'OCM (bundled)' }];
  const LIB = {};   // source id -> { sections: [{ name, avatars: [...] }], seqs: [names] } once loaded
  const LIB_CACHE = 'limbo-objects-v1';
  async function libFetch(url) {   // the browser's own storage first; a file comes over the network once
    let cache = null; try { cache = await caches.open(LIB_CACHE); const hit = await cache.match(url); if (hit) return hit; } catch (e) { /* no Cache Storage: plain fetch */ }
    const r = await fetch(url); if (r.ok && cache) { try { await cache.put(url, r.clone()); } catch (e) { /* storage full or refused */ } }
    return r;
  }
  function parseRegistry(text) {   // avatars.dat: avatar blocks; a block without geometry starts a section (a submenu in the browser)
    const sections = [{ name: '', avatars: [] }]; let cur = null, mode = null, group = '';
    for (let line of text.replace(/\r/g, '').split('\n')) {
      line = line.replace(/#.*/, '').trim(); if (!line) continue;
      const low = line.toLowerCase();
      if (low === 'avatar') { cur = { name: '', geometry: '', imp: [], exp: [] }; mode = null; group = ''; continue; }
      if (low === 'endavatar') {
        if (cur) { if (cur.geometry) sections[sections.length - 1].avatars.push(cur); else if (cur.name) sections.push({ name: cur.name, avatars: [] }); }
        cur = null; continue;
      }
      if (!cur) continue;
      if (low === 'beginimp') { mode = 'imp'; continue; } if (low === 'endimp') { mode = null; continue; }
      if (low === 'beginexp') { mode = 'exp'; group = ''; continue; } if (low === 'endexp') { mode = null; continue; }
      const m = line.match(/^([^=]+)=(.*)$/); if (!m) continue;
      const k = m[1].trim(), v = m[2].trim();
      if (!mode && k.toLowerCase() === 'name') cur.name = v;
      else if (!mode && k.toLowerCase() === 'geometry') cur.geometry = v;
      else if (mode === 'imp' && v) cur.imp.push([k, v]);
      else if (mode === 'exp') { if (k.toLowerCase() === 'group') group = v; else if (v) cur.exp.push([group, k, v]); }
    }
    const seqs = new Set(); for (const sec of sections) for (const a of sec.avatars) { for (const [, v] of a.imp) seqs.add(v); for (const [, , v] of a.exp) seqs.add(v); }
    return { sections: sections.filter(sec => sec.avatars.length), seqs: [...seqs].sort((a, b) => a.localeCompare(b)) };
  }
  async function loadRegistry(src) {
    if (LIB[src.id]) return LIB[src.id];
    if (src.id === 'bundled') {
      const avatars = (S.bundledAvatars || []).map(a => ({ name: a.label, geometry: a.file, imp: [['walk', a.walk], ['wait', a.wait]].filter(x => x[1]), exp: [], bundled: true }));
      const seqs = await (await fetch(versioned('seqs/index.json'))).json();
      return (LIB.bundled = { sections: [{ name: '', avatars }], seqs: seqs.map(q => q.file), seqLabels: Object.fromEntries(seqs.map(q => [q.file, q.label])) });
    }
    const w = await Py.python();
    const r = await libFetch(LIB_BASE + src.dir + 'avatars/avatars.zip'); if (!r.ok) throw new Error('could not reach the object library (' + r.status + ')');
    const text = w.unzip_text(Py.pyodide.toPy(new Uint8Array(await r.arrayBuffer())));
    return (LIB[src.id] = parseRegistry(text));
  }
  // choosing: library and bundled entries go through the hidden selects the rest of the page reads
  function setOption(sel, value, label) { let o = [...sel.options].find(x => x.value === value); if (!o) { o = document.createElement('option'); o.value = value; sel.appendChild(o); } o.textContent = label; sel.value = value; }
  // a bundled avatar that is also on the official path gets that path's full list of motions and gestures
  async function officialEntryFor(a) {
    try {
      const reg = await loadRegistry(LIB_SOURCES[0]), g = (a.geometry || '').toLowerCase();
      for (const sec of reg.sections) for (const x of sec.avatars) if (x.geometry.toLowerCase() === g) return { src: 'aw', ...x, name: a.name };
    } catch (e) { /* offline: keep the bundled list */ }
    return null;
  }
  // the avatar's images: from its own object path, then the official one, then the megapath; kept in the cache like the models
  let texUrls = {};
  function resetTextureCache() { texUrls = {}; V.clearTextures(); }
  V.textureUrl = (name) => {
    if (!(name in texUrls)) texUrls[name] = (async () => {
      const lower = name.toLowerCase(), stem = lower.replace(/\.[^.]+$/, ''), local = S.localTextures || {};
      if (!S.avatarEntry) {   // a model you added: the images given with it first (by name, or by name without its extension)
        if (local[lower]) return local[lower];
        const k = Object.keys(local).find(x => x.replace(/\.[^.]+$/, '') === stem); if (k) return local[k];
      } else if (S.avatarEntry.src === 'bundled') {   // the bundled OCM avatars carry their images
        try { const r = await fetch('avatars/textures/' + encodeURIComponent(name)); if (r.ok) return URL.createObjectURL(await r.blob()); } catch (e) { /* then online */ }
      }
      const own = LIB_SOURCES.find(x => x.dir && S.avatarEntry && x.id === S.avatarEntry.src);
      const order = [own, ...LIB_SOURCES.filter(x => x.dir)].filter((x, i, a) => x && a.indexOf(x) === i);
      for (const src of order) for (const n of [...new Set([name, name.toLowerCase()])]) {
        try { const r = await libFetch(LIB_BASE + src.dir + 'textures/' + encodeURIComponent(n)); if (r.ok) return URL.createObjectURL(await r.blob()); } catch (e) { /* try the next place */ }
      }
      return null;
    })();
    return texUrls[name];
  };
  function syncTextureLine() {
    const D = V.D, hasAv = !!(D && D.avatar);
    $('texture-line').hidden = !hasAv;
    const img = $('texture').querySelector('option[value=image]');
    img.disabled = !V.hasImages; img.title = V.hasImages ? '' : 'this avatar has no images (or they are not read yet: .rwx textures come later)';
    if (!V.hasImages && $('texture').value === 'image') $('texture').value = 'none';
    else if (V.hasImages && $('texture').value === 'none' && !S.textureChosen) $('texture').value = 'image';
    V.layout();
  }
  $('texture').addEventListener('change', () => { S.textureChosen = true; });
  async function chooseAvatar(src, a) {
    resetTextureCache();
    S.avatarEntry = { src: src.id, ...a };
    if (src.id === 'bundled') { const off = await officialEntryFor(a); if (off) S.avatarEntry = off; }
    const value = src.id === 'bundled' ? 'bundled:' + a.geometry : 'lib:' + src.id + ':' + a.geometry.replace(/\.[^.]+$/, '');
    setOption($('avatar-select'), value, a.name); $('avatar-pick').textContent = a.name; closePicker(); await Files.onAvatarChange();
  }
  async function chooseSeq(src, name, label) {
    closePicker(); S.pendingSeqLabel = label || name;
    if (src.id === 'bundled') return Files.loadBundledSeq(name);
    try {
      status('Loading ' + name + ' from the object library…');
      const r = await libFetch(LIB_BASE + src.dir + 'seqs/' + name + '.zip'); if (!r.ok) throw new Error(name + ' is not on the ' + src.label.toLowerCase() + ' object path (' + r.status + ')');
      await Files.loadSource({ name: name + '.zip' }, new Uint8Array(await r.arrayBuffer()));
    } catch (e) { status(e.message, true); }
  }
  // the picker panel: source tabs, search, sections (like the browser's submenus)
  let pk = { kind: null, src: LIB_SOURCES[0] };
  function closePicker() { $('picker').hidden = true; pk.kind = null; }
  async function openPicker(kind) {
    if (pk.kind === kind && !$('picker').hidden) { closePicker(); return; }
    pk.kind = kind; $('picker').hidden = false; $('pk-title').textContent = kind === 'avatar' ? 'Pick an avatar' : 'Pick a sequence';
    $('pk-search').value = ''; renderSources(); await renderPicker(); $('pk-search').focus();
  }
  function renderSources() {
    const box = $('pk-sources'); box.innerHTML = '';
    for (const src of LIB_SOURCES) { const b = document.createElement('button'); b.textContent = src.label; b.setAttribute('aria-selected', String(src.id === pk.src.id));
      b.onclick = async () => { pk.src = src; renderSources(); await renderPicker(); }; box.append(b); }
  }
  function itemBtn(main, sub, on, fn) { const b = el('button', { className: 'item' + (on ? ' on' : '') }, el('span', {}, main), el('span', { className: 'sub' }, sub || '')); b.onclick = fn; return b; }
  function section(title, n, open, kids) { const d = el('details', { open }); d.append(el('summary', {}, title, ' ', el('span', { className: 'n' }, '(' + n + ')')), ...kids); return d; }
  async function renderPicker() {
    const list = $('pk-list'), q = $('pk-search').value.trim().toLowerCase(), src = pk.src; list.innerHTML = '';
    let reg; try { list.append(el('div', { className: 'note' }, 'Loading the ' + src.label.toLowerCase() + ' list…')); reg = await loadRegistry(src); }
    catch (e) { list.innerHTML = ''; list.append(el('div', { className: 'note' }, String(e.message || e))); return; }
    list.innerHTML = '';
    const match = (...xs) => !q || xs.some(x => x && x.toLowerCase().includes(q));
    if (pk.kind === 'avatar') {
      if (match('stick figure')) list.append(itemBtn('Stick figure', 'no avatar', !$('avatar-select').value, () => { setOption($('avatar-select'), '', 'Stick figure (no avatar)'); S.avatarEntry = null; $('avatar-pick').textContent = 'Stick figure'; closePicker(); Files.onAvatarChange(); }));
      for (const sec of reg.sections) {
        const items = sec.avatars.filter(a => match(a.name, a.geometry, sec.name));
        if (!items.length) continue;
        const btns = items.map(a => itemBtn(a.name, a.geometry, S.avatarEntry && S.avatarEntry.src === src.id && S.avatarEntry.geometry === a.geometry, () => chooseAvatar(src, a)));
        if (!sec.name) list.append(...btns); else list.append(section(sec.name, items.length, !!q || reg.sections.length <= 2, btns));
      }
    } else {
      const a = S.avatarEntry;   // this avatar's own sequences, as its registry entry lists them
      if (a && (a.imp.length || a.exp.length)) {
        const asrc = LIB_SOURCES.find(x => x.id === a.src) || src;
        const imp = a.imp.filter(([k, v]) => match(k, v)).map(([k, v]) => itemBtn(k, v, false, () => chooseSeq(asrc, asrc.id === 'bundled' ? v + '.seq' : v, a.name + ': ' + k)));
        const groups = {}; for (const [g, k, v] of a.exp) if (match(k, v, g)) (groups[g || 'gestures'] = groups[g || 'gestures'] || []).push(itemBtn(k, v, false, () => chooseSeq(asrc, v, a.name + ': ' + k)));
        const nGroups = Object.keys(groups).length;
        const kids = [...imp, ...Object.entries(groups).map(([g, bs]) => section(g, bs.length, !!q || nGroups === 1 || bs.length <= 6, bs))];   // short groups start open
        if (kids.length) list.append(section('This avatar: ' + a.name, imp.length + Object.values(groups).reduce((n, b) => n + b.length, 0), true, kids));
      }
      const all = reg.seqs.filter(n => match(n, reg.seqLabels && reg.seqLabels[n]));
      const btns = all.slice(0, q ? 400 : 1000).map(n => itemBtn(reg.seqLabels ? reg.seqLabels[n] : n, reg.seqLabels ? '' : '', false, () => chooseSeq(src, n, reg.seqLabels ? reg.seqLabels[n] : n)));
      list.append(section('All sequences (' + src.label.toLowerCase() + ')', all.length, !!q || !a, btns));
    }
    if (!list.children.length) list.append(el('div', { className: 'note' }, 'Nothing matches "' + q + '".'));
  }
  $('avatar-pick').addEventListener('click', () => openPicker('avatar'));
  $('seq-pick').addEventListener('click', () => openPicker('seq'));
  $('pk-close').addEventListener('click', closePicker);
  $('pk-search').addEventListener('input', () => renderPicker());
  $('pk-search').addEventListener('keydown', e => { if (e.key === 'Escape') closePicker(); if (e.key === 'Enter') { const b = $('pk-list').querySelector('button.item'); if (b) b.click(); } });

  Object.assign(limbo.Library, { LIB_BASE, LIB_SOURCES, chooseAvatar, chooseSeq, libFetch, loadRegistry, resetTextureCache, syncTextureLine });
})();
