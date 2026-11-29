/* limbo: Adjust a limb: the limb panel, whole-clip changes and per-key corrections. */
(function () {
  'use strict';
  const { $, num, r1, r2, onEdit, edited, KEY_PREFIX } = limbo.Core;
  const { S, R, rangeEnd } = limbo.State;
  const { V } = limbo.Viewer;
  const { Picker, Playback, Timeline, Tools } = limbo;   // the other parts this one uses

  const mirrorOf = (c) => c.startsWith('lf') ? 'rt' + c.slice(2) : (c.startsWith('rt') ? 'lf' + c.slice(2) : null);
  const NEUTRAL = { f: 1, fax: null, about: 'avg', wr: 0, rot: [0, 0, 0], tf: 1, tfax: null, tabout: 'avg', wp: 0, pos: [0, 0, 0], nudges: [], retimes: [] };
  const isNeutral = (a) => Math.abs(a.f - 1) < 1e-6 && Math.abs(a.tf - 1) < 1e-6 && !(a.fax && a.fax.some(v => Math.abs(v - 1) > 1e-6)) && !(a.tfax && a.tfax.some(v => Math.abs(v - 1) > 1e-6)) && !a.rot.some(v => Math.abs(v) > 1e-6) && !a.pos.some(v => Math.abs(v) > 1e-6) && !(a.nudges && a.nudges.length) && !(a.retimes && a.retimes.length);
  const swapLR = (n) => ({ left: 'right', right: 'left' }[n] || n);
  function mirrorWeight(c, mir, kind, w) {   // the mirror limb gets the matching end: forward stays forward, left becomes right
    if (!w) return 0;
    const want = swapLR(V.endNames(c, kind)[w > 0 ? 1 : 0]), [neg, pos] = V.endNames(mir, kind);
    return want === pos ? Math.abs(w) : (want === neg ? -Math.abs(w) : w);
  }
  const mirrored = (a, c, mir) => ({ ...a, rot: [a.rot[0], -a.rot[1], -a.rot[2]], pos: [-a.pos[0], a.pos[1], a.pos[2]],
    wr: mirrorWeight(c, mir, 'rot', a.wr || 0), wp: mirrorWeight(c, mir, 'pos', a.wp || 0),
    nudges: (a.nudges || []).map(n => { const { mir: own, ...m } = n;   // own: the mirror limb's correction, solved for its own pose
      return own ? { ...m, rot: [...own.rot], pos: [...own.pos] } : { ...m, rot: [n.rot[0], -n.rot[1], -n.rot[2]], pos: n.pos ? [-n.pos[0], n.pos[1], n.pos[2]] : n.pos }; }),
    retimes: ((V.P.limbAdj[mir] || {}).retimes || []) });   // left-right reversed; moved keys stay the mirror's own
  // the joint: the same searchable list as Motion's and Locate frame's (all of them, the still ones too); picking one
  // selects it here and in the view, as a click on it does
  const picker = Picker.make({
    title: 'Which joint', sections: ['Joints that move', 'Joints that stay still'], favKey: KEY_PREFIX + 'limb-favs', favDefault: [],
    rows: () => V.limbs.map(c => ({ id: c, name: Picker.nice(c), tag: c, section: V.moves(c) ? 'Joints that move' : 'Joints that stay still' })),
    value: () => V.P.selected, pick: (id) => { if (Tools.selected !== 'adj') Tools.select('adj'); selectLimb(id); }, changed: () => renderName(V.P.selected),
  });
  Picker.opener($('lp-name'), picker);
  function renderName(c) { $('lp-name').textContent = c ? (picker.isFav(c) ? '★ ' : '') + Picker.nice(c) + ' ▾' : 'pick a joint ▾'; }
  function selectLimb(c) {
    $('lp-undo').hidden = true; $('lp-level').hidden = !/^(lf|rt)ankle$/.test(c || '');
    V.P.selected = c; const lp = $('limb-panel'); lp.hidden = !c; renderName(c); if (!c) { V.drawJoints(); Timeline.drawTicks(); return; }
    const a = { ...NEUTRAL, ...(V.P.limbAdj[c] || {}) }, mir = mirrorOf(c), hasMir = mir && V.limbs.includes(mir);
    $('lp-both-label').hidden = !hasMir; $('lp-mirror').textContent = mir ? Picker.nice(mir) : '';
    const still = !V.moves(c); lp.classList.toggle('still', still);
    $('lp-still').hidden = !still; $('lp-still').textContent = still ? `This sequence does not move ${c}: it has no keys, so it stays as when the avatar stands.` : '';
    if (hasMir) $('lp-both').checked = !V.P.limbAdj[c] || !!V.P.limbAdj[mir] === !!V.P.limbAdj[c];
    V.P.mirrorShown = hasMir && $('lp-both').checked;
    $('lp-f').value = Math.min(2, a.f); $('lp-fv').value = a.f.toFixed(2); $('lp-about').value = a.about;
    $('lp-rf').value = a.rot[0]; $('lp-rs').value = a.rot[1]; $('lp-rt').value = a.rot[2];
    $('lp-tf').value = a.tf.toFixed(2); $('lp-tabout').value = a.tabout;
    $('lp-wr').value = a.wr || 0; $('lp-wp').value = a.wp || 0;
    $('lp-flink').checked = !a.fax; $('lp-faxes').hidden = !a.fax; $('lp-f').disabled = $('lp-fv').disabled = !!a.fax; const fx = a.fax || [a.f, a.f, a.f];
    $('lp-ft').value = fx[0]; $('lp-fr').value = fx[1]; $('lp-fy').value = fx[2];
    $('lp-tlink').checked = !a.tfax; $('lp-taxes').hidden = !a.tfax; $('lp-tf').disabled = !!a.tfax; const tx = a.tfax || [a.tf, a.tf, a.tf];
    $('lp-tx').value = tx[0]; $('lp-ty').value = tx[1]; $('lp-tz').value = tx[2];
    const er = V.endNames(c, 'rot'), ep = V.endNames(c, 'pos');
    $('lp-wr-neg').textContent = er[0]; $('lp-wr-pos').textContent = er[1]; $('lp-wp-neg').textContent = ep[0]; $('lp-wp-pos').textContent = ep[1];
    $('lp-wr').closest('p').hidden = !er[0]; $('lp-wp').closest('p').hidden = !ep[0];   // nothing to weight when the limb does not move that way
    $('lp-px').value = a.pos[0]; $('lp-py').value = a.pos[1]; $('lp-pz').value = a.pos[2];
    renderLimbList(); V.drawJoints(); setTab(panelTab); showMoment();
  }
  function readPanel() {
    const prev = V.P.limbAdj[V.P.selected];
    const fl = $('lp-flink').checked, tl = $('lp-tlink').checked;
    return { f: Math.max(0, num('lp-fv', 1)), fax: fl ? null : [num('lp-ft', 1), num('lp-fr', 1), num('lp-fy', 1)].map(v => Math.max(0, v)),
             about: $('lp-about').value, wr: num('lp-wr'), rot: [num('lp-rf'), num('lp-rs'), num('lp-rt')],
             tf: Math.max(0, num('lp-tf', 1)), tfax: tl ? null : [num('lp-tx', 1), num('lp-ty', 1), num('lp-tz', 1)].map(v => Math.max(0, v)),
             tabout: $('lp-tabout').value, wp: num('lp-wp'), pos: [num('lp-px'), num('lp-py'), num('lp-pz')],
             nudges: prev && prev.nudges ? prev.nudges.map(n => ({ ...n, rot: [...n.rot] })) : [], retimes: prev && prev.retimes ? prev.retimes.map(r => ({ ...r })) : [] };
  }
  // corrections at one moment: the fields edit the correction at the paused moment (within one frame), or start one
  const NUDGE_SNAP = 1000 / 30;
  const keyMode = () => $('lp-mode').value === 'key';
  function limbKeysMs(c) { return V.limbKeyTimes(c).map(x => Math.round(x * 1000)); }   // as played
  function nearestKey(c, ms) {   // the limb's key nearest to ms (played time); t/lo/hi in the limb's original time, at/aLo/aHi as played
    const ks = limbKeysMs(c), ko = V.keyTimesOrig(c); if (!ks.length) return null;
    let i = 0; for (let j = 1; j < ks.length; j++) if (Math.abs(ks[j] - ms) < Math.abs(ks[i] - ms)) i = j;
    return { i, at: ks[i], aLo: i > 0 ? ks[i - 1] : null, aHi: i < ks.length - 1 ? ks[i + 1] : null,
             t: ko[i], lo: i > 0 ? ko[i - 1] : ko[i], hi: i < ko.length - 1 ? ko[i + 1] : ko[i] };
  }
  // corrections are stored in the limb's own (original) time, so moving keys carries them along
  const momentOrig = () => { const c = V.P.selected; if (keyMode() && c) { const k = nearestKey(c, Playback.t * 1000); if (k) return k.t; } return Math.round(c ? V.warp(c, Playback.t * 1000) : Playback.t * 1000); };
  const momentMs = momentOrig;
  const nudgeHere = (a) => { const m = momentOrig(); return (a && a.nudges || []).find(n => (n.mode === 'key') === keyMode() && Math.abs(n.t - m) <= NUDGE_SNAP / 2 + 0.5); };
  function moveKey(c, orig, toMs) {   // move one key of limb c (given by its original time) to a new played time, between its neighbours
    const a = { ...NEUTRAL, ...(V.P.limbAdj[c] || {}) }; a.retimes = (a.retimes || []).filter(r => r.orig !== orig);
    const ko = V.keyTimesOrig(c), i = ko.indexOf(orig); if (i < 0) return;
    const played = (x) => { const r = a.retimes.find(r => r.orig === x); return r ? r.to : x; };
    const lo = i > 0 ? played(ko[i - 1]) + 1 : 0, hi = i < ko.length - 1 ? played(ko[i + 1]) - 1 : Math.round(V.duration * 1000);
    if (!isFinite(toMs)) return;
    const to = Math.round(Math.min(hi, Math.max(lo, toMs)));
    if (to !== orig) a.retimes.push({ orig, to });
    if (isNeutral(a)) delete V.P.limbAdj[c]; else V.P.limbAdj[c] = a;
    if (V.P.selected === c) $('lp-kt').value = to;
    edited('adjust');
  }
  function showMoment() {
    const c = V.P.selected; if (!c) return;
    $('lp-at').textContent = keyMode() ? '' : '(' + Math.round(Playback.t * 1000) + ' ms)';
    $('lp-smooth').hidden = keyMode(); $('lp-keynav').hidden = !keyMode();
    $('lp-move').hidden = Playback.playing || !keyMode();
    if (keyMode()) { const k = nearestKey(c, Playback.t * 1000); $('lp-keyat').textContent = k ? 'key at ' + k.at + ' ms' + (Math.abs(k.at - Playback.t * 1000) > 1 ? ' (nearest)' : '') : 'no keys';
      if (k && document.activeElement !== $('lp-kt')) { $('lp-kt').value = k.at; $('lp-kt').min = k.aLo != null ? k.aLo + 1 : 0; $('lp-kt').max = k.aHi != null ? k.aHi - 1 : Math.round(V.duration * 1000); } }
    if (c !== S.levelFor) { $('lp-levelnote').textContent = ''; S.levelFor = c; }
    $('lp-against').hidden = Playback.playing; $('lp-paused').hidden = Playback.playing; $('lp-npos').hidden = Playback.playing; $('lp-nfoot').hidden = Playback.playing; $('lp-playing').hidden = !Playback.playing;
    const n = nudgeHere(V.P.limbAdj[c]);
    if (n && n.w) $('lp-nw').value = n.w; $('lp-ndel').hidden = !n;
    $('lp-ncorr').textContent = n ? 'correction here: ' + corrText(n) : 'no correction here';
    if (Playback.playing || (document.activeElement && document.activeElement.closest && document.activeElement.closest('#lp-paused, #lp-npos'))) { renderNudges(); return; }
    const frame = $('lp-frame').value, k = keyMode() ? nearestKey(c, Playback.t * 1000) : null, ts = k ? k.at / 1000 : Playback.t;
    const cur = V.jointPose(c, ts, frame);
    let orig = cur;   // without this correction: what double-clicking a word goes back to
    if (cur && n) { const keep = [n.rot, n.pos]; n.rot = [0, 0, 0]; n.pos = [0, 0, 0]; orig = V.jointPose(c, ts, frame); n.rot = keep[0]; n.pos = keep[1]; }
    if (cur) FIELDS.forEach(([id, kind, i]) => { $(id).value = r1(cur[kind][i]); const w = document.querySelector(`.scrub[data-scrub="${id}"]`); if (w) w.dataset.default = r1(orig[kind][i]); });
    S.origPose = cur ? { c, ts, frame, rot: orig.rot, pos: orig.pos } : null;   // exact, for going back to it
    V.update(Playback.t); renderNudges();
  }
  // the This-key fields: [input, 'rot' | 'pos', index]; rot = [tilt, roll, yaw], pos = [left, up, forward]
  const FIELDS = [['lp-nf', 'rot', 0], ['lp-ns', 'rot', 1], ['lp-nt', 'rot', 2], ['lp-nx', 'pos', 0], ['lp-ny', 'pos', 1], ['lp-nz', 'pos', 2]];
  const MIRROR_SIGN = { rot: [1, -1, -1], pos: [-1, 1, 1] };   // left and right reversed
  const corrText = (n) => `tilt ${r1(n.rot[0])}°, roll ${r1(n.rot[1])}°, yaw ${r1(n.rot[2])}°` + (n.pos && n.pos.some(v => Math.abs(v) >= 0.05) ? `, moved ${r1(n.pos[0])} / ${r1(n.pos[1])} / ${r1(n.pos[2])} cm left / up / fwd` : '');
  // set (or remove) the correction at this key (or moment). edit: { frame, make(pose, forMirror) -> target }: the correction
  // is solved so the joint's actual pose becomes the target; with 'also' ticked the mirror limb is solved for its own pose
  function setNudge(remove = false, light = false, edit = null) {
    const c = V.P.selected; if (!c) return;
    const a = readPanel(), w = Math.max(33, num('lp-nw', 200));
    const km = keyMode(), k = km ? nearestKey(c, Playback.t * 1000) : null; if (km && !k) return;
    const m = km ? k.t : Math.round(V.warp(c, Playback.t * 1000)), ts = km ? k.at / 1000 : Playback.t;
    const here = a.nudges.findIndex(n => (n.mode === 'key') === km && Math.abs(n.t - m) <= NUDGE_SNAP / 2 + 0.5);
    const old = here >= 0 ? a.nudges[here] : null;
    const entry = { t: km ? k.t : (old ? old.t : m), rot: old ? [...old.rot] : [0, 0, 0], pos: old && old.pos ? [...old.pos] : [0, 0, 0], mode: km ? 'key' : 'smooth' };
    if (km) { entry.lo = k.lo; entry.hi = k.hi; } else entry.w = w;
    const mir = mirrorOf(c), both = mir && V.limbs.includes(mir) && $('lp-both').checked;
    if (old && old.mir && both) entry.mir = structuredClone(old.mir);
    const install = () => {
      if (isNeutral(a)) delete V.P.limbAdj[c]; else V.P.limbAdj[c] = a;
      if (both) { if (isNeutral(a)) delete V.P.limbAdj[mir]; else V.P.limbAdj[mir] = mirrored(a, c, mir); }
    };
    if (remove) { if (here >= 0) a.nudges.splice(here, 1); }
    else {
      if (here >= 0) a.nudges[here] = entry; else { a.nudges.push(entry); a.nudges.sort((x, y) => x.t - y.t); }
      install();
      if (edit) {
        V.solveCorrection(c, entry, ts, edit.make(V.jointPose(c, ts, edit.frame), false), edit.frame);
        if (both) {
          const me = (V.P.limbAdj[mir].nudges || []).find(x => x.t === entry.t && x.mode === entry.mode);
          if (me) { const tsm = km ? V.unwarp(mir, entry.t) / 1000 : ts;
            V.solveCorrection(mir, me, tsm, edit.make(V.jointPose(mir, tsm, edit.frame), true), edit.frame);
            entry.mir = { rot: me.rot.map(r2), pos: (me.pos || [0, 0, 0]).map(r2) }; }
        }
      }
      entry.rot = entry.rot.map(r2); entry.pos = entry.pos.map(r2);
      const none = (x) => !x.rot.some(v => Math.abs(v) >= 0.01) && !x.pos.some(v => Math.abs(v) >= 0.01);
      if (none(entry) && (!entry.mir || none(entry.mir))) a.nudges.splice(a.nudges.indexOf(entry), 1);   // back where it was: no correction
    }
    install();
    if (light) return;
    $('lp-undo').hidden = true;
    edited('adjust');
    const n = nudgeHere(V.P.limbAdj[c]); $('lp-ndel').hidden = !n; $('lp-ncorr').textContent = n ? 'correction here: ' + corrText(n) : 'no correction here';
    renderNudges(); V.update(Playback.t);
  }
  // one field typed or dragged: that number becomes the joint's actual value, the others stay as they are
  function editField(id) {
    const [, kind, i] = FIELDS.find(f => f[0] === id), o = S.origPose; let v = num(id);
    if (o && o.c === V.P.selected && o.frame === $('lp-frame').value && Math.abs(v - r1(o[kind][i])) < 1e-9) v = o[kind][i];   // the shown original: exactly that
    setNudge(false, false, { frame: $('lp-frame').value, make: (pose, forMirror) => { const tg = { [kind]: [...pose[kind]] }; tg[kind][i] = forMirror ? MIRROR_SIGN[kind][i] * v : v; return tg; } });
  }
  // level the foot: tilt 0 and roll 0 against the ground (yaw kept), at this key or moment; the mirror foot too with 'also'
  function levelFoot() {
    const c = V.P.selected; if (!c) return;
    const k = keyMode() ? nearestKey(c, Playback.t * 1000) : null; if (keyMode() && !k) return;
    const ts = k ? k.at / 1000 : Playback.t, before = V.levelError(c, ts);
    setNudge(false, false, { frame: 'ground', make: (pose) => ({ rot: [0, 0, pose.rot[2]] }) });
    $('lp-levelnote').textContent = before < 0.05 ? 'already level' : `was ${before.toFixed(1)}° off, now ${V.levelError(c, ts).toFixed(1)}°`;
    V.update(Playback.t); showMoment();
  }
  // level one key of a foot (no mirroring: each foot is levelled for its own pose)
  function levelKey(c, k) {
    const a = V.P.limbAdj[c] = V.P.limbAdj[c] || { ...structuredClone(NEUTRAL) };
    a.nudges = a.nudges || [];
    let n = a.nudges.find(x => x.mode === 'key' && Math.abs(x.t - k.t) <= NUDGE_SNAP / 2 + 0.5);
    if (!n) { n = { t: k.t, lo: k.lo, hi: k.hi, rot: [0, 0, 0], pos: [0, 0, 0], mode: 'key' }; a.nudges.push(n); a.nudges.sort((x, y) => x.t - y.t); }
    delete n.mir;
    const ts = k.at / 1000, before = V.levelError(c, ts);
    V.solveCorrection(c, n, ts, { rot: [0, 0, V.jointPose(c, ts, 'ground').rot[2]] }, 'ground');
    n.rot = n.rot.map(r2); n.pos = (n.pos || [0, 0, 0]).map(r2);
    if (!n.rot.some(v => Math.abs(v) >= 0.01) && !n.pos.some(v => Math.abs(v) >= 0.01)) a.nudges.splice(a.nudges.indexOf(n), 1);
    return before;
  }
  function renderNudges() {
    const el = $('lp-nudges'), a = V.P.limbAdj[V.P.selected]; el.innerHTML = '';
    if (!a || !a.nudges || !a.nudges.length) return;
    el.append('Corrections:');
    for (const n of a.nudges) { const b = document.createElement('button'); b.textContent = Math.round(V.unwarp(V.P.selected, n.t)) + ' ms' + (n.mode === 'key' ? ' (key)' : '');
      b.title = `yaw ${n.rot[2]}°, tilt ${n.rot[0]}°, roll ${n.rot[1]}°` + (n.pos && n.pos.some(v => v) ? `, offset ${n.pos[0]}/${n.pos[1]}/${n.pos[2]} cm left/up/forward` : '') + ', ' + (n.mode === 'key' ? `on the key, blending to the keys at ${n.lo} and ${n.hi} ms` : `fading out over ±${n.w} ms`);
      if ((n.mode === 'key') === keyMode() && Math.abs(n.t - momentMs()) <= NUDGE_SNAP / 2 + 0.5) b.className = 'on';
      b.onclick = () => { $('lp-mode').value = n.mode === 'key' ? 'key' : 'smooth'; Timeline.seek(V.unwarp(V.P.selected, n.t) / 1000); showMoment(); }; el.append(b); }
  }
  function applyPanel() {
    const c = V.P.selected; if (!c) return;
    const a = readPanel(), mir = mirrorOf(c), both = mir && V.limbs.includes(mir) && $('lp-both').checked;
    if (isNeutral(a)) delete V.P.limbAdj[c]; else V.P.limbAdj[c] = a;
    if (both) { if (isNeutral(a)) delete V.P.limbAdj[mir]; else V.P.limbAdj[mir] = mirrored(a, c, mir); }
    $('lp-undo').hidden = true; edited('adjust');
  }
  const describe = (a) => {
    const bits = [];
    const wtxt = (w, c, kind) => (w ? ', weighted ' + Math.round(Math.abs(w) * 100) + '% toward ' + V.endNames(c, kind)[w > 0 ? 1 : 0] : '');
    if (a.fax) bits.push(`turns yaw x${a.fax[2].toFixed(2)}, tilt x${a.fax[0].toFixed(2)}, roll x${a.fax[1].toFixed(2)}` + (a.about === 'rest' ? ' (standing)' : '') + wtxt(a.wr, a._c, 'rot'));
    else if (Math.abs(a.f - 1) > 1e-6) bits.push('turns x' + a.f.toFixed(2) + (a.about === 'rest' ? ' (standing)' : '') + wtxt(a.wr, a._c, 'rot'));
    if (a.rot.some(v => v)) bits.push(`yaw ${a.rot[2]}°, tilt ${a.rot[0]}°, roll ${a.rot[1]}°`);
    if (a.tfax) bits.push(`moves left x${a.tfax[0].toFixed(2)}, up x${a.tfax[1].toFixed(2)}, fwd x${a.tfax[2].toFixed(2)}` + (a.tabout === 'rest' ? ' (standing)' : '') + wtxt(a.wp, a._c, 'pos'));
    else if (Math.abs(a.tf - 1) > 1e-6) bits.push('moves x' + a.tf.toFixed(2) + (a.tabout === 'rest' ? ' (standing)' : '') + wtxt(a.wp, a._c, 'pos'));
    if (a.pos.some(v => v)) bits.push(`offset ${a.pos[0]}/${a.pos[1]}/${a.pos[2]} cm left/up/fwd`);
    if (a.retimes && a.retimes.length) bits.push(a.retimes.map(r => 'key ' + r.orig + ' ms moved to ' + r.to + ' ms').join(', '));
    if (a.nudges && a.nudges.length) bits.push(a.nudges.length + ' correction' + (a.nudges.length > 1 ? 's' : '') + ' at ' + a.nudges.map(n => Math.round(n.t) + ' ms').join(', '));
    return bits.join(', ');
  };
  function renderLimbList() {
    const el = $('lp-list'); el.innerHTML = '';
    const items = Object.entries(V.P.limbAdj); if (!items.length) return;
    el.append('Adjusted:');
    for (const [c, a] of items) { const b = document.createElement('button'); b.textContent = c; b.title = describe({ ...a, _c: c }); if (c === V.P.selected) b.className = 'on'; b.onclick = () => selectLimb(c); el.append(b); }
  }
  window.addEventListener('limbo-pick', e => { if (Tools.selected === 'adj') selectLimb(e.detail === V.P.selected ? null : e.detail); });   // only with its tool selected; clicking the selected joint again deselects it
  let panelTab = 'global';
  function setTab(tab) {
    panelTab = tab; const lp = $('limb-panel');
    $('lp-tab-global').setAttribute('aria-selected', String(tab === 'global')); $('lp-tab-key').setAttribute('aria-selected', String(tab === 'key'));
    lp.querySelectorAll('.lp-global').forEach(g => { g.hidden = tab !== 'global'; }); $('lp-moment').hidden = tab !== 'key';
    lp.classList.toggle('tab-global', tab === 'global'); lp.classList.toggle('tab-key', tab === 'key');
    Timeline.drawTicks(); if (tab === 'key') showMoment();
    $('lp-reset').title = tab === 'global' ? "undo this limb's whole-clip changes (the keys keep their corrections)" : "remove this key's correction and put the key back at its own time";
  }
  $('lp-tab-global').addEventListener('click', () => setTab('global'));
  $('lp-level').addEventListener('click', () => { if (Playback.playing) $('play').click(); if (panelTab !== 'key') setTab('key'); levelFoot(); });
  $('lp-tab-key').addEventListener('click', () => setTab('key'));
  $('lp-f').addEventListener('input', e => { $('lp-fv').value = parseFloat(e.target.value).toFixed(2); applyPanel(); });
  $('lp-fv').addEventListener('change', e => { $('lp-f').value = Math.min(2, Math.max(0, num('lp-fv', 1))); applyPanel(); });
  for (const id of ['lp-about', 'lp-both', 'lp-tabout']) $(id).addEventListener('change', applyPanel);
  $('lp-both').addEventListener('change', e => { V.P.mirrorShown = e.target.checked && !$('lp-both-label').hidden; });
  for (const id of ['lp-wr', 'lp-wp']) { $(id).addEventListener('input', applyPanel); $(id).addEventListener('dblclick', e => { e.target.value = 0; applyPanel(); }); }
  for (const id of ['lp-rf', 'lp-rs', 'lp-rt', 'lp-tf', 'lp-px', 'lp-py', 'lp-pz']) { $(id).addEventListener('input', applyPanel); $(id).addEventListener('change', applyPanel); }
  for (const [id] of FIELDS) { $(id).addEventListener('input', () => editField(id)); $(id).addEventListener('change', () => editField(id)); }
  $('lp-nw').addEventListener('input', () => { if (nudgeHere(V.P.limbAdj[V.P.selected])) setNudge(); }); $('lp-nw').addEventListener('change', () => { if (nudgeHere(V.P.limbAdj[V.P.selected])) setNudge(); });
  $('lp-frame').addEventListener('change', () => { if (document.activeElement) document.activeElement.blur(); showMoment(); });
  $('lp-ndel').addEventListener('click', () => { setNudge(true); showMoment(); });
  const moveFromField = () => { const c = V.P.selected; if (!c) return; const k = nearestKey(c, Playback.t * 1000); if (!k) return;
    moveKey(c, k.t, parseFloat($('lp-kt').value)); Timeline.seek(V.unwarp(c, k.t) / 1000); showMoment(); };
  // per-axis scaling: unlinking starts each axis at the linked value; relinking goes back to the single value
  $('lp-flink').addEventListener('change', e => { const f = num('lp-fv', 1); if (!e.target.checked) { $('lp-ft').value = f; $('lp-fr').value = f; $('lp-fy').value = f; }
    $('lp-faxes').hidden = e.target.checked; $('lp-f').disabled = $('lp-fv').disabled = !e.target.checked; applyPanel(); });
  $('lp-tlink').addEventListener('change', e => { const f = num('lp-tf', 1); if (!e.target.checked) { $('lp-tx').value = f; $('lp-ty').value = f; $('lp-tz').value = f; }
    $('lp-taxes').hidden = e.target.checked; $('lp-tf').disabled = !e.target.checked; applyPanel(); });
  for (const id of ['lp-ft', 'lp-fr', 'lp-fy', 'lp-tx', 'lp-ty', 'lp-tz']) { $(id).addEventListener('input', applyPanel); $(id).addEventListener('change', applyPanel); }
  $('lp-kt').addEventListener('change', moveFromField); $('lp-kt').addEventListener('input', () => { const c = V.P.selected; if (!c) return; const k = nearestKey(c, Playback.t * 1000); if (k) moveKey(c, k.t, parseFloat($('lp-kt').value)); });
  $('lp-mode').addEventListener('change', () => { if (keyMode() && V.P.selected) { const k = nearestKey(V.P.selected, Playback.t * 1000); if (k) Timeline.seek(k.t / 1000); } showMoment(); });
  for (const [id, dir] of [['lp-kprev', -1], ['lp-knext', 1]]) $(id).addEventListener('click', () => {
    const c = V.P.selected; if (!c) return; const now = Playback.t * 1000;
    const ks = limbKeysMs(c).filter(x => x >= R.a * 1000 - 0.5 && x <= rangeEnd() * 1000 + 0.5);   // keys in the part that plays
    if (!ks.length) return;
    let tgt = dir > 0 ? ks.find(x => x > now + 0.5) : [...ks].reverse().find(x => x < now - 0.5);
    if (tgt == null) tgt = dir > 0 ? ks[0] : ks[ks.length - 1];   // past the last key: on round to the first, like the loop
    Timeline.seek(tgt / 1000); showMoment();
  });
  // PageUp / PageDown: previous / next key (the selected limb's, or any limb's), wrapping round inside the brackets
  window.addEventListener('limbo-stepkey', e => {
    if (!V.D) return; const dir = e.detail, c = V.P.selected, now = Playback.t * 1000;
    if (c && !$('limb-panel').hidden) { $(dir > 0 ? 'lp-knext' : 'lp-kprev').click(); return; }
    const ks = R.keys.map(x => Math.round(x * 1000)).filter(x => x >= R.a * 1000 - 0.5 && x <= rangeEnd() * 1000 + 0.5); if (!ks.length) return;
    let tgt = dir > 0 ? ks.find(x => x > now + 0.5) : [...ks].reverse().find(x => x < now - 0.5);
    if (tgt == null) tgt = dir > 0 ? ks[0] : ks[ks.length - 1];
    Timeline.seek(tgt / 1000);
  });
  // reset: only what the open tab shows (Whole clip: the clip-wide changes, the keys keep theirs; This key: this key's
  // correction and move); 'undo' brings back what was there
  $('lp-reset').addEventListener('click', () => {
    const c = V.P.selected; if (!c) return;
    const mir = mirrorOf(c), both = mir && V.limbs.includes(mir) && $('lp-both').checked;
    const before = {}; for (const x of both ? [c, mir] : [c]) before[x] = V.P.limbAdj[x] ? structuredClone(V.P.limbAdj[x]) : null;
    if (panelTab === 'global') {
      for (const x of Object.keys(before)) { const a = V.P.limbAdj[x]; if (!a) continue;
        const keep = { ...NEUTRAL, nudges: a.nudges || [], retimes: a.retimes || [] };
        if (isNeutral(keep)) delete V.P.limbAdj[x]; else V.P.limbAdj[x] = keep; }
      selectLimb(c); applyPanel();
    } else {
      const k = keyMode() ? nearestKey(c, Playback.t * 1000) : null, a = V.P.limbAdj[c];
      if (k && a && a.retimes) a.retimes = a.retimes.filter(r => r.orig !== k.t);   // the key goes back to its own time
      setNudge(true); showMoment();
    }
    S.undoReset = { c, before }; $('lp-undo').hidden = false;
  });
  $('lp-undo').addEventListener('click', () => {
    const u = S.undoReset; if (!u) return; S.undoReset = null;
    for (const [x, a] of Object.entries(u.before)) { if (a) V.P.limbAdj[x] = a; else delete V.P.limbAdj[x]; }
    selectLimb(u.c);
    edited('adjust'); showMoment();
  });
  $('lp-close').addEventListener('click', () => selectLimb(null));
  (() => {   // drag the panel by its header
    const lp = $('limb-panel'), h = $('lp-drag'); let d = null;
    h.addEventListener('pointerdown', e => { if (e.target.tagName === 'BUTTON') return; d = { x: e.clientX - lp.offsetLeft, y: e.clientY - lp.offsetTop }; h.setPointerCapture(e.pointerId); });
    h.addEventListener('pointermove', e => { if (!d) return; const st = $('stage').getBoundingClientRect(); lp.dataset.moved = '1';
      lp.style.left = Math.min(Math.max(0, e.clientX - d.x), st.width - lp.offsetWidth) + 'px'; lp.style.top = Math.min(Math.max(0, e.clientY - d.y), st.height - 60) + 'px'; });
    h.addEventListener('pointerup', () => { d = null; });
  })();
  // drag a word left/right to change its number (Shift: finer, Ctrl: coarser; double-click: back to the default)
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
  // the rotation scale's number box drives its slider
  $('lp-fv').addEventListener('input', () => { $('lp-f').value = Math.min(2, Math.max(0, num('lp-fv', 1))); applyPanel(); });

  onEdit((kind) => {
    if (['adjust', 'feet', 'restore'].includes(kind)) { renderLimbList(); V.drawJoints(); }
    if (kind === 'restore' && V.P.selected) selectLimb(V.P.limbAdj[V.P.selected] || V.limbs.includes(V.P.selected) ? V.P.selected : null);
    if (kind === 'feet' && V.P.selected) { const undo = !$('lp-undo').hidden; selectLimb(V.P.selected); $('lp-undo').hidden = !undo; }   // the new corrections; a pending undo stays
    if (['feet', 'original', 'restore'].includes(kind) && V.P.selected && panelTab === 'key') showMoment();
  });

  Object.assign(limbo.Limbs, { NEUTRAL, NUDGE_SNAP, applyPanel, describe, isNeutral, keyMode, levelKey, limbKeysMs, moveKey, nearestKey, renderLimbList, selectLimb, showMoment });
  Object.defineProperties(limbo.Limbs, {   // read only
    panelTab: { get: () => panelTab, enumerable: true },
  });
})();
