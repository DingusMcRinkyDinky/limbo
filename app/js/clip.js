/* limbo: the clip: showing a conversion, cutting and bridging. */
(function () {
  'use strict';
  const { $ } = limbo.Core;
  const { S, R } = limbo.State;
  const { V } = limbo.Viewer;
  const { Playback, Timeline, Seam, Limbs, Windows, Feet, Floor, Settings, Fitting, Motions, Library, Hist } = limbo;   // the other parts this one uses

  // the saved clip: only the part between the brackets, time starting at 0, exact keys at the cuts
  function cropLimbs(limbs, a, b) {
    const out = cropOnly(limbs, a, b), br = V.P.bridge;
    if (!br) return out;
    // the bridge: one more key per limb, the start pose, br.ms after the end
    const end = out.duration_ms + br.ms;
    const limbs2 = out.limbs.map(l => {
      if (!l.keys.length) return l;
      const first = (l.keys.length > 1 && l.keys[0][4] === 0 && l.keys[1][0] <= 1) ? l.keys[1] : l.keys[0];   // skip a neutral key
      return { ...l, keys: [...l.keys, [end, ...first.slice(1)]] };
    });
    return { limbs: limbs2, duration_ms: end };
  }
  function cropOnly(limbs, a, b) {
    const ams = Math.round(a * 1000), bms = Math.round(b * 1000), full = ams <= 0 && bms >= Math.round(V.duration * 1000);
    if (full) return { limbs, duration_ms: V.D.seq.duration_ms };
    const toKey = (tms, s) => { const ax = new THREE.Vector3(), q = s.q.clone().normalize(); let ang = 2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180 / Math.PI;
      const sn = Math.sqrt(Math.max(0, 1 - q.w * q.w)); if (sn < 1e-8) ax.set(0, 1, 0); else ax.set(q.x / sn, q.y / sn, q.z / sn).multiplyScalar(q.w < 0 ? -1 : 1);
      return [tms, ax.x, ax.y, ax.z, ang, s.p.x, s.p.y, s.p.z]; };
    const out = limbs.map(l => {
      if (!l.keys.length) return l;
      const inner = l.keys.filter(k => k[0] > ams && k[0] < bms).map(k => [k[0] - ams, ...k.slice(1)]);
      const ka = toKey(0, V.sample(l.keys, ams)), kb = toKey(bms - ams, V.sample(l.keys, bms));
      return { ...l, keys: [ka, ...inner, kb] };
    });
    return { limbs: out, duration_ms: bms - ams };
  }
  // steady horizontal travel in one direction (a travelling walk): net displacement large and the path mostly along it
  function travelsInOneDirection(D) {
    const l = D.seq.limbs.find(x => x.classic === 'pelvis'); if (!l || l.keys.length < 3) return null;
    const first = l.keys[0], last = l.keys[l.keys.length - 1];
    const dx = last[5] - first[5], dz = last[7] - first[7], net = Math.hypot(dx, dz);
    if (net < 0.25) return null;
    const ux = dx / net, uz = dz / net;
    let along = 0, across = 0, back = 0;
    for (let i = 1; i < l.keys.length; i++) {
      const sx = l.keys[i][5] - l.keys[i - 1][5], sz = l.keys[i][7] - l.keys[i - 1][7];
      const a = sx * ux + sz * uz; along += Math.abs(a); across += Math.abs(-sx * uz + sz * ux); if (a < 0) back += -a;
    }
    if (along < 1e-6 || across / along > 0.25 || back / along > 0.15) return null;
    return { net, dx, dz };
  }
  // applied bridges: kept as operations on the clip as delivered, so an avatar swap (a fresh delivery) keeps them
  function bakeOne(D, op) {
    const keyAt = (l, tms) => { const sm = V.sample(l.keys, tms), q = sm.q.clone().normalize(), sn = Math.sqrt(Math.max(0, 1 - q.w * q.w)), sg = q.w < 0 ? -1 : 1;
      return sn < 1e-9 ? [tms, 0, 1, 0, 0, sm.p.x, sm.p.y, sm.p.z] : [tms, sg * q.x / sn, sg * q.y / sn, sg * q.z / sn, 2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180 / Math.PI, sm.p.x, sm.p.y, sm.p.z]; };
    const ams = Math.round(op.a * 1000), bms = Math.round(op.b * 1000), end = (bms - ams) + op.ms;
    const limbs = D.seq.limbs.map(l => {
      if (!l.keys.length) return l;
      const inner = l.keys.filter(k => k[0] > ams && k[0] < bms).map(k => [k[0] - ams, ...k.slice(1)]);
      const ka = keyAt(l, ams); ka[0] = 0;
      const kb = keyAt(l, bms); kb[0] = bms - ams;
      return { ...l, keys: [ka, ...inner, kb, [end, ...ka.slice(1)]] };
    });
    return { ...D, seq: { ...D.seq, limbs, duration_ms: end }, source: V.cropSource(D.source, op.a, op.b, op.ms) };
  }
  function show(D, fromBake = false) {
    const sameSource = S.shownSource && S.source && S.shownSource === S.source.id;
    const keepOff = fromBake ? V.P.floorOff : 0;   // Set floor's offset survives a bridge (same avatar); another avatar measures afresh
    if (!fromBake) {
      if (!sameSource) S.ops = [];
      S.baseD = structuredClone(D);
      if (S.ops && S.ops.length) { V.load(D); for (const op of S.ops) { D = bakeOne(D, op); V.load(D); } }
    }
    V.load(D); V.restSoleOffsets(); Library.syncTextureLine();
    const hasLimbs = D.seq && D.seq.limbs.length > 0;
    $('transport').hidden = !hasLimbs; $('captions').hidden = !hasLimbs; $('floorbar').hidden = !hasLimbs; $('tools').hidden = !hasLimbs; Windows.syncTools(); Floor.lastShownMs = -1;
    const sameClip = S.shownSource && S.source && S.shownSource === S.source.id;   // only the avatar changed
    if (hasLimbs && !sameClip) { Playback.playing = true; $('play').textContent = 'Pause'; }
    $('empty').classList.add('hidden');
    $('fit-live').hidden = false;
    // the slider spans half to one and a half times the avatar's own height, so a cat or a giant starts at x1.00
    const bh = Fitting.baseHeight(), step = bh < 0.5 ? 0.01 : 0.05;
    Fitting.heightEl.min = (Math.floor(bh * 0.5 / step) * step).toFixed(2); Fitting.heightEl.max = (Math.ceil(bh * 1.5 / step) * step).toFixed(2); Fitting.heightEl.step = String(step);
    if (!fromBake) Fitting.heightEl.value = bh.toFixed(2);   // a bridge keeps the avatar, so its height setting too
    Fitting.heightEl.dispatchEvent(new Event('input'));
    if (sameClip || fromBake) {   // the same animation (another avatar, or a bridge applied or undone): the fit and Set floor stay as set
      $('bob').dispatchEvent(new Event('input')); $('lift').dispatchEvent(new Event('input')); V.P.floorOff = keepOff; Floor.syncFloor(); Floor.syncHere();
    } else {
      $('bob').value = '1'; $('bobv').textContent = 'x1.00'; $('lift').value = '0'; $('liftv').textContent = '+0.000 m';
      $('mode').value = 'joint'; $('snap-on').checked = false; $('mode').disabled = false; $('here-line').classList.remove('off'); Floor.wasAuto = false; $('auto-sentence').hidden = true; $('level-line').hidden = true; $('bounce-line').hidden = true; $('toes-line').hidden = true; $('g-floor').classList.remove('wide'); $('level-note').textContent = '';
      for (const id of ['level-toes', 'level-heels', 'bounce-on', 'level-on']) $(id).checked = false;
      Floor.syncFloor(); Floor.syncHere();
    }
    $('notes').textContent = (D.notes || []).join('\n');
    $('cap-sl').textContent = V.hasSource ? 'Second Life source' : '';
    $('overlay-label').hidden = !V.hasSource;   // only meaningful with a Second Life figure to overlay
    if (!V.hasSource) $('overlay').checked = false;
    const travel = travelsInOneDirection(D);
    const lockMode = $('lock-mode').value;   // auto: locked when the clip travels steadily one way; on / off: always / never
    if (lockMode !== 'auto') $('lock').checked = lockMode === 'on';
    else if (!(sameClip || fromBake)) $('lock').checked = !!travel;   // same animation (another avatar, an applied bridge): as it was
    V.P.lock = $('lock').checked;
    if (!(sameClip || fromBake)) S.travel = travel;
    Settings.syncLockNote();
    if (travel && lockMode === 'auto' && !(sameClip || fromBake)) { (D.notes = D.notes || []).push('Locked in place automatically: the pelvis travels ' + travel.net.toFixed(2) + ' m in one direction over the clip (a travelling animation). Set "Lock in place" to off in the settings (⚙) to see it travel.'); $('notes').textContent = D.notes.join('\n'); }
    $('cap-aw').textContent = D.avatar ? (($('avatar-select').selectedOptions[0] || {}).textContent || S.avatars[S.avatarId].name) : 'stick figure';
    $('save').disabled = false; $('step-fit').classList.add('done');
    // a new animation starts clean; another avatar for the same animation keeps the limb adjustments, the cut and the moment
    S.shownSource = S.source ? S.source.id : null;
    if (!sameClip) {
      setTimeout(() => V.setView('reset'), 0);
      V.P.limbAdj = {}; V.P.motions = []; Motions.motionEdit = null; Motions.renderMotions(); $('m-note').textContent = ''; $('fitwalk-note').textContent = ''; V.P.bridge = null; Seam.stopSeamModes(); Limbs.selectLimb(null); Windows.setOriginal(null);
      Playback.t = 0; Timeline.resetRange(); Hist.histReset();   // a new animation: a fresh history
    } else if (fromBake) {
      const sel = V.P.selected; V.P.bridge = null; Playback.t = 0; Timeline.resetRange(); Limbs.selectLimb(sel && V.limbs.includes(sel) ? sel : null);
      Motions.renderMotions(); Motions.motionJoints();
    } else {
      const keepA = R.a, keepB = R.b, sel = V.P.selected; Timeline.resetRange();
      R.a = Math.min(keepA, V.duration); R.b = keepB == null ? null : Math.min(keepB, V.duration); Timeline.updateRange(false);
      Limbs.selectLimb(sel && V.limbs.includes(sel) ? sel : null);
    }
    Limbs.renderLimbList(); Floor.resetWorst(); Floor.applyAuto(); if (sameClip || fromBake) Feet.scheduleLevel(); setTimeout(() => { Floor.sequenceVerdict(); Floor.computeHint(); }, 60);
  }

  Object.assign(limbo.Clip, { bakeOne, cropLimbs, show });
})();
