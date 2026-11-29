/* limbo: the app's rotation words. A rotation is three numbers, [tilt, roll, yaw] in degrees, applied one after
   another in the joint's own frame: yaw (about up) first, then tilt (about left, + tips forward), then roll (about
   forward). The timeline's curves read rotations back the same way, so what Motion adds is what they show. */
(function () {
  'use strict';
  const D = Math.PI / 180;
  const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);

  // [tilt, roll, yaw] -> quaternion, and back (the readout: tilt within ±90)
  const toQ = (r) => new THREE.Quaternion().setFromEuler(new THREE.Euler(-r[0] * D, r[2] * D, r[1] * D, 'YXZ'));
  const ofQ = (q) => { const e = new THREE.Euler().setFromQuaternion(q, 'YXZ'); return [-e.x / D, e.z / D, e.y / D]; };

  // the axis each number turns about, in the joint's own frame, for amounts r: yaw about up, tilt about left as yaw
  // left it, roll about forward as yaw and tilt left it (gimbal rings); each so that + on the number turns + about it
  function axes(r) {
    const qy = new THREE.Quaternion().setFromAxisAngle(Y, r[2] * D), qx = new THREE.Quaternion().setFromAxisAngle(X, -r[0] * D);
    return { yaw: Y.clone(), tilt: X.clone().negate().applyQuaternion(qy), roll: Z.clone().applyQuaternion(qx).applyQuaternion(qy) };
  }

  // q as numbers near ref ([tilt, roll, yaw]): of the two readings of a rotation (tilt t or -180-t, with yaw and roll
  // turned half way), the one closer to prev, each number moved by whole turns to lie nearest ref. With ref = prev
  // turns are counted as a drag goes round; with ref = where the drag started, it never adds a turn.
  function near(q, prev, ref) {
    const a = ofQ(q), b = [-180 - a[0], a[1] + 180, a[2] + 180];
    const fit = (v, to) => v.map((x, i) => x + 360 * Math.round((to[i] - x) / 360));
    const dist = (v) => v.reduce((s, x, i) => s + Math.abs(x - prev[i]), 0);
    const pa = fit(a, prev), pb = fit(b, prev), pick = dist(pa) <= dist(pb) ? a : b;
    return fit(pick, ref);
  }

  // a rotation's numbers mirrored left for right: tilt stays, roll and yaw change sign; an offset's left changes sign
  const mirror = (kind, v) => (kind === 'rot' ? [v[0], -v[1], -v[2]] : [-v[0], v[1], v[2]]);
  // a joint's mirror: lfknee <-> rtknee (null for the joints in the middle)
  const mirrorJoint = (c) => (c.startsWith('lf') ? 'rt' + c.slice(2) : (c.startsWith('rt') ? 'lf' + c.slice(2) : null));

  Object.assign(limbo.Turns, { toQ, ofQ, axes, near, mirror, mirrorJoint });
})();
