/* limbo: files: reading, dropping, converting. */
(function () {
  'use strict';
  const { $, versioned, status } = limbo.Core;
  const { S } = limbo.State;
  const { Splash, Py, Playback, Clip, Library } = limbo;   // the other parts this one uses

  function readFile(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(new Uint8Array(r.result)); r.onerror = rej; r.readAsArrayBuffer(file); }); }
  function dropzone(labelId, inputId, handler, many = false) {
    const label = $(labelId), input = $(inputId), give = (fl) => { if (fl && fl.length) handler(many ? [...fl] : fl[0]); };
    label.addEventListener('dragover', e => { e.preventDefault(); label.classList.add('over'); });
    label.addEventListener('dragleave', () => label.classList.remove('over'));
    label.addEventListener('drop', e => { e.preventDefault(); label.classList.remove('over'); give(e.dataTransfer.files); });
    input.addEventListener('change', () => { give(input.files); input.value = ''; });
  }
  async function loadSource(file, bytes) {
    try {
      const w = await Py.python(); status('Reading ' + file.name + '…');
      const info = Py.toJs(w.load_source(file.name, Py.pyodide.toPy(bytes || await readFile(file))));
      S.source = info; S.direction = info.side === 'sl' ? 'sl2aw' : 'aw'; $('seq-pick').textContent = S.pendingSeqLabel || info.name; S.pendingSeqLabel = null; S.madeFor = 'auto'; $('madefor-line').hidden = true;
      $('source-file').hidden = false; $('source-name').textContent = info.name;
      const badge = $('source-badge'); badge.textContent = info.side === 'sl' ? 'Second Life' : 'Active Worlds'; badge.className = 'badge ' + info.side;
      $('source-meta').textContent = info.side === 'sl'
        ? `${(info.duration_ms / 1000).toFixed(2)} s, ${info.joints} joints, ${info.moving} moving${info.loop ? ', looped' : ''}${info.unmapped && info.unmapped.length ? `, ${info.unmapped.length} unknown joints ignored` : ''}`
        : `${(info.duration_ms / 1000).toFixed(2)} s, ${info.limbs.length} limbs${info.unknown_limbs.length ? ` (${info.unknown_limbs.length} non-standard, ignored like Active Worlds does)` : ''}`;
      $('step-source').classList.add('done'); $('fit-convert').hidden = info.side !== 'sl';

      status('');
      if (info.side === 'aw') await run(); else await run();
    } catch (e) { status(Py.pyErr(e), true); }
  }
  // a model with its images: dropped together, or zipped together; the images are used before any looked up online
  const IMAGE_RE = /\.(jpe?g|png|bmp|gif|tga)$/i;
  async function loadAvatarFiles(files) {
    const model = files.find(f => !IMAGE_RE.test(f.name)), images = files.filter(f => IMAGE_RE.test(f.name));
    if (!model) { status('Drop the model (.rwx, .x, .assbin or .zip) together with its images.', true); return; }
    const local = {};
    for (const f of images) local[f.name.toLowerCase()] = URL.createObjectURL(f);
    if (/\.zip$/i.test(model.name)) {
      try { const w = await Py.python(); const imgs = Py.toJs(w.zip_images(Py.pyodide.toPy(new Uint8Array(await readFile(model)))));
        for (const [n, b] of Object.entries(imgs || {})) if (!local[n.toLowerCase()]) local[n.toLowerCase()] = URL.createObjectURL(new Blob([b])); } catch (e) { /* no images in it */ }
    }
    for (const u of Object.values(S.localTextures || {})) URL.revokeObjectURL(u);
    S.localTextures = local; Library.resetTextureCache();
    await loadAvatarFile(model);
    const n = Object.keys(local).length; if (n) status(`Using ${n} image${n === 1 ? '' : 's'} given with the model.`);
  }
  async function loadAvatarFile(file) {
    try {
      const w = await Py.python(); status('Reading ' + file.name + '…');
      const info = Py.toJs(w.load_avatar(file.name, Py.pyodide.toPy(await readFile(file))));
      S.avatars[info.id] = info;
      const opt = document.createElement('option'); opt.value = info.id; opt.textContent = info.name + ' (' + info.height_m.toFixed(2) + ' m)'; $('avatar-select').appendChild(opt); $('avatar-select').value = info.id;
      $('avatar-pick').textContent = opt.textContent; S.avatarEntry = null;
      onAvatarChange(); status('');
    } catch (e) { status(Py.pyErr(e), true); }
  }
  async function loadBundledAvatars() {
    try {
      const list = await (await fetch(versioned('avatars/index.json'))).json();
      S.bundledAvatars = list;
      for (const a of list) { const opt = document.createElement('option'); opt.value = 'bundled:' + a.file; opt.textContent = a.label; $('avatar-select').appendChild(opt); }

    } catch (e) { /* no bundled avatars */ }
  }
  async function loadBundledSeqs() {
    try {
      const list = await (await fetch(versioned('seqs/index.json'))).json();
      for (const q of list) { const opt = document.createElement('option'); opt.value = q.file; opt.textContent = q.label; $('seq-select').appendChild(opt); }
    } catch (e) { /* no bundled sequences */ }
  }
  async function loadBundledSeq(file) {
    try {
      status('Loading ' + file + '…');
      const r = await fetch('seqs/' + file);
      if (!r.ok) throw new Error(file + ' is not bundled');
      await loadSource({ name: file }, new Uint8Array(await r.arrayBuffer()));
    } catch (e) { status(e.message, true); }
  }
  $('seq-select').addEventListener('change', e => { if (e.target.value) loadBundledSeq(e.target.value); e.target.value = ''; });
  async function ensureAvatar() {
    const v = $('avatar-select').value;
    if (!v) { S.avatarId = ''; return ''; }
    if (v.startsWith('lib:')) {   // from the object library
      if (S.avatars[v]) { S.avatarId = S.avatars[v].id; return S.avatarId; }
      const [, sid, stem] = v.split(':'), src = Library.LIB_SOURCES.find(x => x.id === sid), w = await Py.python(); status('Loading avatar ' + stem + ' from the object library…');
      const r = await Library.libFetch(Library.LIB_BASE + src.dir + 'avatars/' + stem + '.zip'); if (!r.ok) throw new Error(stem + ' is not on the ' + src.label.toLowerCase() + ' object path (' + r.status + ')');
      const info = Py.toJs(w.load_avatar(stem + '.zip', Py.pyodide.toPy(new Uint8Array(await r.arrayBuffer()))));
      S.avatars[v] = info; S.avatars[info.id] = info; S.avatarId = info.id; status(''); return info.id;
    }
    if (!v.startsWith('bundled:')) { S.avatarId = v; return v; }
    const file = v.slice(8), key = 'bundled:' + file;
    if (S.avatars[key]) { S.avatarId = S.avatars[key].id; return S.avatarId; }
    const w = await Py.python(); status('Loading avatar ' + file + '…');
    const info = Py.toJs(w.load_avatar(file, Py.pyodide.toPy(new Uint8Array(await (await fetch('avatars/' + file)).arrayBuffer()))));
    S.avatars[key] = info; S.avatars[info.id] = info; S.avatarId = info.id; status(''); return info.id;
  }
  async function onAvatarChange() {
    try { await ensureAvatar(); } catch (e) { status(Py.pyErr(e), true); return; }
    const a = S.avatars[S.avatarId];
    $('avatar-meta').textContent = a ? `${a.height_m.toFixed(2)} m tall, hip ${a.hip_m.toFixed(2)} m, ${a.limbs.length} limbs, ${a.faces} faces` : 'A stick figure of the Second Life skeleton stands in for the avatar.';
    $('step-avatar').classList.toggle('done', !!a);
    if (S.source) await run(); else await showIdle();
  }
  async function showIdle() {
    try {
      const w = await Py.python(); await ensureAvatar();
      const D = Py.toJs(w.show_avatar(S.avatarId || null));
      Clip.show(D); $('save').disabled = true; $('fit-live').hidden = true; $('fit-convert').hidden = true; $('step-fit').classList.remove('done');
      Playback.playing = false; Playback.t = 0; $('transport').hidden = true; $('captions').hidden = true; $('floorbar').hidden = true;
      $('cap-aw').textContent = (($('avatar-select').selectedOptions[0] || {}).textContent || 'stick figure') + ', standing still';
      status('');
    } catch (e) { status(Py.pyErr(e), true); }
  }
  async function run() {
    if (!S.source) return;
    try {
      const w = await Py.python(); await ensureAvatar(); status('Converting…');
      if (S.splashFit) { Splash.splashStep('fit'); S.splashFit = false; }   // the start-up splash: from here the walk is fitted
      let D;
      if (S.source.side === 'sl') {
        const settings = { names: $('names').value, ground: 'none', neutral_first: $('neutral').checked, keep_extra: $('keepextra').checked };
        D = Py.toJs(w.convert_to_aw(S.source.id, S.avatarId || null, Py.pyodide.toPy(settings)));
      } else {
        D = Py.toJs(w.show_aw(S.source.id, S.avatarId || null, S.madeFor || 'auto'));
        showMadeFor(D.madeFor);
      }
      Clip.show(D); status('');
    } catch (e) { status(Py.pyErr(e), true); }
  }
  // which standing pose an Active Worlds sequence was made for: arms down (classic) or T-pose (skinned)
  const KIND = { down: 'arms-down', tpose: 'T-pose' };
  function showMadeFor(m) {
    $('madefor-line').hidden = !m; $('madefor-note').hidden = !m; if (!m) return;
    $('made-for').value = m.used;
    const guessed = !S.madeFor || S.madeFor === 'auto';
    let how = '';
    if (guessed) how = m.guess === 'asis' ? (m.reason === 'no shoulder limbs' ? ' (no arms in it)' : ' (could not tell)') : ' (guessed)';
    let what;
    if (m.used === 'asis') what = 'Played as stored';
    else if (m.avatar === 'none') what = 'This avatar has no arms to convert';
    else if (m.avatar === m.used) what = 'Matches this avatar';
    else what = `Arms converted for this ${KIND[m.avatar]} avatar`;
    $('madefor-note').textContent = what + how + '.';
  }
  $('made-for').addEventListener('change', e => { S.madeFor = e.target.value; run(); });
  dropzone('drop-source', 'file-source', loadSource);
  dropzone('drop-avatar', 'file-avatar', loadAvatarFiles, true);
  $('avatar-select').addEventListener('change', onAvatarChange);
  for (const id of ['names', 'neutral', 'keepextra']) $(id).addEventListener('change', () => { if (S.source && S.source.side === 'sl') run(); });

  Object.assign(limbo.Files, { loadBundledAvatars, loadBundledSeq, loadBundledSeqs, loadSource, onAvatarChange, showIdle });
})();
