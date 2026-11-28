/* limbo: Loop seam: where the end meets the start, and bridges. */
(function () {
  'use strict';
  const { $, status, onEdit, edited } = limbo.Core;
  const { S, R, rangeEnd } = limbo.State;
  const { V } = limbo.Viewer;
  const { Playback, Limbs, Clip } = limbo;   // the other parts this one uses

  function seamButton(state, title) {   // 'bridge': a bridge is previewed or applied (changing the clip); 'warn': the loop jumps
    const bt = $('t-seam'); bt.classList.toggle('changing', state === 'bridge'); bt.classList.toggle('warn', state === 'warn'); $('seam-panel').classList.toggle('changing', state === 'bridge');
    bt.textContent = state === 'bridge' ? 'Loop seam (bridge)' : (state === 'warn' ? 'Loop seam (jumps)' : 'Loop seam'); bt.title = title;
  }
  function renderSeam() {   // the Loop seam button's state, and (in its window) an applied bridge with its undo; the rest is the window's
    const seam = $('seam'), a = R.a, b = rangeEnd(); seam.innerHTML = '';
    if (!$('seam-panel').hidden) renderSeamPanel();
    const link = (txt, fn, title) => { const x = document.createElement('button'); x.className = 'linkbtn'; x.textContent = txt; x.onclick = fn; if (title) x.title = title; return x; };
    const applied = S.ops && S.ops.length;
    if (applied) seam.append(`${S.ops.length === 1 ? 'A bridge is' : S.ops.length + ' bridges are'} part of the clip now. `, link('undo bridge', undoBridge, 'restore the clip from before the last applied bridge'));
    seam.hidden = !applied;
    if (V.P.bridge) { seamButton('bridge', 'previewing a ' + V.P.bridge.ms + ' ms bridge after the end'); return; }
    const br = V.bridgeFor(a, b);
    if (!br) { seamButton(applied ? 'bridge' : '', applied ? 'a bridge is part of the clip' : 'the end pose meets the start pose'); return; }
    const js = br.jumps, top = js.slice(0, 3).map(j => `${j.limb} ${j.deg.toFixed(1)}°`).join(', ');
    seamButton(applied ? 'bridge' : (js[0].deg > 5 ? 'warn' : ''), `looping jumps in ${js.length} limb${js.length > 1 ? 's' : ''}: ${top}` + (br.ahead && br.agree ? `; looks like a missing step of about ${br.ms} ms` : ''));
  }
  function afterBridge() { edited('bridge'); }
  function applyBridge() {   // make the previewed bridge part of the clip: cut to the brackets, add the bridge, timeline grows
    const br = V.P.bridge; if (!br || !V.D) return;
    const op = { a: br.a, b: br.b, ms: br.ms, before: structuredClone({ limbAdj: V.P.limbAdj, motions: V.P.motions }) }; (S.ops = S.ops || []).push(op);
    V.P.motions = V.P.motions.map(m => ({ ...m, a: Math.max(0, m.a - op.a), b: Math.min(op.b - op.a, m.b - op.a) })).filter(m => m.b > m.a);
    for (const a of Object.values(V.P.limbAdj)) if (a.nudges) a.nudges = a.nudges.map(n => ({ ...n, t: n.t - Math.round(op.a * 1000), lo: n.lo != null ? n.lo - Math.round(op.a * 1000) : n.lo, hi: n.hi != null ? n.hi - Math.round(op.a * 1000) : n.hi }))
      .filter(n => n.t >= 0 && n.t <= Math.round((op.b - op.a) * 1000));
    for (const a of Object.values(V.P.limbAdj)) if (a.retimes) a.retimes = a.retimes.map(r => ({ orig: r.orig - Math.round(op.a * 1000), to: r.to - Math.round(op.a * 1000) })).filter(r => r.orig >= 0 && r.orig <= Math.round((op.b - op.a) * 1000));
    Clip.show(Clip.bakeOne(V.D, op), true); status('Bridge applied: the clip is now ' + V.D.seq.duration_ms + ' ms.');
  }
  function undoBridge() {
    if (!S.ops || !S.ops.length || !S.baseD) return;
    const op = S.ops.pop(); if (op.before) { V.P.limbAdj = op.before.limbAdj; V.P.motions = op.before.motions; }
    V.load(structuredClone(S.baseD)); let D = V.D;
    for (const op of S.ops) { D = Clip.bakeOne(D, op); V.load(D); }
    Clip.show(D, true); status('Bridge undone.');
  }
  let seamAltTimer = null, seamPlay = null;
  function stopSeamModes() { clearInterval(seamAltTimer); seamAltTimer = null; $('sp-alt').checked = false; seamPlay = null; $('sp-play').setAttribute('aria-pressed', 'false'); }
  function openSeam() { if ($('t-seam').getAttribute('aria-pressed') !== 'true') $('t-seam').click(); }
  function showSeamEnd(which) { Playback.pause(); seamPlay = null; $('sp-play').setAttribute('aria-pressed', 'false');
    Playback.setTime(which === 'end' ? Playback.playEnd() : R.a); }
  function renderSeamPanel() {
    const list = $('sp-list'), fix = $('sp-fix'); list.innerHTML = ''; fix.innerHTML = '';
    const br = V.bridgeFor(R.a, rangeEnd());
    if (V.P.bridge) {
      fix.append(`Previewing a ${V.P.bridge.ms} ms bridge. `);
      const x = document.createElement('button'); x.className = 'linkbtn'; x.textContent = 'remove'; x.onclick = () => { V.P.bridge = null; afterBridge(); };
      const ap = document.createElement('button'); ap.className = 'small'; ap.textContent = 'apply'; ap.title = 'make it part of the clip; the timeline grows'; ap.onclick = applyBridge;
      fix.append(x, ' ', ap);
    }
    if (!br) { if (!V.P.bridge) fix.textContent = 'The end pose meets the start pose: nothing jumps.'; return; }
    for (const j of br.jumps) {
      const row = document.createElement('div'); if (j.limb === V.P.selected || (V.D.seq.limbs.find(l => l.name === j.limb) || {}).classic === V.P.selected) row.className = 'on';
      row.innerHTML = `<span>${j.limb}</span><span>${j.deg.toFixed(1)}°</span><span class="${j.ahead ? '' : 'back'}">${j.ahead ? 'skips ahead' : 'jumps back'}</span><span>${j.ahead ? '≈ ' + Math.round(j.ms) + ' ms' : ''}</span>`;
      row.title = 'select this limb';
      row.onclick = () => { const l = V.D.seq.limbs.find(x => x.name === j.limb); if (l && V.limbs.includes(l.classic)) { $('bones').checked = true; V.layout(); Limbs.selectLimb(l.classic); renderSeamPanel(); } };
      list.append(row);
    }
    if (!V.P.bridge) {
      fix.append(br.agree ? `Looks like a missing step of about ${br.ms} ms. ` : (br.ahead ? `The limbs disagree on the gap (${br.lo}–${br.hi} ms). ` : 'Most of the jumping goes back, so a bridge would not help. '));
      if (br.ahead) {
        const inp = document.createElement('input'); inp.type = 'number'; inp.className = 'num'; inp.min = '10'; inp.max = '500'; inp.step = '1'; inp.value = br.ms;
        const ap = document.createElement('button'); ap.className = 'small'; ap.textContent = 'preview';
        ap.onclick = () => { V.P.bridge = { a: R.a, b: rangeEnd(), ms: Math.max(10, Math.min(500, Math.round(parseFloat(inp.value) || br.ms))) }; afterBridge(); };
        fix.append('Bridge with ', inp, ' ms ', ap);
      }
    }
  }
  $('sp-close').addEventListener('click', () => { if ($('t-seam').getAttribute('aria-pressed') === 'true') $('t-seam').click(); });
  $('sp-end').addEventListener('click', () => { stopSeamModes(); showSeamEnd('end'); });
  $('sp-start').addEventListener('click', () => { stopSeamModes(); showSeamEnd('start'); });
  $('sp-alt').addEventListener('change', e => {
    clearInterval(seamAltTimer); seamAltTimer = null; seamPlay = null; $('sp-play').setAttribute('aria-pressed', 'false');
    if (!e.target.checked) return; let which = 'end'; showSeamEnd(which);
    seamAltTimer = setInterval(() => { which = which === 'end' ? 'start' : 'end'; showSeamEnd(which); }, 450);
  });
  $('sp-play').addEventListener('click', () => {
    const on = !seamPlay; stopSeamModes();
    if (on) { seamPlay = { p: 0 }; Playback.pause(); $('sp-play').setAttribute('aria-pressed', 'true'); }
  });
  function seamPlayTime(dt) {   // the last moments into the first, at the chosen speed, looping
    const win = Math.max(0.02, (parseFloat($('sp-win').value) || 150) / 1000);
    const W = Math.min(win, (Playback.playEnd() - R.a) / 2), br = Playback.shownBridge() ? Playback.shownBridge().ms / 1000 : 0, total = 2 * W + br;
    if (seamPlay.p >= total) seamPlay.p = 0;
    const sp = Math.min(2, Math.max(0.02, parseFloat($('sp-speed').value) || 0.25));
    seamPlay.p = (seamPlay.p + dt * sp) % total;
    return seamPlay.p < W + br ? rangeEnd() - W + seamPlay.p : R.a + (seamPlay.p - W - br);
  }
  (() => {   // drag the seam panel by its header
    const pn = $('seam-panel'), h = $('sp-drag'); let d = null;
    h.addEventListener('pointerdown', e => { if (e.target.tagName === 'BUTTON') return; d = { x: e.clientX - pn.offsetLeft, y: e.clientY - pn.offsetTop }; h.setPointerCapture(e.pointerId); });
    h.addEventListener('pointermove', e => { if (!d) return; const st = $('stage').getBoundingClientRect(); pn.style.right = 'auto';
      pn.style.left = Math.min(Math.max(0, e.clientX - d.x), st.width - pn.offsetWidth) + 'px'; pn.style.top = Math.min(Math.max(0, e.clientY - d.y), st.height - 60) + 'px'; });
    h.addEventListener('pointerup', () => { d = null; });
  })();

  onEdit((kind) => {
    if (['adjust', 'feet', 'bridge', 'restore'].includes(kind)) renderSeam();
    if (kind === 'original' && (seamPlay || !$('seam-panel').hidden)) renderSeamPanel();
  });

  Object.assign(limbo.Seam, { renderSeam, renderSeamPanel, seamPlayTime, stopSeamModes });
  Object.defineProperties(limbo.Seam, {   // read only
    seamPlay: { get: () => seamPlay, enumerable: true },
  });
})();
