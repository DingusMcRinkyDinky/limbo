/* limbo: the skeleton drawn over (or beside) the avatar: a dot per joint with small axis arrows, the bones between
   them, rings round Adjust a limb's joint (and its mirror); and which dot is under the pointer. */
(function () {
  'use strict';

  // make(scene, view): view gives camera, canvas, pxWorld(p) (metres per pixel there), P (the viewer's settings),
  // moves(joint) and hovered() (the joint to light up, or null). build() after each load, with the avatar's joint nodes; draw() and size() every frame.
  const DOT_PX = 8;   // full size at the normal viewing distance (about 16 px across); zooming in they stop growing at that
  const dotGeom = new THREE.SphereGeometry(1, 12, 9);
  const dotMat = new THREE.MeshBasicMaterial({ color: 0xf2b134, depthTest: false, transparent: true, opacity: .95 });
  function make(scene, view) {
    const { P } = view;
    let marks = [], parentOf = {}, root = null, lines = null, rings = null, mirrorRings = null, nodes = {};
    function clear() {
      if (lines) { scene.remove(lines); lines.geometry.dispose(); lines = null; }
      if (root) { scene.remove(root); root = null; }
      marks = []; parentOf = {}; nodes = {};
    }
    function build(awNodes, awRoot, height) {   // the dots, the rings and the bone lines for the avatar's joints
      clear(); nodes = awNodes;
      const rWorld = Math.max(0.008, height * 0.0145);
      root = new THREE.Group(); root.userData.noMeasure = true; scene.add(root);
      for (const [classic, g] of Object.entries(awNodes)) {
        const jg = new THREE.Group(); root.add(jg);
        const m = new THREE.Mesh(dotGeom, dotMat.clone()); m.scale.setScalar(rWorld); m.renderOrder = 10;
        m.userData = { isJoint: true, classic, noMeasure: true, rMax: rWorld, parentScale: 1, node: g, group: jg }; jg.add(m); marks.push(m);
        const ax = new THREE.AxesHelper(1); ax.material.depthTest = false; ax.material.transparent = true; ax.material.opacity = 0.85; ax.renderOrder = 10; ax.userData.jointAxes = true; jg.add(ax); m.userData.axes = ax;
        let p = g.parent; while (p && p !== awRoot && !Object.values(awNodes).includes(p)) p = p.parent;
        parentOf[classic] = (p && p !== awRoot) ? Object.keys(awNodes).find(k => awNodes[k] === p) : null;
      }
      rings = new THREE.Group();
      for (const [col, rot] of [[0xef6b6b, [0, Math.PI / 2, 0]], [0x6fcf73, [Math.PI / 2, 0, 0]], [0x6aa8ff, [0, 0, 0]]]) {
        const pts = []; for (let i = 0; i <= 48; i++) { const a = i / 48 * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a), Math.sin(a), 0)); }
        const ring = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: col, depthTest: false, transparent: true, opacity: .9 }));
        ring.rotation.set(...rot); ring.renderOrder = 11; rings.add(ring);   // red: about x (tilt), green: about y (yaw), blue: about z (roll)
      }
      rings.visible = false; root.add(rings);
      mirrorRings = rings.clone(); mirrorRings.children.forEach(r => { r.material = r.material.clone(); r.material.opacity = 0.4; }); root.add(mirrorRings);
      lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xf2b134, depthTest: false, transparent: true, opacity: .9 }));
      lines.renderOrder = 9; lines.userData.noMeasure = true; lines.frustumCulled = false; scene.add(lines);
    }
    function draw(off, awRoot) {   // off: where the skeleton sits relative to the avatar (beside, behind, on it)
      const show = P.showJoints || P.jointsOnly; if (!lines || !root) return;
      const fo = P.focusOf && P.focusOf(), focus = fo ? fo.joint : P.selected;   // the joint the selected tool is on, white (Adjust a limb's, with its rings, unless another tool says)
      lines.visible = show; root.visible = show;
      const hv = view.hovered && view.hovered();   // a pick button waiting: the joint under the pointer, lit
      for (const m of marks) { const c = m.userData.classic, still = !view.moves(c);
        m.material.color.setHex(c === hv ? 0x5ef0c0 : (c === focus ? 0xffffff : (still ? 0x6b7385 : (P.limbAdj[c] ? 0x7fd4ff : 0xf2b134)))); m.material.opacity = still && c !== focus && c !== hv ? 0.6 : 0.95; }
      if (!show) return;
      awRoot.updateMatrixWorld(true);
      const wp = new THREE.Vector3(), wq = new THREE.Quaternion();
      for (const m of marks) { const n = m.userData.node, jg = m.userData.group; n.getWorldPosition(wp); n.getWorldQuaternion(wq); jg.position.copy(wp).add(off); jg.quaternion.copy(wq); }
      const sel = !fo && marks.find(m => m.userData.classic === P.selected);
      rings.visible = !!sel; if (sel) { rings.position.copy(sel.userData.group.position); rings.quaternion.copy(sel.userData.group.quaternion); }
      const mc = !fo && P.selected && P.mirrorShown ?   // its mirror's rings: like its own, only while Adjust a limb is the tool
        limbo.Turns.mirrorJoint(P.selected) : null;
      const ms = mc && marks.find(m => m.userData.classic === mc);
      mirrorRings.visible = !!ms; if (ms) { mirrorRings.position.copy(ms.userData.group.position); mirrorRings.quaternion.copy(ms.userData.group.quaternion); mirrorRings.scale.copy(rings.scale); }
      const pts = [], a = new THREE.Vector3(), b = new THREE.Vector3();
      for (const [c, pc] of Object.entries(parentOf)) { if (!pc) continue; nodes[c].getWorldPosition(a).add(off); nodes[pc].getWorldPosition(b).add(off); pts.push(a.x, a.y, a.z, b.x, b.y, b.z); }
      lines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    }
    function size() {   // the dots keep about the same size on the screen, up to their size in the world
      const v = new THREE.Vector3();
      const hv = view.hovered && view.hovered();
      for (const m of marks) { m.getWorldPosition(v); const r = Math.min(m.userData.rMax, DOT_PX * view.pxWorld(v)); m.userData.r = r; m.scale.setScalar(m.userData.classic === hv ? r * 1.5 : r); m.userData.axes.scale.setScalar(r * 3.2); m.userData.axes.visible = P.showAxes !== false;
        if (m.userData.classic === P.selected) rings.scale.setScalar(r * 4.5); }
    }
    function screen(c) {   // where a joint's dot is on the screen (page pixels), or null
      const m = marks.find(x => x.userData.classic === c); if (!m) return null;
      const rect = view.canvas.getBoundingClientRect(), v = m.getWorldPosition(new THREE.Vector3()).project(view.camera);
      return [rect.left + (v.x + 1) / 2 * rect.width, rect.top + (1 - v.y) / 2 * rect.height];
    }
    function pick(clientX, clientY) {   // the joint dot under the pointer: anywhere on the dot plus a small margin; nearest centre wins
      if (!(P.showJoints || P.jointsOnly) || !marks.length) return null;
      const rect = view.canvas.getBoundingClientRect(), v = new THREE.Vector3(); let best = null, bd = Infinity;
      for (const m of marks) {
        m.getWorldPosition(v); const rpx = (m.userData.r || m.userData.rMax) / view.pxWorld(v); v.project(view.camera); if (v.z > 1) continue;
        const x = rect.left + (v.x + 1) / 2 * rect.width, y = rect.top + (1 - v.y) / 2 * rect.height, d = Math.hypot(x - clientX, y - clientY);
        if (d <= Math.max(rpx + 4, 8) && d < bd) { bd = d; best = m.userData.classic; }
      }
      return best;
    }
    return { build, clear, draw, size, screen, pick, get parentOf() { return parentOf; } };
  }

  Object.assign(limbo.Skeleton, { make });
})();
