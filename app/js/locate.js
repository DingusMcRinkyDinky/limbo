/* limbo: Locate frame: the moments a foot, the whole avatar or any joint is at its lowest, highest or halfway. */
(function () {
  'use strict';
  const { $, el, onEdit, KEY_PREFIX, store } = limbo.Core;
  const { R, rangeEnd } = limbo.State;
  const { V } = limbo.Viewer;
  const { Playback, Tools, Windows } = limbo;   // the other parts this one uses

  // What can be found: the feet and the whole avatar (measured the way Set floor measures them), pairs of joints
  // (whichever of the two is lower, or higher), and any single joint (its own height above the floor).
  const GROUPS = [
    { id: 'either', name: 'Either foot', tag: 'the lower one', foot: true },
    { id: 'left', name: 'Left foot', tag: 'lfankle', foot: true },
    { id: 'right', name: 'Right foot', tag: 'rtankle', foot: true },
    { id: 'all', name: 'The whole avatar', tag: 'its lowest point', whole: true },
    { id: 'toes', name: 'Toes, either foot', tag: 'lftoes rttoes', pair: ['lftoes', 'rttoes'] },
    { id: 'ankles', name: 'Ankles, either foot', tag: 'lfankle rtankle', pair: ['lfankle', 'rtankle'] },
  ];
  const COND_WORD = { lowest: 'lowest', highest: 'highest', mid: 'halfway' };
  const nice = (c) => { const m = /^(lf|rt)(.+)$/.exec(c); return m ? (m[1] === 'lf' ? 'Left ' : 'Right ') + m[2] : c.charAt(0).toUpperCase() + c.slice(1); };
  const KEY = KEY_PREFIX + 'locate';
  const saved = store.get(KEY) || {};
  let target = saved.target || 'either', favs = Array.isArray(saved.favs) ? saved.favs : ['toes', 'ankles'];
  $('loc-cond').value = saved.cond || 'lowest'; $('loc-measure').value = saved.measure || 'joint';
  const save = () => store.set(KEY, { target, favs, cond: $('loc-cond').value, measure: $('loc-measure').value });

  const group = (id) => GROUPS.find(g => g.id === id);
  const available = (id) => { const g = group(id); return g ? (!g.pair || g.pair.every(c => V.limbs.includes(c))) : V.limbs.includes(id); };
  const nameOf = (id) => { const g = group(id); return g ? g.name : nice(id); };
  const cond = () => $('loc-cond').value;
  const isFoot = () => { const g = group(target); return !!(g && g.foot); };
  const measureWord = () => (group(target) || {}).whole ? 'geometry' : $('loc-measure').value;

  // the measured height at time ts, in metres above the floor (the pose is left at ts)
  function measureAt(ts, ext = cond()) {
    V.update(ts);
    const g = group(target), e = ext === 'highest' ? 'highest' : 'lowest';
    if (g && (g.foot || g.whole)) return V.clearanceOf(target, measureWord(), e);
    if (g && g.pair) { const a = V.jointHeight(g.pair[0]), b = V.jointHeight(g.pair[1]); return e === 'highest' ? Math.max(a, b) : Math.min(a, b); }
    return V.jointHeight(target);
  }

  // ---- finding: every time it happens, between the brackets ----
  const TIE = 0.0005;   // moments within 0.5 mm count as equally low (a snapped footfall is a stretch of them)
  let found = null;     // { list: [{ t, v, dir }], lo, hi, loT, hiT, best, ties, rule } for the current choice; null: not yet
  function scan() {
    const a0 = R.a, dur = Math.max(1e-3, rangeEnd() - R.a), n = Math.min(400, Math.max(60, Math.round(dur * 1000 / 8)));
    const ts = [], vs = [];
    for (let i = 0; i <= n; i++) { const t = a0 + dur * i / n; ts.push(t); vs.push(measureAt(t)); }
    return { ts, vs, n, a0, dur, step: dur / n };
  }
  function refine(s, t0, sgn) {   // the exact moment of a sharp low (sgn 1) or high (-1) near t0
    let lo = Math.max(s.a0, t0 - s.step), hi = Math.min(s.a0 + s.dur, t0 + s.step), bt = t0, bv = sgn * measureAt(t0);
    while (hi - lo > 0.0005) {
      for (let k = 0; k <= 8; k++) { const ts = lo + (hi - lo) * k / 8, v = sgn * measureAt(ts); if (v < bv) { bv = v; bt = ts; } }
      const w = (hi - lo) / 8; lo = Math.max(s.a0, bt - w); hi = Math.min(s.a0 + s.dur, bt + w);
    }
    return { t: bt, v: sgn * bv };
  }
  // the lows (sgn 1) or highs (-1) that stand out by at least thr from their surroundings; a flat stretch counts once,
  // at its start (a snapped footfall: the moment the foot lands). The ends of the part are open: the clip loops on.
  function extremes(s, sgn, thr) {
    const w = s.vs.map(v => sgn * v), n = s.n, out = [];
    for (let i = 0; i <= n; i++) {
      if (!isFinite(w[i])) continue;
      let j = i; while (j < n && Math.abs(w[j + 1] - w[i]) < TIE) j++;
      const lower = (k) => isFinite(w[k]) && w[k] < w[i] - TIE;
      if ((i > 0 && !(w[i - 1] > w[i])) || (j < n && !(w[j + 1] > w[i]))) { i = j; continue; }
      let L = Infinity, Rm = Infinity;
      for (let k = i - 1, m = -Infinity; k >= 0; k--) { if (lower(k)) { L = m; break; } m = Math.max(m, w[k]); }
      for (let k = j + 1, m = -Infinity; k <= n; k++) { if (lower(k)) { Rm = m; break; } m = Math.max(m, w[k]); }
      if (Math.min(L, Rm) - w[i] >= thr) out.push(j > i ? { t: s.ts[i], v: s.vs[i] } : refine(s, s.ts[i], sgn));
      i = j;
    }
    return out;
  }
  function crossings(s, level) {   // the moments it passes the halfway height, going up or down
    const out = [];
    for (let i = 0; i < s.n; i++) {
      const d0 = s.vs[i] - level, d1 = s.vs[i + 1] - level;
      if (!isFinite(d0) || !isFinite(d1) || (d0 < 0) === (d1 < 0)) continue;
      let a = s.ts[i], b = s.ts[i + 1], da = d0;
      for (let k = 0; k < 24; k++) { const m = (a + b) / 2, dm = measureAt(m) - level; if ((dm < 0) === (da < 0)) { a = m; da = dm; } else b = m; }
      const t = (a + b) / 2; if (out.length && t - out[out.length - 1].t < 0.02) continue;
      out.push({ t, v: level, dir: d1 > d0 ? 'up' : 'down' });
    }
    return out;
  }
  // the lowest (or highest) of all for a foot, as before: with snapping many moments tie, and the one where the foot is
  // flattest wins (then the one lowest without snapping, then the earliest)
  function footBest(s, kind) {
    const sgn = kind === 'low' ? 1 : -1, val = (ts) => sgn * measureAt(ts, kind === 'low' ? 'lowest' : 'highest');
    const cs = s.vs.map(() => 0); for (let i = 0; i <= s.n; i++) cs[i] = val(s.ts[i]);
    const best = Math.min(...cs.filter(isFinite)); if (!isFinite(best)) return null;
    let cand = []; for (let i = 0; i <= s.n; i++) { if (cs[i] > best + 0.004) continue; if ((i > 0 && cs[i] > cs[i - 1]) || (i < s.n && cs[i] > cs[i + 1])) continue; cand.push(i); }
    cand.sort((a, b) => cs[a] - cs[b]); cand = cand.slice(0, 16);
    const fnd = cand.map(i => { const r = refine(s, s.ts[i], sgn); return [r.t, sgn * r.v]; });
    const vbest = Math.min(...fnd.map(f => f[1])), ties = fnd.filter(f => f[1] <= vbest + TIE).sort((a, b) => a[0] - b[0]);
    let pick = ties[0], rule = '';
    if (V.P.plantCurve && ties.length > 1) {
      const savedCurve = V.P.plantCurve;
      const raw = (ts) => { V.P.plantCurve = null; const v = val(ts); V.P.plantCurve = savedCurve; return v; };
      const footTilt = () => { const L = V.last; const f = target === 'left' ? 'L' : target === 'right' ? 'R' : V.downFoot; return L['tilt' + f]; };
      const win = [], add = (ts) => { if (val(ts) > vbest + TIE) return; win.push({ ts, tilt: footTilt(), rv: raw(ts) }); };
      for (const f of ties) add(f[0]);
      for (let i = 0; i <= s.n; i++) if (cs[i] <= vbest + TIE + 0.001) add(s.ts[i]);
      if (win.length) {
        win.sort((a, b) => a.ts - b.ts);
        const lowestRaw = (list) => list.reduce((a, b) => (b.rv < a.rv - 1e-6 ? b : a));
        let chosen;
        if (kind === 'low') { const minTilt = Math.min(...win.map(w => w.tilt)), FLAT = Math.sin(0.5 * Math.PI / 180); chosen = lowestRaw(win.filter(w => w.tilt <= minTilt + FLAT)); rule = 'flat'; }
        else { chosen = lowestRaw(win); rule = 'raw'; }
        pick = [chosen.ts, val(chosen.ts)];
      }
    }
    return { t: pick[0], v: sgn * pick[1], ties: ties.length, rule };
  }
  function find() {
    if (!V.D || !available(target)) { found = { list: [], lo: NaN, hi: NaN }; return found; }
    const s = scan(), fin = s.vs.filter(isFinite);
    if (!fin.length) { V.update(Playback.t); found = { list: [], lo: NaN, hi: NaN }; return found; }
    let lo = Math.min(...fin), hi = Math.max(...fin), loT = s.ts[s.vs.indexOf(lo)], hiT = s.ts[s.vs.indexOf(hi)];
    const span = hi - lo, c = cond(), thr = Math.max(0.005, span * 0.1);
    let list = [], best = null, ties = 0, rule = '';
    if (span >= 0.001) {
      list = c === 'mid' ? crossings(s, (lo + hi) / 2) : extremes(s, c === 'lowest' ? 1 : -1, thr);
      // a loop's end is its start again: a low at both ends is one low, counted at the start
      const L = list.length; if (c !== 'mid' && L > 1 && list[0].t <= s.a0 + s.step && list[L - 1].t >= s.a0 + s.dur - s.step && Math.abs(list[0].v - list[L - 1].v) < 0.002) list.pop();
      if (c !== 'mid' && isFoot()) {
        const fb = footBest(s, c === 'lowest' ? 'low' : 'high');
        if (fb) { best = fb.t; ties = fb.ties; rule = fb.rule; if (c === 'lowest') { lo = fb.v; loT = fb.t; } else { hi = fb.v; hiT = fb.t; } }
      }
      if (best == null && list.length) best = (c === 'mid' ? list[0] : list.reduce((a, b) => (c === 'lowest' ? b.v < a.v - TIE : b.v > a.v + TIE) ? b : a)).t;
      if (c === 'lowest' && list.length) lo = Math.min(lo, ...list.map(x => x.v));
      if (c === 'highest' && list.length) hi = Math.max(hi, ...list.map(x => x.v));
    }
    V.update(Playback.t);
    found = { list, lo, hi, loT, hiT, best, ties, rule, flat: span < 0.001 };
    return found;
  }
  const current = () => found || find();

  // ---- stepping ----
  let lastPick = null;   // the occurrence jumped to last ({ i } or 'best'), for the bar's "2 of 4"
  function jumpTo(ts) { Playback.pause(); Playback.setTime(ts); }
  function step(dir) {
    const f = current(); if (!f.list.length) { renderFound(); return; }
    const t = Playback.t, L = f.list;
    let i = dir > 0 ? L.findIndex(o => o.t > t + 0.001) : L.length - 1 - [...L].reverse().findIndex(o => o.t < t - 0.001);
    if (dir > 0 && i < 0) i = 0;                       // past the last: around to the first
    if (dir < 0 && (i < 0 || i >= L.length)) i = L.length - 1;
    lastPick = { i, t: L[i].t }; jumpTo(L[i].t); renderFound(); renderResult();
  }
  function go() {
    const f = current(); if (f.best == null) { renderFound(); return; }
    const i = f.list.findIndex(o => Math.abs(o.t - f.best) < 0.002);
    lastPick = { i, t: f.best, best: true }; jumpTo(f.best); renderFound(); renderResult();
  }
  $('loc-prev').addEventListener('click', () => step(-1));
  $('loc-next').addEventListener('click', () => step(1));
  $('loc-go').addEventListener('click', go);

  // ---- what the bar and the details window say ----
  const msOf = (x) => Math.round(x * 1000) + ' ms';
  function renderFound() {
    const out = $('loc-found'), f = found;
    if (!f) { out.textContent = ''; return; }
    if (!available(target)) { out.textContent = 'This avatar has no ' + nameOf(target).toLowerCase() + '.'; return; }
    if (f.flat) { out.textContent = 'It hardly moves up or down.'; return; }
    const word = COND_WORD[cond()], n = f.list.length;
    const atPick = lastPick && Math.abs(Playback.t - lastPick.t) < 0.002;
    if (!atPick) { out.textContent = n ? n + ' time' + (n > 1 ? 's' : '') + ' ' + word + ' in the part that plays' : ''; return; }
    const o = lastPick.i >= 0 ? f.list[lastPick.i] : null;
    out.textContent = word + (o && o.dir ? ', going ' + o.dir : '') + ' at ' + msOf(lastPick.t) + (lastPick.i >= 0 ? ' (' + (lastPick.i + 1) + ' of ' + n + ')' : '')
      + (lastPick.best && cond() !== 'mid' ? ', the ' + word + ' of all' : '');
  }
  // the details: where it is now, and over the part that plays
  function renderResult() {
    const res = $('result'); if ($('g-skip').hidden) return;
    if (!V.D || !V.D.seq.limbs.length) { res.textContent = ''; return; }
    const f = current();
    if (!available(target)) { res.textContent = 'This avatar has no ' + nameOf(target).toLowerCase() + '.'; res.className = ''; return; }
    if (!isFinite(f.lo)) { res.textContent = 'Nothing to measure for this part.'; res.className = ''; return; }
    const foot = isFoot(), joint = foot && measureWord() === 'joint';
    const ref = joint ? 'its rest height' : 'the floor';
    const rel = (v) => Math.abs(v) < 0.0005 ? 'on ' + ref : Math.abs(v).toFixed(3) + ' m ' + (v < 0 ? 'below' : 'above') + ' ' + ref;
    const link = (x) => '<a class="jump" data-t="' + x + '" title="go to this moment">' + msOf(x) + '</a>';
    const c = measureAt(Playback.t, cond() === 'highest' ? 'highest' : 'lowest');
    let subj, geo = '';
    const g = group(target);
    if (g && g.whole) subj = 'the lowest point of <b>the whole avatar</b>';
    else if (foot) {
      const L = V.last, side = target === 'left' ? 'L' : target === 'right' ? 'R' : (Math.abs(L.soleL - L.soleR) < 0.005 ? 'both' : V.downFoot);
      subj = '<b>' + (side === 'both' ? 'both feet' : side === 'L' ? 'the left foot' : 'the right foot') + "'s " + measureWord() + '</b>';
      const gv = side === 'L' ? L.L : side === 'R' ? L.R : Math.min(L.L, L.R);
      if (joint && isFinite(gv) && gv < -0.005) geo = ' Its geometry reaches <b>' + Math.abs(gv).toFixed(3) + ' m below the floor</b> here, because the foot is pitched.';
    } else if (g && g.pair) {
      const a = V.jointHeight(g.pair[0]), b = V.jointHeight(g.pair[1]), low = cond() === 'highest' ? (a >= b ? 0 : 1) : (a <= b ? 0 : 1);
      subj = '<b>' + nice(g.pair[low]).toLowerCase() + '</b> (' + g.pair[low] + ')';
    } else subj = '<b>' + nice(target).toLowerCase() + '</b> (' + target + ')';
    V.update(Playback.t);
    const tie = (kind) => {
      if (!(f.ties > 1) || cond() !== kind) return '';
      if (f.rule === 'flat') return ' (snapping makes ' + f.ties + ' moments equally low; this is the one where the foot is flattest)';
      if (f.rule === 'raw') return ' (snapping makes ' + f.ties + ' moments equal; this is the one that is ' + kind + ' without snapping)';
      return ' (the first of ' + f.ties + ' equal moments)';
    };
    const times = f.list.length ? ' ' + (f.list.length === 1 ? 'Once ' : f.list.length + ' times ') + COND_WORD[cond()] + ': ' + f.list.slice(0, 12).map(o => link(o.t)).join(', ') + (f.list.length > 12 ? ', …' : '') + '.' : '';
    res.innerHTML = 'At ' + msOf(Playback.t) + ' ' + subj + ' is <b>' + rel(c) + '</b>.' + geo
      + ' Over the part that plays: lowest ' + rel(f.lo) + ' at ' + link(f.loT) + tie('lowest') + ', highest ' + rel(f.hi) + ' at ' + link(f.hiT) + tie('highest') + '.' + times;
    res.className = foot ? (f.lo < -0.005 ? 'bad' : (f.lo > 0.02 ? 'hover' : 'ok')) : '';
    res.querySelectorAll('a.jump').forEach(a => a.addEventListener('click', () => { lastPick = null; jumpTo(parseFloat(a.dataset.t)); renderFound(); renderResult(); }));
  }

  // ---- choosing what to find: a searchable list with favourites ----
  function renderTarget() {
    $('loc-target').textContent = (favs.includes(target) ? '★ ' : '') + nameOf(target) + ' ▾';
    $('loc-by').hidden = !isFoot();
  }
  function renderList() {
    const q = $('loc-search').value.trim().toLowerCase(), list = $('loc-list'); list.innerHTML = '';
    const rows = [...GROUPS.map(g => ({ id: g.id, name: g.name, tag: g.tag })), ...V.limbs.map(c => ({ id: c, name: nice(c), tag: c }))]
      .filter(r => available(r.id) && (!q || (r.name + ' ' + r.tag).toLowerCase().includes(q)));
    const section = (title, items) => {
      if (!items.length) return;
      list.append(el('div', { className: 'loc-head', textContent: title }));
      for (const r of items) {
        const fav = favs.includes(r.id);
        const pick = el('button', { className: 'loc-pick' + (r.id === target ? ' on' : '') }, r.name, ' ', el('span', { className: 'loc-tag', textContent: r.tag }));
        pick.addEventListener('click', () => choose(r.id));
        const star = el('button', { className: 'loc-star', textContent: fav ? '★' : '☆', title: fav ? 'remove from favourites' : 'add to favourites' });
        star.setAttribute('aria-pressed', String(fav)); star.setAttribute('aria-label', (fav ? 'Remove ' : 'Add ') + r.name + (fav ? ' from' : ' to') + ' favourites');
        star.addEventListener('click', () => { favs = fav ? favs.filter(x => x !== r.id) : [...favs, r.id]; save(); renderList(); renderTarget(); });
        list.append(el('div', { className: 'loc-row' }, pick, star));
      }
    };
    const favRows = favs.map(id => rows.find(r => r.id === id)).filter(Boolean);
    section('Favourites', favRows);
    section('Feet and the whole avatar', rows.filter(r => group(r.id) && !favs.includes(r.id)));
    section('Joints', rows.filter(r => !group(r.id) && !favs.includes(r.id)));
    if (!list.children.length) list.append(el('div', { className: 'loc-head', textContent: 'Nothing matches.' }));
  }
  function openPop(on) {
    const pop = $('loc-pop'); pop.hidden = !on; $('loc-target').setAttribute('aria-expanded', String(on));
    if (!on) return;
    $('loc-search').value = ''; renderList();
    const r = $('loc-target').getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + 'px'; pop.style.top = (r.bottom + 6) + 'px';
    $('loc-search').focus();
  }
  function choose(id) { target = id; save(); openPop(false); renderTarget(); stale(); go(); $('loc-target').focus(); }
  $('loc-target').addEventListener('click', () => openPop($('loc-pop').hidden));
  $('loc-search').addEventListener('input', renderList);
  $('loc-search').addEventListener('keydown', e => {
    if (e.key === 'Enter') { const b = $('loc-list').querySelector('.loc-pick'); if (b) b.click(); }
    if (e.key === 'Escape') { openPop(false); $('loc-target').focus(); }
  });
  document.addEventListener('pointerdown', e => { if (!$('loc-pop').hidden && !e.target.closest('#loc-pop, #loc-target')) openPop(false); }, true);
  for (const id of ['loc-cond', 'loc-measure']) $(id).addEventListener('change', () => { save(); stale(); go(); });

  // ---- keeping up: the results go stale with any edit; the details follow the playhead while shown ----
  let staleTimer = null;
  function stale() { found = null; lastPick = null; clearTimeout(staleTimer); staleTimer = setTimeout(refresh, 200); }
  function refresh() { if ((Tools.selected === 'skip' || Windows.isOpen('g-skip')) && V.D) { if (!found) find(); renderFound(); renderResult(); } }
  function newClip() { if (!available(target)) target = 'either'; renderTarget(); stale(); }
  onEdit(() => stale());
  let lastT = -1;
  setInterval(() => {   // the playhead moved (playing, dragged, stepped): the details and the "2 of 4" follow
    if (Playback.t === lastT || !V.D) return; lastT = Playback.t;
    if (Tools.selected === 'skip') renderFound();
    if (Windows.isOpen('g-skip') && !Playback.playing) renderResult();
  }, 200);
  for (const b of [$('t-skip'), document.querySelector('[data-win="g-skip"]')]) b.addEventListener('click', () => { renderTarget(); setTimeout(refresh, 0); });   // the tool or its window opened (after it is shown)

  renderTarget();
  Object.assign(limbo.Locate, { newClip, refresh });
})();
