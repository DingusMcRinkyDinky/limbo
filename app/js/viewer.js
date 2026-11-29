/* limbo: the 3D viewer (three.js): avatar, skeleton, posing, corrections, Motion, measuring. */
(function () {
  'use strict';
  const { $ } = limbo.Core;
  const { Formula, Gizmos, Skeleton, Turns } = limbo;   // the other parts this one uses

  const V = (() => {
    const view = $('view');
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    view.appendChild(renderer.domElement);
    const scene = new THREE.Scene(); scene.background = new THREE.Color(0x232b38);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 100);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 0.9));
    const sun = new THREE.DirectionalLight(0xffffff, 0.7); sun.position.set(2, 4, 3); scene.add(sun);
    scene.add(new THREE.GridHelper(4, 16, 0x3a4658, 0x2c3645));
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshStandardMaterial({ color: 0x2a3341, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -0.001; scene.add(floor);

    const orbit = { theta: 0.45, phi: 1.2, r: 4.2, target: new THREE.Vector3(0, 0.95, 0) };
    function placeCamera() {
      const t = orbit.target;
      camera.position.set(t.x + orbit.r * Math.sin(orbit.phi) * Math.sin(orbit.theta), t.y + orbit.r * Math.cos(orbit.phi), t.z + orbit.r * Math.sin(orbit.phi) * Math.cos(orbit.theta));
      camera.lookAt(t); camera.near = Math.max(0.005, orbit.r * 0.01); camera.updateProjectionMatrix();
    }
    function pan(dx, dy) {
      const h = view.clientHeight || 1, k = 2 * orbit.r * Math.tan(camera.fov * Math.PI / 360) / h;
      const right = new THREE.Vector3(), up = new THREE.Vector3();
      camera.matrixWorld.extractBasis(right, up, new THREE.Vector3());
      orbit.target.addScaledVector(right, -dx * k).addScaledVector(up, dy * k); placeCamera();
    }
    function setView(p) {
      const presets = { front: { theta: 0, phi: 1.45 }, back: { theta: Math.PI, phi: 1.45 }, side: { theta: Math.PI / 2, phi: 1.45 }, top: { theta: 0, phi: 0.05 },
        feet: { theta: 0.6, phi: 1.5, r: 1.3, target: [0, 0.12, 0] }, reset: { theta: 0.45, phi: 1.2, r: 4.2, target: [0, 0.95, 0] } }[p];
      if (!presets) return;
      if (presets.target && typeof centerX === 'function') {
        presets.target[0] = p === 'feet' ? (awRoot ? awRoot.position.x : 0) : centerX();
        if (p === 'reset') { const [l, r] = figuresX(), wide = (r - l) + Math.max(0.8, skelPlacement()[1]);   // step back until the whole row fits
          presets.r = Math.max(4.2, wide / (2 * Math.tan(camera.fov * Math.PI / 360) * Math.max(0.5, camera.aspect)) * 1.25); }
      }
      orbit.theta = presets.theta + (P.turn ? Math.PI : 0); orbit.phi = presets.phi; if (presets.r) orbit.r = presets.r; if (presets.target) orbit.target.fromArray(presets.target); placeCamera();   // 'front' is the avatar's front, turned or not
    }
    let drag = null;
    renderer.domElement.addEventListener('contextmenu', e => e.preventDefault());
    const ORBIT_SPEED = 0.0045;   // radians per pixel of drag (was 0.008: too quick)
    let press = null;   // a click (not a drag) on the view toggles playback
    renderer.domElement.addEventListener('pointerdown', e => {
      if (e.button === 0 && startHandleDrag(e)) { drag = null; press = null; return; }   // a Motion handle, not the view
      drag = { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button === 2 || e.button === 1 };
      press = e.button === 0 && !e.shiftKey ? { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 } : null;
    });
    renderer.domElement.addEventListener('pointerup', e => {
      if (press && e.button === 0) {
        const far = Math.max(press.moved, Math.hypot(e.clientX - press.x, e.clientY - press.y));
        if (far <= 4 && performance.now() - press.t < 350) {
          const gz = pickGizmo(e.clientX, e.clientY);
          if (gz) { if (gz !== 'inside') setView({ fwd: 'front', left: 'side', up: 'top' }[gz]); press = null; return; }   // a click on the gizmo: look along that axis
          const hit = pickJoint(e.clientX, e.clientY);
          if (hit && (P.jointClick || P.pickCursor)) window.dispatchEvent(new CustomEvent('limbo-pick', { detail: hit }));   // the selected tool's (Adjust a limb, Locate frame, Motion)
          else if (!P.pickCursor) $('play').click();   // a pick button waiting: an empty click does nothing
        }
      }
      press = null;
    });
    window.addEventListener('pointermove', e => { if (press) press.moved = Math.max(press.moved, Math.hypot(e.clientX - press.x, e.clientY - press.y)); });
    window.addEventListener('pointerup', () => { drag = null; });
    window.addEventListener('pointermove', e => {
      if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
      if (drag.pan) pan(dx, dy); else { orbit.theta -= dx * ORBIT_SPEED; orbit.phi = Math.min(3.05, Math.max(0.05, orbit.phi - dy * ORBIT_SPEED)); placeCamera(); }
    });
    renderer.domElement.addEventListener('wheel', e => { orbit.r = Math.min(30, Math.max(0.1, orbit.r * (1 + e.deltaY * 0.001))); placeCamera(); e.preventDefault(); }, { passive: false });
    window.addEventListener('keydown', e => {
      if ((e.key === 'o' || e.key === 'O') && !e.ctrlKey && !e.metaKey && !e.altKey && !['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) {
        window.dispatchEvent(new CustomEvent('limbo-origkey')); e.preventDefault(); return;
      }
      if ((e.key === 'PageUp' || e.key === 'PageDown') && e.target.tagName === 'INPUT' && !e.altKey) {   // key to key, even while typing in a number box
        e.target.dispatchEvent(new Event('change', { bubbles: true }));
        window.dispatchEvent(new CustomEvent('limbo-stepkey', { detail: e.key === 'PageDown' ? 1 : -1 })); e.preventDefault(); return;
      }
      if (['INPUT', 'SELECT', 'BUTTON'].includes(e.target.tagName)) return;
      const step = 12;
      if (e.key === 'ArrowLeft') pan(step, 0); else if (e.key === 'ArrowRight') pan(-step, 0); else if (e.key === 'ArrowUp') pan(0, step); else if (e.key === 'ArrowDown') pan(0, -step);   // the view moves the way the arrow points
      else if (e.key === 'PageUp' || e.key === 'PageDown') window.dispatchEvent(new CustomEvent('limbo-stepkey', { detail: e.key === 'PageDown' ? 1 : -1 }));
      else if (e.key === ' ') $('play').click();
      else return;
      e.preventDefault();
    });
    document.querySelectorAll('#vrail [data-view]').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
    function resize() { const w = view.clientWidth, h = view.clientHeight; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }
    new ResizeObserver(resize).observe(view); resize(); placeCamera();   // the window, or the side panel shown or hidden

    // math: SL axes (x fwd, y left, z up) -> three/AW axes (x left, y up, z fwd)
    const slVec = (v) => new THREE.Vector3(v[1], v[2], v[0]);   // SL -> file frame (figures face +Z)
    const slQuat = (q) => new THREE.Quaternion(q[2], q[3], q[1], q[0]);
    function sampleRot(keys, t) {
      if (!keys.length) return new THREE.Quaternion();
      let i = 0; while (i < keys.length && keys[i][0] <= t) i++;
      if (i === 0) return slQuat(keys[0].slice(1)); if (i >= keys.length) return slQuat(keys[keys.length - 1].slice(1));
      const a = keys[i - 1], b = keys[i], u = (t - a[0]) / (b[0] - a[0] || 1); return slQuat(a.slice(1)).slerp(slQuat(b.slice(1)), u);
    }
    function samplePos(keys, t) {
      if (!keys.length) return new THREE.Vector3();
      let i = 0; while (i < keys.length && keys[i][0] <= t) i++;
      if (i === 0) return slVec(keys[0].slice(1)); if (i >= keys.length) return slVec(keys[keys.length - 1].slice(1));
      const a = keys[i - 1], b = keys[i], u = (t - a[0]) / (b[0] - a[0] || 1); return slVec(a.slice(1)).lerp(slVec(b.slice(1)), u);
    }
    const neutralTrim = new WeakMap();
    function playKeys(keys) {   // a neutral key at 0 ms (5.1 convention) is not part of the motion: skip it when playing
      if (keys.length > 2 && keys[0][0] === 0 && Math.abs(keys[0][4]) < 1e-6 && keys[1][0] <= 1) {
        let k = neutralTrim.get(keys); if (!k) { k = keys.slice(1); neutralTrim.set(keys, k); } return k;
      }
      return keys;
    }
    function sampleSeq(keys, tms) {
      keys = playKeys(keys);
      // keys are in the avatar file's frame (text format); binary files were mirrored when read
      const q = (k) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(k[1], k[2], k[3]).normalize(), k[4] * Math.PI / 180);
      const p = (k) => new THREE.Vector3(k[5], k[6], k[7]);
      let i = 0; while (i < keys.length && keys[i][0] <= tms) i++;
      if (i === 0) return { q: q(keys[0]), p: p(keys[0]) }; if (i >= keys.length) { const k = keys[keys.length - 1]; return { q: q(k), p: p(k) }; }
      const a = keys[i - 1], b = keys[i], u = (tms - a[0]) / (b[0] - a[0] || 1); return { q: q(a).slerp(q(b), u), p: p(a).lerp(p(b), u) };
    }
    const rowMajorToMatrix4 = (m) => new THREE.Matrix4().set(m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14], m[3], m[7], m[11], m[15]);

    // figures
    let D = null, srcRoot = null, awRoot = null, slNodes = {}, awNodes = {}, seqByClassic = {}, meanQ = {}, meanP = {}, axisR = {}, axisP = {}, pelvisMeanY = 0, srcPelvisMeanZ = 0, hasAvatar = false, duration = 1, texMats = [];
    // the avatar's own images: fetched by name through textureUrl (set by the page), loaded once per name
    let texObjs = {};
    function loadTex(name) {
      if (!(name in texObjs)) texObjs[name] = (async () => {
        const url = V.textureUrl ? await V.textureUrl(name) : null; if (!url) return null;
        return await new Promise(res => new THREE.TextureLoader().load(url, tx => { tx.flipY = false; tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.needsUpdate = true; res(tx); }, undefined, () => res(null)));
      })();
      return texObjs[name];
    }
    function applyTextures() {
      const want = $('texture').value === 'image';
      for (const t of texMats) {
        if (!want) { if (t.mat.map) { t.mat.map = null; t.mat.transparent = false; t.mat.alphaTest = 0; t.mat.needsUpdate = true; } continue; }
        if (t.mat.map) continue;
        loadTex(t.name).then(tx => {
          if (!tx || $('texture').value !== 'image' || !texMats.includes(t)) return;
          t.mat.map = tx; if (/\.png$/i.test(t.name)) { t.mat.transparent = true; t.mat.alphaTest = 0.02; }   // PNG images may cut out (hair, lashes)
          t.mat.needsUpdate = true;
        });
      }
    }
    const jointGeom = new THREE.SphereGeometry(0.018, 10, 8);
    function sceneUpdateWorld() { scene.updateMatrixWorld(true); }
    // checker: a pattern from each vertex's own (bind) position, so it sticks to the part and slides when it turns
    const checkerU = { uChecker: { value: 0 }, uCheckK: { value: 100 } };
    function withChecker(mat) {
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uChecker = checkerU.uChecker; sh.uniforms.uCheckK = checkerU.uCheckK;
        sh.vertexShader = 'varying vec3 vObjPos;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vObjPos = position;');
        sh.fragmentShader = 'uniform float uChecker; uniform float uCheckK; varying vec3 vObjPos;\n' + sh.fragmentShader.replace('#include <color_fragment>',
          '#include <color_fragment>\n if (uChecker > 0.5) { vec3 c = floor(vObjPos * uCheckK); float f = mod(c.x + c.y + c.z, 2.0); diffuseColor.rgb = mix(diffuseColor.rgb * 0.35, mix(diffuseColor.rgb, vec3(1.0), 0.35), f); }');
      };
      return mat;
    }
    // per-limb motion scaling: the rotation relative to a reference pose (the clip's average, or standing) times f
    function seqMeans() {
      meanQ = {}; meanP = {}; axisR = {}; axisP = {};
      for (const l of D.seq.limbs) {
        if (!l.keys.length) continue;
        const mp = new THREE.Vector3(); for (const k of l.keys) mp.add(new THREE.Vector3(k[5], k[6], k[7])); meanP[l.classic] = mp.multiplyScalar(1 / l.keys.length);
        const acc = new THREE.Vector4(), q0 = qOfKey(l.keys[0]);
        for (const k of l.keys) { const q = qOfKey(k); const sg = (q.dot(q0) < 0) ? -1 : 1; acc.x += sg * q.x; acc.y += sg * q.y; acc.z += sg * q.z; acc.w += sg * q.w; }
        meanQ[l.classic] = new THREE.Quaternion(acc.x, acc.y, acc.z, acc.w).normalize();
        axisR[l.classic] = principal(l.keys.map(k => rotVec(meanQ[l.classic].clone().invert().multiply(qOfKey(k)))));
        axisP[l.classic] = principal(l.keys.map(k => new THREE.Vector3(k[5], k[6], k[7]).sub(meanP[l.classic])));
      }
    }
    function rotVec(q) {   // rotation as a vector: axis times angle (radians)
      if (q.w < 0) { q = new THREE.Quaternion(-q.x, -q.y, -q.z, -q.w); }
      const sn = Math.sqrt(Math.max(0, 1 - q.w * q.w)), ang = 2 * Math.acos(Math.min(1, q.w));
      return sn < 1e-9 ? new THREE.Vector3() : new THREE.Vector3(q.x / sn, q.y / sn, q.z / sn).multiplyScalar(ang);
    }
    function principal(vs) {   // direction of the largest spread (power iteration), its biggest component made positive
      if (!vs.length) return null;
      const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], a = ['x', 'y', 'z'];
      for (const v of vs) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += v[a[i]] * v[a[j]];
      let u = new THREE.Vector3(1, 0.7, 0.4).normalize();
      for (let it = 0; it < 40; it++) { const n = new THREE.Vector3(C[0][0] * u.x + C[0][1] * u.y + C[0][2] * u.z, C[1][0] * u.x + C[1][1] * u.y + C[1][2] * u.z, C[2][0] * u.x + C[2][1] * u.y + C[2][2] * u.z); if (n.length() < 1e-12) return null; u = n.normalize(); }
      const big = [u.x, u.y, u.z].reduce((b, v, i, arr) => (Math.abs(v) > Math.abs(arr[b]) ? i : b), 0);
      if ([u.x, u.y, u.z][big] < 0) u.negate();
      return u;
    }
    // factor for a deviation: the scale f, weighted toward one end of the main swing (w -1..1, 0 = even)
    const smooth = (x) => x * x * (3 - 2 * x);
    function weighted(f, w, dev, axis) {
      if (!w || !axis) return f;
      const len = dev.length(); if (len < 1e-9) return f;
      const s = dev.dot(axis) / len, h = smooth(Math.min(1, Math.max(0, (s + 1) / 2)));
      const fp = 1 + (f - 1) * Math.min(1, Math.max(0, 1 + w)), fn = 1 + (f - 1) * Math.min(1, Math.max(0, 1 - w));
      return fn + (fp - fn) * h;
    }
    // names for the two ends of a limb's main swing (rotation) or movement (position)
    function endNames(classic, kind) {
      const u = kind === 'rot' ? axisR[classic] : axisP[classic]; if (!u) return ['', ''];
      const big = [u.x, u.y, u.z].reduce((b, v, i, arr) => (Math.abs(v) > Math.abs(arr[b]) ? i : b), 0);
      const names = kind === 'rot' ? [['forward', 'back'], ['right', 'left'], ['right', 'left']] : [['right', 'left'], ['down', 'up'], ['back', 'forward']];
      return names[big];   // [negative end, positive end]
    }
    function qOfKey(k) { return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(k[1], k[2], k[3]).normalize(), k[4] * Math.PI / 180); }
    // per-limb adjustments: rotation scaled around a reference pose, then a fixed tilt; position likewise
    const offsetQ = (r) => new THREE.Quaternion().setFromEuler(new THREE.Euler(-r[0] * Math.PI / 180, r[2] * Math.PI / 180, r[1] * Math.PI / 180, 'ZXY'));
    const fade = (d, w) => (d >= w ? 0 : 0.5 * (1 + Math.cos(Math.PI * d / w)));   // 1 at the moment, 0 at ±w
    // ---- Motion: added motions, each a shape over a stretch of time ----
    // a motion: { on, joint, kind: 'rot' | 'pos', amt: [tilt, roll, yaw] degrees or [left, up, fwd] cm (the full amount),
    // expr (the share of the amount at each moment: 1 = all of it), a, b (seconds), after: 'back' | 'stay', twin: null or
    // { joint, mirror } (the same motion on a second joint, left and right reversed when mirrored) }. u runs 0..1 from a
    // to b, t is the time in seconds. Before a a motion adds nothing; after b nothing ('back') or its share at b ('stay').
    // A rotation turns in the joint's own frame (Turns: yaw, then tilt, then roll); an offset moves along the parent's
    // left, up and forward as Motion has turned the joint when the offset starts, so a turn before it steers it.
    const compileExpr = (src) => Formula.compile(src, { known: (j) => !!seqByClassic[j], moving: () => Object.keys(seqByClassic).filter(moves) });
    const { VALUE_NAMES } = Formula;
    // a joint's value at a moment, as the sequence has it with the limb adjustments (Motion not included: no feedback)
    function jointValue(joint, comp, ts) {
      const l = seqByClassic[joint]; if (!l || !l.keys.length) return 0;
      const tw = warp(joint, ts * 1000), smp = sampleSeq(l.keys, tw);
      if (comp === 'tilt' || comp === 'roll' || comp === 'yaw') { const r = poseEuler(scaleRotLimb(joint, smp.q, false, tw)); return r[{ tilt: 0, roll: 1, yaw: 2 }[comp]]; }
      const pp = adjPosLimb(joint, smp.p, false, tw); return { left: pp.x, up: pp.y, fwd: pp.z }[comp] * 100;
    }
    const fnCache = new Map();
    function fnOf(expr) { if (!fnCache.has(expr)) { let f = null; try { f = compileExpr(expr); } catch (e) { f = null; } fnCache.set(expr, f); } return fnCache.get(expr); }
    // the motions in play, twins as motions of their own: P.preview ({ motion or null, replaces: id or null }) is
    // Motion's form, previewed: shown, never saved (motion null: the one it edits left out, for the handles' base pose)
    function motionList(forSave) {
      const list = P.preview && !forSave ? P.motions.filter(m => m.id !== P.preview.replaces).concat(P.preview.motion ? [P.preview.motion] : []) : P.motions;
      return list.flatMap(m => (m.twin && m.twin.joint && m.twin.joint !== m.joint
        ? [m, { ...m, joint: m.twin.joint, amt: m.twin.mirror ? Turns.mirror(m.kind, m.amt) : m.amt, twin: null }] : [m]));
    }
    function motionsFor(classic, kind, forSave) { return motionList(forSave).filter(m => m.on && m.joint === classic && m.kind === kind && fnOf(m.expr)); }
    function motionShare(m, ts) {   // how much of the amount applies at ts (seconds)
      if (ts < m.a) return 0;
      if (ts > m.b && m.after !== 'stay') return 0;
      const u = Math.min(1, (Math.min(ts, m.b) - m.a) / Math.max(1e-6, m.b - m.a)), tt = Math.min(ts, m.b);
      const v = fnOf(m.expr)(u, tt, (j, comp) => jointValue(j || m.joint, comp, tt)); return isFinite(v) ? v : 0;
    }
    const scaled = (m, ts) => { const s = motionShare(m, ts); return [m.amt[0] * s, m.amt[1] * s, m.amt[2] * s]; };
    function motionRot(classic, ts, forSave) {   // the turn Motion adds, in the joint's own frame (multiplied after its pose)
      let out = null;
      for (const m of motionsFor(classic, 'rot', forSave)) { const r = scaled(m, ts); if (!(r[0] || r[1] || r[2])) continue; const q = Turns.toQ(r); out = out ? out.multiply(q) : q; }
      return out;
    }
    function motionTurnAt(classic, ts, forSave) {   // Motion's turn of the joint at ts, as its parent sees it (steers offsets)
      const M = motionRot(classic, ts, forSave), l = seqByClassic[classic]; if (!M) return null;
      const tw = warp(classic, ts * 1000), q = l && l.keys.length ? scaleRotLimb(classic, sampleSeq(l.keys, tw).q, forSave, tw) : new THREE.Quaternion();
      return q.clone().multiply(M).multiply(q.clone().invert());
    }
    function motionPos(classic, ts, forSave) {
      let v = null;
      for (const m of motionsFor(classic, 'pos', forSave)) {
        const c = scaled(m, ts); if (!(c[0] || c[1] || c[2])) continue;
        const d = new THREE.Vector3(c[0], c[1], c[2]).multiplyScalar(1 / 100), turn = motionTurnAt(classic, m.a, forSave); if (turn) d.applyQuaternion(turn);
        v = v ? v.add(d) : d;
      }
      return v;
    }
    const motionsOn = (forSave) => motionList(forSave).length && !(P.hideMotions && !forSave);
    function scaleRot(classic, q, forSave = false, tms = null) {
      const mq = tms != null && motionsOn(forSave) ? motionRot(classic, tms / 1000, forSave) : null;
      const out0 = scaleRotLimb(classic, q, forSave, tms);
      return mq ? out0.clone().multiply(mq) : out0;
    }
    function scaleRotLimb(classic, q, forSave, tms) {
      const a = P.limbAdj[classic]; if (!a || (P.showOriginal && !forSave)) return q;
      let out = q;
      if (Math.abs(a.f - 1) > 1e-6 || (a.fax && a.fax.some(v => Math.abs(v - 1) > 1e-6))) {
        const ref = a.about === 'rest' ? new THREE.Quaternion() : (meanQ[classic] || new THREE.Quaternion());
        const d = ref.clone().invert().multiply(q); if (d.w < 0) { d.x = -d.x; d.y = -d.y; d.z = -d.z; d.w = -d.w; }
        const ang = 2 * Math.acos(Math.min(1, d.w)), sn = Math.sqrt(Math.max(0, 1 - d.w * d.w));
        if (a.fax) {   // per axis: the deviation as a rotation vector, each component scaled (x tilt, y yaw, z roll)
          const rv = rotVec(d), w = a.wr || 0, ax = axisR[classic];
          const sc = new THREE.Vector3(rv.x * weighted(a.fax[0], w, rv, ax), rv.y * weighted(a.fax[2], w, rv, ax), rv.z * weighted(a.fax[1], w, rv, ax));
          const ln = sc.length(); out = ln < 1e-9 ? ref.clone() : ref.clone().multiply(new THREE.Quaternion().setFromAxisAngle(sc.clone().multiplyScalar(1 / ln), ln));
        } else {
          const fw = weighted(a.f, a.wr || 0, rotVec(d), axisR[classic]);
          if (sn > 1e-9) out = ref.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(d.x / sn, d.y / sn, d.z / sn), ang * fw));
        }
      }
      if (a.rot && (a.rot[0] || a.rot[1] || a.rot[2])) out = offsetQ(a.rot).multiply(out);
      if (a.nudges && tms != null) for (const n of a.nudges) {   // corrections: smooth ones fade out over ±w, key ones blend to the neighbouring keys
        if (!n.rot || !(n.rot[0] || n.rot[1] || n.rot[2]) || (n.auto && P.hideAuto && !forSave)) continue;
        const wgt = nudgeWeight(n, tms); if (wgt <= 0) continue;
        out = new THREE.Quaternion().slerp(offsetQ(n.rot), wgt).multiply(out);
      }
      return out;
    }
    function nudgeWeight(n, tms) {   // smooth: fades out over ±w; key: blends linearly to the neighbouring keys
      return n.mode === 'key' ? (tms === n.t ? 1 : (tms < n.t ? (tms <= n.lo ? 0 : (tms - n.lo) / (n.t - n.lo)) : (tms >= n.hi ? 0 : (n.hi - tms) / (n.hi - n.t))))
                              : fade(Math.abs(tms - n.t), n.w);
    }
    function adjPos(classic, p, forSave = false, tms = null) {   // p: the key's translation in metres, avatar file axes (+x left, +y up, +z forward)
      const out = adjPosLimb(classic, p, forSave, tms), mv = tms != null && motionsOn(forSave) ? motionPos(classic, tms / 1000, forSave) : null;
      return mv ? out.clone().add(mv) : out;
    }
    function adjPosLimb(classic, p, forSave, tms) {
      const a = P.limbAdj[classic]; if (!a || (P.showOriginal && !forSave)) return p;
      const ref = a.tabout === 'rest' ? new THREE.Vector3() : (meanP[classic] || new THREE.Vector3());
      const dev = p.clone().sub(ref), tf = a.tf == null ? 1 : a.tf;
      let out;
      if (a.tfax) { const w = a.wp || 0, ax = axisP[classic], d0 = dev.clone();
        out = new THREE.Vector3(dev.x * weighted(a.tfax[0], w, d0, ax), dev.y * weighted(a.tfax[1], w, d0, ax), dev.z * weighted(a.tfax[2], w, d0, ax)).add(ref); }
      else out = dev.multiplyScalar(weighted(tf, a.wp || 0, dev.clone(), axisP[classic])).add(ref);
      if (a.pos) out.add(new THREE.Vector3(a.pos[0] / 100, a.pos[1] / 100, a.pos[2] / 100));
      if (a.nudges && tms != null) for (const n of a.nudges) {
        if (!n.pos || !(n.pos[0] || n.pos[1] || n.pos[2]) || (n.auto && P.hideAuto && !forSave)) continue;
        const wgt = nudgeWeight(n, tms); if (wgt > 0) out.add(new THREE.Vector3(n.pos[0], n.pos[1], n.pos[2]).multiplyScalar(wgt / 100));
      }
      return out;
    }
    const slMat = new THREE.MeshStandardMaterial({ color: 0x3fb8af, emissive: 0x0f3b38 }), slLine = new THREE.LineBasicMaterial({ color: 0x3fb8af });
    const awMat = new THREE.MeshStandardMaterial({ color: 0xf2b134, emissive: 0x4a3410 }), awLine = new THREE.LineBasicMaterial({ color: 0xf2b134 });
    const P = { motions: [], preview: null, handlesOf: null, jointClick: true, pickCursor: null, focusOf: null, hideMotions: false, bob: 1, lift: 0, floorOff: 0, hideFloor: false, hideBridge: false, srcBob: 1, heightScale: 1, plantCurve: null, PLANT_N: 70, turn: false, lock: false, limbAdj: {}, selected: null, jointsOnly: false, bridge: null };
    let hoverJoint = null;   // while a pick button waits: the joint under the pointer, lit
    const skel = Skeleton.make(scene, { camera, canvas: renderer.domElement, pxWorld: (p) => pxWorld(p), P, moves: (c) => moves(c), hovered: () => hoverJoint });   // the joint dots and bones (skeleton.js)
    function dispose(root) { if (!root) return; root.traverse(o => { if (o.geometry && o.geometry !== jointGeom) o.geometry.dispose(); }); scene.remove(root); }

    function load(data) {
      texMats = []; restAv = null; boneCache = {};
      D = data; dispose(srcRoot); dispose(awRoot); slNodes = {}; awNodes = {}; P.plantCurve = null;
      skel.clear();
      duration = Math.max(D.source.duration || 0, D.seq.duration_ms / 1000, 0.001);
      srcRoot = new THREE.Group(); scene.add(srcRoot);
      for (const b of D.skeleton) {
        const g = new THREE.Group(); g.userData.rest = slVec(b.pos); g.position.copy(g.userData.rest);
        (b.parent && slNodes[b.parent] ? slNodes[b.parent] : srcRoot).add(g); slNodes[b.name] = g; g.add(new THREE.Mesh(jointGeom, slMat));
      }
      for (const b of D.skeleton) {
        const g = slNodes[b.name], kids = D.skeleton.filter(c => c.parent === b.name);
        for (const tgt of (kids.length ? kids.map(c => slVec(c.pos)) : [slVec(b.end)])) g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), tgt]), slLine));
      }
      srcRoot.add(Object.assign(new THREE.AxesHelper(0.3), { userData: { isAxes: true } }));
      srcRoot.visible = !!(D.source && D.source.duration > 0);
      const tr = D.source.tracks['mPelvis']; srcPelvisMeanZ = (tr && tr.pos.length) ? tr.pos.reduce((a, k) => a + k[3], 0) / tr.pos.length : 0;

      awRoot = new THREE.Group(); scene.add(awRoot);
      hasAvatar = !!D.avatar;
      if (D.avatar) {
        const sg = new THREE.Group(); sg.scale.setScalar(10); awRoot.add(sg); awRoot.userData.scaleGroup = sg;
        const byId = {};
        for (const c of D.avatar.clumps) {
          const g = new THREE.Group(); g.matrixAutoUpdate = false; const rest = rowMajorToMatrix4(c.matrix);
          g.userData.rest = rest; g.matrix.copy(rest); g.userData.restPos = new THREE.Vector3().setFromMatrixPosition(rest); byId[c.id] = g;
          { const pq = new THREE.Vector3(), rq = new THREE.Quaternion(), rs = new THREE.Vector3(); rest.decompose(pq, rq, rs); g.userData.restQ = rq; g.userData.restS = rs; }   // a part may carry a scale (COBDump3: "Scale .1")
          (c.parent == null ? sg : byId[c.parent]).add(g);
          // sequence rotations are deltas in the avatar's object space: re-expressed in the parent's standing frame
          // (identity for most avatars; some exports hang the skeleton under a turned node, e.g. sile_femaletourist)
          const par = c.parent == null ? null : byId[c.parent];
          g.userData.frameQ = par ? par.userData.worldRestQ.clone() : new THREE.Quaternion();
          g.userData.worldRestQ = g.userData.frameQ.clone().multiply(g.userData.restQ);
          g.userData.hasFrame = Math.abs(g.userData.frameQ.w) < 1 - 1e-9;
          if (c.indices.length) {
            const geom = new THREE.BufferGeometry(); geom.setAttribute('position', new THREE.Float32BufferAttribute(c.positions, 3)); geom.setIndex(c.indices); geom.computeVertexNormals();
            const col = c.colors.length ? new THREE.Color(c.colors[0], c.colors[1], c.colors[2]) : new THREE.Color(0.8, 0.8, 0.8);
            g.add(new THREE.Mesh(geom, withChecker(new THREE.MeshStandardMaterial({ color: col.getHex() === 0 ? 0x8a8f99 : col, side: THREE.DoubleSide, flatShading: true }))));
          }
          if (c.measure && c.measure.length) {   // skinned avatars: each vertex rigidly on its heaviest bone, for the floor tests
            const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(c.measure, 3));
            const pts = new THREE.Points(pg, new THREE.PointsMaterial({ size: 0.001 })); pts.visible = false; pts.userData.measure = true; g.add(pts);
          }
          if (c.classic && !awNodes[c.classic]) { awNodes[c.classic] = g; g.add(Object.assign(new THREE.AxesHelper(0.012), { userData: { isAxes: true, pivot: true } })); }
        }
        sg.updateMatrixWorld(true);
        for (const sk of (D.avatar.skins || [])) {   // skinned avatars: the mesh bends with the bones the sequence drives
          const geom = new THREE.BufferGeometry(); geom.setAttribute('position', new THREE.Float32BufferAttribute(sk.positions, 3)); geom.setIndex(sk.indices);
          const mat = withChecker(new THREE.MeshStandardMaterial({ color: new THREE.Color(sk.color[0], sk.color[1], sk.color[2]), side: THREE.DoubleSide, flatShading: false }));
          if (sk.texture && sk.uvs) { geom.setAttribute('uv', new THREE.Float32BufferAttribute(sk.uvs, 2)); texMats.push({ mat, name: sk.texture }); }
          let mesh;
          if (sk.rigid) {
            const holder = byId[sk.holder] || sg, inv = new THREE.Matrix4().copy(holder.matrixWorld).invert().multiply(sg.matrixWorld);
            if (sk.normals && sk.normals.length === sk.positions.length) geom.setAttribute('normal', new THREE.Float32BufferAttribute(sk.normals, 3));
            geom.applyMatrix4(inv); if (!geom.getAttribute('normal')) geom.computeVertexNormals(); mesh = new THREE.Mesh(geom, mat); holder.add(mesh);
          } else {
            geom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(sk.skinIndex, 4)); geom.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sk.skinWeight, 4));
            if (sk.normals && sk.normals.length === sk.positions.length) geom.setAttribute('normal', new THREE.Float32BufferAttribute(sk.normals, 3));   // the author's normals
            else geom.computeVertexNormals();
            mat.skinning = true;
            mesh = new THREE.SkinnedMesh(geom, mat); sg.add(mesh); mesh.updateMatrixWorld(true);
            mesh.bind(new THREE.Skeleton(sk.bones.map(i => byId[i])), mesh.matrixWorld);
          }
          mesh.userData.noMeasure = true; mesh.frustumCulled = false;
        }
        sg.updateMatrixWorld(true);
        awRoot.userData.floor = -lowestPoint(sg);
      } else {
        const limbOf = {}; for (const [limb, joints] of Object.entries(D.limbMap)) for (const j of joints) limbOf[j] = limb;
        const present = new Set(D.seq.limbs.map(l => l.classic)); const nodes = {};
        for (const b of D.skeleton) {
          const g = new THREE.Group(); g.userData.restPos = slVec(b.pos); g.position.copy(g.userData.restPos);
          (b.parent && nodes[b.parent] ? nodes[b.parent] : awRoot).add(g); nodes[b.name] = g; g.add(new THREE.Mesh(jointGeom, awMat));
          const kids = D.skeleton.filter(c => c.parent === b.name);
          for (const tgt of (kids.length ? kids.map(c => slVec(c.pos)) : [slVec(b.end)])) g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), tgt]), awLine));
          const limb = limbOf[b.name]; if (limb && present.has(limb) && !awNodes[limb]) awNodes[limb] = g;
        }
        awRoot.userData.floor = 0;
      }
      awRoot.add(Object.assign(new THREE.AxesHelper(0.3), { userData: { isAxes: true } }));
      checkerU.uCheckK.value = 40 / Math.max(0.005, ((D.avatar && D.avatar.height_m) || 1.76) / 10);
      // joint dots (clickable) and the lines between them; drawn on top of the surface
      sceneUpdateWorld();
      const hgt = (D.avatar && D.avatar.height_m) || 1.76;
      { const box = new THREE.Box3().setFromObject(awRoot), wdt = box.max.x - box.min.x, dep = box.max.z - box.min.z, hgt2 = box.max.y - box.min.y;
        P.skelAuto = { place: wdt > 0.7 * hgt2 ? 'behind' : 'beside',   // a wide T-pose: behind it
                       beside: Math.max(0.6, wdt + 0.35), behind: Math.max(0.6, dep + 0.6) };
        P.skelDistManual = null; }
      skel.build(awNodes, awRoot, hgt);
      seqMeans();
      // mark the two foot subtrees so the floor can be measured against the standing foot
      for (const [limb, side] of [['lfankle', 'L'], ['rtankle', 'R']]) { const g = awNodes[limb]; if (g) g.traverse(o => { o.userData.foot = side; }); }
      seqByClassic = {}; for (const l of D.seq.limbs) seqByClassic[l.classic] = l;
      const pl = seqByClassic['pelvis']; pelvisMeanY = (pl && pl.keys.length) ? pl.keys.reduce((a, k) => a + k[6], 0) / pl.keys.length : 0;
      P.bob = 1; P.lift = 0; P.floorOff = 0; P.srcBob = 1; P.heightScale = 1;
      layout();
    }
    function layout() {
      if (!D) return;
      const sep = ($('overlay').checked || !srcRoot.visible) ? 0 : 0.7;
      srcRoot.position.set(-sep, 0, 0); awRoot.position.set(sep, awRoot.userData.floor || 0, 0);
      awRoot.rotation.y = P.turn ? Math.PI : 0;
      const ax = false, bn = $('bones').checked;   // the big axis arrows are gone: the corner gizmo shows the directions
      srcRoot.traverse(o => { if (o.userData.isAxes) o.visible = ax; });
      awRoot.traverse(o => { if (o.userData.isAxes) o.visible = o.userData.pivot ? false : ax; });
      P.showJoints = bn; P.jointsOnly = bn && $('skelplace').value === 'only'; P.skelPlace = $('skelplace').value === 'only' ? 'on' : $('skelplace').value; syncSkelDist(); checkerU.uChecker.value = $('texture').value === 'checker' ? 1 : 0; applyTextures();
      awRoot.traverse(o => { if ((o.isMesh || o.isSkinnedMesh) && !o.userData.isJoint && o.geometry !== jointGeom) o.visible = !P.jointsOnly; });
      drawJoints();
    }
    function plantLift(ts) {
      if (!P.plantCurve) return 0;
      const n = P.PLANT_N, x = (ts / duration) * n, i = Math.floor(x), u = x - i;
      const a = P.plantCurve[Math.min(i, n)], b = P.plantCurve[Math.min(i + 1, n)]; return a + (b - a) * u;
    }
    // where Set floor puts the floor: its snapping curve, or its offset ('here'); hidden by its 'show original' (never when saving)
    function floorPart(ts, forSave = false) { if (P.hideFloor && !forSave) return 0; return P.plantCurve ? plantLift(ts) : P.floorOff; }
    function update(ts) {
      if (!D) return; shownTs = ts;
      for (const b of D.skeleton) {
        const g = slNodes[b.name], tr = D.source.tracks[b.name];
        if (!tr) { g.quaternion.identity(); g.position.copy(g.userData.rest); continue; }
        // the loop bridge: past the end bracket, move on from the end pose into the start pose, like the avatar
        const br = P.hideBridge ? null : P.bridge, inBr = br && ts > br.b, u = inBr ? Math.min(1, (ts - br.b) * 1000 / br.ms) : 0;
        const rotAt = (x) => sampleRot(tr.rot, x), posAt = (x) => samplePos(tr.pos, x);
        g.quaternion.copy(inBr ? rotAt(br.b).slerp(rotAt(br.a), u) : rotAt(ts)); g.position.copy(g.userData.rest);
        if (tr.pos && tr.pos.length) { const p = inBr ? posAt(br.b).lerp(posAt(br.a), u) : posAt(ts); if (b.name === 'mPelvis') p.y = srcPelvisMeanZ + (p.y - srcPelvisMeanZ) * P.srcBob; g.position.add(p.multiplyScalar(P.heightScale)); }
      }
      const tms = ts * 1000, unit = hasAvatar ? 0.1 : 1.0;
      for (const [classic, g] of Object.entries(awNodes)) {
        const l = seqByClassic[classic]; if (!l) continue;
        const s = poseAt(l, tms);
        if (classic === 'pelvis') { s.p.y = pelvisMeanY + (s.p.y - pelvisMeanY) * P.bob; if (P.lock) { s.p.x = 0; s.p.z = 0; } }
        s.p.multiplyScalar(unit * P.heightScale);
        if (classic === 'pelvis') s.p.y += (P.lift + floorPart(ts)) * unit;   // the floor from Set floor, plus the user's own lift
        if (hasAvatar) {
          let q = s.q, pp = s.p;
          if (g.userData.hasFrame) { const F = g.userData.frameQ, Fi = F.clone().invert(); q = Fi.clone().multiply(s.q).multiply(F); pp = s.p.clone().applyQuaternion(Fi); }
          g.matrix.compose(g.userData.restPos.clone().add(pp), q.clone().multiply(g.userData.restQ), g.userData.restS);
        }
        else { g.quaternion.copy(s.q); g.position.copy(g.userData.restPos).add(s.p); }
      }
    }
    // the skeleton: beside the avatar by default (or on it), each joint a dot with small axis arrows, the selected one with rings
    function skelPlacement() {   // [where, distance] from the choice, the automatic guess and the slider
      const choice = P.skelPlace || 'on', auto = P.skelAuto || { place: 'beside', beside: 0.8, behind: 0.8 };
      const place = P.jointsOnly ? 'on' : (choice === 'auto' ? auto.place : choice);
      return [place, P.skelDistManual != null ? P.skelDistManual : (place === 'on' ? 0 : auto[place])];
    }
    const skelOffsetVec = () => { const [pl, d] = skelPlacement(); return pl === 'beside' ? new THREE.Vector3(d, 0, 0) : (pl === 'behind' ? new THREE.Vector3(0, 0, -d) : new THREE.Vector3()); };
    const skelOffset = () => skelOffsetVec().x;
    function drawJoints() { if (awRoot) skel.draw(skelOffsetVec(), awRoot); }
    function syncSkelDist() {
      const [pl, d] = skelPlacement(), on = pl === 'on' || !P.showJoints;
      $('skeldist-label').hidden = on; if (on) return;
      if (document.activeElement !== $('skeldist')) $('skeldist').value = d;
      $('skeldistv').textContent = ' ' + d.toFixed(2) + ' m' + (P.skelDistManual == null ? ' (auto)' : '');
    }
    function figuresX() {   // left and right ends of what is shown side by side: Second Life source, avatar, skeleton
      if (!D) return [0, 0]; const ax = awRoot.position.x, left = srcRoot.visible && !$('overlay').checked ? srcRoot.position.x : ax;
      return [left, (P.showJoints || P.jointsOnly) ? ax + skelOffset() : ax];
    }
    function centerX() { const [l, r] = figuresX(); return (l + r) / 2; }
    // world size of one screen pixel at a point (perspective camera)
    const pxWorld = (p) => 2 * camera.position.distanceTo(p) * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, renderer.domElement.clientHeight);
    const sizeJointDots = () => skel.size();
    const pickGizmo = (x, y) => gizmo.pick(x, y, renderer.domElement, P.turn);
    const jointScreen = (c) => skel.screen(c), pickJoint = (x, y) => skel.pick(x, y);
    const _v = new THREE.Vector3();
    function lowestPoint(root) {   // lowest world y of the measured geometry under root, at its current pose
      let low = Infinity; root.updateMatrixWorld(true);
      root.traverse(o => {
        const a = o.geometry && o.geometry.attributes && o.geometry.attributes.position;
        if (!a || o.geometry === jointGeom || o.userData.isAxes || o.userData.noMeasure || !(o.isMesh || o.isLine || o.isPoints)) return;
        for (let i = 0; i < a.count; i++) { _v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld); if (_v.y < low) low = _v.y; }
      });
      return low;
    }
    function lowestOf(root) {
      let low = Infinity; root.updateMatrixWorld(true);
      root.traverse(o => {
        const a = o.geometry && o.geometry.attributes && o.geometry.attributes.position;
        if (!a || o.parent === root || o.geometry === jointGeom || o.userData.isAxes) return;
        if (!(o.isMesh || o.isLine)) return;
        for (let i = 0; i < a.count; i++) { _v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld); if (_v.y < low) low = _v.y; }
      });
      return low - root.position.y;
    }
    // lowest world y of the body without feet, of each foot, and the ankle pivots
    const _toe = new THREE.Vector3();
    function lowestGroups() {
      const low = { body: Infinity, L: Infinity, R: Infinity }, ankle = { L: Infinity, R: Infinity }, tilt = { L: Infinity, R: Infinity };
      awRoot.updateMatrixWorld(true);
      awRoot.traverse(o => {
        const side = o.userData.foot;
        if (side && (o === awNodes['lfankle'] || o === awNodes['rtankle'])) {
          ankle[side] = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).y;
          _toe.set(0, 0, 1).transformDirection(o.matrixWorld); tilt[side] = Math.abs(_toe.y);   // toes along +Z in the file frame; 0 = sole level
        }
        const a = o.geometry && o.geometry.attributes && o.geometry.attributes.position;
        if (!a || o.parent === awRoot || o.geometry === jointGeom || o.userData.isAxes || o.userData.noMeasure || !(o.isMesh || o.isLine || o.isPoints)) return;
        const key = side || 'body';
        for (let i = 0; i < a.count; i++) { _v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld); if (_v.y < low[key]) low[key] = _v.y; }
      });
      return { low, ankle, tilt };
    }
    P.plantPart = 'either'; P.plantMeasure = 'joint'; P.plantThreshold = 0.03;
    let soleOffset = { L: 0, R: 0 };   // ankle height above the foot's lowest vertex at rest
    function restSoleOffsets() {
      withP({ bob: 0, lift: 0, plantCurve: null, floorOff: 0 }, () => {
      // rest pose: identity rotations -> update with no limbs applied is not available; measure at t=0 of a cleared pose
      for (const g of Object.values(awNodes)) { if (hasAvatar) g.matrix.copy(g.userData.rest); else { g.quaternion.identity(); g.position.copy(g.userData.restPos); } }
      const { low, ankle } = lowestGroups();
      soleOffset = { L: isFinite(ankle.L) && isFinite(low.L) ? ankle.L - low.L : 0, R: isFinite(ankle.R) && isFinite(low.R) ? ankle.R - low.R : 0 };
      });
    }
    let last = { L: Infinity, R: Infinity, body: Infinity, tiltL: Infinity, tiltR: Infinity, soleL: Infinity, soleR: Infinity };
    // metres above the floor of the selected part, measured the selected way (NaN-safe: Infinity when absent)
    let downFoot = 'L';
    // metres above the floor of a part ('either' foot, 'left', 'right', 'all' = the whole avatar), measured by 'joint'
    // (the sole as it would be with the foot flat) or 'geometry' (Infinity when absent)
    function clearanceOf(part, measure, extreme = 'lowest') {
      const { low, ankle, tilt } = lowestGroups();
      last = { L: low.L, R: low.R, body: low.body, tiltL: tilt.L, tiltR: tilt.R, soleL: ankle.L - soleOffset.L, soleR: ankle.R - soleOffset.R };
      const footVal = (side) => measure === 'joint' ? last['sole' + side] : low[side];
      if (part === 'left') return footVal('L');
      if (part === 'right') return footVal('R');
      if (part === 'all') return Math.min(low.body, low.L, low.R);
      // either foot: the one that is down, i.e. whose joint is lower (a swinging toe may dip below the planted sole);
      // for "highest" the one that is up
      downFoot = (extreme === 'highest' ? last.soleL >= last.soleR : last.soleL <= last.soleR) ? 'L' : 'R';
      return footVal(downFoot);
    }
    // run fn with some settings changed for the while (the pose without the snap, say), and put them back after,
    // whatever happens: the one way for a part to measure with other settings than the ones in force
    function withP(over, fn) {
      const saved = {}; for (const k of Object.keys(over)) { saved[k] = P[k]; P[k] = over[k]; }
      try { return fn(); } finally { Object.assign(P, saved); }
    }
    const _jh = new THREE.Vector3();
    function jointHeight(c) {   // metres above the floor of a joint, at the current pose (NaN when the avatar has no such limb)
      const n = awNodes[c]; if (!n) return NaN; awRoot.updateMatrixWorld(true); return _jh.setFromMatrixPosition(n.matrixWorld).y;
    }
    const srcLowest = () => lowestOf(srcRoot);
    const gizmo = Gizmos.corner();   // the direction gizmo in the top-right corner (gizmos.js)
    // ---- Motion's handles (gizmos.js): rings for its three turns and an arrow to where the joint's bone points at the
    // full amount; for an offset, arrows along left, up and forward and one to where the joint moves. P.handlesOf()
    // (Motion's) gives { joint, kind, amt, a, replaces, drag(phase, info) } or null. They sit on the joint as it is
    // without the form's own motion, so a drag never moves what it is measured from. ----
    const v3 = () => new THREE.Vector3();
    let boneCache = {}, shownTs = 0;
    function frameOf(node) { return hasAvatar && node.userData.hasFrame ? node.userData.frameQ : null; }
    function boneOf(classic) {   // the joint's longest bone to a child: [child node, its direction in the joint's own frame]
      const node = awNodes[classic]; if (!node) return null;
      if (classic in boneCache) return boneCache[classic];
      awRoot.updateMatrixWorld(true); let best = null, bl = 0;
      for (const [c, pc] of Object.entries(skel.parentOf)) {
        if (pc !== classic) continue; const d = node.worldToLocal(awNodes[c].getWorldPosition(v3())), l = d.length();
        if (l > bl) { bl = l; best = [awNodes[c], d.normalize()]; }
      }
      return (boneCache[classic] = best);
    }
    function boneAxis(classic) {   // the bone in the sequence's terms (cached: it is fixed in the joint's own frame)
      const b = boneOf(classic); if (!b) return null; const node = awNodes[classic], a = b[1].clone();
      if (hasAvatar) { a.applyQuaternion(node.userData.restQ); const F = frameOf(node); if (F) a.applyQuaternion(F); }
      return a.normalize();
    }
    function attached(classic) {   // does turning the joint show: a joint below it, or a part of the avatar on it
      const node = awNodes[classic]; if (!node) return false;
      if (Object.values(skel.parentOf).includes(classic)) return true;
      let found = false;
      node.traverse(o => { if (!found && o !== node && (o.isMesh || o.isSkinnedMesh) && !o.userData.isJoint && !o.userData.noMeasure) found = true; });
      if (!found && hasAvatar) awRoot.traverse(o => { if (!found && o.isSkinnedMesh && o.skeleton && o.skeleton.bones.includes(node)) found = true; });
      return found;
    }
    function handleFrame(spec) {   // where the handles go: the joint's own frame and its parent's, in the world
      const node = awNodes[spec.joint], l = seqByClassic[spec.joint]; if (!node) return null;
      const measure = () => {
        awRoot.updateMatrixWorld(true);
        const F = frameOf(node), Fi = F ? F.clone().invert() : new THREE.Quaternion();
        const parentQ = node.parent.getWorldQuaternion(new THREE.Quaternion()).multiply(Fi);
        const q = l && l.keys.length ? poseAt(l, shownTs * 1000).q : new THREE.Quaternion();
        const turn = spec.kind === 'pos' ? motionTurnAt(spec.joint, spec.a, false) : null;
        const a0 = node.parent.localToWorld(v3()), a1 = node.parent.localToWorld(new THREE.Vector3(0.01 * (hasAvatar ? 0.1 : 1) * P.heightScale, 0, 0));
        return { origin: node.getWorldPosition(v3()), own: parentQ.clone().multiply(q), parentQ: turn ? parentQ.clone().multiply(turn) : parentQ,
                 bone: boneAxis(spec.joint) || new THREE.Vector3(0, 0, 1), cmWorld: a0.distanceTo(a1) };
      };
      if (!P.preview && spec.replaces == null) return measure();
      const fr = withP({ preview: { motion: null, replaces: spec.replaces } }, () => { update(shownTs); return measure(); });
      update(shownTs); return fr;
    }
    const handles = Gizmos.motionHandles(scene, { camera, canvas: renderer.domElement, pxWorld: (p) => pxWorld(p) });
    let handleSpec = null, hdrag = null;
    function startHandleDrag(e) {
      const k = handleSpec && handles.pick(e.clientX, e.clientY); if (!k) return false;
      hdrag = { k, x: e.clientX, y: e.clientY, spec: handleSpec }; handleSpec.drag('start', { k });
      renderer.domElement.setPointerCapture && renderer.domElement.setPointerCapture(e.pointerId); return true;
    }
    function endHandleDrag(phase) { if (!hdrag) return; const h = hdrag; hdrag = null; h.spec.drag(phase, { k: h.k }); }
    window.addEventListener('pointermove', e => {
      if (!hdrag) return;
      const info = handles.delta(hdrag.k, [hdrag.x, hdrag.y], [e.clientX, e.clientY], { twist: e.ctrlKey || e.metaKey });
      hdrag.x = e.clientX; hdrag.y = e.clientY; if (info) hdrag.spec.drag('move', info);
    });
    window.addEventListener('pointerup', () => endHandleDrag('end'));
    window.addEventListener('keydown', e => { if (e.key === 'Escape' && hdrag) { e.preventDefault(); e.stopImmediatePropagation(); endHandleDrag('cancel'); } }, true);
    renderer.domElement.addEventListener('contextmenu', () => endHandleDrag('cancel'));   // right-click: put it back, as for any drag
    renderer.domElement.addEventListener('pointermove', e => {
      if (hdrag || (drag && (e.buttons & 1))) return;
      const k = handleSpec ? handles.pick(e.clientX, e.clientY) : null; handles.hover(k);
      const j = !k && (P.jointClick || P.pickCursor) ? pickJoint(e.clientX, e.clientY) : null;   // a joint the selected tool takes a click on
      hoverJoint = P.pickCursor ? j : null;   // a pick button waiting: the cursor stays its own, the joint lights up
      renderer.domElement.style.cursor = k ? 'grab' : (P.pickCursor || (j ? 'pointer' : ''));
      renderer.domElement.title = k ? Gizmos.HANDLE_TIP[k] : (j || '');
    });
    function render() {
      drawJoints(); if (P.showJoints || P.jointsOnly) { awRoot && awRoot.updateMatrixWorld(true); sizeJointDots(); }
      if (awRoot) {
        if (!P.pickCursor) hoverJoint = null;
        handleSpec = (P.handlesOf && P.handlesOf()) || null;   // fresh each frame: the amounts as the form has them now
        const fr = handleSpec && handleFrame(handleSpec); if (!fr) handleSpec = null;
        awRoot.updateMatrixWorld(true); handles.place(handleSpec, fr);
      }
      renderer.render(scene, camera);
      gizmo.draw(renderer, camera, orbit.target, P.turn);
    }
    function adjustedLimbs() {
      const hs = P.heightScale;
      const withNudgeKeys = (l) => {   // a correction's fade needs keys inside its window, every 1/30 s
        const a = P.limbAdj[l.classic], mots = motionList(true).filter(m => m.on && m.joint === l.classic && fnOf(m.expr));
        if (((!a || !a.nudges || !a.nudges.length) && !mots.length) || !l.keys.length) return l.keys;
        const ts = new Set(l.keys.map(k => k[0]));
        if (a && a.nudges) for (const n of a.nudges.filter(n => n.mode !== 'key')) for (let x = Math.max(0, n.t - n.w); x <= Math.min(duration * 1000, n.t + n.w); x += 1000 / 30) ts.add(Math.round(x));
        for (const m of mots) {   // a key every 1/30 s through each motion, and one either side where it starts and stops
          for (let x = m.a * 1000; x <= m.b * 1000; x += 1000 / 30) ts.add(Math.round(x));
          ts.add(Math.round(m.b * 1000)); if (m.a > 0) ts.add(Math.round(m.a * 1000) - 1);
          if (m.after !== 'stay' && m.b * 1000 + 1 < duration * 1000) ts.add(Math.round(m.b * 1000) + 1);
        }
        return [...ts].sort((x, y) => x - y).map(tm => { const k0 = l.keys.find(k => k[0] === tm); if (k0) return k0;
          const s = sampleSeq(l.keys, tm), q = s.q.clone().normalize(), sn = Math.sqrt(Math.max(0, 1 - q.w * q.w)), sg = q.w < 0 ? -1 : 1;
          return sn < 1e-9 ? [tm, 0, 1, 0, 0, s.p.x, s.p.y, s.p.z] : [tm, sg * q.x / sn, sg * q.y / sn, sg * q.z / sn, 2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180 / Math.PI, s.p.x, s.p.y, s.p.z]; });
      };
      const moving = new Set(motionList(true).filter(m => m.on).map(m => m.joint));   // joints with added motions (twins too)
      const moved = (l, keys) => (warpPairs(l.classic) ? keys.map(k => [Math.round(unwarp(l.classic, k[0])), ...k.slice(1)]) : keys);
      return D.seq.limbs.map(l => ({ name: l.name, classic: l.classic, keys: moved(l, withNudgeKeys(l).map(k => {
        if (P.limbAdj[l.classic] || moving.has(l.classic)) {   // bake the limb's adjustments (and added motions) into the key
          const q = scaleRot(l.classic, qOfKey(k), true, k[0]).normalize(), sn = Math.sqrt(Math.max(0, 1 - q.w * q.w)), sg = q.w < 0 ? -1 : 1;
          const ang = 2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180 / Math.PI;
          const pp = adjPos(l.classic, new THREE.Vector3(k[5], k[6], k[7]), true, k[0]);
          k = sn < 1e-9 ? [k[0], 0, 1, 0, 0, pp.x, pp.y, pp.z] : [k[0], sg * q.x / sn, sg * q.y / sn, sg * q.z / sn, ang, pp.x, pp.y, pp.z];
        }
        let tx = k[5] * hs, ty = k[6] * hs, tz = k[7] * hs;
        if (l.classic === 'pelvis') { ty = (pelvisMeanY + (k[6] - pelvisMeanY) * P.bob) * hs + P.lift + floorPart(k[0] / 1000, true); if (P.lock) { tx = 0; tz = 0; } }
        return [k[0], k[1], k[2], k[3], k[4], tx, ty, tz];
      })) }));
    }
    // a limb's pose as played: adjustments included; past the end bracket, the loop bridge moves on into the start pose
    // moved keys: a limb's own time is bent piecewise-linearly so each moved key plays at its new time
    function moves(classic) { const l = seqByClassic[classic]; return !!(l && l.keys && l.keys.length); }   // false: the sequence leaves this joint as it stands
    function keyTimesOrig(classic) { const l = seqByClassic[classic]; return l ? playKeys(l.keys).map(k => k[0]) : []; }
    function warpPairs(classic) {   // [original times, new times] of the limb's keys, or null when none moved
      const a = P.limbAdj[classic]; if (!a || !a.retimes || !a.retimes.length || P.showOriginal) return null;
      const T = keyTimesOrig(classic); if (T.length < 2) return null;
      const N = T.map(x => { const r = a.retimes.find(r => r.orig === x); return r ? r.to : x; });
      return [T, N];
    }
    function mapTime(from, to, x) {
      if (x <= from[0]) return to[0] + (x - from[0]); if (x >= from[from.length - 1]) return to[to.length - 1] + (x - from[from.length - 1]);
      let i = 0; while (i < from.length - 2 && x > from[i + 1]) i++;
      const span = from[i + 1] - from[i]; return span > 0 ? to[i] + (x - from[i]) * (to[i + 1] - to[i]) / span : to[i];
    }
    function warp(classic, tNew) { const w = warpPairs(classic); return w ? mapTime(w[1], w[0], tNew) : tNew; }     // played time -> the limb's original time
    function unwarp(classic, tOrig) { const w = warpPairs(classic); return w ? mapTime(w[0], w[1], tOrig) : tOrig; } // original time -> played time
    function adjusted(l, tms) { const tw = warp(l.classic, tms); const s = sampleSeq(l.keys, tw); s.q = scaleRot(l.classic, s.q, false, tw); s.p = adjPos(l.classic, s.p, false, tw); return s; }
    const startMs = (a) => a * 1000;   // a neutral key at 0 ms is already skipped by playKeys
    function poseAt(l, tms) {
      const br = P.hideBridge ? null : P.bridge;
      if (br && tms > br.b * 1000) {
        const u = Math.min(1, (tms - br.b * 1000) / br.ms), e = adjusted(l, br.b * 1000), st = adjusted(l, startMs(br.a));
        return { q: e.q.clone().slerp(st.q, u), p: e.p.clone().lerp(st.p, u) };
      }
      return adjusted(l, tms);
    }
    const angDeg = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.dot(b)))) * 180 / Math.PI;
    function poseJump(t1, t2) {   // largest rotation difference of any limb between two moments (degrees), adjustments included
      let worst = 0, limb = '';
      for (const l of D.seq.limbs) {
        if (!l.keys.length) continue;
        const d = angDeg(adjusted(l, startMs(t1)).q, adjusted(l, t2 * 1000).q);
        if (d > worst) { worst = d; limb = l.name; }
      }
      return { deg: worst, limb };
    }
    // every limb's jump at the loop point; for each, whether it skips ahead (the jump goes the way the limb is moving)
    // and how long it would take at its own speed there; the bridge takes the middle of those times, bigger jumps weighing more
    function seamJumps(a, b) {
      const dt = 1000 / 30, out = [];
      for (const l of D.seq.limbs) {
        if (!l.keys.length) continue;
        const e0 = adjusted(l, Math.max(a * 1000, b * 1000 - dt)).q, e1 = adjusted(l, b * 1000).q, s0 = adjusted(l, startMs(a)).q, s1 = adjusted(l, startMs(a) + dt).q;
        const deg = angDeg(e1, s0); if (deg < 0.5) continue;
        const vel = rotVec(e0.clone().invert().multiply(e1)).add(rotVec(s0.clone().invert().multiply(s1))).multiplyScalar(0.5);
        const jump = rotVec(e1.clone().invert().multiply(s0)), speed = vel.length() / dt;
        const ahead = speed > 1e-7 && jump.dot(vel) > 0;
        out.push({ limb: l.name, deg, ahead, ms: ahead ? jump.length() / speed : null });
      }
      return out.sort((x, y) => y.deg - x.deg);
    }
    function bridgeFor(a, b) {
      const js = seamJumps(a, b); if (!js.length) return null;
      const ahead = js.filter(j => j.ahead), wAhead = ahead.reduce((s, j) => s + j.deg, 0), wAll = js.reduce((s, j) => s + j.deg, 0);
      let ms = null;
      if (wAhead > wAll / 2) {   // most of the jumping skips ahead: bridge with the weighted middle time
        const sorted = [...ahead].sort((x, y) => x.ms - y.ms); let acc = 0;
        for (const j of sorted) { acc += j.deg; if (acc >= wAhead / 2) { ms = j.ms; break; } }
        ms = Math.round(Math.min(500, Math.max(10, ms)));
      }
      // a missing step: nearly all the jumping skips ahead, and the limbs agree on how much time is missing
      const times = ahead.map(j => j.ms).sort((x, y) => x - y), q = (f) => times[Math.min(times.length - 1, Math.floor(f * times.length))];
      const lo = times.length ? q(0.25) : null, hi = times.length ? q(0.75) : null;
      const agree = ms != null && wAhead >= 0.7 * wAll && ahead.length >= 2 && (hi - lo) <= Math.max(20, 0.5 * ms);
      return { jumps: js, ahead: ms != null, ms, agree, nAhead: ahead.length, lo: lo && Math.round(lo), hi: hi && Math.round(hi) };
    }
    function cropSource(src, a, b, ms) {   // the Second Life figure's tracks cut to [a, b] (seconds) plus the bridge back to the start pose
      if (!src || !(src.duration > 0)) return src;
      const toArr = (q) => [q.w, q.z, q.x, q.y], vArr = (v) => [v.z, v.x, v.y];   // inverse of slQuat / slVec
      const out = { ...src, tracks: {}, duration: (b - a) + ms / 1000 };
      for (const [name, tr] of Object.entries(src.tracks)) {
        const nt = { ...tr };
        if (tr.rot && tr.rot.length) {
          const inner = tr.rot.filter(k => k[0] > a && k[0] < b).map(k => [k[0] - a, ...k.slice(1)]);
          const sa = toArr(sampleRot(tr.rot, a)), sb = toArr(sampleRot(tr.rot, b));
          nt.rot = [[0, ...sa], ...inner, [b - a, ...sb], [(b - a) + ms / 1000, ...sa]];
        }
        if (tr.pos && tr.pos.length) {
          const inner = tr.pos.filter(k => k[0] > a && k[0] < b).map(k => [k[0] - a, ...k.slice(1)]);
          const pa = vArr(samplePos(tr.pos, a)), pb = vArr(samplePos(tr.pos, b));
          nt.pos = [[0, ...pa], ...inner, [b - a, ...pb], [(b - a) + ms / 1000, ...pa]];
        }
        out.tracks[name] = nt;
      }
      return out;
    }
    function keyTimes() { const s = new Set([0, Math.round(duration * 1000)]); for (const l of D.seq.limbs) for (const k of l.keys) s.add(k[0]); return [...s].sort((a, b) => a - b).map(x => x / 1000); }
    function sample(keys, tms) { return sampleSeq(keys, tms); }
    function limbNow(classic, tms) {   // tilt forward/back, roll and yaw, degrees, as played (adjustments included)
      const l = seqByClassic[classic]; if (!l || !l.keys.length) return null;
      const tw = warp(classic, tms), smp = sampleSeq(l.keys, tw), q = scaleRot(classic, smp.q, false, tw), pp = adjPos(classic, smp.p, false, tw);
      const e = new THREE.Euler().setFromQuaternion(q, 'ZXY');   // x: about the side-to-side axis, z: about the front-to-back axis, y: about the up axis
      const d = (r) => r * 180 / Math.PI;
      return { fwd: -d(e.x), side: d(e.z), turn: d(e.y), total: 2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180 / Math.PI,
               left: pp.x * 100, up: pp.y * 100, ahead: pp.z * 100 };
    }
    const endName = (classic, kind, sign) => endNames(classic, kind)[sign > 0 ? 1 : 0];
    function limbKeyTimes(classic) { return keyTimesOrig(classic).map(x => unwarp(classic, x) / 1000); }   // as played (moved keys at their new times)
    // ---- a joint's actual pose, as the This-key fields show it ----
    // 'ground': its orientation and place compared with standing, in the avatar's own frame (tilt 0 and roll 0 = as level
    // as when standing; up 0 cm = as high as when standing); 'parent': the numbers the sequence itself holds for it
    // (rotation relative to its parent, translation). Angles: yaw about up, then tilt about left, then roll about forward
    // (the same order the corrections use), so tilt 0 and roll 0 always mean level whatever the yaw.
    let restAv = null;   // classic -> { q, p } standing, in the avatar's frame
    function restPoses() {
      if (restAv) return restAv;
      for (const g of Object.values(awNodes)) { if (hasAvatar) g.matrix.copy(g.userData.rest); else { g.quaternion.identity(); g.position.copy(g.userData.restPos); } }
      awRoot.updateMatrixWorld(true); const Ai = awRoot.getWorldQuaternion(new THREE.Quaternion()).invert();
      restAv = {};
      for (const [c, g] of Object.entries(awNodes)) restAv[c] = { q: Ai.clone().multiply(g.getWorldQuaternion(new THREE.Quaternion())), p: awRoot.worldToLocal(g.getWorldPosition(new THREE.Vector3())) };
      return restAv;
    }
    const eulerOf = (q) => { const e = new THREE.Euler().setFromQuaternion(q, 'ZXY'), d = 180 / Math.PI; return [-e.x * d, e.z * d, e.y * d]; };   // [tilt, roll, yaw], as offsetQ takes them (corrections)
    // a pose's angles: the heading (yaw) outermost, so turning the whole avatar changes only the yaw; tilt is the pitch
    // along the way the joint points, roll the lean across it; tilt 0 and roll 0 = level whatever the heading
    const poseEuler = Turns.ofQ, poseQ = Turns.toQ;   // a pose's [tilt, roll, yaw] (turns.js)
    function jointPose(c, ts, frame = 'ground') {
      const node = awNodes[c], l = seqByClassic[c]; if (!node) return null;
      const rest = restPoses()[c]; update(ts); awRoot.updateMatrixWorld(true);
      if (frame === 'parent') {
        const s = l ? poseAt(l, ts * 1000) : { q: new THREE.Quaternion(), p: new THREE.Vector3() };
        return { dq: s.q.clone(), rot: poseEuler(s.q), pos: [s.p.x * 100, s.p.y * 100, s.p.z * 100], M: new THREE.Quaternion() };
      }
      const Ai = awRoot.getWorldQuaternion(new THREE.Quaternion()).invert();
      const dq = Ai.clone().multiply(node.getWorldQuaternion(new THREE.Quaternion())).multiply(rest.q.clone().invert());
      const p = awRoot.worldToLocal(node.getWorldPosition(new THREE.Vector3())).sub(rest.p);
      const M = Ai.clone().multiply(node.parent.getWorldQuaternion(new THREE.Quaternion()));
      if (node.userData.hasFrame) M.multiply(node.userData.frameQ.clone().invert());   // corrections act in the object frame
      return { dq, rot: poseEuler(dq), pos: [p.x * 100, p.y * 100, p.z * 100], M };
    }
    // change correction n (one of limb c's, full strength at ts) so the joint's actual pose there becomes target
    // ({ rot: [tilt, roll, yaw] degrees, pos: [left, up, forward] cm }; a missing part is left as it is)
    function solveCorrection(c, n, ts, target, frame = 'ground') {
      const shown = [P.showOriginal, P.hideAuto]; P.showOriginal = false; P.hideAuto = false;
      try { solveCorrectionNow(c, n, ts, target, frame); } finally { P.showOriginal = shown[0]; P.hideAuto = shown[1]; }
    }
    function solveCorrectionNow(c, n, ts, target, frame) {
      if (target.rot) for (let it = 0; it < 4; it++) {
        const cur = jointPose(c, ts, frame); if (!cur) return;
        const res = poseQ(target.rot).multiply(cur.dq.clone().invert());            // what is still missing, in the chosen frame
        const D = cur.M.clone().invert().multiply(res).multiply(cur.M);               // ... as a turn in the correction's own frame
        n.rot = eulerOf(D.multiply(offsetQ(n.rot)));
        if (2 * Math.acos(Math.min(1, Math.abs(res.w))) < 1e-5) break;
      }
      if (target.pos) {
        n.pos = n.pos ? [...n.pos] : [0, 0, 0];
        for (let it = 0; it < 2; it++) {   // positions follow the correction linearly: three probes give the map
          const base = jointPose(c, ts, frame).pos, J = [];
          for (let i = 0; i < 3; i++) { n.pos[i] += 1; const q = jointPose(c, ts, frame).pos; n.pos[i] -= 1; J.push([q[0] - base[0], q[1] - base[1], q[2] - base[2]]); }
          const m = new THREE.Matrix3().set(J[0][0], J[1][0], J[2][0], J[0][1], J[1][1], J[2][1], J[0][2], J[1][2], J[2][2]);
          if (Math.abs(m.determinant()) < 1e-9) break;
          const d = new THREE.Vector3(target.pos[0] - base[0], target.pos[1] - base[1], target.pos[2] - base[2]).applyMatrix3(m.invert());
          n.pos[0] += d.x; n.pos[1] += d.y; n.pos[2] += d.z;
          if (d.length() < 1e-4) break;
        }
      }
    }
    // degrees between a limb's up direction and its up direction when standing (turns about the vertical don't count)
    function levelError(c, ts) {
      const node = awNodes[c]; if (!node) return null;
      update(ts); node.updateWorldMatrix(true, false);
      const now = node.getWorldQuaternion(new THREE.Quaternion()), rest = new THREE.Quaternion();
      for (let o = node; o && o !== awRoot; o = o.parent) rest.premultiply(o.userData.restQ || (o.matrixAutoUpdate ? o.quaternion : new THREE.Quaternion().setFromRotationMatrix(o.matrix)));
      rest.premultiply(awRoot.getWorldQuaternion(new THREE.Quaternion()));
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(now.multiply(rest.invert()));
      return Math.acos(Math.min(1, Math.max(-1, up.y))) * 180 / Math.PI;
    }
    return { clearTextures: () => { texObjs = {}; }, compileExpr, attached, jointScreen, moves, levelError, jointPose, solveCorrection, textureUrl: null, get hasImages() { return texMats.length > 0; }, get slNodes() { return slNodes; }, syncSkelDist, centerX, setView: (p) => setView(p), cropSource, warp, unwarp, keyTimesOrig, P, load, layout, update, render, clearanceOf, jointHeight, pickJoint, drawJoints, limbNow, limbKeyTimes, endNames, bridgeFor, get limbs() { return Object.keys(awNodes); }, srcLowest, adjustedLimbs, restSoleOffsets, withP, poseJump, keyTimes, sample, get last() { return last; }, get downFoot() { return downFoot; }, get duration() { return duration; }, get D() { return D; },
             get hasSource() { return !!(D && D.source && D.source.duration > 0); }, get pelvisMoves() { const l = seqByClassic['pelvis']; return !!(l && l.keys.some(k => Math.abs(k[6] - pelvisMeanY) > 1e-4)); } };
  })();

  Object.assign(limbo.Viewer, { V });
})();
