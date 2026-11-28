/* limbo browser app: viewer (three.js) + converter (the Python package via Pyodide). */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const PYODIDE_URL = new URL('vendor/pyodide/', location.href).href;
  const BUILD = (document.querySelector('meta[name="limbo-build"]') || {}).content || '';
  const versioned = (path) => BUILD ? path + '?v=' + BUILD : path;   // the build stamps bundle and data fetches so a cached copy never pairs with a new page
  const status = (msg, isError) => { const el = $('status'); el.textContent = msg || ''; el.className = isError ? 'error' : ''; };

  // ------------------------------------------------------------------ start-up splash
  const SPLASH = [['list', 'Fetching the avatar list'], ['py', 'Starting Python in the page'], ['code', "Loading limbo's code"],
                  ['avatar', 'Loading the avatar'], ['seq', 'Loading its walk'], ['fit', 'Fitting the walk to the avatar']];
  const splash = { done: new Set(), now: null, t0: performance.now(), stepT: performance.now(), over: false };
  (function drawSplash() { const ol = $('splash-steps'); for (const [k, txt] of SPLASH) { const li = document.createElement('li'); li.dataset.k = k; li.innerHTML = `<span>${txt}</span><span class="t"></span>`; ol.append(li); } })();
  function splashStep(k, text) {
    if (splash.over) return;
    if (splash.now && splash.now !== k) splashDoneStep(splash.now);
    splash.now = k; splash.stepT = performance.now();
    const li = $('splash-steps').querySelector(`li[data-k="${k}"]`); if (!li) return;
    li.className = 'now'; if (text) li.firstChild.textContent = text;
    $('splash-fill').style.width = (100 * splash.done.size / SPLASH.length + 100 / SPLASH.length / 3) + '%';
  }
  function splashDoneStep(k) {
    const li = $('splash-steps').querySelector(`li[data-k="${k}"]`); if (!li || splash.done.has(k)) return;
    splash.done.add(k); li.className = 'done'; li.lastChild.textContent = ((performance.now() - splash.stepT) / 1000).toFixed(1) + ' s';
    $('splash-fill').style.width = (100 * splash.done.size / SPLASH.length) + '%';
  }
  function splashEnd() {
    if (splash.over) return; splash.over = true;
    if (splash.now) splashDoneStep(splash.now);
    $('splash-fill').style.width = '100%';
    setTimeout(() => { $('splash').classList.add('gone'); setTimeout(() => { $('splash').hidden = true; }, 400); }, 250);
  }
  function splashFail(msg) {
    if (splash.over) return;
    $('splash-error').textContent = msg + ' The stick figure stands in; you can still load files of your own.'; $('splash-error').hidden = false;
    $('splash-go').hidden = false; $('splash-go').onclick = splashEnd;
  }

  // ------------------------------------------------------------------ Python bridge
  let pyodide = null, web = null, pyLoading = null;
  async function python() {
    if (web) return web;
    if (pyLoading) return pyLoading;
    pyLoading = (async () => {
      status('Starting the converter…'); splashStep('py');
      if (!window.loadPyodide) {
        await new Promise((res, rej) => { const s = document.createElement('script'); s.src = PYODIDE_URL + 'pyodide.js'; s.onload = res; s.onerror = () => rej(new Error('vendor/pyodide is missing: run tools/fetch_vendor.py once')); document.head.appendChild(s); });
      }
      pyodide = await loadPyodide({ indexURL: PYODIDE_URL });
      splashStep('code');
      const zip = await fetch(versioned('limbo.zip'));
      if (!zip.ok) throw new Error('limbo.zip is missing next to the page (run tools/build_app.py)');
      pyodide.unpackArchive(await zip.arrayBuffer(), 'zip');
      pyodide.runPython("import sys; sys.path.insert(0, '.')");
      web = pyodide.pyimport('limbo.web');
      status('');
      return web;
    })();
    try { return await pyLoading; } catch (e) { pyLoading = null; status(e.message, true); throw e; }
  }
  const toJs = (proxy) => { const v = proxy.toJs({ dict_converter: Object.fromEntries }); if (proxy.destroy) proxy.destroy(); return v; };
  function pyErr(e) { const m = String(e.message || e); const i = m.lastIndexOf('Error: '); return i >= 0 ? m.slice(i + 7).trim() : m; }

  // ------------------------------------------------------------------ state
  const S = { source: null, avatarId: '', avatars: {}, D: null, direction: null };

  // ------------------------------------------------------------------ viewer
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
    let press = null;   // a click (not a drag) on the view toggles playback
    renderer.domElement.addEventListener('pointerdown', e => {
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
          if (hit) window.dispatchEvent(new CustomEvent('limbo-pick', { detail: hit })); else $('play').click();
        }
      }
      press = null;
    });
    window.addEventListener('pointermove', e => { if (press) press.moved = Math.max(press.moved, Math.hypot(e.clientX - press.x, e.clientY - press.y)); });
    window.addEventListener('pointerup', () => { drag = null; });
    window.addEventListener('pointermove', e => {
      if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
      if (drag.pan) pan(dx, dy); else { orbit.theta -= dx * 0.008; orbit.phi = Math.min(3.05, Math.max(0.05, orbit.phi - dy * 0.008)); placeCamera(); }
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
    document.querySelectorAll('#views button').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
    function resize() { const w = view.clientWidth, h = view.clientHeight; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }
    window.addEventListener('resize', resize); resize(); placeCamera();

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
    function motionsFor(classic, kind) { return P.motions.filter(m => m.on && m.joint === classic && m.kind === kind && fnOf(m.expr)); }
    function motionValue(m, ts) {
      const u = Math.min(1, Math.max(0, (ts - m.a) / Math.max(1e-6, m.b - m.a)));
      const v = fnOf(m.expr)(u, ts, (j, comp) => jointValue(j || m.joint, comp, ts)); return isFinite(v) ? v : 0;
    }
    function motionRot(classic, ts) {
      let q = null;
      for (const m of motionsFor(classic, 'rot')) { const r = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...AXIS[m.axis]), ROT_SIGN[m.axis] * motionValue(m, ts) * Math.PI / 180); q = q ? r.multiply(q) : r; }
      return q;
    }
    function motionPos(classic, ts) {
      let v = null;
      for (const m of motionsFor(classic, 'pos')) { const d = new THREE.Vector3(...AXIS[m.axis]).multiplyScalar(motionValue(m, ts) / 100); v = v ? v.add(d) : d; }
      return v;
    }
    const motionsOn = (forSave) => P.motions.length && !(P.hideMotions && !forSave);
    function scaleRot(classic, q, forSave = false, tms = null) {
      const mq = tms != null && motionsOn(forSave) ? motionRot(classic, tms / 1000) : null;
      const out0 = scaleRotLimb(classic, q, forSave, tms);
      return mq ? mq.multiply(out0) : out0;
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
      const out = adjPosLimb(classic, p, forSave, tms), mv = tms != null && motionsOn(forSave) ? motionPos(classic, tms / 1000) : null;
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
    const P = { motions: [], hideMotions: false, bob: 1, lift: 0, floorOff: 0, hideFloor: false, hideBridge: false, srcBob: 1, heightScale: 1, plantCurve: null, PLANT_N: 70, turn: false, lock: false, limbAdj: {}, selected: null, jointsOnly: false, bridge: null };
    function dispose(root) { if (!root) return; root.traverse(o => { if (o.geometry && o.geometry !== jointGeom) o.geometry.dispose(); }); scene.remove(root); }

    function load(data) {
      texMats = []; restAv = null;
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
      boneLines.visible = show; skelRoot.visible = show;
      for (const m of jointMarks) { const c = m.userData.classic, still = !moves(c);
        m.material.color.setHex(c === P.selected ? 0xffffff : (still ? 0x6b7385 : (P.limbAdj[c] ? 0x7fd4ff : 0xf2b134))); m.material.opacity = still && c !== P.selected ? 0.6 : 0.95; }
      if (!show) return;
      awRoot.updateMatrixWorld(true);
      const off = skelOffsetVec(), wp = new THREE.Vector3(), wq = new THREE.Quaternion();
      for (const m of jointMarks) { const n = m.userData.node, jg = m.userData.group; n.getWorldPosition(wp); n.getWorldQuaternion(wq); jg.position.copy(wp).add(off); jg.quaternion.copy(wq); }
      const sel = jointMarks.find(m => m.userData.classic === P.selected);
      ringGroup.visible = !!sel; if (sel) { ringGroup.position.copy(sel.userData.group.position); ringGroup.quaternion.copy(sel.userData.group.quaternion); }
      const mc = P.selected && P.mirrorShown ? (P.selected.startsWith('lf') ? 'rt' + P.selected.slice(2) : (P.selected.startsWith('rt') ? 'lf' + P.selected.slice(2) : null)) : null;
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
    function clearance() {   // metres above the floor of the selected part, measured the selected way (Infinity when absent)
      const { low, ankle, tilt } = lowestGroups();
      last = { L: low.L, R: low.R, body: low.body, tiltL: tilt.L, tiltR: tilt.R, soleL: ankle.L - soleOffset.L, soleR: ankle.R - soleOffset.R };
      const footVal = (side) => P.measure === 'joint' ? last['sole' + side] : low[side];
      if (P.part === 'left') return footVal('L');
      if (P.part === 'right') return footVal('R');
      if (P.part === 'all') return Math.min(low.body, low.L, low.R);
      // either foot: the one that is down, i.e. whose joint is lower (a swinging toe may dip below the planted sole);
      // for "highest" the one that is up
      downFoot = (P.extreme === 'highest' ? last.soleL >= last.soleR : last.soleL <= last.soleR) ? 'L' : 'R';
      return footVal(downFoot);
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
    function render() {
      drawJoints(); if (P.showJoints || P.jointsOnly) { awRoot && awRoot.updateMatrixWorld(true); sizeJointDots(); }
      renderer.render(scene, camera);
      const W = renderer.domElement.clientWidth, H = renderer.domElement.clientHeight, S = 300;   // top-right, centred over the "top" view button
      const cr = renderer.domElement.getBoundingClientRect(), tb = document.querySelector('#views button[data-view=top]');
      const cx = tb ? tb.getBoundingClientRect().left + tb.offsetWidth / 2 - cr.left : W - S / 2 - 14;
      const x = Math.round(cx - S / 2), y = H - S - 34;   // right under the view buttons (the square may overhang the edge; the arrows stay inside)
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
    return { clearTextures: () => { texObjs = {}; }, compileExpr, moves, levelError, jointPose, solveCorrection, textureUrl: null, get hasImages() { return texMats.length > 0; }, get slNodes() { return slNodes; }, syncSkelDist, centerX, setView: (p) => setView(p), cropSource, warp, unwarp, keyTimesOrig, P, load, layout, update, render, clearance, pickJoint, drawJoints, limbNow, limbKeyTimes, endNames, bridgeFor, get limbs() { return Object.keys(awNodes); }, srcLowest, adjustedLimbs, restSoleOffsets, poseJump, keyTimes, sample, get last() { return last; }, get downFoot() { return downFoot; }, get duration() { return duration; }, get D() { return D; },
             get hasSource() { return !!(D && D.source && D.source.duration > 0); }, get pelvisMoves() { const l = seqByClassic['pelvis']; return !!(l && l.keys.some(k => Math.abs(k[6] - pelvisMeanY) > 1e-4)); } };
  })();

  // ------------------------------------------------------------------ playback + checks
  let playing = true, speed = 1, t = 0, last = performance.now(), lastMomentKey = '';
  let worstLow = Infinity, worstHigh = -Infinity, lastLow = Infinity, worstT = 0, bestT = 0, verdictTimer = null, hintTimer = null, hintValue = null, lastShownMs = -1;
  const sg = (x) => (x >= 0 ? '+' : '\u2212') + Math.abs(x).toFixed(3);
  // where playback loops back: after a previewed bridge; with Loop seam's 'show original' before any bridge (an applied
  // bridge is the clip's last few ms when playing to the end)
  function shownBridge() { return V.P.hideBridge ? null : V.P.bridge; }
  function appliedTail() { return V.P.hideBridge && S.ops && S.ops.length && R.b == null ? S.ops[S.ops.length - 1].ms / 1000 : 0; }
  function playEnd() { const br = shownBridge(); return br ? rangeEnd() + br.ms / 1000 : Math.max(R.a + 0.01, rangeEnd() - appliedTail()); }
  // 'here' works on the moment shown (playing or not); the preview beside it follows that moment, live
  function syncHere() { const auto = isAuto(); $('setfloor').disabled = auto; updateHereHint(true); }
  let hintAt = 0, hintT = -1;
  function updateHereHint(force = false) {
    const hint = $('here-hint');
    if (isAuto()) { hint.textContent = 'not used while snapping'; return; }
    if ($('g-floor').hidden || (!force && (t === hintT || performance.now() - hintAt < 80))) return;
    hintAt = performance.now(); hintT = t;
    readWords(); const ch = floorGap(); if (!isFinite(ch)) { hint.textContent = ''; return; }
    hint.textContent = Math.abs(ch) < 0.0005 ? 'on the floor here' : 'moves the floor ' + (ch > 0 ? 'up ' : 'down ') + Math.abs(ch * 100).toFixed(1) + ' cm';
  }
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = (now - last) / 1000; last = now;
    if (!V.D) return;
    const dur = V.duration;
    const a = R.a, b = playEnd();   // a previewed bridge plays after the end bracket
    if (seamPlay) t = seamPlayTime(dt);
    else if (playing) { t += dt * speed; if (t > b) t = a + ((t - b) % Math.max(1e-6, b - a)); }
    if (t < a) t = a; if (t > b) t = b;
    $('playhead').style.left = (Math.min(t, dur) / dur * 100) + '%'; $('curve-head').style.left = (Math.min(t, dur) / dur * 100) + '%'; $('lane-head').style.left = $('curve-head').style.left;
    $('time').textContent = String(Math.round(t * 1000)).padStart(5, ' ') + ' / ' + Math.round(dur * 1000) + ' ms';
    V.layout(); V.update(t);
    if (V.P.selected && !$('limb-panel').hidden) { const key = (playing ? 'p' : 's') + Math.round(t * 1000); if (key !== lastMomentKey) { lastMomentKey = key; showMoment(); if (panelTab === 'key') drawTicks(); } }

    const c = V.clearance();
    if (isFinite(c)) { worstLow = Math.min(worstLow, c); worstHigh = Math.max(worstHigh, c);
    }
    V.render();
    updateHereHint();   // after drawing: it measures at the same moment and leaves the pose as it was
  }
  requestAnimationFrame(frame);

  // ------------------------------------------------------------------ timeline: the part that plays and is saved
  const R = { a: 0, b: null, keys: [] };            // seconds; b null = to the end
  const rangeEnd = () => (R.b == null ? V.duration : R.b);
  const MIN_SPAN = 1 / 30;
  function resetRange() { R.a = 0; R.b = null; R.keys = V.D ? V.keyTimes() : []; drawTicks(); updateRange(false); }
  function drawTicks() {
    const cv = $('ticks'), tr = $('track'); if (!V.D) return;
    drawCurves();
    const w = tr.clientWidth, h = tr.clientHeight, dpr = window.devicePixelRatio || 1;
    cv.width = Math.max(1, Math.round(w * dpr)); cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(141,153,171,.75)'; const dur = V.duration, seen = new Set();
    for (const k of R.keys) { const x = Math.round(k / dur * w); if (seen.has(x)) continue; seen.add(x); g.fillRect(x, 15, 1, 5); }
    drawLane();
  }
  function drawLane() {   // the selected limb's keys and corrections, above the track; the track itself only scrubs
    const cv = $('keylane'), w = cv.clientWidth, h = cv.clientHeight, dpr = window.devicePixelRatio || 1; if (!V.D || w < 10) return;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const dur = V.duration, sel = V.P.selected;
    g.fillStyle = 'rgba(141,153,171,.12)'; g.fillRect(0, h / 2 - 0.5, w, 1);
    const say = (txt) => { g.fillStyle = 'rgba(141,153,171,.75)'; g.font = '10px system-ui, sans-serif'; g.textBaseline = 'middle'; g.fillText(txt, 4, h / 2 + 0.5); };
    if (!sel) { say('click a joint to see and move its keys here'); return; }
    if (!V.moves(sel)) { say(sel + ' has no keys: this sequence does not move it'); return; }
    if (!$('limb-panel').hidden) {   // what the open tab reaches
      if (panelTab === 'global') { g.fillStyle = 'rgba(242,177,52,.16)'; g.fillRect(R.a / dur * w, 0, (rangeEnd() - R.a) / dur * w, h); }
      else if (keyMode()) { const k = nearestKey(sel, t * 1000); if (k) { const lo = (k.aLo != null ? k.aLo : k.at) / 1000, hi = (k.aHi != null ? k.aHi : k.at) / 1000;
        g.fillStyle = 'rgba(127,212,255,.2)'; g.fillRect(lo / dur * w, 0, (hi - lo) / dur * w, h); } }
      else { const wd = num('lp-nw', 200) / 1000; g.fillStyle = 'rgba(127,212,255,.2)'; g.fillRect((t - wd) / dur * w, 0, 2 * wd / dur * w, h); }
    }
    g.fillStyle = LIMB_COLOR;   // the selected limb's own keyframes, in the limb panel's colour
    for (const k of V.limbKeyTimes(sel)) g.fillRect(Math.round(k / dur * w) - 1, 3, 3, h - 6);
    const a = V.P.limbAdj[sel];
    if (a && a.nudges) for (const n of a.nudges) {   // its corrections: a diamond and the fade span
      const x = V.unwarp(sel, n.t) / 1000 / dur * w, half = (n.w || 0) / 1000 / dur * w;
      g.fillStyle = 'rgba(127,212,255,.25)'; g.fillRect(x - half, h / 2 - 2, 2 * half, 4);
      g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(x, h / 2 - 5); g.lineTo(x + 5, h / 2); g.lineTo(x, h / 2 + 5); g.lineTo(x - 5, h / 2); g.closePath(); g.fill();
    }
  }
  new ResizeObserver(drawTicks).observe($('track'));
  new ResizeObserver(drawLane).observe($('keylane'));
  // the transport area's height drives where the floor bar sits
  new ResizeObserver(() => document.documentElement.style.setProperty('--transport-h', $('transport').offsetHeight + 'px')).observe($('transport'));
  // curves: the selected limb over the clip (tilt red, yaw green, roll blue; or position), keys as dots, the original faint
  function drawCurves() {
    const box = $('curves'), c = V.P.selected;
    if (!V.D || !c) { box.hidden = true; return; }
    box.hidden = false;
    const cv = $('curve-cv'), w = box.clientWidth, h = box.clientHeight, dpr = window.devicePixelRatio || 1; if (w < 10) return;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const dur = V.duration, N = Math.min(400, Math.max(60, Math.round(w / 2)));
    const sample = (orig) => { const keep = V.P.showOriginal; V.P.showOriginal = orig; const out = [];
      for (let i = 0; i <= N; i++) { const n = V.limbNow(c, dur * 1000 * i / N); out.push(n ? [n.fwd, n.turn, n.side, n.left, n.up, n.ahead] : null); }
      V.P.showOriginal = keep; return out; };
    const cur = sample(false); if (!cur[0]) { box.hidden = true; return; }
    const adjusted = !!V.P.limbAdj[c], orig = adjusted ? sample(true) : null;
    const range = (arr, i) => { let lo = Infinity, hi = -Infinity; for (const v of arr) { lo = Math.min(lo, v[i]); hi = Math.max(hi, v[i]); } return hi - lo; };
    const rotSpan = Math.max(range(cur, 0), range(cur, 1), range(cur, 2)), posSpan = Math.max(range(cur, 3), range(cur, 4), range(cur, 5));
    const usePos = rotSpan < 1 && posSpan > 0.5, idx = usePos ? [3, 4, 5] : [0, 1, 2];
    const cols = ['#ef6b6b', '#6fcf73', '#6aa8ff'];   // x red, y green, z blue: tilt, yaw, roll / left, up, forward
    let m = usePos ? 1 : 5; for (const arr of [cur, orig]) if (arr) for (const v of arr) for (const i of idx) m = Math.max(m, Math.abs(v[i]));
    const X = (i) => i / N * w, Y = (v) => h / 2 - v / m * (h / 2 - 4);
    g.fillStyle = 'rgba(10,13,19,.35)';   // outside the brackets
    g.fillRect(0, 0, R.a / dur * w, h); g.fillRect(rangeEnd() / dur * w, 0, w - rangeEnd() / dur * w, h);
    g.strokeStyle = 'rgba(141,153,171,.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
    const line = (arr, i, col, alpha, dash) => { g.strokeStyle = col; g.globalAlpha = alpha; g.setLineDash(dash); g.lineWidth = 1.5; g.beginPath();
      arr.forEach((v, k) => { const x = X(k), y = Y(v[i]); if (k) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); g.globalAlpha = 1; g.setLineDash([]); };
    if (orig) idx.forEach((i, j) => line(orig, i, cols[j], 0.35, [3, 3]));
    idx.forEach((i, j) => line(cur, i, cols[j], 1, []));
    g.fillStyle = LIMB_COLOR;   // the limb's keys, on its curves
    for (const kt of V.limbKeyTimes(c)) { const n = V.limbNow(c, kt * 1000); if (!n) continue; const vals = [n.fwd, n.turn, n.side, n.left, n.up, n.ahead];
      for (const i of idx) { g.beginPath(); g.arc(kt / dur * w, Y(vals[i]), 1.8, 0, 2 * Math.PI); g.fill(); } }
    $('curve-legend').innerHTML = (usePos ? '<span style="color:#ef6b6b">left</span> <span style="color:#6fcf73">up</span> <span style="color:#6aa8ff">fwd</span> · ±' + m.toFixed(1) + ' cm'
                                          : '<span style="color:#6fcf73">yaw</span> <span style="color:#ef6b6b">tilt</span> <span style="color:#6aa8ff">roll</span> · ±' + m.toFixed(0) + '°') + (orig ? ' · faint: original' : '');
  }
  new ResizeObserver(() => drawCurves()).observe($('timeline'));
  const LIMB_COLOR = '#7fd4ff';
  // the key lane: drag one of the selected limb's keys to move it in time; click anywhere else to go there
  $('keylane').addEventListener('pointerdown', e => {
    if (!V.D || e.button !== 0) return; e.preventDefault();
    const lane = $('keylane'), r = lane.getBoundingClientRect(), dur = V.duration, c = V.P.selected;
    let hit = -1, bd = 6;
    if (c) V.limbKeyTimes(c).forEach((k, i) => { const d = Math.abs(r.left + k / dur * r.width - e.clientX); if (d < bd) { bd = d; hit = i; } });
    lane.setPointerCapture(e.pointerId);
    if (hit >= 0) {
      const orig = V.keyTimesOrig(c)[hit];
      const mv = (ev) => { moveKey(c, orig, timeAt(ev.clientX) * 1000); showTip(ev.clientX, 'key → ' + Math.round(V.unwarp(c, orig)) + ' ms'); };
      showTip(e.clientX, 'key ' + Math.round(V.unwarp(c, orig)) + ' ms');
      const up = () => { hideTip(); lane.removeEventListener('pointermove', mv); lane.removeEventListener('pointerup', up);
        if (document.activeElement) document.activeElement.blur(); seek(V.unwarp(c, orig) / 1000); showMoment(); drawTicks(); };   // the playhead follows the dragged key
      lane.addEventListener('pointermove', mv); lane.addEventListener('pointerup', up);
      return;
    }
    const go = (ev) => { seek(timeAt(ev.clientX)); if (c) showMoment(); drawTicks(); showTip(ev.clientX, timeTip()); };   // empty lane: scrub like the track
    go(e);
    const up = () => { hideTip(); lane.removeEventListener('pointermove', go); lane.removeEventListener('pointerup', up); };
    lane.addEventListener('pointermove', go); lane.addEventListener('pointerup', up);
  });
  function updateRange(changed = true) {
    if (!V.D) return;
    const dur = V.duration, a = R.a, b = rangeEnd(), pct = (x) => (x / dur * 100) + '%';
    $('h-in').style.left = pct(a); $('h-out').style.left = pct(b);
    $('cut-l').style.width = pct(a); $('cut-r').style.width = ((dur - b) / dur * 100) + '%';
    $('span').style.left = pct(a); $('span').style.width = ((b - a) / dur * 100) + '%';
    if (document.activeElement !== $('r-in')) $('r-in').value = Math.round(a * 1000);
    if (document.activeElement !== $('r-out')) $('r-out').value = Math.round(b * 1000);
    $('r-in').max = $('r-out').max = Math.round(dur * 1000);
    $('r-dur').textContent = Math.round(dur * 1000);
    const full = a <= 1e-6 && b >= dur - 1e-6;
    $('r-reset').hidden = full;
    if (V.P.bridge && (Math.abs(V.P.bridge.a - a) > 1e-6 || Math.abs(V.P.bridge.b - b) > 1e-6)) V.P.bridge = null;   // moved a bracket: the bridge no longer fits
    renderSeam();
    $('h-in').setAttribute('aria-valuenow', Math.round(a * 1000)); $('h-out').setAttribute('aria-valuenow', Math.round(b * 1000));
    if (t < a || t > b) t = Math.min(Math.max(t, a), b);
    if (changed) { resetWorst(); scheduleVerdict(); scheduleHint(); scheduleLevel(); }
  }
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
  function afterBridge() { renderSeam(); resetWorst(); scheduleVerdict(); }
  function applyBridge() {   // make the previewed bridge part of the clip: cut to the brackets, add the bridge, timeline grows
    const br = V.P.bridge; if (!br || !V.D) return;
    const op = { a: br.a, b: br.b, ms: br.ms, before: structuredClone({ limbAdj: V.P.limbAdj, motions: V.P.motions }) }; (S.ops = S.ops || []).push(op);
    V.P.motions = V.P.motions.map(m => ({ ...m, a: Math.max(0, m.a - op.a), b: Math.min(op.b - op.a, m.b - op.a) })).filter(m => m.b > m.a);
    for (const a of Object.values(V.P.limbAdj)) if (a.nudges) a.nudges = a.nudges.map(n => ({ ...n, t: n.t - Math.round(op.a * 1000), lo: n.lo != null ? n.lo - Math.round(op.a * 1000) : n.lo, hi: n.hi != null ? n.hi - Math.round(op.a * 1000) : n.hi }))
      .filter(n => n.t >= 0 && n.t <= Math.round((op.b - op.a) * 1000));
    for (const a of Object.values(V.P.limbAdj)) if (a.retimes) a.retimes = a.retimes.map(r => ({ orig: r.orig - Math.round(op.a * 1000), to: r.to - Math.round(op.a * 1000) })).filter(r => r.orig >= 0 && r.orig <= Math.round((op.b - op.a) * 1000));
    show(bakeOne(V.D, op), true); status('Bridge applied: the clip is now ' + V.D.seq.duration_ms + ' ms.');
  }
  function undoBridge() {
    if (!S.ops || !S.ops.length || !S.baseD) return;
    const op = S.ops.pop(); if (op.before) { V.P.limbAdj = op.before.limbAdj; V.P.motions = op.before.motions; }
    V.load(structuredClone(S.baseD)); let D = V.D;
    for (const op of S.ops) { D = bakeOne(D, op); V.load(D); }
    show(D, true); status('Bridge undone.');
  }

  // ------------------------------------------------------------------ loop seam panel: look at end and start, fix a missing step
  let seamAltTimer = null, seamPlay = null;
  function stopSeamModes() { clearInterval(seamAltTimer); seamAltTimer = null; $('sp-alt').checked = false; seamPlay = null; $('sp-play').setAttribute('aria-pressed', 'false'); }
  function openSeam() { if ($('t-seam').getAttribute('aria-pressed') !== 'true') $('t-seam').click(); }
  function showSeamEnd(which) { playing = false; $('play').textContent = 'Play'; seamPlay = null; $('sp-play').setAttribute('aria-pressed', 'false');
    t = which === 'end' ? playEnd() : R.a; }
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
      row.onclick = () => { const l = V.D.seq.limbs.find(x => x.name === j.limb); if (l && V.limbs.includes(l.classic)) { $('bones').checked = true; V.layout(); selectLimb(l.classic); renderSeamPanel(); } };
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
    if (on) { seamPlay = { p: 0 }; playing = false; $('play').textContent = 'Play'; $('sp-play').setAttribute('aria-pressed', 'true'); }
  });
  function seamPlayTime(dt) {   // the last moments into the first, at the chosen speed, looping
    const win = Math.max(0.02, (parseFloat($('sp-win').value) || 150) / 1000);
    const W = Math.min(win, (playEnd() - R.a) / 2), br = shownBridge() ? shownBridge().ms / 1000 : 0, total = 2 * W + br;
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
  function timeAt(clientX) { const r = $('track').getBoundingClientRect(); return Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * V.duration; }
  function snap(ts, free) {
    if (free || !R.keys.length) return ts;
    const pxPerS = $('track').clientWidth / V.duration; let best = ts, bd = 8 / pxPerS;
    for (const k of R.keys) { const d = Math.abs(k - ts); if (d < bd) { bd = d; best = k; } }
    return best;
  }
  function setEdge(which, ts) {
    const dur = V.duration;
    if (which === 'in') R.a = Math.min(Math.max(0, ts), rangeEnd() - MIN_SPAN);
    else { const b = Math.max(Math.min(dur, ts), R.a + MIN_SPAN); R.b = b >= dur - 1e-6 ? null : b; }
    updateRange();
  }
  function seek(ts) { stopSeamModes(); t = Math.min(Math.max(ts, R.a), rangeEnd()); playing = false; $('play').textContent = 'Play'; }
  // a label above the timeline, centred on the pointer while dragging; its width is fixed for the clip (equal-width digits)
  function showTip(clientX, text) {
    const tip = $('scrubtip'), tr = $('track').getBoundingClientRect(), digits = String(Math.round(V.duration * 1000)).length;
    tip.style.width = (2 * digits + 9) + 'ch'; tip.textContent = text; tip.hidden = false;
    const w = tip.offsetWidth, x = Math.min(window.innerWidth - w - 6, Math.max(6, clientX - w / 2));
    tip.style.left = x + 'px'; tip.style.top = (tr.top - tip.offsetHeight - 30) + 'px';
  }
  function hideTip() { $('scrubtip').hidden = true; }
  const timeTip = () => (outsidePress ? 'Shift+click: play all' : Math.round(t * 1000) + ' / ' + Math.round(V.duration * 1000) + ' ms');
  let outsidePress = false;   // the pointer is outside the part that plays (the playhead stops at its nearest end)
  $('track').addEventListener('pointermove', e => { if (V.D && e.buttons) { const x = timeAt(e.clientX); outsidePress = x < R.a - 1e-3 || x > rangeEnd() + 1e-3; } }, true);
  $('track').addEventListener('pointerdown', e => { if (V.D) { const x = timeAt(e.clientX); outsidePress = !e.shiftKey && (x < R.a - 1e-3 || x > rangeEnd() + 1e-3); } }, true);
  function dragWith(el, onMove, onEnd, label) {
    el.addEventListener('pointerdown', e => {
      if (!V.D || e.button !== 0) return; e.preventDefault(); e.stopPropagation();
      el.setPointerCapture(e.pointerId); el.classList.add('drag'); onMove(e); if (label) showTip(e.clientX, label());
      const mv = (ev) => { onMove(ev); if (label) showTip(ev.clientX, label()); }, up = () => { hideTip(); el.classList.remove('drag'); el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); if (onEnd) onEnd(); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
  }
  dragWith($('h-in'), e => setEdge('in', snap(timeAt(e.clientX), e.altKey)), null, () => 'start ' + Math.round(R.a * 1000) + ' ms');
  dragWith($('h-out'), e => setEdge('out', snap(timeAt(e.clientX), e.altKey)), null, () => 'end ' + Math.round(rangeEnd() * 1000) + ' ms');
  dragWith($('playhead'), e => seek(timeAt(e.clientX)), () => { justSet = false; renderResult(); }, timeTip);
  dragWith($('track'), e => seek(timeAt(e.clientX)), () => { justSet = false; renderResult(); }, timeTip);
  function stepKey(ts, dir) {   // next keyframe after (dir 1) or before (dir -1) ts
    if (dir > 0) { for (const k of R.keys) if (k > ts + 1e-6) return k; return V.duration; }
    for (let i = R.keys.length - 1; i >= 0; i--) if (R.keys[i] < ts - 1e-6) return R.keys[i]; return 0;
  }
  for (const [id, which] of [['h-in', 'in'], ['h-out', 'out']]) $(id).addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault();
    const dir = e.key === 'ArrowRight' ? 1 : -1, cur = which === 'in' ? R.a : rangeEnd();
    setEdge(which, e.altKey ? cur + dir * 0.01 : stepKey(cur, dir));
  });
  $('playhead').addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault();
    seek(t + (e.key === 'ArrowRight' ? 1 : -1) / 30); justSet = false; renderResult();
  });
  $('r-in').addEventListener('change', e => setEdge('in', (parseFloat(e.target.value) || 0) / 1000));
  $('r-out').addEventListener('change', e => setEdge('out', (parseFloat(e.target.value) || 0) / 1000));
  // dragging the words 'Plays' and 'to' moves the brackets live (typing still waits for Enter or leaving the box)
  $('r-in').addEventListener('input', e => { if (!e.isTrusted) setEdge('in', (parseFloat(e.target.value) || 0) / 1000); });
  $('r-out').addEventListener('input', e => { if (!e.isTrusted) setEdge('out', (parseFloat(e.target.value) || 0) / 1000); });
  // Shift + drag on the timeline selects the part that plays (snapping to keys; Alt for any time)
  $('track').addEventListener('pointerdown', e => {
    if (!V.D || e.button !== 0 || !e.shiftKey) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const tr = $('track'); tr.setPointerCapture(e.pointerId);
    const anchor = snap(timeAt(e.clientX), e.altKey), dur = V.duration, x0 = e.clientX; let dragged = false;
    const mv = (ev) => {
      if (Math.abs(ev.clientX - x0) > 3) dragged = true; if (!dragged) { showTip(ev.clientX, 'play all'); return; }
      const cur = snap(timeAt(ev.clientX), ev.altKey), lo = Math.min(anchor, cur), hi = Math.max(anchor, cur);
      showTip(ev.clientX, 'plays ' + Math.round(lo * 1000) + '–' + Math.round(hi * 1000) + ' ms');
      if (hi - lo < MIN_SPAN) return;
      R.a = lo; R.b = hi >= dur - 1e-6 ? null : hi; updateRange();
    };
    const up = () => {
      hideTip(); tr.removeEventListener('pointermove', mv); tr.removeEventListener('pointerup', up); tr.removeEventListener('pointercancel', up);
      if (!dragged) { R.a = 0; R.b = null; updateRange(); }   // Shift+click without dragging: the whole clip again
    };
    tr.addEventListener('pointermove', mv); tr.addEventListener('pointerup', up); tr.addEventListener('pointercancel', up);
    mv(e);
  }, true);
  $('r-reset').addEventListener('click', () => { R.a = 0; R.b = null; updateRange(); });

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
  // ------------------------------------------------------------------ limb panel: scale how far one limb moves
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
  const num = (id, dflt = 0) => { const v = parseFloat($(id).value); return isFinite(v) ? v : dflt; };
  function selectLimb(c) {
    $('lp-undo').hidden = true; $('lp-level').hidden = !/^(lf|rt)ankle$/.test(c || '');
    V.P.selected = c; const lp = $('limb-panel'); lp.hidden = !c; if (!c) { V.drawJoints(); drawTicks(); return; }
    const a = { ...NEUTRAL, ...(V.P.limbAdj[c] || {}) }, mir = mirrorOf(c), hasMir = mir && V.limbs.includes(mir);
    $('lp-name').textContent = c; $('lp-both-label').hidden = !hasMir; $('lp-mirror').textContent = mir || '';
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
  const momentOrig = () => { const c = V.P.selected; if (keyMode() && c) { const k = nearestKey(c, t * 1000); if (k) return k.t; } return Math.round(c ? V.warp(c, t * 1000) : t * 1000); };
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
    renderLimbList(); V.drawJoints(); drawTicks(); resetWorst(); justSet = false; renderSeam();
    if (plantOn()) computePlant(); scheduleVerdict(); scheduleHint();
  }
  // tools: the floor and skip bars open from buttons in the top-left corner (remembered in this browser)
  function syncTools() {
    for (const [btn, grp] of [['t-floor', 'g-floor'], ['t-skip', 'g-skip'], ['t-seam', 'seam-panel'], ['t-mot', 'g-mot'], ['t-act', 'g-act'], ['t-set', 'g-set']]) $(grp).hidden = $(btn).getAttribute('aria-pressed') !== 'true';
    if ($('seam-panel').hidden) stopSeamModes(); else renderSeamPanel();
    syncFloor();
    placeWindows();
  }
  // the floor and skip windows stack under their buttons; the limb panel opens beside them (or below, if there is no room);
  // a window that was dragged stays where it was put
  let winOrder = ['g-skip', 'g-floor', 'seam-panel', 'g-mot', 'g-act', 'g-set'];
  // the window opened or clicked last is drawn in front of the others
  let zTop = 10;
  function raise(w) { if (w && w.style.zIndex != zTop) w.style.zIndex = ++zTop; }
  document.querySelectorAll('.floatpanel').forEach(w => w.addEventListener('pointerdown', () => raise(w), true));
  new MutationObserver(ms => { for (const m of ms) if (!m.target.hidden && m.target.classList.contains('floatpanel')) raise(m.target); })   // windows only: a raised container would trap its windows in its own layer
    .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });   // top to bottom: the one opened last goes on top
  function placeWindows() {
    const tl = $('tools'); let y = tl.hidden ? 46 : tl.offsetTop + tl.offsetHeight + 6, right = 0;
    for (const w of winOrder.map(id => $(id))) {
      if (w.hidden || w.dataset.moved) continue;
      w.style.left = '14px'; w.style.top = y + 'px'; y += w.offsetHeight + 6; right = Math.max(right, 14 + w.offsetWidth);
    }
    const lp = $('limb-panel'); if (lp.hidden || lp.dataset.moved) return;
    // the limb panel: beside the tool windows, else below them if it fits above the timeline, else at the right edge
    // (in front of the direction gizmo) - never running off the bottom of the view
    const st = $('stage').getBoundingClientRect(), y0 = tl.hidden ? 46 : tl.offsetTop + tl.offsetHeight + 6;
    const floor = st.height - ($('transport').hidden ? 0 : $('transport').offsetHeight) - 8, w = lp.offsetWidth, h = lp.offsetHeight;
    let L, T;
    if (!right) { L = 14; T = y0; }
    else if (right + 8 + w <= st.width - 14) { L = right + 8; T = y0; }
    else if (y + h <= floor) { L = 14; T = y; }
    else { L = Math.max(14, st.width - w - 14); T = y0; }
    lp.style.left = L + 'px'; lp.style.top = Math.max(y0, Math.min(T, floor - h)) + 'px';
  }
  for (const id of ['g-floor', 'g-skip', 'seam-panel', 'g-mot', 'g-act', 'g-set', 'limb-panel', 'tools']) new ResizeObserver(() => placeWindows()).observe($(id));
  document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => $(b.dataset.close).click()));
  document.querySelectorAll('.fp-head[data-drag]').forEach(h => {
    const w = $(h.dataset.drag); let d = null;
    h.addEventListener('pointerdown', e => { if (e.target.tagName === 'BUTTON') return; d = { x: e.clientX - w.offsetLeft, y: e.clientY - w.offsetTop }; h.setPointerCapture(e.pointerId); });
    h.addEventListener('pointermove', e => { if (!d) return; const st = $('stage').getBoundingClientRect(); w.dataset.moved = '1';
      w.style.left = Math.min(Math.max(0, e.clientX - d.x), st.width - w.offsetWidth) + 'px'; w.style.top = Math.min(Math.max(0, e.clientY - d.y), st.height - 60) + 'px'; });
    h.addEventListener('pointerup', () => { d = null; });
  });
  for (const [btn, key] of [['t-floor', 'limbo-tool-floor'], ['t-skip', 'limbo-tool-skip'], ['t-seam', 'limbo-tool-seam'], ['t-mot', 'limbo-tool-mot'], ['t-act', 'limbo-tool-act'], ['t-set', 'limbo-tool-set']]) {
    try { if (localStorage.getItem(key) === '1') $(btn).setAttribute('aria-pressed', 'true'); } catch (e) { /* no storage: start closed */ }
    $(btn).addEventListener('click', () => {
      const on = $(btn).getAttribute('aria-pressed') !== 'true'; $(btn).setAttribute('aria-pressed', String(on));
      if (on) { const id = { 't-floor': 'g-floor', 't-skip': 'g-skip', 't-seam': 'seam-panel', 't-mot': 'g-mot', 't-act': 'g-act', 't-set': 'g-set' }[btn]; winOrder = [id, ...winOrder.filter(x => x !== id)]; }
      try { localStorage.setItem(key, on ? '1' : '0'); } catch (e) { /* not remembered */ }
      syncTools();
    });
  }
  $('mode').addEventListener('change', syncTools); $('snap-on').addEventListener('change', syncTools);
  function showMoment() {
    const c = V.P.selected; if (!c) return;
    $('lp-at').textContent = keyMode() ? '' : '(' + Math.round(t * 1000) + ' ms)';
    $('lp-smooth').hidden = keyMode(); $('lp-keynav').hidden = !keyMode();
    $('lp-move').hidden = playing || !keyMode();
    if (keyMode()) { const k = nearestKey(c, t * 1000); $('lp-keyat').textContent = k ? 'key at ' + k.at + ' ms' + (Math.abs(k.at - t * 1000) > 1 ? ' (nearest)' : '') : 'no keys';
      if (k && document.activeElement !== $('lp-kt')) { $('lp-kt').value = k.at; $('lp-kt').min = k.aLo != null ? k.aLo + 1 : 0; $('lp-kt').max = k.aHi != null ? k.aHi - 1 : Math.round(V.duration * 1000); } }
    if (c !== S.levelFor) { $('lp-levelnote').textContent = ''; S.levelFor = c; }
    $('lp-against').hidden = playing; $('lp-paused').hidden = playing; $('lp-npos').hidden = playing; $('lp-nfoot').hidden = playing; $('lp-playing').hidden = !playing;
    const n = nudgeHere(V.P.limbAdj[c]);
    if (n && n.w) $('lp-nw').value = n.w; $('lp-ndel').hidden = !n;
    $('lp-ncorr').textContent = n ? 'correction here: ' + corrText(n) : 'no correction here';
    if (playing || (document.activeElement && document.activeElement.closest && document.activeElement.closest('#lp-paused, #lp-npos'))) { renderNudges(); return; }
    const frame = $('lp-frame').value, k = keyMode() ? nearestKey(c, t * 1000) : null, ts = k ? k.at / 1000 : t;
    const cur = V.jointPose(c, ts, frame);
    let orig = cur;   // without this correction: what double-clicking a word goes back to
    if (cur && n) { const keep = [n.rot, n.pos]; n.rot = [0, 0, 0]; n.pos = [0, 0, 0]; orig = V.jointPose(c, ts, frame); n.rot = keep[0]; n.pos = keep[1]; }
    if (cur) FIELDS.forEach(([id, kind, i]) => { $(id).value = r1(cur[kind][i]); const w = document.querySelector(`.scrub[data-scrub="${id}"]`); if (w) w.dataset.default = r1(orig[kind][i]); });
    S.origPose = cur ? { c, ts, frame, rot: orig.rot, pos: orig.pos } : null;   // exact, for going back to it
    V.update(t); renderNudges();
  }
  // the This-key fields: [input, 'rot' | 'pos', index]; rot = [tilt, roll, yaw], pos = [left, up, forward]
  const FIELDS = [['lp-nf', 'rot', 0], ['lp-ns', 'rot', 1], ['lp-nt', 'rot', 2], ['lp-nx', 'pos', 0], ['lp-ny', 'pos', 1], ['lp-nz', 'pos', 2]];
  const MIRROR_SIGN = { rot: [1, -1, -1], pos: [-1, 1, 1] };   // left and right reversed
  const r1 = (v) => Math.round(v * 10) / 10, r2 = (v) => Math.round(v * 100) / 100;
  const corrText = (n) => `tilt ${r1(n.rot[0])}°, roll ${r1(n.rot[1])}°, yaw ${r1(n.rot[2])}°` + (n.pos && n.pos.some(v => Math.abs(v) >= 0.05) ? `, moved ${r1(n.pos[0])} / ${r1(n.pos[1])} / ${r1(n.pos[2])} cm left / up / fwd` : '');
  // set (or remove) the correction at this key (or moment). edit: { frame, make(pose, forMirror) -> target }: the correction
  // is solved so the joint's actual pose becomes the target; with 'also' ticked the mirror limb is solved for its own pose
  function setNudge(remove = false, light = false, edit = null) {
    const c = V.P.selected; if (!c) return;
    const a = readPanel(), w = Math.max(33, num('lp-nw', 200));
    const km = keyMode(), k = km ? nearestKey(c, t * 1000) : null; if (km && !k) return;
    const m = km ? k.t : Math.round(V.warp(c, t * 1000)), ts = km ? k.at / 1000 : t;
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
    renderLimbList(); V.drawJoints(); drawTicks(); resetWorst(); justSet = false;
    if (plantOn()) computePlant(); scheduleVerdict(); scheduleHint();
    const n = nudgeHere(V.P.limbAdj[c]); $('lp-ndel').hidden = !n; $('lp-ncorr').textContent = n ? 'correction here: ' + corrText(n) : 'no correction here';
    renderNudges(); V.update(t); scheduleLevel();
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
    const k = keyMode() ? nearestKey(c, t * 1000) : null; if (keyMode() && !k) return;
    const ts = k ? k.at / 1000 : t, before = V.levelError(c, ts);
    setNudge(false, false, { frame: 'ground', make: (pose) => ({ rot: [0, 0, pose.rot[2]] }) });
    $('lp-levelnote').textContent = before < 0.05 ? 'already level' : `was ${before.toFixed(1)}° off, now ${V.levelError(c, ts).toFixed(1)}°`;
    V.update(t); showMoment();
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
  // level the feet at their footfalls, kept up to date while ticked: keys where a foot is down and already nearly flat
  // get a correction (marked auto) that makes the sole level; keys just outside ease out; short gaps are filled.
  // Keys with a correction made by hand are left alone; unticking removes only the automatic ones.
  const levelSettings = () => ({ on: ($('level-on').checked || $('bounce-on').checked || $('level-toes').checked || $('level-heels').checked) && plantOn(), level: $('level-on').checked,
    bounce: $('bounce-on').checked, bounceCm: Math.max(0, num('bounce-cm', 2.5)), bounceHow: $('bounce-how').value, deg: Math.max(0, num('level-deg', 12)),
    ease: Math.max(0, Math.round(num('level-ease', 1))), gap: Math.max(0, Math.round(num('level-gap', 1))), toes: $('level-toes').checked, heels: $('level-heels').checked, sink: Math.max(0, num('toes-sink', 0)) / 100 });
  const LEG_LIMBS = ['lfhip', 'lfknee', 'lfankle', 'rthip', 'rtknee', 'rtankle'];
  function clearAutoLevel() {
    for (const c of LEG_LIMBS) { const a = V.P.limbAdj[c]; if (!a || !a.nudges) continue; a.nudges = a.nudges.filter(n => !n.auto); if (isNeutral(a)) delete V.P.limbAdj[c]; }
  }
  function autoNudge(c, k) {
    const a = V.P.limbAdj[c] = V.P.limbAdj[c] || { ...structuredClone(NEUTRAL) }; a.nudges = a.nudges || [];
    let n = a.nudges.find(x => x.auto && x.mode === 'key' && x.t === k.t);
    if (!n) { n = { t: k.t, lo: k.lo, hi: k.hi, rot: [0, 0, 0], pos: [0, 0, 0], mode: 'key', auto: true }; a.nudges.push(n); a.nudges.sort((p1, p2) => p1.t - p2.t); }
    return n;
  }
  // bounces: a foot that comes down (within the snapping distance of its lowest), lifts by a little and comes down again.
  // Its height between the two touches becomes a straight line between them ('down'), or it is held at the top of the
  // lift from the first touch on ('up'). Keys in playing order inside the brackets, wrapping round (the clip loops).
  const LEG = { L: ['lfhip', 'lfknee', 'lfankle'], R: ['rthip', 'rtknee', 'rtankle'] };
  const hasManual = (c, k) => !!(V.P.limbAdj[c] && (V.P.limbAdj[c].nudges || []).some(n => !n.auto && n.mode === 'key' && Math.abs(n.t - k.t) <= NUDGE_SNAP / 2 + 0.5));
  function liftLeg(side, ms, dUp, kind) {
    const [hip, knee, ank] = LEG[side]; if (![hip, knee, ank].every(c => V.limbs.includes(c) && V.moves(c))) return null;
    const kh = nearestKey(hip, ms), kk = nearestKey(knee, ms), ka = nearestKey(ank, ms);
    if (!kh || !kk || !ka || Math.abs(kh.at - ms) > 17 || Math.abs(kk.at - ms) > 17 || Math.abs(ka.at - ms) > 17) return null;   // the three need keys at that moment
    if (hasManual(hip, kh) || hasManual(knee, kk) || hasManual(ank, ka)) return null;   // hand-made corrections are left alone
    const ts = ms / 1000, p0 = V.jointPose(ank, ts, 'ground'), keepRot = p0.rot, target = [p0.pos[0], p0.pos[1] + dUp, p0.pos[2]];
    const nh = autoNudge(hip, kh), nk = autoNudge(knee, kk); nh.kind = nk.kind = kind;
    const set = (v) => { nh.rot[0] = v[0]; nk.rot[0] = v[1]; const q = V.jointPose(ank, ts, 'ground').pos; return (q[0] - target[0]) ** 2 + (q[1] - target[1]) ** 2 + (q[2] - target[2]) ** 2; };
    let best = [nh.rot[0], nk.rot[0]], e = set(best);
    for (const step of [8, 4, 2, 1, 0.5, 0.25, 0.1, 0.05]) {   // hip and knee tilt: the leg folds in its own plane
      for (let imp = true, m = 0; imp && m < 30; m++) {
        imp = false;
        for (const d of [[step, 0], [-step, 0], [0, step], [0, -step], [step, -2 * step], [-step, 2 * step]]) { const v = [best[0] + d[0], best[1] + d[1]], ev = set(v); if (ev < e - 1e-6) { e = ev; best = v; imp = true; } }
      }
    }
    set(best);
    const na = autoNudge(ank, ka); na.kind = kind; V.solveCorrection(ank, na, ts, { rot: keepRot }, 'ground');   // the foot keeps its angle
    for (const n of [nh, nk, na]) { n.rot = n.rot.map(r2); n.pos = (n.pos || [0, 0, 0]).map(r2); }
    return Math.sqrt(e);   // cm the ankle is still off its target
  }
  function filterBounces(c, keys, inside, manual, L, thrCm, side) {
    const idx = keys.map((x, i) => i).filter(i => inside[i]), m = idx.length; if (m < 4) return 0;
    const h = idx.map(i => V.jointPose(c, keys[i].ms / 1000, 'ground').pos[1]), lowH = Math.min(...h);
    const target = new Array(m).fill(null);
    const isMin = (j) => h[j] <= h[(j - 1 + m) % m] && h[j] <= h[(j + 1) % m] && h[j] - lowH <= thrCm;
    for (let a = 0; a < m; a++) {
      if (!isMin(a)) continue;
      let top = -Infinity, jTop = -1, b = -1;
      for (let d = 1; d < Math.min(m, 25); d++) { const j = (a + d) % m; if (d > 1 && isMin(j)) { b = j; break; } if (h[j] > top) { top = h[j]; jTop = j; } }
      if (b < 0) continue;
      const bump = top - Math.max(h[a], h[b]); if (bump < 0.3 || bump > L.bounceCm) continue;
      const span = (b - a + m) % m;
      if (L.bounceHow === 'down') for (let d = 1; d < span; d++) { const j = (a + d) % m, v = h[a] + (h[b] - h[a]) * d / span; if (h[j] > v + 0.05) target[j] = Math.min(target[j] ?? Infinity, v); }
      else {   // up: from where the descent reaches the top's height, through the first touch, to the top
        for (let d = 0; d < m; d++) { const j = (a - d + m) % m; if (h[j] >= top) break; target[j] = Math.max(target[j] ?? -Infinity, top); }
        for (let j = (a + 1) % m; j !== jTop; j = (j + 1) % m) if (h[j] < top) target[j] = Math.max(target[j] ?? -Infinity, top);
      }
    }
    let n = 0;
    target.forEach((v, j) => {
      if (v == null || manual[idx[j]]) return;
      const x = keys[idx[j]], ts = x.ms / 1000, cur = V.jointPose(c, ts, 'ground').pos;
      if (liftLeg(side, x.ms, v - h[j], 'bounce') != null) { n++; return; }   // the leg bends: the shin keeps its length
      const nn = autoNudge(c, x.k); nn.kind = 'bounce'; V.solveCorrection(c, nn, ts, { pos: [cur[0], cur[1] + (v - h[j]), cur[2]] }, 'ground'); n++;   // no leg keys there: move the ankle
    });
    return n;
  }
  function autoLevel() {
    if (!V.D) return;
    const shown = [V.P.showOriginal, V.P.hideAuto, V.P.hideFloor, V.P.lift]; V.P.showOriginal = false; V.P.hideAuto = false; V.P.hideFloor = false; V.P.lift = 0;
    try {
      autoLevelNow();
      const L = levelSettings();   // bending the legs moves the snap a little: measure again once against the new snap
      if (L.on && (L.bounce || L.heels)) { V.P.showOriginal = false; V.P.hideAuto = false; V.P.hideFloor = false; V.P.lift = 0; autoLevelNow(); }
    } finally { V.P.showOriginal = shown[0]; V.P.hideAuto = shown[1]; V.P.hideFloor = shown[2]; V.P.lift = shown[3]; V.update(t); }
  }
  function autoLevelNow() {
    const L = levelSettings(), hadAuto = LEG_LIMBS.some(c => V.P.limbAdj[c] && (V.P.limbAdj[c].nudges || []).some(n => n.auto));
    clearAutoLevel();
    if (!L.on) { $('level-note').textContent = ''; if (hadAuto) afterFeetChanged(); return; }
    const feet = [['L', 'lfankle'], ['R', 'rtankle']].filter(([side, c]) => V.limbs.includes(c) && V.moves(c) && (V.P.plantPart === 'either' || V.P.plantPart === (side === 'L' ? 'left' : 'right')));
    if (!feet.length) { $('level-note').textContent = 'no ankles to level'; afterFeetChanged(); return; }
    const savedCurve = V.P.plantCurve, savedPart = V.P.part, savedMeasure = V.P.measure;
    V.P.plantCurve = null; V.P.part = 'left'; V.P.measure = 'joint';
    const sole = (ts) => { V.update(ts); V.clearance(); return { L: V.last.soleL, R: V.last.soleR }; };
    const thr = isFinite(V.P.plantThreshold) ? V.P.plantThreshold : 0.03, dur = V.duration, N = 120;
    const low = { L: Infinity, R: Infinity };
    for (let i = 0; i <= N; i++) { const h = sole(dur * i / N); low.L = Math.min(low.L, h.L); low.R = Math.min(low.R, h.R); }
    const notes = [];
    for (const [side, c] of feet) {
      const adj = () => V.P.limbAdj[c];
      const keys = limbKeysMs(c).map(ms => ({ ms, k: nearestKey(c, ms) })).filter(x => x.k);
      const manual = keys.map(x => !!(adj() && (adj().nudges || []).some(n => n.mode === 'key' && Math.abs(n.t - x.k.t) <= NUDGE_SNAP / 2 + 0.5)));
      const inside = keys.map(x => x.ms / 1000 >= R.a - 1e-6 && x.ms / 1000 <= rangeEnd() + 1e-6);
      const bounced = L.bounce ? filterBounces(c, keys, inside, manual, L, thr * 100, side) : 0;
      const down = keys.map(x => sole(x.ms / 1000)[side] - low[side] <= thr);
      const offBy = keys.map(x => V.levelError(c, x.ms / 1000));
      const tilt0 = keys.map(x => V.jointPose(c, x.ms / 1000, 'ground').rot[0]);   // + toes up (front of the step), - toes down
      const lev = keys.map((x, i) => L.level && inside[i] && down[i] && !manual[i] && offBy[i] <= L.deg && tilt0[i] <= 0.5);
      let filled = 0;   // gaps: unlevelled keys between levelled ones, the foot still down all the way
      for (let i = 0; i < keys.length; i++) {
        if (!lev[i]) continue;
        let j = i + 1; while (j < keys.length && !lev[j]) j++;
        if (j < keys.length && j - i - 1 > 0 && j - i - 1 <= L.gap) for (let x = i + 1; x < j; x++) if (down[x] && inside[x] && !manual[x]) { lev[x] = true; filled++; }
      }
      const rot = {};
      keys.forEach((x, i) => { if (!lev[i]) return; autoNudge(c, x.k); levelKey(c, x.k); const n = (adj() && adj().nudges || []).find(m => m.t === x.k.t && m.mode === 'key'); if (n) { n.auto = true; n.kind = 'level'; rot[i] = n.rot; } });
      // the back of the step: toes down and through the floor -> tilt back until the toes just rest on it
      const toe = keys.map(() => false); let heelN = 0;
      if (L.toes || L.heels) {
        V.P.plantCurve = savedCurve; V.P.part = side === 'L' ? 'left' : 'right'; V.P.measure = 'geometry';
        const geo = (ts) => { V.update(ts); return V.clearance(); };
        keys.forEach((x, i) => {
          // toes: behind the body, the foot tipped toes-down; heels: in front, toes up and the heel in the floor.
          // Either way the foot is tilted toward flat just enough that it rests on the floor (or sinks as allowed).
          if (lev[i] || manual[i] || !inside[i] || tilt0[i] === 0) return;
          if (tilt0[i] < 0 ? !L.toes : !L.heels) return;
          const ts = x.ms / 1000, g0 = geo(ts); if (!(g0 < -L.sink - 0.002)) return;   // only where it is deeper than allowed
          if (tilt0[i] > 0) {   // the heel, landing in front: the leg lifts the ankle, the foot keeps its toes-up angle
            if (liftLeg(side, x.ms, (-g0 - L.sink) * 100, 'heels') != null) { toe[i] = true; heelN++; }
            return;
          }
          const n = autoNudge(c, x.k); n.kind = tilt0[i] < 0 ? 'toes' : 'heels';
          const p0 = V.jointPose(c, ts, 'ground'), roll = p0.rot[1], yaw = p0.rot[2];
          const at = (T) => { V.solveCorrection(c, n, ts, { rot: [T, roll, yaw] }, 'ground'); return geo(ts) + L.sink; };   // 0: the toes exactly as deep as allowed
          let lo = tilt0[i], hi = 0;
          if (at(hi) < 0) { /* even flat the toes are below: flat is the best there is */ }
          else { for (let it = 0; it < 16; it++) { const mid = (lo + hi) / 2; if (at(mid) < 0) lo = mid; else hi = mid; } at(hi); }
          n.rot = n.rot.map(r2); toe[i] = true; rot[i] = n.rot; if (n.kind === 'heels') heelN++;
        });
        V.P.plantCurve = null; V.P.part = 'left'; V.P.measure = 'joint';
      }
      let eased = 0;   // ease out: the nearest corrected key's correction, a share that shrinks with the distance in keys
      if (L.level && L.ease > 0) keys.forEach((x, i) => {   // (toe corrections fade out by themselves as the toes leave the floor)
        if (lev[i] || toe[i] || manual[i] || !inside[i]) return;
        let best = null;
        for (let d = 1; d <= L.ease && !best; d++) for (const j of [i - d, i + d]) if (rot[j] && !best) best = { r: rot[j], f: (L.ease + 1 - d) / (L.ease + 1) };
        if (!best) return;
        const q = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(-best.r[0] * Math.PI / 180, best.r[2] * Math.PI / 180, best.r[1] * Math.PI / 180, 'ZXY')), best.f);
        const e = new THREE.Euler().setFromQuaternion(q, 'ZXY'), dg = 180 / Math.PI;
        const en = autoNudge(c, x.k); en.rot = [r2(-e.x * dg), r2(e.z * dg), r2(e.y * dg)]; en.kind = 'eased'; eased++;
      });
      if (adj()) { adj().nudges = adj().nudges.filter(n => !n.auto || n.rot.some(v => Math.abs(v) >= 0.01) || n.pos.some(v => Math.abs(v) >= 0.01));
        for (const n of adj().nudges) if (n.auto) { n.rot = n.rot.map(r2); n.pos = n.pos.map(r2); }
        adj().nudges.sort((p1, p2) => p1.t - p2.t); }
      if (adj() && isNeutral(adj())) delete V.P.limbAdj[c];
      const nLev = lev.filter(Boolean).length, nToe = toe.filter(Boolean).length - heelN;
      const bits = [];
      if (bounced) bits.push(`${bounced} key${bounced === 1 ? '' : 's'} smoothing a bounce`);
      if (L.level) bits.push(`${nLev} key${nLev === 1 ? '' : 's'} levelled` + (filled ? ` (${filled} filling gaps)` : '') + (eased ? `, ${eased} eased` : ''));
      if (L.toes) bits.push(`${nToe} key${nToe === 1 ? '' : 's'} with the toes kept on the floor`);
      if (L.heels) bits.push(`${heelN} key${heelN === 1 ? '' : 's'} with the heel kept on the floor`);
      notes.push(`${side === 'L' ? 'left' : 'right'} foot: ` + (bits.join(', ') || 'nothing to change'));
    }
    V.P.plantCurve = savedCurve; V.P.part = savedPart; V.P.measure = savedMeasure;
    $('level-note').textContent = notes.join('; ');
    afterFeetChanged();
  }
  let levelTimer = null;
  function scheduleLevel() { if (!$('level-on').checked && !$('bounce-on').checked && !$('level-toes').checked && !$('level-heels').checked && !$('level-note').textContent) return; clearTimeout(levelTimer); levelTimer = setTimeout(autoLevel, 150); }
  for (const id of ['level-on', 'bounce-on', 'level-toes', 'level-heels']) $(id).addEventListener('change', () => { if (playing) $('play').click(); autoLevel(); });
  for (const id of ['level-deg', 'level-ease', 'level-gap', 'a-threshold', 'bounce-cm', 'toes-sink']) $(id).addEventListener('input', scheduleLevel);
  for (const id of ['a-part', 'snap-on', 'bounce-how']) $(id).addEventListener('change', scheduleLevel);
  function afterFeetChanged() {
    renderLimbList(); V.drawJoints(); drawTicks(); resetWorst(); renderSeam();
    if (plantOn()) computePlant(); scheduleVerdict(); scheduleHint();
    if (V.P.selected) { selectLimb(V.P.selected); if (panelTab === 'key') showMoment(); }
    V.update(t);
  }
  function renderNudges() {
    const el = $('lp-nudges'), a = V.P.limbAdj[V.P.selected]; el.innerHTML = '';
    if (!a || !a.nudges || !a.nudges.length) return;
    el.append('Corrections:');
    for (const n of a.nudges) { const b = document.createElement('button'); b.textContent = Math.round(V.unwarp(V.P.selected, n.t)) + ' ms' + (n.mode === 'key' ? ' (key)' : '');
      b.title = `yaw ${n.rot[2]}°, tilt ${n.rot[0]}°, roll ${n.rot[1]}°` + (n.pos && n.pos.some(v => v) ? `, offset ${n.pos[0]}/${n.pos[1]}/${n.pos[2]} cm left/up/forward` : '') + ', ' + (n.mode === 'key' ? `on the key, blending to the keys at ${n.lo} and ${n.hi} ms` : `fading out over ±${n.w} ms`);
      if ((n.mode === 'key') === keyMode() && Math.abs(n.t - momentMs()) <= NUDGE_SNAP / 2 + 0.5) b.className = 'on';
      b.onclick = () => { $('lp-mode').value = n.mode === 'key' ? 'key' : 'smooth'; seek(V.unwarp(V.P.selected, n.t) / 1000); showMoment(); }; el.append(b); }
  }
  function applyPanel() {
    const c = V.P.selected; if (!c) return;
    const a = readPanel(), mir = mirrorOf(c), both = mir && V.limbs.includes(mir) && $('lp-both').checked;
    if (isNeutral(a)) delete V.P.limbAdj[c]; else V.P.limbAdj[c] = a;
    if (both) { if (isNeutral(a)) delete V.P.limbAdj[mir]; else V.P.limbAdj[mir] = mirrored(a, c, mir); }
    renderLimbList(); V.drawJoints(); drawTicks(); resetWorst(); justSet = false; renderSeam();
    if (plantOn()) computePlant(); scheduleVerdict(); scheduleHint(); $('lp-undo').hidden = true; scheduleLevel();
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
  window.addEventListener('limbo-pick', e => selectLimb(e.detail === V.P.selected ? null : e.detail));   // clicking the selected joint again deselects it
  let panelTab = 'global';
  function setTab(tab) {
    panelTab = tab; const lp = $('limb-panel');
    $('lp-tab-global').setAttribute('aria-selected', String(tab === 'global')); $('lp-tab-key').setAttribute('aria-selected', String(tab === 'key'));
    lp.querySelectorAll('.lp-global').forEach(g => { g.hidden = tab !== 'global'; }); $('lp-moment').hidden = tab !== 'key';
    lp.classList.toggle('tab-global', tab === 'global'); lp.classList.toggle('tab-key', tab === 'key');
    drawTicks(); if (tab === 'key') showMoment();
    $('lp-reset').title = tab === 'global' ? "undo this limb's whole-clip changes (the keys keep their corrections)" : "remove this key's correction and put the key back at its own time";
  }
  $('lp-tab-global').addEventListener('click', () => setTab('global'));
  $('lp-level').addEventListener('click', () => { if (playing) $('play').click(); if (panelTab !== 'key') setTab('key'); levelFoot(); });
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
  const moveFromField = () => { const c = V.P.selected; if (!c) return; const k = nearestKey(c, t * 1000); if (!k) return;
    moveKey(c, k.t, parseFloat($('lp-kt').value)); seek(V.unwarp(c, k.t) / 1000); showMoment(); };
  // per-axis scaling: unlinking starts each axis at the linked value; relinking goes back to the single value
  $('lp-flink').addEventListener('change', e => { const f = num('lp-fv', 1); if (!e.target.checked) { $('lp-ft').value = f; $('lp-fr').value = f; $('lp-fy').value = f; }
    $('lp-faxes').hidden = e.target.checked; $('lp-f').disabled = $('lp-fv').disabled = !e.target.checked; applyPanel(); });
  $('lp-tlink').addEventListener('change', e => { const f = num('lp-tf', 1); if (!e.target.checked) { $('lp-tx').value = f; $('lp-ty').value = f; $('lp-tz').value = f; }
    $('lp-taxes').hidden = e.target.checked; $('lp-tf').disabled = !e.target.checked; applyPanel(); });
  for (const id of ['lp-ft', 'lp-fr', 'lp-fy', 'lp-tx', 'lp-ty', 'lp-tz']) { $(id).addEventListener('input', applyPanel); $(id).addEventListener('change', applyPanel); }
  $('lp-kt').addEventListener('change', moveFromField); $('lp-kt').addEventListener('input', () => { const c = V.P.selected; if (!c) return; const k = nearestKey(c, t * 1000); if (k) moveKey(c, k.t, parseFloat($('lp-kt').value)); });
  $('lp-mode').addEventListener('change', () => { if (keyMode() && V.P.selected) { const k = nearestKey(V.P.selected, t * 1000); if (k) seek(k.t / 1000); } showMoment(); });
  for (const [id, dir] of [['lp-kprev', -1], ['lp-knext', 1]]) $(id).addEventListener('click', () => {
    const c = V.P.selected; if (!c) return; const now = t * 1000;
    const ks = limbKeysMs(c).filter(x => x >= R.a * 1000 - 0.5 && x <= rangeEnd() * 1000 + 0.5);   // keys in the part that plays
    if (!ks.length) return;
    let tgt = dir > 0 ? ks.find(x => x > now + 0.5) : [...ks].reverse().find(x => x < now - 0.5);
    if (tgt == null) tgt = dir > 0 ? ks[0] : ks[ks.length - 1];   // past the last key: on round to the first, like the loop
    seek(tgt / 1000); showMoment();
  });
  // PageUp / PageDown: previous / next key (the selected limb's, or any limb's), wrapping round inside the brackets
  window.addEventListener('limbo-stepkey', e => {
    if (!V.D) return; const dir = e.detail, c = V.P.selected, now = t * 1000;
    if (c && !$('limb-panel').hidden) { $(dir > 0 ? 'lp-knext' : 'lp-kprev').click(); return; }
    const ks = R.keys.map(x => Math.round(x * 1000)).filter(x => x >= R.a * 1000 - 0.5 && x <= rangeEnd() * 1000 + 0.5); if (!ks.length) return;
    let tgt = dir > 0 ? ks.find(x => x > now + 0.5) : [...ks].reverse().find(x => x < now - 0.5);
    if (tgt == null) tgt = dir > 0 ? ks[0] : ks[ks.length - 1];
    seek(tgt / 1000); justSet = false; renderResult();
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
      const k = keyMode() ? nearestKey(c, t * 1000) : null, a = V.P.limbAdj[c];
      if (k && a && a.retimes) a.retimes = a.retimes.filter(r => r.orig !== k.t);   // the key goes back to its own time
      setNudge(true); showMoment();
    }
    S.undoReset = { c, before }; $('lp-undo').hidden = false;
  });
  $('lp-undo').addEventListener('click', () => {
    const u = S.undoReset; if (!u) return; S.undoReset = null;
    for (const [x, a] of Object.entries(u.before)) { if (a) V.P.limbAdj[x] = a; else delete V.P.limbAdj[x]; }
    selectLimb(u.c);
    renderLimbList(); V.drawJoints(); drawTicks(); resetWorst(); renderSeam(); if (plantOn()) computePlant(); scheduleVerdict(); scheduleHint(); showMoment();
  });
  $('lp-close').addEventListener('click', () => selectLimb(null));
  // 'show original': in Adjust a limb all limb adjustments are hidden (yours and the automatic foot fixes); in Set floor
  // only the automatic foot fixes. Each is its own switch (both may be on); the banner says what is hidden.
  // O flips the switch of the window used last (or the one that is open).
  function syncOriginal() {
    const limbs = V.P.showOriginal, auto = V.P.hideAuto, bridge = V.P.hideBridge, mots = V.P.hideMotions;
    for (const [id, on] of [['lp-orig', limbs], ['g-orig', auto], ['sp-orig', bridge], ['mo-orig', mots]]) { $(id).setAttribute('aria-pressed', String(on)); $(id).textContent = on ? 'showing original' : 'show original'; }
    $('orig-banner').hidden = !(limbs || auto || bridge || mots);
    const parts = [limbs && 'limb adjustments', auto && 'Set floor', bridge && 'the bridge', mots && 'added motions'].filter(Boolean);
    $('orig-text').textContent = 'Original: ' + (parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0] || '') + ' hidden';
    $('orig-banner').title = [limbs && 'all limb adjustments are hidden (yours and the automatic foot fixes)',
      auto && 'what Set floor does is hidden: its floor offset or snapping, and the foot fixes; your Lift and your own corrections stay',
      bridge && 'the loop bridge is hidden: a previewed one is skipped, an applied one is cut off when playing to the end, so you see the seam as it was',
      mots && 'the motions added in Motion are hidden'].filter(Boolean).join('; ');
    if (seamPlay || !$('seam-panel').hidden) renderSeamPanel();
    drawTicks(); resetWorst(); if (plantOn()) computePlant(); scheduleVerdict(); if (V.P.selected && panelTab === 'key') showMoment();
  }
  function setOriginal(which) { V.P.showOriginal = which === 'limbs' || which === 'both'; V.P.hideAuto = V.P.hideFloor = which === 'auto' || which === 'both'; V.P.hideBridge = false; V.P.hideMotions = false; syncOriginal(); }
  $('orig-back').addEventListener('click', () => setOriginal(null));
  $('lp-orig').addEventListener('click', () => { V.P.showOriginal = !V.P.showOriginal; syncOriginal(); });
  $('g-orig').addEventListener('click', () => { V.P.hideAuto = V.P.hideFloor = !V.P.hideAuto; syncOriginal(); });
  $('sp-orig').addEventListener('click', () => { V.P.hideBridge = !V.P.hideBridge; syncOriginal(); });
  $('mo-orig').addEventListener('click', () => { V.P.hideMotions = !V.P.hideMotions; syncOriginal(); });
  let lastWin = 'limb';
  $('limb-panel').addEventListener('pointerdown', () => { lastWin = 'limb'; }, true);
  $('g-floor').addEventListener('pointerdown', () => { lastWin = 'floor'; }, true);
  $('seam-panel').addEventListener('pointerdown', () => { lastWin = 'seam'; }, true);
  $('g-mot').addEventListener('pointerdown', () => { lastWin = 'motion'; }, true);
  window.addEventListener('limbo-origkey', () => {
    const open = { limb: !$('limb-panel').hidden, floor: !$('g-floor').hidden, seam: !$('seam-panel').hidden, motion: !$('g-mot').hidden };
    const win = open[lastWin] ? lastWin : ['limb', 'floor', 'seam', 'motion'].find(w => open[w]);
    if (win) $({ limb: 'lp-orig', floor: 'g-orig', seam: 'sp-orig', motion: 'mo-orig' }[win]).click();
    else status('O compares with the original in Adjust a limb, Set floor, Loop seam or Motion: open one of them first.');
  });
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
    w.title = (w.title ? w.title + ' · ' : '') + 'drag left or right to change; Shift finer, Ctrl coarser; double-click resets';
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
    w.addEventListener('dblclick', () => { const dv = w.dataset.default; if (dv === '' || dv == null) return; inp.value = dv; fire('input'); fire('change'); });
  });
  // the rotation scale's number box drives its slider
  $('lp-fv').addEventListener('input', () => { $('lp-f').value = Math.min(2, Math.max(0, num('lp-fv', 1))); applyPanel(); });
  window.limboDebug = { V, state: S, hist: () => ({ undo: hist.undo.length, redo: hist.redo.length }), seek: (ts) => seek(ts), range: R, setEdge, selectLimb, applyPanel };   // for troubleshooting from the console
  function resetWorst() { worstLow = Infinity; worstHigh = -Infinity; }
  const pillValue = (id) => { const b = document.querySelector('#' + id + ' button[aria-pressed="true"]'); return b ? b.dataset.value : null; };
  function setPill(id, value) { document.querySelectorAll('#' + id + ' button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.value === value))); }
  const plantOn = () => isAuto();
  const PART_NAME = { either: 'either foot', left: 'the left foot', right: 'the right foot', all: 'the whole avatar' };
  const FOOT = { L: 'the left foot', R: 'the right foot' };
  function readWords() {
    V.P.part = $('s-part').value; V.P.extreme = $('s-extreme').value; V.P.plantPart = $('a-part').value; V.P.plantMeasure = $('a-measure').value;
    V.P.plantThreshold = Math.max(0, parseFloat($('a-threshold').value) || 0) / 100;
    V.P.measure = V.P.part === 'all' ? 'geometry' : $('s-measure').value;   // Skip measures as its own sentence says
    const all = V.P.part === 'all'; $('s-measure').hidden = all; $('s-measure-fixed').hidden = !all;   // the whole avatar only has geometry
  }
  // which foot is the measured one at this instant (after a clearance() call)
  function footNow() {
    const L = V.last; if (V.P.part === 'left') return 'L'; if (V.P.part === 'right') return 'R'; if (V.P.part === 'all') return null;
    if (!isFinite(L.soleL) || !isFinite(L.soleR)) return null;
    if (Math.abs(L.soleL - L.soleR) < 0.005) return 'both';
    return V.downFoot;
  }
  function subjectAt() {   // "the right foot's geometry" for the current instant
    const f = footNow();
    const who = V.P.part === 'all' ? 'the whole avatar' : f === 'both' ? 'both feet' : f ? FOOT[f] : PART_NAME[V.P.part];
    return V.P.part === 'all' ? 'the lowest point of <b>the whole avatar</b>' : '<b>' + who + "'s " + V.P.measure + '</b>';
  }
  const refName = () => (V.P.measure === 'joint' && V.P.part !== 'all') ? 'its rest height' : 'the floor';
  const rel = (v) => Math.abs(v) < 0.0005 ? 'on ' + refName() : Math.abs(v).toFixed(3) + ' m ' + (v < 0 ? 'below' : 'above') + ' ' + refName();
  const ms = (x) => '<a class="jump" data-t="' + x + '" title="scrub to this moment">' + Math.round(x * 1000) + ' ms</a>';
  let extremes = { low: Infinity, high: -Infinity, lowT: 0, highT: 0 };
  let justSet = false;
  // Find the true lowest (kind 'low') or highest ('high') moment of the selected measurement:
  // coarse scan, then a narrowing search around every candidate that comes close to the best.
  // Moments within 0.5 mm of each other count as equal and the earliest wins (snapped footfalls).
  const TIE = 0.0005;
  function findExtreme(kind) {
    const a0 = R.a, dur = rangeEnd() - R.a, sgn = kind === 'low' ? 1 : -1;   // only the part between the brackets
    const savedExtreme = V.P.extreme; V.P.extreme = kind === 'low' ? 'lowest' : 'highest';   // either foot: down foot vs raised foot
    const val = (ts) => { V.update(ts); return sgn * V.clearance(); };
    const n = Math.min(400, Math.max(60, Math.round(dur * 1000 / 8)));
    const cs = []; for (let i = 0; i <= n; i++) cs.push(val(a0 + dur * i / n));
    const best = Math.min(...cs);
    if (!isFinite(best)) { V.P.extreme = savedExtreme; return { t: 0, v: NaN, ties: 0 }; }
    let cand = [];
    for (let i = 0; i <= n; i++) {
      if (cs[i] > best + 0.004) continue;
      if ((i > 0 && cs[i] > cs[i - 1]) || (i < n && cs[i] > cs[i + 1])) continue;   // local extremes only
      cand.push(i);
    }
    cand.sort((a, b) => cs[a] - cs[b]); cand = cand.slice(0, 16);
    const step = dur / n, found = [];
    for (const i of cand) {
      let lo = a0 + Math.max(0, (i - 1) * step), hi = a0 + Math.min(dur, (i + 1) * step), bt = a0 + i * step, bv = cs[i];
      while (hi - lo > 0.0005) {
        for (let k = 0; k <= 8; k++) { const ts = lo + (hi - lo) * k / 8, v = val(ts); if (v < bv) { bv = v; bt = ts; } }
        const w = (hi - lo) / 8; lo = Math.max(a0, bt - w); hi = Math.min(a0 + dur, bt + w);
      }
      found.push([bt, bv]);
    }
    const vbest = Math.min(...found.map(f => f[1]));
    const ties = found.filter(f => f[1] <= vbest + TIE).sort((a, b) => a[0] - b[0]);
    let pick = ties[0], rule = '';
    // Snapping pins a foot at the floor for a whole footfall, so many moments tie.
    // Lowest: take the one where the measured foot is flattest; among equally flat ones, the one that is
    // lowest without snapping; then the earliest. Highest: the one that is highest without snapping.
    if (V.P.plantCurve && ties.length > 1) {
      const saved = V.P.plantCurve;
      const raw = (ts) => { V.P.plantCurve = null; V.update(ts); const v = sgn * V.clearance(); V.P.plantCurve = saved; return v; };
      const footTilt = () => { const L = V.last; const f = V.P.part === 'left' ? 'L' : V.P.part === 'right' ? 'R' : V.downFoot; return L['tilt' + f]; };
      // candidates: the precisely located tied extremes (sharp peaks) plus every scan sample on a tied plateau
      const win = [];
      const addCand = (ts) => { if (val(ts) > vbest + TIE) return; const tilt = footTilt(); win.push({ ts, tilt, rv: raw(ts) }); };
      for (const f of ties) addCand(f[0]);
      for (let i = 0; i <= n; i++) { if (cs[i] <= vbest + TIE + 0.001) addCand(a0 + dur * i / n); }
      win.sort((a, b) => a.ts - b.ts);
      if (win.length) {
        const lowestRaw = (list) => list.reduce((a, b) => (b.rv < a.rv - 1e-6 ? b : a));   // earliest on equal
        let chosen;
        if (kind === 'low' && V.P.part !== 'all') {
          const minTilt = Math.min(...win.map(w => w.tilt)), FLAT = Math.sin(0.5 * Math.PI / 180);
          chosen = lowestRaw(win.filter(w => w.tilt <= minTilt + FLAT)); rule = 'flat';
        } else { chosen = lowestRaw(win); rule = 'raw'; }
        pick = [chosen.ts, val(chosen.ts)];
      }
    }
    V.P.extreme = savedExtreme;
    return { t: pick[0], v: sgn * pick[1], ties: ties.length, rule };
  }
  function sequenceVerdict() {
    if (!V.D || !V.D.seq.limbs.length) { $('result').textContent = ''; return; }
    readWords();
    const lo = findExtreme('low'), hi = findExtreme('high');
    V.update(t);
    worstT = lo.t; bestT = hi.t; lastLow = lo.v;
    extremes = { low: lo.v, high: hi.v, lowT: lo.t, highT: hi.t, lowTies: lo.ties, highTies: hi.ties, lowRule: lo.rule, highRule: hi.rule };
    renderResult();
  }
  function renderResult() {
    const el = $('result'); if (!V.D || !V.D.seq.limbs.length) { el.textContent = ''; return; }
    const { low, high, lowT, highT } = extremes;
    if (!isFinite(low)) { el.textContent = 'Nothing to measure for this part.'; el.className = ''; return; }
    V.update(t); const c = V.clearance(); const subj = subjectAt();
    const here = 'At ' + Math.round(t * 1000) + ' ms ' + subj + ' is <b>' + rel(c) + '</b>.';
    // with the joint measure, say where the foot's geometry actually is (a pitched foot dips below its rest height)
    let geo = '';
    if (V.P.measure === 'joint' && V.P.part !== 'all') {
      const f = footNow(); const L = V.last; const g = f === 'L' ? L.L : f === 'R' ? L.R : Math.min(L.L, L.R);
      if (isFinite(g) && g < -0.005) geo = ' Its geometry reaches <b>' + Math.abs(g).toFixed(3) + ' m below the floor</b> here, because the foot is pitched.';
    }
    const tie = (k) => {
      if (extremes[k] <= 1) return '';
      const rule = extremes[k === 'lowTies' ? 'lowRule' : 'highRule'];
      if (rule === 'flat') return ' (snapping makes ' + extremes[k] + ' moments equally low; this is the one where the foot is flattest)';
      if (rule === 'raw') return ' (snapping makes ' + extremes[k] + ' moments equal; this is the one that is ' + (k === 'lowTies' ? 'lowest' : 'highest') + ' without snapping)';
      return ' (the first of ' + extremes[k] + ' equal moments)';
    };
    const clip = ' Over the clip: lowest ' + rel(low) + ' at ' + ms(lowT) + tie('lowTies') + ', highest ' + rel(high) + ' at ' + ms(highT) + tie('highTies') + '.';
    const auto = isAuto();
    el.innerHTML = here + geo + clip + (auto ? ' Footfalls are being snapped onto the floor.' : '');
    updateHereHint(true);
    el.className = low < -0.005 ? 'bad' : (low > 0.02 ? 'hover' : 'ok');
    el.querySelectorAll('a.jump').forEach(a => a.addEventListener('click', () => jumpTo(parseFloat(a.dataset.t))));
  }
  function jumpTo(ts) { t = ts; playing = false; $('play').textContent = 'Play'; }

  function scheduleVerdict() { clearTimeout(verdictTimer); verdictTimer = setTimeout(() => { if (plantOn()) computePlant(); sequenceVerdict(); }, 150); }
  function clearanceSpread(factor) {
    const saved = V.P.bob, savedPlant = V.P.plantCurve; V.P.bob = factor; V.P.plantCurve = null;
    const n = 45, a0 = R.a, dur = rangeEnd() - R.a; let s1 = 0, s2 = 0;
    for (let i = 0; i <= n; i++) { V.update(a0 + dur * i / n); const c = V.clearance(); s1 += c; s2 += c * c; }
    V.P.bob = saved; V.P.plantCurve = savedPlant; const m = s1 / (n + 1); return Math.sqrt(Math.max(0, s2 / (n + 1) - m * m));
  }
  function computeHint() {
    const el = $('hint'); if (!V.D || !V.D.seq.limbs.length) return;
    if (!V.pelvisMoves) { el.textContent = 'no up-and-down motion in this clip'; hintValue = null; setBobEnabled(false); return; }
    if (!plantOn()) setBobEnabled(true);
    let best = 1, bestS = Infinity;
    for (let f = 0.2; f <= 3.0001; f += 0.1) { const s = clearanceSpread(f); if (s < bestS) { bestS = s; best = f; } }
    const lo = Math.max(0, best - 0.1), hi = Math.min(3, best + 0.1);   // fixed bounds: the loop must not chase its own best
    for (let f = lo; f <= hi + 1e-4; f += 0.02) { const s = clearanceSpread(f); if (s < bestS) { bestS = s; best = f; } }
    V.update(t); hintValue = best; el.textContent = 'Guess x' + best.toFixed(2) + ' keeps the feet steadiest (±' + (bestS * 100).toFixed(1) + ' cm).';
  }
  function scheduleHint() { clearTimeout(hintTimer); hintTimer = setTimeout(computeHint, 200); }
  function computePlant() {
    if (!V.D) return;
    if (!plantOn()) { V.P.plantCurve = null; V.P.srcBob = 1; setBobEnabled(V.pelvisMoves); return; }
    V.P.plantCurve = null;
    const keepLift = [V.P.lift, V.P.hideFloor, V.P.floorOff]; V.P.lift = 0; V.P.hideFloor = false; V.P.floorOff = 0;   // the snap puts the feet on the file's floor; the lift goes on top (the offset is for the other modes)
    // plant exactly as the snapping sentence says; the Skip sentence's words must not leak in
    const savedPart = V.P.part, savedMeasure = V.P.measure, savedExtreme = V.P.extreme;
    V.P.part = V.P.plantPart; V.P.measure = V.P.plantMeasure; V.P.extreme = 'lowest';
    const n = V.P.PLANT_N, dur = V.duration;
    const useSrc = V.hasSource;
    if (useSrc) {  // fit the source figure's own amplitude so its stance plateaus sit at the minimum
      const spread = (f) => { V.P.srcBob = f; let s1 = 0, s2 = 0; const m = 35; for (let i = 0; i <= m; i++) { V.update(dur * i / m); const c = V.srcLowest(); s1 += c; s2 += c * c; } const mean = s1 / (m + 1); return Math.sqrt(Math.max(0, s2 / (m + 1) - mean * mean)); };
      let bestF = 1, bestS = Infinity; for (let f = 0.2; f <= 3.0001; f += 0.1) { const s = spread(f); if (s < bestS) { bestS = s; bestF = f; } } V.P.srcBob = bestF;
    }
    // footfalls are found by the joint (the flat-foot measure, whose lowest moments are real footfalls;
    // the geometry's lowest moments are pitched toes mid-swing); the snap then uses the chosen measure
    const ref = [], need = [];
    for (let i = 0; i <= n; i++) {
      V.update(dur * i / n);
      if (useSrc) ref.push(V.srcLowest());
      else { V.P.measure = 'joint'; ref.push(V.clearance()); V.P.measure = V.P.plantMeasure; }
      V.update(dur * i / n); need.push(-V.clearance());
    }
    const thr = isFinite(V.P.plantThreshold) ? V.P.plantThreshold : 0.03;
    const lo = Math.min(...ref), contact = ref.map(v => v - lo <= thr), idx = contact.map((c, i) => c ? i : -1).filter(i => i >= 0);
    const curve = new Array(n + 1).fill(0);
    for (let i = 0; i <= n && idx.length; i++) {
      if (contact[i]) { curve[i] = need[i]; continue; }
      let prev = -1, next = -1; for (const j of idx) { if (j < i) prev = j; if (j > i && next < 0) next = j; }
      if (prev < 0) prev = idx[idx.length - 1]; if (next < 0) next = idx[0];
      let t0 = prev, t1 = next; if (prev > i) t0 -= n; if (next < i) t1 += n;
      const u = t1 > t0 ? (i - t0) / (t1 - t0) : 0; curve[i] = need[prev] + (need[next] - need[prev]) * u;
    }
    V.P.plantCurve = curve; V.P.part = savedPart; V.P.measure = savedMeasure; V.P.extreme = savedExtreme; V.P.lift = keepLift[0]; V.P.hideFloor = keepLift[1]; V.P.floorOff = keepLift[2]; V.update(t);
    setBobEnabled(idx.length < n + 1 && V.pelvisMoves);
  }
  function setBobEnabled(on) { $('bob').disabled = !on; $('usehint').disabled = !on; $('bob').title = on ? '' : 'no effect here: no up-and-down motion, or planting covers the whole clip'; }

  // ------------------------------------------------------------------ controls
  $('play').addEventListener('click', () => { stopSeamModes(); playing = !playing; $('play').textContent = playing ? 'Pause' : 'Play'; });

  $('speed').addEventListener('input', e => { speed = parseFloat(e.target.value); $('speedv').textContent = speed.toFixed(1) + 'x'; });
  for (const id of ['overlay', 'bones', 'texture']) $(id).addEventListener('change', () => V.layout());
  $('skelplace').addEventListener('change', () => { V.P.skelDistManual = null; V.layout(); });
  $('skeldist').addEventListener('input', e => { V.P.skelDistManual = parseFloat(e.target.value); V.layout(); });
  $('skeldist').addEventListener('dblclick', () => { V.P.skelDistManual = null; V.layout(); });
  $('turn').addEventListener('change', e => { V.P.turn = e.target.checked; $('turn-btn').setAttribute('aria-pressed', String(e.target.checked)); V.layout(); });
  $('turn-btn').addEventListener('click', () => { $('turn').checked = !$('turn').checked; $('turn').dispatchEvent(new Event('change')); });
  $('lock').addEventListener('change', e => { V.P.lock = e.target.checked; syncLockNote(); resetWorst(); scheduleVerdict(); });
  function syncLockNote() {
    const mode = $('lock-mode').value, tr = S.travel;
    $('lock-note').textContent = mode === 'auto' ? ($('lock').checked ? `(locked now: the clip travels ${tr ? tr.net.toFixed(2) + ' m' : ''} one way)` : '(not locked now: the clip stays on the spot)') : '';
  }
  $('lock-mode').addEventListener('change', () => {
    const mode = $('lock-mode').value; $('lock').checked = mode === 'on' ? true : mode === 'off' ? false : !!S.travel;
    $('lock').dispatchEvent(new Event('change')); saveSettings();
  });
  $('show-axes').addEventListener('change', () => { V.P.showAxes = $('show-axes').checked; V.drawJoints(); saveSettings(); });
  // settings kept in this browser: skeleton and how it stands, joint axes, overlay, lock in place, window positions
  const SETTINGS_KEY = 'limbo-settings', POS_KEY = 'limbo-window-positions';
  const store = { get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* not kept */ } }, del(k) { try { localStorage.removeItem(k); } catch (e) { /* nothing */ } } };
  function saveSettings() {
    store.set(SETTINGS_KEY, { bones: $('bones').checked, skelplace: $('skelplace').value, skeldist: V.P.skelDistManual, axes: $('show-axes').checked, overlay: $('overlay').checked, lock: $('lock-mode').value, rememberPos: $('remember-pos').checked });
  }
  for (const id of ['bones', 'skelplace', 'overlay', 'remember-pos']) $(id).addEventListener('change', saveSettings);
  $('skeldist').addEventListener('change', saveSettings);
  (function loadSettings() {
    const st = store.get(SETTINGS_KEY); if (!st) return;
    if (typeof st.bones === 'boolean') $('bones').checked = st.bones;
    if (st.skelplace) $('skelplace').value = st.skelplace;
    if (st.skeldist != null) V.P.skelDistManual = st.skeldist;
    if (typeof st.axes === 'boolean') { $('show-axes').checked = st.axes; V.P.showAxes = st.axes; }
    if (typeof st.overlay === 'boolean') $('overlay').checked = st.overlay;
    if (st.lock) $('lock-mode').value = st.lock;
    if (typeof st.rememberPos === 'boolean') $('remember-pos').checked = st.rememberPos;
  })();
  // window positions: kept when a window is dragged (if wanted), put back on the next visit
  function saveWindowPos(w) {
    if (!$('remember-pos').checked || !w || !w.dataset.moved || !w.id) return;
    const all = store.get(POS_KEY) || {}; all[w.id] = { left: w.style.left, top: w.style.top }; store.set(POS_KEY, all);
  }
  document.addEventListener('pointerup', e => { const hd = e.target.closest && e.target.closest('.fp-head'); if (hd) saveWindowPos(hd.closest('.floatpanel')); }, true);
  (function restoreWindowPos() {
    if (!$('remember-pos').checked) return;
    for (const [id, pos] of Object.entries(store.get(POS_KEY) || {})) { const w = $(id); if (w && pos) { w.style.left = pos.left; w.style.top = pos.top; w.dataset.moved = '1'; } }
  })();
  $('forget-pos').addEventListener('click', () => {
    store.del(POS_KEY);
    document.querySelectorAll('.floatpanel').forEach(w => { delete w.dataset.moved; w.style.left = ''; w.style.top = ''; });
    placeWindows(); status('Window positions forgotten: windows open in their usual places again.');
  });
  const heightEl = $('height');
  function baseHeight() { return (V.D && (V.D.targetHeight || V.D.sourceHeight)) || 1.76; }
  heightEl.addEventListener('input', () => { V.P.heightScale = Math.abs(parseFloat(heightEl.value) - baseHeight()) <= parseFloat(heightEl.step || "0.05") / 2 + 1e-9 ? 1 : parseFloat(heightEl.value) / baseHeight(); $('heightv').textContent = parseFloat(heightEl.value).toFixed(2) + ' m, translation x' + ((V.D ? V.D.scale : 1) * V.P.heightScale).toFixed(2); resetWorst(); scheduleVerdict(); scheduleHint(); });
  $('bob').addEventListener('input', e => { V.P.bob = parseFloat(e.target.value); $('bobv').textContent = 'x' + V.P.bob.toFixed(2); resetWorst(); scheduleVerdict(); });
  $('usehint').addEventListener('click', () => { if (hintValue === null) return; $('bob').value = hintValue.toFixed(2); $('bob').dispatchEvent(new Event('input')); });
  // ---- Motion: add a rotation or offset to a joint, as a formula over a stretch of time ----
  // the shape choices write the formula; typing in the formula makes it 'custom'
  const SHAPES = { steady: (A) => `${A}*u`, wave: (A, N) => `${A}*sin(2*pi*${N}*u)`, bob: (A, N) => `${A}*(1-cos(2*pi*${N}*u))/2`, ease: (A) => `${A}*(1-cos(pi*u))/2` };
  const KIND_WORD = { rot: 'rotation', pos: 'offset' };
  let motionEdit = null, motionSeq = 0;
  function motionJoints() {
    const sel = $('m-joint'), keep = sel.value; sel.innerHTML = '';
    const opt = (v, txt) => { const o = document.createElement('option'); o.value = v; o.textContent = txt; sel.append(o); };
    if (V.limbs.includes('pelvis')) opt('pelvis', 'the whole avatar (pelvis)');
    for (const c of V.limbs) if (c !== 'pelvis' && V.moves(c)) opt(c, c);
    if ([...sel.options].some(o => o.value === keep)) sel.value = keep;
  }
  function syncMotionForm(fromShape = true) {
    const kind = $('m-kind').value, shape = $('m-shape').value, unit = kind === 'rot' ? '°' : 'cm';
    $('m-axword').textContent = kind === 'rot' ? 'about' : 'along'; $('m-unit').textContent = unit; $('m-unit2').textContent = unit;
    $('m-amtw').hidden = shape === 'custom'; $('m-repw').hidden = !(shape === 'wave' || shape === 'bob');
    if (fromShape && SHAPES[shape]) $('m-expr').value = SHAPES[shape](num('m-amt', 10), num('m-reps', 1));
    checkMotionExpr();
  }
  function checkMotionExpr() {
    try { V.compileExpr($('m-expr').value); $('m-err').textContent = ''; $('m-add').disabled = false; return true; }
    catch (e) { $('m-err').textContent = 'The formula: ' + e.message + '.'; $('m-add').disabled = true; return false; }
  }
  for (const id of ['m-kind', 'm-shape']) $(id).addEventListener('change', () => syncMotionForm(true));
  for (const id of ['m-amt', 'm-reps']) $(id).addEventListener('input', () => syncMotionForm(true));
  $('m-expr').addEventListener('input', () => { $('m-shape').value = 'custom'; syncMotionForm(false); });
  const motionText = (m) => `${m.joint === 'pelvis' ? 'whole avatar' : m.joint} · ${KIND_WORD[m.kind]} ${m.kind === 'rot' ? 'about' : 'along'} ${m.axis} · ${m.expr} ${m.kind === 'rot' ? '°' : 'cm'} · ${Math.round(m.a * 1000)}–${Math.round(m.b * 1000)} ms`;
  function renderMotions() {
    const el = $('m-list'); el.innerHTML = '';
    for (const m of V.P.motions) {
      const row = document.createElement('div'); row.className = 'm-row' + (motionEdit === m.id ? ' on' : '');
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = m.on; cb.title = 'on or off (kept in the list)';
      cb.onchange = () => { m.on = cb.checked; afterMotions(); };
      const txt = document.createElement('span'); txt.textContent = motionText(m);
      const ed = document.createElement('button'); ed.className = 'linkbtn'; ed.textContent = 'edit'; ed.onclick = () => editMotion(m);
      const x = document.createElement('button'); x.className = 'linkbtn'; x.textContent = 'remove';
      x.onclick = () => { V.P.motions = V.P.motions.filter(y => y !== m); if (motionEdit === m.id) cancelEdit(); afterMotions(); $('m-note').textContent = 'Last action: removed ' + motionText(m) + '.'; };
      row.append(cb, ' ', txt, ' ', ed, ' ', x); el.append(row);
    }
    const n = V.P.motions.filter(m => m.on).length;
    $('t-mot').classList.toggle('changing', n > 0); $('g-mot').classList.toggle('changing', n > 0); $('t-mot').textContent = n ? `Motion (${n})` : 'Motion';
  }
  function afterMotions() { $('mo-undo').hidden = true; renderMotions(); resetWorst(); if (plantOn()) computePlant(); scheduleVerdict(); scheduleLevel(); }
  function addMotion(m) { m.id = ++motionSeq; V.P.motions.push(m); afterMotions(); }
  function editMotion(m) {
    motionEdit = m.id; motionJoints(); $('m-joint').value = m.joint; $('m-kind').value = m.kind; $('m-axis').value = m.axis;
    $('m-shape').value = m.shape || 'custom'; if (m.amount != null) $('m-amt').value = m.amount; if (m.reps != null) $('m-reps').value = m.reps; $('m-expr').value = m.expr;
    let keep = $('m-span').querySelector('option[value=keep]'); if (!keep) { keep = document.createElement('option'); keep.value = 'keep'; $('m-span').prepend(keep); }
    keep.textContent = `its own time (${Math.round(m.a * 1000)}–${Math.round(m.b * 1000)} ms)`; $('m-span').value = 'keep';
    $('m-add').textContent = 'Update'; $('m-cancel').hidden = false; syncMotionForm(false); renderMotions();
  }
  function cancelEdit() { motionEdit = null; $('m-add').textContent = 'Add'; $('m-cancel').hidden = true; const k = $('m-span').querySelector('option[value=keep]'); if (k) k.remove(); renderMotions(); }
  $('m-cancel').addEventListener('click', cancelEdit);
  $('m-add').addEventListener('click', () => {
    if (!checkMotionExpr() || !V.D) return;
    const span = $('m-span').value, old = V.P.motions.find(m => m.id === motionEdit);
    const [a, b] = span === 'keep' && old ? [old.a, old.b] : (span === 'all' ? [0, V.duration] : [R.a, rangeEnd()]);
    const m = { on: true, joint: $('m-joint').value, kind: $('m-kind').value, axis: $('m-axis').value, expr: $('m-expr').value.trim(), shape: $('m-shape').value, amount: num('m-amt', 10), reps: num('m-reps', 1), a, b };
    if (old) { Object.assign(old, m); cancelEdit(); afterMotions(); $('m-note').textContent = 'Last action: changed to ' + motionText(old) + '.'; }
    else { addMotion(m); $('m-note').textContent = 'Last action: added ' + motionText(m) + '.'; }
  });
  $('mo-reset').addEventListener('click', () => { if (!V.P.motions.length) return; S.motUndo = V.P.motions; V.P.motions = []; cancelEdit(); afterMotions(); $('mo-undo').hidden = false; $('m-note').textContent = 'Last action: removed every added motion.'; });
  $('mo-undo').addEventListener('click', () => { if (S.motUndo) V.P.motions = S.motUndo; S.motUndo = null; afterMotions(); $('m-note').textContent = 'Last action: brought the motions back.'; });
  $('t-mot').addEventListener('click', () => { motionJoints(); syncMotionForm(true); });
  // Fit as a walk: the usual steps in one go, each left as an ordinary setting to adjust afterwards
  $('fitwalk').addEventListener('click', () => {
    const done = [];
    if (hintValue !== null && !$('usehint').disabled) { $('usehint').click(); done.push('bounce x' + hintValue.toFixed(2) + ' (the guess)'); }
    if (!$('snap-on').checked) { $('snap-on').checked = true; $('snap-on').dispatchEvent(new Event('change')); }
    done.push('footfalls snapped onto the floor');
    if (!$('level-toes').checked) { $('level-toes').checked = true; $('level-toes').dispatchEvent(new Event('change')); }
    done.push('toes kept out of the floor' + (num('toes-sink', 0) ? ' (sinking up to ' + num('toes-sink', 0) + ' cm)' : ''));
    $('fitwalk-note').textContent = 'Last action: Fit as a walk (' + done.join(', ') + '). Each can be changed in the sliders and in Set floor.';
  });
  $('lift').addEventListener('input', e => { V.P.lift = parseFloat(e.target.value); $('liftv').textContent = sg(V.P.lift) + ' m'; resetWorst(); scheduleVerdict(); });

  function isAuto() { return $('snap-on').checked; }   // snapping footfalls: its own switch
  function applyAuto() {
    const auto = isAuto();
    $('auto-sentence').hidden = !auto; $('level-line').hidden = !auto; $('bounce-line').hidden = !auto; $('toes-line').hidden = !auto; $('g-floor').classList.toggle('wide', auto); $('here-line').classList.toggle('off', auto); $('mode').disabled = auto; syncHere();
    syncFloor(); computePlant(); resetWorst(); scheduleVerdict();
  }
  function applyPart() { readWords(); scheduleVerdict(); }
  for (const id of ['s-part', 's-extreme', 's-measure', 'a-part', 'a-measure', 'a-threshold']) $(id).addEventListener('change', () => { if (id === 's-part') applyPart(); else { readWords(); if (id.startsWith('a-')) computePlant(); scheduleVerdict(); } });
  let wasAuto = false;
  $('mode').addEventListener('change', () => { readWords(); applyAuto(); });
  $('snap-on').addEventListener('change', () => { wasAuto = isAuto(); readWords(); applyAuto(); });
  $('skip').addEventListener('click', () => { readWords(); sequenceVerdict(); jumpTo(V.P.extreme === 'lowest' ? extremes.lowT : extremes.highT); renderResult(); });
  // how far the measured point is above the floor here, by Set floor's own measure and without the user's lift
  function floorGap() {
    const saved = [V.P.measure, V.P.lift, V.P.hideFloor]; if (V.P.part !== 'all') V.P.measure = $('mode').value === 'geometry' ? 'geometry' : 'joint';
    V.P.lift = 0; V.P.hideFloor = false; V.update(t); const c = V.clearance();
    V.P.measure = saved[0]; V.P.lift = saved[1]; V.P.hideFloor = saved[2]; V.update(t); return c;
  }
  $('setfloor').addEventListener('click', () => {
    readWords(); const c = floorGap(); if (!isFinite(c)) return;
    V.P.floorOff -= c; justSet = true; syncFloor(); updateHereHint(true); resetWorst(); scheduleVerdict();
  });
  // reset: back to the file's own floor (no snapping, no offset, no foot fixes); undo brings the settings back
  const FLOOR_BOXES = ['level-toes', 'level-heels', 'bounce-on', 'level-on'];
  function floorState() { return { snap: $('snap-on').checked, mode: $('mode').value, off: V.P.floorOff, boxes: FLOOR_BOXES.map(id => $(id).checked) }; }
  function setFloorState(st) {
    V.P.floorOff = st.off; justSet = false;
    $('mode').value = st.mode; if ($('snap-on').checked !== st.snap) { $('snap-on').checked = st.snap; $('snap-on').dispatchEvent(new Event('change')); } else applyAuto();
    FLOOR_BOXES.forEach((id, i) => { $(id).checked = st.boxes[i]; });
    autoLevel(); syncFloor(); syncHere(); resetWorst(); scheduleVerdict();
  }
  $('g-reset').addEventListener('click', () => {
    S.floorUndo = floorState(); setFloorState({ snap: false, mode: 'joint', off: 0, boxes: FLOOR_BOXES.map(() => false) }); $('g-undo').hidden = false;
  });
  $('g-undo').addEventListener('click', () => { if (S.floorUndo) setFloorState(S.floorUndo); S.floorUndo = null; $('g-undo').hidden = true; });
  for (const id of ['mode', 'snap-on', 'setfloor', ...FLOOR_BOXES]) $(id).addEventListener(id === 'setfloor' ? 'click' : 'change', e => { if (e.isTrusted) $('g-undo').hidden = true; });
  // what Set floor is doing: its offset line, and an orange edge while it changes the clip
  function syncFloor() {
    const auto = isAuto(), off = V.P.floorOff;
    $('floor-off').hidden = Math.abs(off) < 1e-6;
    $('floor-off-v').textContent = (off <= 0 ? 'up ' : 'down ') + Math.abs(off * 100).toFixed(1) + ' cm';   // lowering the avatar = raising its floor
    const changing = auto || Math.abs(off) >= 1e-6;
    $('g-floor').classList.toggle('changing', changing); $('t-floor').classList.toggle('changing', changing);
    $('t-floor').textContent = auto ? 'Set floor (snapping)' : (changing ? 'Set floor (offset)' : 'Set floor');
    $('t-floor').title = auto ? 'Set floor is snapping the footfalls onto the floor' : (changing ? 'Set floor has moved the floor by ' + $('floor-off-v').textContent : 'set where the floor is: at a moment, or by snapping footfalls');
  }
  $('skip').addEventListener('click', () => { justSet = false; });
  for (const id of ['s-part', 's-extreme', 's-measure', 'mode', 'lift']) $(id).addEventListener(id === 'lift' ? 'input' : 'change', () => { justSet = false; });



  // ------------------------------------------------------------------ show a conversion result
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
    V.load(D); V.restSoleOffsets(); syncTextureLine();
    const hasLimbs = D.seq && D.seq.limbs.length > 0;
    $('transport').hidden = !hasLimbs; $('captions').hidden = !hasLimbs; $('floorbar').hidden = !hasLimbs; $('tools').hidden = !hasLimbs; syncTools(); lastShownMs = -1;
    const sameClip = S.shownSource && S.source && S.shownSource === S.source.id;   // only the avatar changed
    if (hasLimbs && !sameClip) { playing = true; $('play').textContent = 'Pause'; }
    $('empty').classList.add('hidden');
    $('fit-live').hidden = false;
    // the slider spans half to one and a half times the avatar's own height, so a cat or a giant starts at x1.00
    const bh = baseHeight(), step = bh < 0.5 ? 0.01 : 0.05;
    heightEl.min = (Math.floor(bh * 0.5 / step) * step).toFixed(2); heightEl.max = (Math.ceil(bh * 1.5 / step) * step).toFixed(2); heightEl.step = String(step);
    if (!fromBake) heightEl.value = bh.toFixed(2);   // a bridge keeps the avatar, so its height setting too
    heightEl.dispatchEvent(new Event('input'));
    if (sameClip || fromBake) {   // the same animation (another avatar, or a bridge applied or undone): the fit and Set floor stay as set
      $('bob').dispatchEvent(new Event('input')); $('lift').dispatchEvent(new Event('input')); V.P.floorOff = keepOff; syncFloor(); syncHere();
    } else {
      $('bob').value = '1'; $('bobv').textContent = 'x1.00'; $('lift').value = '0'; $('liftv').textContent = '+0.000 m';
      $('mode').value = 'joint'; $('snap-on').checked = false; $('mode').disabled = false; $('here-line').classList.remove('off'); wasAuto = false; $('auto-sentence').hidden = true; $('level-line').hidden = true; $('bounce-line').hidden = true; $('toes-line').hidden = true; $('g-floor').classList.remove('wide'); $('level-note').textContent = '';
      for (const id of ['level-toes', 'level-heels', 'bounce-on', 'level-on']) $(id).checked = false;
      syncFloor(); syncHere();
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
    syncLockNote();
    if (travel && lockMode === 'auto' && !(sameClip || fromBake)) { (D.notes = D.notes || []).push('Locked in place automatically: the pelvis travels ' + travel.net.toFixed(2) + ' m in one direction over the clip (a travelling animation). Set "Lock in place" to off in the settings (⚙) to see it travel.'); $('notes').textContent = D.notes.join('\n'); }
    $('cap-aw').textContent = D.avatar ? (($('avatar-select').selectedOptions[0] || {}).textContent || S.avatars[S.avatarId].name) : 'stick figure';
    $('save').disabled = false; $('step-fit').classList.add('done');
    // a new animation starts clean; another avatar for the same animation keeps the limb adjustments, the cut and the moment
    S.shownSource = S.source ? S.source.id : null;
    if (!sameClip) {
      setTimeout(() => V.setView('reset'), 0);
      V.P.limbAdj = {}; V.P.motions = []; motionEdit = null; renderMotions(); $('m-note').textContent = ''; $('fitwalk-note').textContent = ''; V.P.bridge = null; stopSeamModes(); selectLimb(null); setOriginal(null);
      t = 0; resetRange(); histReset();   // a new animation: a fresh history
    } else if (fromBake) {
      const sel = V.P.selected; V.P.bridge = null; t = 0; resetRange(); selectLimb(sel && V.limbs.includes(sel) ? sel : null);
      renderMotions(); motionJoints();
    } else {
      const keepA = R.a, keepB = R.b, sel = V.P.selected; resetRange();
      R.a = Math.min(keepA, V.duration); R.b = keepB == null ? null : Math.min(keepB, V.duration); updateRange(false);
      selectLimb(sel && V.limbs.includes(sel) ? sel : null);
    }
    renderLimbList(); resetWorst(); applyAuto(); if (sameClip || fromBake) scheduleLevel(); setTimeout(() => { sequenceVerdict(); computeHint(); }, 60);
  }

  // ------------------------------------------------------------------ files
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
      const w = await python(); status('Reading ' + file.name + '…');
      const info = toJs(w.load_source(file.name, pyodide.toPy(bytes || await readFile(file))));
      S.source = info; S.direction = info.side === 'sl' ? 'sl2aw' : 'aw'; $('seq-pick').textContent = S.pendingSeqLabel || info.name; S.pendingSeqLabel = null; S.madeFor = 'auto'; $('madefor-line').hidden = true;
      $('source-file').hidden = false; $('source-name').textContent = info.name;
      const badge = $('source-badge'); badge.textContent = info.side === 'sl' ? 'Second Life' : 'Active Worlds'; badge.className = 'badge ' + info.side;
      $('source-meta').textContent = info.side === 'sl'
        ? `${(info.duration_ms / 1000).toFixed(2)} s, ${info.joints} joints, ${info.moving} moving${info.loop ? ', looped' : ''}${info.unmapped && info.unmapped.length ? `, ${info.unmapped.length} unknown joints ignored` : ''}`
        : `${(info.duration_ms / 1000).toFixed(2)} s, ${info.limbs.length} limbs${info.unknown_limbs.length ? ` (${info.unknown_limbs.length} non-standard, ignored like Active Worlds does)` : ''}`;
      $('step-source').classList.add('done'); $('fit-convert').hidden = info.side !== 'sl';

      status('');
      if (info.side === 'aw') await run(); else await run();
    } catch (e) { status(pyErr(e), true); }
  }
  // a model with its images: dropped together, or zipped together; the images are used before any looked up online
  const IMAGE_RE = /\.(jpe?g|png|bmp|gif|tga)$/i;
  async function loadAvatarFiles(files) {
    const model = files.find(f => !IMAGE_RE.test(f.name)), images = files.filter(f => IMAGE_RE.test(f.name));
    if (!model) { status('Drop the model (.rwx, .x, .assbin or .zip) together with its images.', true); return; }
    const local = {};
    for (const f of images) local[f.name.toLowerCase()] = URL.createObjectURL(f);
    if (/\.zip$/i.test(model.name)) {
      try { const w = await python(); const imgs = toJs(w.zip_images(pyodide.toPy(new Uint8Array(await readFile(model)))));
        for (const [n, b] of Object.entries(imgs || {})) if (!local[n.toLowerCase()]) local[n.toLowerCase()] = URL.createObjectURL(new Blob([b])); } catch (e) { /* no images in it */ }
    }
    for (const u of Object.values(S.localTextures || {})) URL.revokeObjectURL(u);
    S.localTextures = local; resetTextureCache();
    await loadAvatarFile(model);
    const n = Object.keys(local).length; if (n) status(`Using ${n} image${n === 1 ? '' : 's'} given with the model.`);
  }
  async function loadAvatarFile(file) {
    try {
      const w = await python(); status('Reading ' + file.name + '…');
      const info = toJs(w.load_avatar(file.name, pyodide.toPy(await readFile(file))));
      S.avatars[info.id] = info;
      const opt = document.createElement('option'); opt.value = info.id; opt.textContent = info.name + ' (' + info.height_m.toFixed(2) + ' m)'; $('avatar-select').appendChild(opt); $('avatar-select').value = info.id;
      $('avatar-pick').textContent = opt.textContent; S.avatarEntry = null;
      onAvatarChange(); status('');
    } catch (e) { status(pyErr(e), true); }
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
      const [, sid, stem] = v.split(':'), src = LIB_SOURCES.find(x => x.id === sid), w = await python(); status('Loading avatar ' + stem + ' from the object library…');
      const r = await libFetch(LIB_BASE + src.dir + 'avatars/' + stem + '.zip'); if (!r.ok) throw new Error(stem + ' is not on the ' + src.label.toLowerCase() + ' object path (' + r.status + ')');
      const info = toJs(w.load_avatar(stem + '.zip', pyodide.toPy(new Uint8Array(await r.arrayBuffer()))));
      S.avatars[v] = info; S.avatars[info.id] = info; S.avatarId = info.id; status(''); return info.id;
    }
    if (!v.startsWith('bundled:')) { S.avatarId = v; return v; }
    const file = v.slice(8), key = 'bundled:' + file;
    if (S.avatars[key]) { S.avatarId = S.avatars[key].id; return S.avatarId; }
    const w = await python(); status('Loading avatar ' + file + '…');
    const info = toJs(w.load_avatar(file, pyodide.toPy(new Uint8Array(await (await fetch('avatars/' + file)).arrayBuffer()))));
    S.avatars[key] = info; S.avatars[info.id] = info; S.avatarId = info.id; status(''); return info.id;
  }
  async function onAvatarChange() {
    try { await ensureAvatar(); } catch (e) { status(pyErr(e), true); return; }
    const a = S.avatars[S.avatarId];
    $('avatar-meta').textContent = a ? `${a.height_m.toFixed(2)} m tall, hip ${a.hip_m.toFixed(2)} m, ${a.limbs.length} limbs, ${a.faces} faces` : 'A stick figure of the Second Life skeleton stands in for the avatar.';
    $('step-avatar').classList.toggle('done', !!a);
    if (S.source) await run(); else await showIdle();
  }
  async function showIdle() {
    try {
      const w = await python(); await ensureAvatar();
      const D = toJs(w.show_avatar(S.avatarId || null));
      show(D); $('save').disabled = true; $('fit-live').hidden = true; $('fit-convert').hidden = true; $('step-fit').classList.remove('done');
      playing = false; t = 0; $('transport').hidden = true; $('captions').hidden = true; $('floorbar').hidden = true;
      $('cap-aw').textContent = (($('avatar-select').selectedOptions[0] || {}).textContent || 'stick figure') + ', standing still';
      status('');
    } catch (e) { status(pyErr(e), true); }
  }
  async function run() {
    if (!S.source) return;
    try {
      const w = await python(); await ensureAvatar(); status('Converting…');
      if (S.splashFit) { splashStep('fit'); S.splashFit = false; }   // the start-up splash: from here the walk is fitted
      let D;
      if (S.source.side === 'sl') {
        const settings = { names: $('names').value, ground: 'none', neutral_first: $('neutral').checked, keep_extra: $('keepextra').checked };
        D = toJs(w.convert_to_aw(S.source.id, S.avatarId || null, pyodide.toPy(settings)));
      } else {
        D = toJs(w.show_aw(S.source.id, S.avatarId || null, S.madeFor || 'auto'));
        showMadeFor(D.madeFor);
      }
      show(D); status('');
    } catch (e) { status(pyErr(e), true); }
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

  // ------------------------------------------------------------------ save
  function download(bytes, name, mime) {
    const blob = new Blob([bytes], { type: mime }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  $('save').addEventListener('click', async () => {
    if (!V.D) return;
    const fmt = $('fmt').value, stem = (V.D.title || 'animation').replace(/[^A-Za-z0-9_.-]+/g, '_');
    const comment = 'limbo: height ' + parseFloat(heightEl.value).toFixed(2) + ' m, bounce x' + V.P.bob.toFixed(2) + ', lift ' + V.P.lift.toFixed(3) + ' m' + (isAuto() ? ', feet kept on the floor' : (V.P.floorOff ? ', floor offset ' + V.P.floorOff.toFixed(3) + ' m' : '')) + (V.P.lock ? ', locked in place' : '') + (V.P.motions.some(m => m.on) ? ', motions: ' + V.P.motions.filter(m => m.on).map(m => motionText(m).replace(/°/g, ' deg').replace(/ · /g, ', ')).join('; ') : '') + (Object.keys(V.P.limbAdj).length ? ', limbs: ' + Object.entries(V.P.limbAdj).map(([c, a]) => c + ' (' + describe({ ...a, _c: c }).replace(/°/g, ' deg') + ')').join('; ') : '');
    try {
      const w = await python(); status('Writing…');
      const cut = cropLimbs(V.adjustedLimbs(), R.a, rangeEnd());
      const limbs = pyodide.toPy(cut.limbs), dms = cut.duration_ms;
      const note = (Math.round(R.a * 1000) > 0 || R.b != null ? `, cut to ${Math.round(R.a * 1000)}-${Math.round(rangeEnd() * 1000)} ms` : '') + (V.P.bridge ? `, loop bridged with ${V.P.bridge.ms} ms` : '');
      let bytes, name;
      if (fmt === 'anim' || fmt === 'bvh') {
        const scale = (V.D.scale || 1) * V.P.heightScale;
        bytes = toJs(w.export_sl(limbs, dms, fmt, S.avatarId || null, scale, stem)); name = stem + '.' + fmt;
      } else {
        bytes = toJs(w.export_aw(limbs, dms, fmt, comment + note, stem)); name = stem + '.seq';
      }
      download(bytes, name, fmt === 'binary' || fmt === 'anim' ? 'application/octet-stream' : 'text/plain'); status('Saved ' + name + '.');
    } catch (e) { status(pyErr(e), true); }
  });

  // ------------------------------------------------------------------ object library: avatars and sequences from the AW object paths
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
    const w = await python();
    const r = await libFetch(LIB_BASE + src.dir + 'avatars/avatars.zip'); if (!r.ok) throw new Error('could not reach the object library (' + r.status + ')');
    const text = w.unzip_text(pyodide.toPy(new Uint8Array(await r.arrayBuffer())));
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
    setOption($('avatar-select'), value, a.name); $('avatar-pick').textContent = a.name; closePicker(); await onAvatarChange();
  }
  async function chooseSeq(src, name, label) {
    closePicker(); S.pendingSeqLabel = label || name;
    if (src.id === 'bundled') return loadBundledSeq(name);
    try {
      status('Loading ' + name + ' from the object library…');
      const r = await libFetch(LIB_BASE + src.dir + 'seqs/' + name + '.zip'); if (!r.ok) throw new Error(name + ' is not on the ' + src.label.toLowerCase() + ' object path (' + r.status + ')');
      await loadSource({ name: name + '.zip' }, new Uint8Array(await r.arrayBuffer()));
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
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  function itemBtn(main, sub, on, fn) { const b = el('button', { className: 'item' + (on ? ' on' : '') }, el('span', {}, main), el('span', { className: 'sub' }, sub || '')); b.onclick = fn; return b; }
  function section(title, n, open, kids) { const d = el('details', { open }); d.append(el('summary', {}, title, ' ', el('span', { className: 'n' }, '(' + n + ')')), ...kids); return d; }
  async function renderPicker() {
    const list = $('pk-list'), q = $('pk-search').value.trim().toLowerCase(), src = pk.src; list.innerHTML = '';
    let reg; try { list.append(el('div', { className: 'note' }, 'Loading the ' + src.label.toLowerCase() + ' list…')); reg = await loadRegistry(src); }
    catch (e) { list.innerHTML = ''; list.append(el('div', { className: 'note' }, String(e.message || e))); return; }
    list.innerHTML = '';
    const match = (...xs) => !q || xs.some(x => x && x.toLowerCase().includes(q));
    if (pk.kind === 'avatar') {
      if (match('stick figure')) list.append(itemBtn('Stick figure', 'no avatar', !$('avatar-select').value, () => { setOption($('avatar-select'), '', 'Stick figure (no avatar)'); S.avatarEntry = null; $('avatar-pick').textContent = 'Stick figure'; closePicker(); onAvatarChange(); }));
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

  // ------------------------------------------------------------------ history: undo and redo of every edit
  // The final pose is a stack of layers (the clip's keys and applied bridges; limb adjustments and corrections; Motion;
  // the fit and Set floor). The history watches that state rather than the code that changes it: after each action
  // of yours it takes a snapshot, and a different snapshot becomes an undo step. Automatic foot corrections are left
  // out (they follow from their settings and are recomputed); display preferences are not part of it.
  const HIST_CONTROLS = ['height', 'bob', 'lift', 'snap-on', 'mode', 'a-part', 'a-threshold', 'a-measure', 'level-toes', 'level-heels', 'toes-sink',
                         'bounce-on', 'bounce-cm', 'bounce-how', 'level-on', 'level-deg', 'level-ease', 'level-gap'];
  const hist = { undo: [], redo: [], last: null, timer: null, quietUntil: 0 };
  function snapshot() {
    const hand = JSON.parse(JSON.stringify(V.P.limbAdj, (k, v) => (k === 'nudges' && Array.isArray(v) ? v.filter(n => !n.auto) : v)));
    return {
      controls: Object.fromEntries(HIST_CONTROLS.map(id => [id, $(id).type === 'checkbox' ? $(id).checked : $(id).value])),
      floorOff: V.P.floorOff, range: [R.a, R.b], limbAdj: hand, motions: V.P.motions,
      ops: (S.ops || []).map(o => ({ a: o.a, b: o.b, ms: o.ms })), bridge: V.P.bridge,
    };
  }
  function histRecord() {
    if (!V.D || performance.now() < hist.quietUntil) return;
    const cur = JSON.stringify(snapshot());
    if (hist.last === null) { hist.last = cur; return; }
    if (cur === hist.last) return;
    hist.undo.push(hist.last); if (hist.undo.length > 200) hist.undo.shift();
    hist.redo = []; hist.last = cur; syncHistButtons();
  }
  function histSoon() { clearTimeout(hist.timer); hist.timer = setTimeout(histRecord, 450); }
  function histReset() { hist.undo = []; hist.redo = []; hist.last = null; clearTimeout(hist.timer); syncHistButtons(); setTimeout(histRecord, 600); }
  for (const ev of ['change', 'pointerup', 'keyup']) document.addEventListener(ev, e => { if (e.isTrusted) histSoon(); }, true);
  function histRestore(json) {
    const st = JSON.parse(json);
    hist.quietUntil = performance.now() + 1500;   // what the restore itself sets off is not a new step
    const sameOps = JSON.stringify((S.ops || []).map(o => ({ a: o.a, b: o.b, ms: o.ms }))) === JSON.stringify(st.ops);
    if (!sameOps && S.baseD) {   // applied bridges differ: rebuild the clip from the original and those bridges
      S.ops = st.ops.map(o => ({ ...o })); V.load(structuredClone(S.baseD)); let D = V.D;
      for (const op of S.ops) { D = bakeOne(D, op); V.load(D); }
      show(D, true);
    }
    for (const id of HIST_CONTROLS) {
      const el = $(id), v = st.controls[id]; if (v === undefined) continue;
      if (el.type === 'checkbox') { if (el.checked !== v) { el.checked = v; el.dispatchEvent(new Event('change')); } }
      else if (el.value !== v) { el.value = v; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); }
    }
    V.P.floorOff = st.floorOff; V.P.limbAdj = st.limbAdj; V.P.motions = st.motions; V.P.bridge = st.bridge;
    R.a = st.range[0]; R.b = st.range[1];
    updateRange(); syncFloor(); syncHere(); renderMotions(); renderLimbList(); renderSeam();
    if (V.P.selected) { selectLimb(V.P.limbAdj[V.P.selected] || V.limbs.includes(V.P.selected) ? V.P.selected : null); if (V.P.selected && panelTab === 'key') showMoment(); }
    drawTicks(); resetWorst(); if (plantOn()) computePlant(); scheduleVerdict(); scheduleLevel();
    hist.last = json; syncHistButtons();
  }
  function histUndo() { histRecord(); if (!hist.undo.length) return; const prev = hist.undo.pop(); hist.redo.push(hist.last); histRestore(prev); status('Undone.'); }
  function histRedo() { if (!hist.redo.length) return; const next = hist.redo.pop(); hist.undo.push(hist.last); histRestore(next); status('Redone.'); }
  function syncHistButtons() {
    $('h-undo').disabled = !hist.undo.length; $('h-redo').disabled = !hist.redo.length;
    $('h-undo').title = 'undo (Ctrl+Z)' + (hist.undo.length ? ` — ${hist.undo.length} step${hist.undo.length === 1 ? '' : 's'}` : '');
    $('h-redo').title = 'redo (Ctrl+Shift+Z)' + (hist.redo.length ? ` — ${hist.redo.length} step${hist.redo.length === 1 ? '' : 's'}` : '');
  }
  $('h-undo').addEventListener('click', histUndo); $('h-redo').addEventListener('click', histRedo);
  window.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (e.target && (e.target.type === 'text' || e.target.tagName === 'TEXTAREA')) return;   // the formula box keeps its own undo
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); histUndo(); }
    else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); histRedo(); }
  });

  // ------------------------------------------------------------------ start
  const embedded = JSON.parse($('data').textContent || 'null');
  // both lists first (they race on a slow connection), then the demo: the first bundled avatar doing its own walk
  Promise.all([loadBundledAvatars(), loadBundledSeqs()]).then(async () => {
    $('avatar-meta').textContent = $('avatar-select').value ? 'Loads with the first animation.' : 'A stick figure of the Second Life skeleton stands in for the avatar.';
    if (embedded) { splashEnd(); S.direction = 'embedded'; show(embedded); $('cap-aw').textContent = embedded.avatar ? 'Active Worlds result on the avatar' : 'Active Worlds result on a stick figure'; return; }
    try {
      splashStep('list');
      const reg = await loadRegistry(LIB_SOURCES[0]), found = {};   // Tourist Male walking (Helmut if he is missing)
      for (const sec of reg.sections) for (const a of sec.avatars) found[a.geometry.toLowerCase()] = a;
      const first = found['sile_maletourist.x'] || found['helmut.rwx'];
      if (first) {
        await python();   // Python and limbo's code first, so each step shows on its own
        splashStep('avatar', 'Loading ' + first.name);
        await chooseAvatar(LIB_SOURCES[0], first);
        const walk = (first.imp.find(([k]) => k.toLowerCase() === 'walk') || [])[1];
        if (walk) { splashStep('seq', 'Loading ' + first.name + "'s walk"); S.splashFit = true; await chooseSeq(LIB_SOURCES[0], walk, first.name + ': walk'); }
      }
    } catch (e) { status('The object library could not be reached; the stick figure stands in. ' + (e.message || e), true); splashFail('The object library could not be reached (' + (e.message || e) + ').'); }
    if (!S.source) await showIdle();
    if (!$('splash-go').hidden) return;   // a failure: the splash waits for Continue
    splashEnd();
  });
})();
