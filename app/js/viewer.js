/* limbo: the 3D viewer (three.js): avatar, skeleton, posing, corrections, Motion, measuring. */
(function () {
  'use strict';
  const { $ } = limbo.Core;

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
      drag = { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button === 2 || e.button === 1 };
      press = e.button === 0 && !e.shiftKey ? { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 } : null;
    });
    renderer.domElement.addEventListener('pointerup', e => {
      if (press && e.button === 0) {
        const far = Math.max(press.moved, Math.hypot(e.clientX - press.x, e.clientY - press.y));
        if (far <= 4 && performance.now() - press.t < 350) {
          const ax = pickAxis(e.clientX, e.clientY);   // a ring of Motion's axis picker
          if (ax) { window.dispatchEvent(new CustomEvent('limbo-axis', { detail: ax })); press = null; return; }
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
    let D = null, srcRoot = null, awRoot = null, slNodes = {}, awNodes = {}, seqByClassic = {}, meanQ = {}, meanP = {}, axisR = {}, axisP = {}, jointMarks = [], boneLines = null, jointParent = {}, skelRoot = null, ringGroup = null, mirrorRings = null, skelGap = 0.8, pelvisMeanY = 0, srcPelvisMeanZ = 0, hasAvatar = false, duration = 1, texMats = [];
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
    const jointDotGeom = new THREE.SphereGeometry(1, 12, 9);
    const jointMat = new THREE.MeshBasicMaterial({ color: 0xf2b134, depthTest: false, transparent: true, opacity: .95 });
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
    // ---- Motion: added motions, each a formula over a stretch of time ----
    // a motion: { on, joint, kind: 'rot' | 'pos', axis: 'up' | 'left' | 'fwd', expr, a, b (seconds) }; the formula gives
    // degrees (rotation, about the axis in the joint's parent frame) or cm (offset); u runs 0..1 from a to b (held at 0
    // before a and at 1 after b), t is the time in seconds
    const AXIS = { up: [0, 1, 0], left: [1, 0, 0], fwd: [0, 0, 1] };
    const ROT_SIGN = { up: 1, left: -1, fwd: 1 };   // so a rotation about up / left / fwd adds to yaw / tilt / roll as the fields show them
    function compileExpr(src) {   // a small formula reader: numbers, u, t, pi, e, + - * / ^, brackets, and a few functions
      const toks = [], re = /\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+)|([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)|(\*\*|[-+*\/^(),]))/y; let i = 0; src = String(src);
      while (i < src.length) {
        if (/^\s*$/.test(src.slice(i))) break;
        re.lastIndex = i; const m = re.exec(src); if (!m) throw new Error('cannot read "' + src.slice(i).trim().slice(0, 10) + '"');
        i = re.lastIndex; toks.push(m[1] != null ? { n: parseFloat(m[1]) } : m[2] != null ? { id: m[2] } : { op: m[3] === '**' ? '^' : m[3] });
      }
      if (!toks.length) throw new Error('the formula is empty');
      let k = 0; const peek = () => toks[k], next = () => toks[k++];
      const FN = { sin: Math.sin, cos: Math.cos, tan: Math.tan, abs: Math.abs, sqrt: Math.sqrt, exp: Math.exp, log: Math.log, floor: Math.floor, round: Math.round, min: Math.min, max: Math.max, pow: Math.pow, sign: Math.sign };
      const CONST = { pi: Math.PI, e: Math.E };
      const close = () => { const c = next(); if (!c || c.op !== ')') throw new Error('a bracket is not closed'); };
      function sum() { let x = product(); while (peek() && (peek().op === '+' || peek().op === '-')) { const o = next().op, y = product(), x0 = x; x = o === '+' ? (u, t, c) => x0(u, t, c) + y(u, t, c) : (u, t, c) => x0(u, t, c) - y(u, t, c); } return x; }
      function product() { let x = unary(); while (peek() && (peek().op === '*' || peek().op === '/')) { const o = next().op, y = unary(), x0 = x; x = o === '*' ? (u, t, c) => x0(u, t, c) * y(u, t, c) : (u, t, c) => x0(u, t, c) / y(u, t, c); } return x; }
      function unary() { if (peek() && (peek().op === '-' || peek().op === '+')) { const o = next().op, x = unary(); return o === '-' ? (u, t, c) => -x(u, t, c) : x; } return power(); }
      function power() { const x = atom(); if (peek() && peek().op === '^') { next(); const y = unary(); return (u, t, c) => Math.pow(x(u, t, c), y(u, t, c)); } return x; }
      function atom() {
        const tk = next(); if (!tk) throw new Error('the formula ends too early');
        if (tk.n != null) return () => tk.n;
        if (tk.op === '(') { const x = sum(); close(); return x; }
        if (tk.id) {
          const id = tk.id.toLowerCase();
          if (id === 'u') return (u) => u; if (id === 't') return (u, t) => t; if (id in CONST) return () => CONST[id];
          if (VALUE_NAMES.includes(id)) return (u, t, c) => c(null, id);   // this joint's own value at that moment
          if (id.includes('.')) {   // another joint's: lfknee.tilt
            const [j, comp] = id.split('.');
            if (!VALUE_NAMES.includes(comp)) throw new Error('"' + tk.id + '": after the dot use ' + VALUE_NAMES.join(', '));
            if (!seqByClassic[j]) throw new Error('unknown joint "' + j + '" (this sequence moves: ' + Object.keys(seqByClassic).filter(moves).slice(0, 8).join(', ') + ', ...)');
            return (u, t, c) => c(j, comp);
          }
          if (id in FN) { const o = next(); if (!o || o.op !== '(') throw new Error(id + ' needs brackets: ' + id + '(...)');
            const args = [sum()]; while (peek() && peek().op === ',') { next(); args.push(sum()); } close(); const f = FN[id]; return (u, t, c) => f(...args.map(g => g(u, t, c))); }
          throw new Error('unknown word "' + tk.id + '" (use u, t, tilt, roll, yaw, left, up, fwd, pi, sin, cos, abs, min, max, ...)');
        }
        throw new Error('unexpected "' + tk.op + '"');
      }
      const f = sum(); if (k < toks.length) { const x = toks[k]; throw new Error('unexpected "' + (x.op || x.id || x.n) + '" (an operator missing?)'); }
      return f;
    }
    const VALUE_NAMES = ['tilt', 'roll', 'yaw', 'left', 'up', 'fwd'];   // degrees, then cm
    // a joint's value at a moment, as the sequence has it with the limb adjustments (Motion not included: no feedback)
    function jointValue(joint, comp, ts) {
      const l = seqByClassic[joint]; if (!l || !l.keys.length) return 0;
      const tw = warp(joint, ts * 1000), smp = sampleSeq(l.keys, tw);
      if (comp === 'tilt' || comp === 'roll' || comp === 'yaw') { const r = poseEuler(scaleRotLimb(joint, smp.q, false, tw)); return r[{ tilt: 0, roll: 1, yaw: 2 }[comp]]; }
      const pp = adjPosLimb(joint, smp.p, false, tw); return { left: pp.x, up: pp.y, fwd: pp.z }[comp] * 100;
    }
    const fnCache = new Map();
    function fnOf(expr) { if (!fnCache.has(expr)) { let f = null; try { f = compileExpr(expr); } catch (e) { f = null; } fnCache.set(expr, f); } return fnCache.get(expr); }
    // the motions in play: P.preview ({ motion, replaces: id or null }) is Motion's form, previewed: shown, never saved
    const motionList = (forSave) => (P.preview && !forSave ? P.motions.filter(m => m.id !== P.preview.replaces).concat([P.preview.motion]) : P.motions);
    function motionsFor(classic, kind, forSave) { return motionList(forSave).filter(m => m.on && m.joint === classic && m.kind === kind && fnOf(m.expr)); }
    function motionValue(m, ts) {
      const u = Math.min(1, Math.max(0, (ts - m.a) / Math.max(1e-6, m.b - m.a)));
      const v = fnOf(m.expr)(u, ts, (j, comp) => jointValue(j || m.joint, comp, ts)); return isFinite(v) ? v : 0;
    }
    // a rotation's axis: up / left / fwd in the frame the joint turns in, a set direction (m.vec, in that frame), or
    // 'bone': along the joint's own bone, a twist, which turns in the joint's own frame (after its pose, not before)
    function motionRot(classic, ts, forSave) {
      let pre = null, post = null;
      for (const m of motionsFor(classic, 'rot', forSave)) {
        const ang = motionValue(m, ts) * Math.PI / 180;
        if (m.axis === 'bone') { const a = boneAxis(classic); if (!a) continue; const r = new THREE.Quaternion().setFromAxisAngle(a, ang); post = post ? post.multiply(r) : r; continue; }
        const v = m.vec ? new THREE.Vector3(...m.vec).normalize() : new THREE.Vector3(...(AXIS[m.axis] || AXIS.up)), sg = m.vec ? 1 : ROT_SIGN[m.axis] || 1;
        const r = new THREE.Quaternion().setFromAxisAngle(v, sg * ang); pre = pre ? r.multiply(pre) : r;
      }
      return pre || post ? { pre, post } : null;
    }
    function motionPos(classic, ts, forSave) {
      let v = null;
      for (const m of motionsFor(classic, 'pos', forSave)) {
        if (m.axis === 'bone') continue;
        const d = (m.vec ? new THREE.Vector3(...m.vec).normalize() : new THREE.Vector3(...(AXIS[m.axis] || AXIS.up))).multiplyScalar(motionValue(m, ts) / 100); v = v ? v.add(d) : d;
      }
      return v;
    }
    const motionsOn = (forSave) => motionList(forSave).length && !(P.hideMotions && !forSave);
    function scaleRot(classic, q, forSave = false, tms = null) {
      const mq = tms != null && motionsOn(forSave) ? motionRot(classic, tms / 1000, forSave) : null;
      const out0 = scaleRotLimb(classic, q, forSave, tms);
      if (!mq) return out0;
      let out = mq.post ? out0.clone().multiply(mq.post) : out0;
      return mq.pre ? mq.pre.clone().multiply(out) : out;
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
    const P = { motions: [], preview: null, axisPick: null, jointClick: true, pickCursor: null, focus: null, hideMotions: false, bob: 1, lift: 0, floorOff: 0, hideFloor: false, hideBridge: false, srcBob: 1, heightScale: 1, plantCurve: null, PLANT_N: 70, turn: false, lock: false, limbAdj: {}, selected: null, jointsOnly: false, bridge: null };
    function dispose(root) { if (!root) return; root.traverse(o => { if (o.geometry && o.geometry !== jointGeom) o.geometry.dispose(); }); scene.remove(root); }

    function load(data) {
      texMats = []; restAv = null; boneCache = {};
      D = data; dispose(srcRoot); dispose(awRoot); slNodes = {}; awNodes = {}; P.plantCurve = null;
      if (boneLines) { scene.remove(boneLines); boneLines.geometry.dispose(); boneLines = null; }
      if (skelRoot) { scene.remove(skelRoot); skelRoot = null; }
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
      jointMarks = []; jointParent = {};
      sceneUpdateWorld();
      const hgt = (D.avatar && D.avatar.height_m) || 1.76, rWorld = Math.max(0.008, hgt * 0.0145);
      skelRoot = new THREE.Group(); skelRoot.userData.noMeasure = true; scene.add(skelRoot);
      { const box = new THREE.Box3().setFromObject(awRoot), wdt = box.max.x - box.min.x, dep = box.max.z - box.min.z, hgt2 = box.max.y - box.min.y;
        P.skelAuto = { place: wdt > 0.7 * hgt2 ? 'behind' : 'beside',   // a wide T-pose: behind it
                       beside: Math.max(0.6, wdt + 0.35), behind: Math.max(0.6, dep + 0.6) };
        P.skelDistManual = null; }
      for (const [classic, g] of Object.entries(awNodes)) {
        const jg = new THREE.Group(); skelRoot.add(jg);
        const m = new THREE.Mesh(jointDotGeom, jointMat.clone()); m.scale.setScalar(rWorld); m.renderOrder = 10;
        m.userData = { isJoint: true, classic, noMeasure: true, rMax: rWorld, parentScale: 1, node: g, group: jg }; jg.add(m); jointMarks.push(m);
        const ax = new THREE.AxesHelper(1); ax.material.depthTest = false; ax.material.transparent = true; ax.material.opacity = 0.85; ax.renderOrder = 10; ax.userData.jointAxes = true; jg.add(ax); m.userData.axes = ax;
        let p = g.parent; while (p && p !== awRoot && !Object.values(awNodes).includes(p)) p = p.parent;
        jointParent[classic] = (p && p !== awRoot) ? Object.keys(awNodes).find(k => awNodes[k] === p) : null;
      }
      ringGroup = new THREE.Group();
      for (const [col, rot] of [[0xef6b6b, [0, Math.PI / 2, 0]], [0x6fcf73, [Math.PI / 2, 0, 0]], [0x6aa8ff, [0, 0, 0]]]) {
        const pts = []; for (let i = 0; i <= 48; i++) { const a = i / 48 * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a), Math.sin(a), 0)); }
        const ring = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: col, depthTest: false, transparent: true, opacity: .9 }));
        ring.rotation.set(...rot); ring.renderOrder = 11; ringGroup.add(ring);   // red: about x (tilt), green: about y (yaw), blue: about z (roll)
      }
      ringGroup.visible = false; skelRoot.add(ringGroup);
      mirrorRings = ringGroup.clone(); mirrorRings.children.forEach(r => { r.material = r.material.clone(); r.material.opacity = 0.4; }); skelRoot.add(mirrorRings);
      boneLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xf2b134, depthTest: false, transparent: true, opacity: .9 }));
      boneLines.renderOrder = 9; boneLines.userData.noMeasure = true; boneLines.frustumCulled = false; scene.add(boneLines);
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
      if (!D) return;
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
    function drawJoints() {
      const show = P.showJoints || P.jointsOnly; if (!boneLines || !skelRoot) return;
      const focus = P.focus ? P.focus.joint : P.selected;   // the joint the selected tool is on, white (Adjust a limb's, with its rings, unless another tool says)
      boneLines.visible = show; skelRoot.visible = show;
      for (const m of jointMarks) { const c = m.userData.classic, still = !moves(c);
        m.material.color.setHex(c === focus ? 0xffffff : (still ? 0x6b7385 : (P.limbAdj[c] ? 0x7fd4ff : 0xf2b134))); m.material.opacity = still && c !== focus ? 0.6 : 0.95; }
      if (!show) return;
      awRoot.updateMatrixWorld(true);
      const off = skelOffsetVec(), wp = new THREE.Vector3(), wq = new THREE.Quaternion();
      for (const m of jointMarks) { const n = m.userData.node, jg = m.userData.group; n.getWorldPosition(wp); n.getWorldQuaternion(wq); jg.position.copy(wp).add(off); jg.quaternion.copy(wq); }
      const sel = !P.focus && jointMarks.find(m => m.userData.classic === P.selected);
      ringGroup.visible = !!sel; if (sel) { ringGroup.position.copy(sel.userData.group.position); ringGroup.quaternion.copy(sel.userData.group.quaternion); }
      const mc = !P.focus && P.selected && P.mirrorShown ?   // its mirror's rings: like its own, only while Adjust a limb is the tool
         (P.selected.startsWith('lf') ? 'rt' + P.selected.slice(2) : (P.selected.startsWith('rt') ? 'lf' + P.selected.slice(2) : null)) : null;
      const ms = mc && jointMarks.find(m => m.userData.classic === mc);
      mirrorRings.visible = !!ms; if (ms) { mirrorRings.position.copy(ms.userData.group.position); mirrorRings.quaternion.copy(ms.userData.group.quaternion); mirrorRings.scale.copy(ringGroup.scale); }
      const pts = [], a = new THREE.Vector3(), b = new THREE.Vector3();
      for (const [c, pc] of Object.entries(jointParent)) { if (!pc) continue; awNodes[c].getWorldPosition(a).add(off); awNodes[pc].getWorldPosition(b).add(off); pts.push(a.x, a.y, a.z, b.x, b.y, b.z); }
      boneLines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    }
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
    const DOT_PX = 8;   // full size at the normal viewing distance (about 16 px across); zooming in they stop growing at that
    function sizeJointDots() {
      const v = new THREE.Vector3();
      for (const m of jointMarks) { m.getWorldPosition(v); const r = Math.min(m.userData.rMax, DOT_PX * pxWorld(v)); m.userData.r = r; m.scale.setScalar(r); m.userData.axes.scale.setScalar(r * 3.2); m.userData.axes.visible = P.showAxes !== false;
        if (m.userData.classic === P.selected) ringGroup.scale.setScalar(r * 4.5); }
    }
    function pickGizmo(clientX, clientY) {   // 'left' / 'up' / 'fwd' label under the pointer, or null
      const g = gizmo.rect; if (!g) return null; const r = renderer.domElement.getBoundingClientRect();
      const lx = clientX - r.left - g.x, ly = clientY - r.top - g.top; if (lx < 0 || ly < 0 || lx > g.S || ly > g.S) return null;
      let best = null, bd = 40;
      for (const e of gizmo.ends) { const v = e.pos.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), P.turn ? Math.PI : 0).project(gizmo.cam), px = (v.x + 1) / 2 * g.S, py = (1 - v.y) / 2 * g.S, d = Math.hypot(px - lx, py - ly); if (d < bd) { bd = d; best = e.txt; } }
      return best || 'inside';
    }
    function jointScreen(c) {   // where a joint's dot is on the screen (page pixels), or null
      const m = jointMarks.find(x => x.userData.classic === c); if (!m) return null;
      const rect = renderer.domElement.getBoundingClientRect(), v = m.getWorldPosition(new THREE.Vector3()).project(camera);
      return [rect.left + (v.x + 1) / 2 * rect.width, rect.top + (1 - v.y) / 2 * rect.height];
    }
    function pickJoint(clientX, clientY) {   // the joint dot under the pointer: anywhere on the dot plus a small margin; nearest centre wins
      if (!(P.showJoints || P.jointsOnly) || !jointMarks.length) return null;
      const rect = renderer.domElement.getBoundingClientRect(), v = new THREE.Vector3(); let best = null, bd = Infinity;
      for (const m of jointMarks) {
        m.getWorldPosition(v); const rpx = (m.userData.r || m.userData.rMax) / pxWorld(v); v.project(camera); if (v.z > 1) continue;
        const x = rect.left + (v.x + 1) / 2 * rect.width, y = rect.top + (1 - v.y) / 2 * rect.height, d = Math.hypot(x - clientX, y - clientY);
        if (d <= Math.max(rpx + 4, 8) && d < bd) { bd = d; best = m.userData.classic; }
      }
      return best;
    }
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
    P.part = 'either'; P.measure = 'joint'; P.extreme = 'lowest'; P.plantPart = 'either'; P.plantMeasure = 'joint'; P.plantThreshold = 0.03;
    let soleOffset = { L: 0, R: 0 };   // ankle height above the foot's lowest vertex at rest
    function restSoleOffsets() {
      const saved = { bob: P.bob, lift: P.lift, plant: P.plantCurve, lock: P.lock, off: P.floorOff };
      P.bob = 0; P.lift = 0; P.plantCurve = null; P.floorOff = 0;
      // rest pose: identity rotations -> update with no limbs applied is not available; measure at t=0 of a cleared pose
      for (const g of Object.values(awNodes)) { if (hasAvatar) g.matrix.copy(g.userData.rest); else { g.quaternion.identity(); g.position.copy(g.userData.restPos); } }
      const { low, ankle } = lowestGroups();
      soleOffset = { L: isFinite(ankle.L) && isFinite(low.L) ? ankle.L - low.L : 0, R: isFinite(ankle.R) && isFinite(low.R) ? ankle.R - low.R : 0 };
      P.bob = saved.bob; P.lift = saved.lift; P.plantCurve = saved.plant; P.floorOff = saved.off;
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
    const clearance = () => clearanceOf(P.part, P.measure, P.extreme);   // the part set in P (the foot fixes set it for a while)
    const _jh = new THREE.Vector3();
    function jointHeight(c) {   // metres above the floor of a joint, at the current pose (NaN when the avatar has no such limb)
      const n = awNodes[c]; if (!n) return NaN; awRoot.updateMatrixWorld(true); return _jh.setFromMatrixPosition(n.matrixWorld).y;
    }
    const srcLowest = () => lowestOf(srcRoot);
    // the direction gizmo in the top-right corner, as in CAD programs: red left (+x), green up (+y), blue forward (+z)
    const gizmo = (() => {
      const sc = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1.7, 1.7, 1.7, -1.7, 0.1, 10);
      const label = (txt, col) => { const c = document.createElement('canvas'); c.width = 128; c.height = 64; const g = c.getContext('2d');
        g.font = '700 46px sans-serif'; g.fillStyle = col; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, 64, 34);
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false })); sp.scale.set(0.95, 0.48, 1); return sp; };
      const ends = [], axes = new THREE.Group(); sc.add(axes);   // axes: turned with the avatar ('turn 180°')
      sc.add(new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), new THREE.MeshBasicMaterial({ color: 0xd8dde6 })));
      for (const [dir, col, hex, txt] of [[[1, 0, 0], '#ef6b6b', 0xef6b6b, 'left'], [[0, 1, 0], '#6fcf73', 0x6fcf73, 'up'], [[0, 0, 1], '#6aa8ff', 0x6aa8ff, 'fwd']]) {
        const v = new THREE.Vector3(...dir), mat = new THREE.MeshBasicMaterial({ color: hex });
        const arm = new THREE.Group(); arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v);   // solid shaft and arrow head along the axis
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.72, 12), mat); shaft.position.y = 0.36;
        const head = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.3, 16), mat); head.position.y = 0.87;
        arm.add(shaft, head); axes.add(arm);
        const l = label(txt, col); l.position.copy(v.clone().multiplyScalar(1.3)); axes.add(l); ends.push({ txt, pos: l.position.clone() });
      }
      return { sc, cam, ends, axes, rect: null };
    })();
    // ---- the axis picker for Motion: round the joint, a ring per axis it can turn about (red left, green up, blue
    // forward, in the frame it turns in), a white ring facing you (about the direction you look along) and its bone (a
    // twist); Motion sets P.axisPick = { joint, axis } while its tool is in use, a click picks ('limbo-axis') ----
    const v3 = () => new THREE.Vector3(), Z = new THREE.Vector3(0, 0, 1);
    let boneCache = {};
    function frameOf(node) { return hasAvatar && node.userData.hasFrame ? node.userData.frameQ : null; }
    function boneOf(classic) {   // the joint's longest bone to a child: [child node, its direction in the joint's own frame]
      const node = awNodes[classic]; if (!node) return null;
      if (classic in boneCache) return boneCache[classic];
      awRoot.updateMatrixWorld(true); let best = null, bl = 0;
      for (const [c, pc] of Object.entries(jointParent)) {
        if (pc !== classic) continue; const d = node.worldToLocal(awNodes[c].getWorldPosition(v3())), l = d.length();
        if (l > bl) { bl = l; best = [awNodes[c], d.normalize()]; }
      }
      return (boneCache[classic] = best);
    }
    function boneAxis(classic) {   // the twist axis in the sequence's terms (cached: it is fixed in the joint's frame)
      const b = boneOf(classic); if (!b) return null; const node = awNodes[classic], a = b[1].clone();
      if (hasAvatar) { a.applyQuaternion(node.userData.restQ); const F = frameOf(node); if (F) a.applyQuaternion(F); }
      return a.normalize();
    }
    function axisWorld(classic, v) {   // a direction in the frame the joint turns in, in the world now
      const node = awNodes[classic], F = frameOf(node), d = new THREE.Vector3(...v);
      if (F) d.applyQuaternion(F.clone().invert());
      return d.applyQuaternion(node.parent.getWorldQuaternion(new THREE.Quaternion())).normalize();
    }
    function axisFromView(classic) {   // the direction from the joint to the camera, in the frame the joint turns in
      const node = awNodes[classic]; if (!node) return null; awRoot.updateMatrixWorld(true);
      const d = camera.position.clone().sub(node.getWorldPosition(v3())).normalize().applyQuaternion(node.parent.getWorldQuaternion(new THREE.Quaternion()).invert());
      const F = frameOf(node); if (F) d.applyQuaternion(F);
      return [+d.x.toFixed(4), +d.y.toFixed(4), +d.z.toFixed(4)];
    }
    const axisGizmo = (() => {
      const g = new THREE.Group(); g.visible = false; scene.add(g);
      const thin = new THREE.TorusGeometry(1, 0.02, 6, 72), thick = new THREE.TorusGeometry(1, 0.05, 8, 72);
      const ring = (col) => { const m = new THREE.Mesh(thin, new THREE.MeshBasicMaterial({ color: col, depthTest: false, transparent: true, opacity: 0.5 })); m.renderOrder = 12; g.add(m); return m; };
      const rings = { left: ring(0xef6b6b), up: ring(0x6fcf73), fwd: ring(0x6aa8ff), view: ring(0xe8ecf1) };
      const bone = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 10), new THREE.MeshBasicMaterial({ color: 0x7fd4ff, depthTest: false, transparent: true, opacity: 0.5 })); bone.renderOrder = 12;   // light blue: not the skeleton's amber g.add(bone);
      return { g, rings, bone, thin, thick, hover: null, R: 0, at: null, boneEnd: null };
    })();
    const RING_PX = 55;
    function placeAxisGizmo() {
      const ap = P.axisPick, node = ap && awNodes[ap.joint], G = axisGizmo;
      G.g.visible = !!node; G.at = null; if (!node) return;
      awRoot.updateMatrixWorld(true);
      const wp = node.getWorldPosition(v3()), R = RING_PX * pxWorld(wp); G.R = R; G.at = wp;
      G.g.position.copy(wp);
      const look = (k) => (k === ap.axis ? 1 : (k === G.hover ? 0.95 : 0.45)), geo = (k) => (k === ap.axis || k === G.hover ? G.thick : G.thin);
      for (const k of ['left', 'up', 'fwd']) {
        const m = G.rings[k]; m.quaternion.setFromUnitVectors(Z, axisWorld(ap.joint, AXIS[k])); m.scale.setScalar(R);
        m.material.opacity = look(k); m.geometry = geo(k);
      }
      const vr = G.rings.view; vr.quaternion.copy(camera.quaternion); vr.scale.setScalar(R * 1.25); vr.material.opacity = look('view'); vr.geometry = geo('view');
      const b = boneOf(ap.joint); G.bone.visible = !!b; G.boneEnd = null;
      if (b) {
        const end = b[0].getWorldPosition(v3()), dir = end.clone().sub(wp), len = Math.min(dir.length(), R * 1.6); dir.normalize();
        G.boneEnd = wp.clone().addScaledVector(dir, len);
        G.bone.position.copy(wp).addScaledVector(dir, len / 2); G.bone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        const w = (ap.axis === 'bone' || G.hover === 'bone' ? 3 : 1.6) * pxWorld(wp); G.bone.scale.set(w, len, w); G.bone.material.opacity = look('bone');
      }
    }
    function pickAxis(clientX, clientY) {   // the ring or bone under the pointer: 'left' / 'up' / 'fwd' / 'view' / 'bone', or null
      const G = axisGizmo, ap = P.axisPick; if (!G.g.visible || !G.at) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      const scr = (p) => { const v = p.clone().project(camera); return [rect.left + (v.x + 1) / 2 * rect.width, rect.top + (1 - v.y) / 2 * rect.height]; };
      const seg = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((clientX - a[0]) * dx + (clientY - a[1]) * dy) / L)); return Math.hypot(clientX - a[0] - t * dx, clientY - a[1] - t * dy); };
      let best = null, bd = 7;
      for (const k of ['left', 'up', 'fwd']) {
        const ax = axisWorld(ap.joint, AXIS[k]), u = new THREE.Vector3().crossVectors(ax, Math.abs(ax.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize(), w = new THREE.Vector3().crossVectors(ax, u);
        let prev = null;
        for (let i = 0; i <= 48; i++) { const a = i / 48 * Math.PI * 2, p = scr(G.at.clone().addScaledVector(u, Math.cos(a) * G.R).addScaledVector(w, Math.sin(a) * G.R)); if (prev) { const d = seg(prev, p); if (d < bd) { bd = d; best = k; } } prev = p; }
      }
      const c = scr(G.at), dv = Math.abs(Math.hypot(clientX - c[0], clientY - c[1]) - RING_PX * 1.25); if (dv < bd) { bd = dv; best = 'view'; }
      if (G.boneEnd) { const d = seg(c, scr(G.boneEnd)); if (d < bd && Math.hypot(clientX - c[0], clientY - c[1]) > 12) { bd = d; best = 'bone'; } }
      return best;
    }
    renderer.domElement.addEventListener('pointermove', e => {
      if (drag && (e.buttons & 1)) return;
      const k = pickAxis(e.clientX, e.clientY); axisGizmo.hover = k;
      const j = !k && (P.jointClick || P.pickCursor) ? pickJoint(e.clientX, e.clientY) : null;   // a joint the selected tool takes a click on
      renderer.domElement.style.cursor = k || j ? 'pointer' : (P.pickCursor || '');
      renderer.domElement.title = k ? ({ left: 'around left (red)', up: 'around up (green)', fwd: 'around forward (blue)', view: 'around the direction you look along (white)', bone: 'around its bone: a twist' })[k] : (j || '');
    });
    function render() {
      drawJoints(); if (P.showJoints || P.jointsOnly) { awRoot && awRoot.updateMatrixWorld(true); sizeJointDots(); }
      if (awRoot) placeAxisGizmo();
      renderer.render(scene, camera);
      const W = renderer.domElement.clientWidth, H = renderer.domElement.clientHeight, S = 300;   // in the top-right corner
      const x = Math.round(W - S / 2 - 14 - S / 2), y = H - S;   // (the square may overhang the edge; the arrows stay inside)
      gizmo.rect = { x, top: H - y - S, S };
      gizmo.axes.rotation.y = P.turn ? Math.PI : 0;
      gizmo.cam.position.copy(camera.position).sub(orbit.target).normalize().multiplyScalar(4); gizmo.cam.up.copy(camera.up); gizmo.cam.lookAt(0, 0, 0);
      renderer.autoClear = false; renderer.setScissorTest(true); renderer.setScissor(x, y, S, S); renderer.setViewport(x, y, S, S);
      renderer.clearDepth(); renderer.render(gizmo.sc, gizmo.cam);
      renderer.setScissorTest(false); renderer.setViewport(0, 0, W, H); renderer.autoClear = true;
    }
    function adjustedLimbs() {
      const hs = P.heightScale;
      const withNudgeKeys = (l) => {   // a correction's fade needs keys inside its window, every 1/30 s
        const a = P.limbAdj[l.classic], mots = P.motions.filter(m => m.on && m.joint === l.classic && fnOf(m.expr));
        if (((!a || !a.nudges || !a.nudges.length) && !mots.length) || !l.keys.length) return l.keys;
        const ts = new Set(l.keys.map(k => k[0]));
        if (a && a.nudges) for (const n of a.nudges.filter(n => n.mode !== 'key')) for (let x = Math.max(0, n.t - n.w); x <= Math.min(duration * 1000, n.t + n.w); x += 1000 / 30) ts.add(Math.round(x));
        for (const m of mots) { for (let x = m.a * 1000; x <= m.b * 1000; x += 1000 / 30) ts.add(Math.round(x)); ts.add(Math.round(m.b * 1000)); }   // a key every 1/30 s through each motion
        return [...ts].sort((x, y) => x - y).map(tm => { const k0 = l.keys.find(k => k[0] === tm); if (k0) return k0;
          const s = sampleSeq(l.keys, tm), q = s.q.clone().normalize(), sn = Math.sqrt(Math.max(0, 1 - q.w * q.w)), sg = q.w < 0 ? -1 : 1;
          return sn < 1e-9 ? [tm, 0, 1, 0, 0, s.p.x, s.p.y, s.p.z] : [tm, sg * q.x / sn, sg * q.y / sn, sg * q.z / sn, 2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180 / Math.PI, s.p.x, s.p.y, s.p.z]; });
      };
      const moved = (l, keys) => (warpPairs(l.classic) ? keys.map(k => [Math.round(unwarp(l.classic, k[0])), ...k.slice(1)]) : keys);
      return D.seq.limbs.map(l => ({ name: l.name, classic: l.classic, keys: moved(l, withNudgeKeys(l).map(k => {
        if (P.limbAdj[l.classic] || P.motions.some(m => m.on && m.joint === l.classic)) {   // bake the limb's adjustments (and added motions) into the key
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
    const poseEuler = (q) => { const e = new THREE.Euler().setFromQuaternion(q, 'YXZ'), d = 180 / Math.PI; return [-e.x * d, e.z * d, e.y * d]; };
    const poseQ = (r) => new THREE.Quaternion().setFromEuler(new THREE.Euler(-r[0] * Math.PI / 180, r[2] * Math.PI / 180, r[1] * Math.PI / 180, 'YXZ'));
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
    return { clearTextures: () => { texObjs = {}; }, compileExpr, axisFromView, hasBone: (c) => !!boneOf(c), jointScreen, moves, levelError, jointPose, solveCorrection, textureUrl: null, get hasImages() { return texMats.length > 0; }, get slNodes() { return slNodes; }, syncSkelDist, centerX, setView: (p) => setView(p), cropSource, warp, unwarp, keyTimesOrig, P, load, layout, update, render, clearance, clearanceOf, jointHeight, pickJoint, drawJoints, limbNow, limbKeyTimes, endNames, bridgeFor, get limbs() { return Object.keys(awNodes); }, srcLowest, adjustedLimbs, restSoleOffsets, poseJump, keyTimes, sample, get last() { return last; }, get downFoot() { return downFoot; }, get duration() { return duration; }, get D() { return D; },
             get hasSource() { return !!(D && D.source && D.source.duration > 0); }, get pelvisMoves() { const l = seqByClassic['pelvis']; return !!(l && l.keys.some(k => Math.abs(k[6] - pelvisMeanY) > 1e-4)); } };
  })();

  Object.assign(limbo.Viewer, { V });
})();
