/* limbo: the view's gizmos: the direction gizmo in the corner, and Motion's handles round a joint. They draw, say
   what is under the pointer and what a drag changes; the viewer owns the scene, the camera and what a joint's axes are. */
(function () {
  'use strict';

  // the direction gizmo in the top-right corner, as in CAD programs: red left (+x), green up (+y), blue forward (+z);
  // drawn into its own square after the scene; a click on a label looks along that axis
  function corner() {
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
    let rect = null;   // where it was drawn: { x, top, S } in canvas pixels
    function draw(renderer, camera, target, turned) {
      const W = renderer.domElement.clientWidth, H = renderer.domElement.clientHeight, S = 300;   // in the top-right corner
      const x = Math.round(W - S / 2 - 14 - S / 2), y = H - S;   // (the square may overhang the edge; the arrows stay inside)
      rect = { x, top: H - y - S, S };
      axes.rotation.y = turned ? Math.PI : 0;
      cam.position.copy(camera.position).sub(target).normalize().multiplyScalar(4); cam.up.copy(camera.up); cam.lookAt(0, 0, 0);
      renderer.autoClear = false; renderer.setScissorTest(true); renderer.setScissor(x, y, S, S); renderer.setViewport(x, y, S, S);
      renderer.clearDepth(); renderer.render(sc, cam);
      renderer.setScissorTest(false); renderer.setViewport(0, 0, W, H); renderer.autoClear = true;
    }
    function pick(clientX, clientY, canvas, turned) {   // 'left' / 'up' / 'fwd' label under the pointer, 'inside' (its centre), or null
      const g = rect; if (!g) return null; const r = canvas.getBoundingClientRect();
      const lx = clientX - r.left - g.x, ly = clientY - r.top - g.top; if (lx < 0 || ly < 0 || lx > g.S || ly > g.S) return null;
      let best = null, bd = 40;
      for (const e of ends) { const v = e.pos.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), turned ? Math.PI : 0).project(cam), px = (v.x + 1) / 2 * g.S, py = (1 - v.y) / 2 * g.S, d = Math.hypot(px - lx, py - ly); if (d < bd) { bd = d; best = e.txt; } }
      return best || (Math.hypot(lx - g.S / 2, ly - g.S / 2) < 24 ? 'inside' : null);   // elsewhere in its square: the view's own click
    }
    return { draw, pick };
  }

  // Motion's handles round a joint. For a rotation: a ring per number it turns by (green yaw about up, red tilt about
  // left, blue roll about forward, each as the ones before it left it: gimbal rings) and an arrow to where the joint's
  // bone points at the full amount. For an offset: an arrow along left, up and forward each, and one to where the joint
  // moves to (its tip is the handle). view: camera, canvas, pxWorld(p) (metres per pixel there). place(spec, frame)
  // every frame (frame from the viewer: origin, own and parentQ (quaternions to the world), bone (own frame), cmWorld);
  // pick(x, y) names the handle under the pointer; delta(k, from, to, mods) turns a pointer move into what it changes.
  const RING_PX = 55, AIM_SPEED = 0.008;   // radians per pixel when spinning the arrow (a little quicker than the view)
  const COL = { tilt: 0xef6b6b, yaw: 0x6fcf73, roll: 0x6aa8ff, left: 0xef6b6b, up: 0x6fcf73, fwd: 0x6aa8ff, aim: 0xf7e08a, tip: 0xf7e08a };
  function motionHandles(scene, view) {
    const { Turns } = limbo;
    const g = new THREE.Group(); g.visible = false; scene.add(g);
    const mat = (k) => new THREE.MeshBasicMaterial({ color: COL[k], depthTest: false, transparent: true, opacity: 0.55 });
    const thin = new THREE.TorusGeometry(1, 0.02, 6, 72), thick = new THREE.TorusGeometry(1, 0.05, 8, 72);
    const rod = new THREE.CylinderGeometry(1, 1, 1, 10), cone = new THREE.ConeGeometry(1, 1, 14), ball = new THREE.SphereGeometry(1, 14, 10);
    const add = (m) => { m.renderOrder = 12; g.add(m); return m; };
    const rings = {}; for (const k of ['yaw', 'tilt', 'roll']) rings[k] = add(new THREE.Mesh(thin, mat(k)));
    const arrow = (k) => { const a = new THREE.Group(); a.add(new THREE.Mesh(rod, mat(k)), new THREE.Mesh(cone, mat(k))); a.children.forEach(c => { c.renderOrder = 12; }); g.add(a); return a; };
    const arrows = {}; for (const k of ['aim', 'left', 'up', 'fwd', 'tip']) arrows[k] = arrow(k);
    const tipBall = add(new THREE.Mesh(ball, mat('tip')));
    const Z = new THREE.Vector3(0, 0, 1), Y = new THREE.Vector3(0, 1, 0);
    const st = { hover: null, spec: null, at: null, R: 0, ax: {}, tip: null, cmWorld: 1, own: null, bone: null };
    const look = (k) => (k === st.hover ? 0.95 : 0.55);
    function setArrow(a, from, dir, len, w, k) {   // a rod and a cone from `from` along unit `dir`, len long, w thick
      const head = Math.min(len * 0.35, w * 5), [r, c] = a.children; a.visible = len > 1e-9;
      r.position.copy(from).addScaledVector(dir, (len - head) / 2); r.quaternion.setFromUnitVectors(Y, dir); r.scale.set(w, Math.max(1e-6, len - head), w);
      c.position.copy(from).addScaledVector(dir, len - head / 2); c.quaternion.setFromUnitVectors(Y, dir); c.scale.set(w * 2.4, head, w * 2.4);
      for (const m of a.children) m.material.opacity = look(k);
    }
    function place(spec, fr) {
      st.spec = spec; g.visible = !!(spec && fr); if (!g.visible) { st.at = null; return; }
      const o = fr.origin, R = RING_PX * view.pxWorld(o), w = 1.6 * view.pxWorld(o); st.at = o.clone(); st.R = R; st.cmWorld = fr.cmWorld; st.own = fr.own.clone(); st.bone = fr.bone.clone();
      const rot = spec.kind === 'rot';
      for (const k of ['yaw', 'tilt', 'roll']) rings[k].visible = rot;
      for (const k of ['aim']) arrows[k].visible = rot;
      for (const k of ['left', 'up', 'fwd', 'tip']) arrows[k].visible = !rot;
      tipBall.visible = !rot; st.ax = {};
      if (rot) {
        const ax = Turns.axes(spec.amt);
        for (const k of ['yaw', 'tilt', 'roll']) {
          const a = ax[k].applyQuaternion(fr.own).normalize(); st.ax[k] = a;
          const m = rings[k]; m.position.copy(o); m.quaternion.setFromUnitVectors(Z, a); m.scale.setScalar(R);
          m.geometry = k === st.hover ? thick : thin; m.material.opacity = look(k);
        }
        const dir = fr.bone.clone().applyQuaternion(Turns.toQ(spec.amt)).applyQuaternion(fr.own).normalize();
        st.tip = o.clone().addScaledVector(dir, R * 1.6); st.ax.aim = dir;
        setArrow(arrows.aim, o, dir, R * 1.6, (st.hover === 'aim' ? 1.8 : 1) * w, 'aim');
      } else {
        const E = { left: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0), fwd: new THREE.Vector3(0, 0, 1) };
        for (const k of ['left', 'up', 'fwd']) { const a = E[k].applyQuaternion(fr.parentQ).normalize(); st.ax[k] = a; setArrow(arrows[k], o, a, R, (st.hover === k ? 1.8 : 1) * w, k); }
        const off = new THREE.Vector3(0, 0, 0).addScaledVector(st.ax.left, spec.amt[0]).addScaledVector(st.ax.up, spec.amt[1]).addScaledVector(st.ax.fwd, spec.amt[2]).multiplyScalar(fr.cmWorld);
        const len = off.length(); st.tip = o.clone().add(off);
        if (len > 1e-9) setArrow(arrows.tip, o, off.clone().normalize(), len, w * 0.8, 'tip'); else arrows.tip.visible = false;
        tipBall.position.copy(st.tip); tipBall.scale.setScalar(w * (st.hover === 'tip' ? 4 : 3)); tipBall.material.opacity = look('tip');
      }
    }
    const scr = (p) => { const rect = view.canvas.getBoundingClientRect(), v = p.clone().project(view.camera); return [rect.left + (v.x + 1) / 2 * rect.width, rect.top + (1 - v.y) / 2 * rect.height]; };
    const segDist = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L)); return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy); };
    function pick(x, y) {   // 'yaw' / 'tilt' / 'roll' / 'aim' (a rotation's) or 'left' / 'up' / 'fwd' / 'tip' (an offset's), or null
      if (!g.visible || !st.at) return null;
      const c = scr(st.at), fromC = Math.hypot(x - c[0], y - c[1]); let best = null, bd = 7;
      if (st.spec.kind === 'rot') {
        for (const k of ['yaw', 'tilt', 'roll']) {
          const ax = st.ax[k], u = new THREE.Vector3().crossVectors(ax, Math.abs(ax.y) < 0.9 ? Y : new THREE.Vector3(1, 0, 0)).normalize(), w = new THREE.Vector3().crossVectors(ax, u);
          let prev = null;
          for (let i = 0; i <= 48; i++) { const a = i / 48 * Math.PI * 2, q = scr(st.at.clone().addScaledVector(u, Math.cos(a) * st.R).addScaledVector(w, Math.sin(a) * st.R)); if (prev) { const d = segDist(x, y, prev, q); if (d < bd) { bd = d; best = k; } } prev = q; }
        }
        const d = segDist(x, y, c, scr(st.tip)); if (d < bd && fromC > 12) { bd = d; best = 'aim'; }
      } else {
        const t = scr(st.tip), dt = Math.hypot(x - t[0], y - t[1]); if (dt < 9) return 'tip';
        for (const k of ['left', 'up', 'fwd']) { const d = segDist(x, y, c, scr(st.at.clone().addScaledVector(st.ax[k], st.R))); if (d < bd && fromC > 10) { bd = d; best = k; } }
      }
      return best;
    }
    function delta(k, from, to, mods = {}) {   // what a pointer move from -> to changes
      if (!st.at) return null;
      const c = scr(st.at), dx = to[0] - from[0], dy = to[1] - from[1], cam = view.camera;
      const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion), camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
      if (k === 'yaw' || k === 'tilt' || k === 'roll') {   // round the ring: the angle swept about the joint on the screen
        let d = Math.atan2(to[1] - c[1], to[0] - c[0]) - Math.atan2(from[1] - c[1], from[0] - c[0]); d = Math.atan2(Math.sin(d), Math.cos(d));
        const facing = st.ax[k].dot(cam.position.clone().sub(st.at)) > 0;
        return { k, deg: (facing ? -d : d) * 180 / Math.PI };
      }
      if (k === 'aim') {   // in the joint's own frame: a twist about its bone (turned after the amount), or a swing (before it)
        if (mods.twist) return { k, post: new THREE.Quaternion().setFromAxisAngle(st.bone, dx * AIM_SPEED) };
        const w = new THREE.Quaternion().setFromAxisAngle(camUp, dx * AIM_SPEED).multiply(new THREE.Quaternion().setFromAxisAngle(camRight, dy * AIM_SPEED));
        return { k, pre: st.own.clone().invert().multiply(w).multiply(st.own) };
      }
      if (k === 'tip') {
        const wd = camRight.clone().multiplyScalar(dx).addScaledVector(camUp, -dy).multiplyScalar(view.pxWorld(st.tip) / st.cmWorld);
        return { k, cm: [wd.dot(st.ax.left), wd.dot(st.ax.up), wd.dot(st.ax.fwd)] };
      }
      const e = scr(st.at.clone().addScaledVector(st.ax[k], st.R)), sx = e[0] - c[0], sy = e[1] - c[1], sl = Math.hypot(sx, sy);
      if (sl < 3) return null;   // seen end on: it cannot be dragged along
      return { k, cm: (dx * sx + dy * sy) / sl * (st.R / sl) / st.cmWorld };
    }
    return { place, pick, delta, hover: (k) => { st.hover = k; } };
  }
  const HANDLE_TIP = {
    yaw: 'yaw (green): drag round the ring to turn about up', tilt: 'tilt (red): drag round the ring to tip forward or back',
    roll: 'roll (blue): drag round the ring to lean to the side', aim: 'where the limb points at the full amount: drag to aim it, Ctrl+drag to twist it along its bone',
    left: 'left (red): drag along it', up: 'up (green): drag along it', fwd: 'forward (blue): drag along it', tip: 'where the joint moves to at the full amount: drag it',
  };

  Object.assign(limbo.Gizmos, { corner, motionHandles, HANDLE_TIP });
})();
