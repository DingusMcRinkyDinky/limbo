/* limbo: the view's gizmos: the direction gizmo in the corner, and Motion's axis rings round a joint. They draw and
   say what is under the pointer; the viewer owns the scene, the camera and what a joint's axes are. */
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

  // Motion's axis rings round a joint: a ring per axis it can turn about (red left, green up, blue forward), a white
  // ring facing you (the direction you look along) and its bone (a twist), in light blue. view gives what the rings
  // need from the viewer: camera, canvas, pxWorld(p) (metres per pixel there), nodeOf(joint), axisWorld(joint, name)
  // (a named axis's direction in the world now) and boneOf(joint) ([child node, direction] or null).
  const RING_PX = 55;
  function axisRings(scene, view) {
    const g = new THREE.Group(); g.visible = false; scene.add(g);
    const thin = new THREE.TorusGeometry(1, 0.02, 6, 72), thick = new THREE.TorusGeometry(1, 0.05, 8, 72);
    const ring = (col) => { const m = new THREE.Mesh(thin, new THREE.MeshBasicMaterial({ color: col, depthTest: false, transparent: true, opacity: 0.5 })); m.renderOrder = 12; g.add(m); return m; };
    const rings = { left: ring(0xef6b6b), up: ring(0x6fcf73), fwd: ring(0x6aa8ff), view: ring(0xe8ecf1) };
    const bone = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 10), new THREE.MeshBasicMaterial({ color: 0x7fd4ff, depthTest: false, transparent: true, opacity: 0.5 }));
    bone.renderOrder = 12; g.add(bone);   // light blue: not the skeleton's amber
    const st = { hover: null, R: 0, at: null, boneEnd: null, ap: null };
    const Z = new THREE.Vector3(0, 0, 1), Y = new THREE.Vector3(0, 1, 0);
    function place(ap) {   // ap: { joint, axis } (the one chosen, drawn bold) or null (no rings)
      const node = ap && view.nodeOf(ap.joint); st.ap = ap;
      g.visible = !!node; st.at = null; if (!node) return;
      const wp = node.getWorldPosition(new THREE.Vector3()), R = RING_PX * view.pxWorld(wp); st.R = R; st.at = wp;
      g.position.copy(wp);
      const look = (k) => (k === ap.axis ? 1 : (k === st.hover ? 0.95 : 0.45)), geo = (k) => (k === ap.axis || k === st.hover ? thick : thin);
      for (const k of ['left', 'up', 'fwd']) {
        const m = rings[k]; m.quaternion.setFromUnitVectors(Z, view.axisWorld(ap.joint, k)); m.scale.setScalar(R);
        m.material.opacity = look(k); m.geometry = geo(k);
      }
      const vr = rings.view; vr.quaternion.copy(view.camera.quaternion); vr.scale.setScalar(R * 1.25); vr.material.opacity = look('view'); vr.geometry = geo('view');
      const b = view.boneOf(ap.joint); bone.visible = !!b; st.boneEnd = null;
      if (b) {
        const end = b[0].getWorldPosition(new THREE.Vector3()), dir = end.clone().sub(wp), len = Math.min(dir.length(), R * 1.6); dir.normalize();
        st.boneEnd = wp.clone().addScaledVector(dir, len);
        bone.position.copy(wp).addScaledVector(dir, len / 2); bone.quaternion.setFromUnitVectors(Y, dir);
        const w = (ap.axis === 'bone' || st.hover === 'bone' ? 3 : 1.6) * view.pxWorld(wp); bone.scale.set(w, len, w); bone.material.opacity = look('bone');
      }
    }
    function pick(clientX, clientY) {   // the ring or bone under the pointer: 'left' / 'up' / 'fwd' / 'view' / 'bone', or null
      const ap = st.ap; if (!g.visible || !st.at || !ap) return null;
      const rect = view.canvas.getBoundingClientRect();
      const scr = (p) => { const v = p.clone().project(view.camera); return [rect.left + (v.x + 1) / 2 * rect.width, rect.top + (1 - v.y) / 2 * rect.height]; };
      const seg = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((clientX - a[0]) * dx + (clientY - a[1]) * dy) / L)); return Math.hypot(clientX - a[0] - t * dx, clientY - a[1] - t * dy); };
      let best = null, bd = 7;
      for (const k of ['left', 'up', 'fwd']) {
        const ax = view.axisWorld(ap.joint, k), u = new THREE.Vector3().crossVectors(ax, Math.abs(ax.y) < 0.9 ? Y : new THREE.Vector3(1, 0, 0)).normalize(), w = new THREE.Vector3().crossVectors(ax, u);
        let prev = null;
        for (let i = 0; i <= 48; i++) { const a = i / 48 * Math.PI * 2, p = scr(st.at.clone().addScaledVector(u, Math.cos(a) * st.R).addScaledVector(w, Math.sin(a) * st.R)); if (prev) { const d = seg(prev, p); if (d < bd) { bd = d; best = k; } } prev = p; }
      }
      const c = scr(st.at), dv = Math.abs(Math.hypot(clientX - c[0], clientY - c[1]) - RING_PX * 1.25); if (dv < bd) { bd = dv; best = 'view'; }
      if (st.boneEnd) { const d = seg(c, scr(st.boneEnd)); if (d < bd && Math.hypot(clientX - c[0], clientY - c[1]) > 12) { bd = d; best = 'bone'; } }
      return best;
    }
    return { place, pick, hover: (k) => { st.hover = k; } };
  }
  const AXIS_TIP = { left: 'around left (red)', up: 'around up (green)', fwd: 'around forward (blue)', view: 'around the direction you look along (white)', bone: 'around its bone: a twist' };

  Object.assign(limbo.Gizmos, { corner, axisRings, AXIS_TIP });
})();
