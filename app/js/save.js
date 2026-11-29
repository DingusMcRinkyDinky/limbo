/* limbo: saving the result. */
(function () {
  'use strict';
  const { $, status } = limbo.Core;
  const { S, R, rangeEnd } = limbo.State;
  const { V } = limbo.Viewer;
  const { Py, Limbs, Floor, Fitting, Motions, Clip } = limbo;   // the other parts this one uses

  function download(bytes, name, mime) {
    const blob = new Blob([bytes], { type: mime }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  $('save').addEventListener('click', async () => {
    if (!V.D) return;
    const fmt = $('fmt').value, stem = (V.D.title || 'animation').replace(/[^A-Za-z0-9_.-]+/g, '_');
    const comment = 'limbo: height ' + Fitting.height().toFixed(2) + ' m, bounce x' + V.P.bob.toFixed(2) + ', lift ' + V.P.lift.toFixed(3) + ' m' + (Floor.isAuto() ? ', feet kept on the floor' : (V.P.floorOff ? ', floor offset ' + V.P.floorOff.toFixed(3) + ' m' : '')) + (V.P.lock ? ', locked in place' : '') + (V.P.motions.some(m => m.on) ? ', motions: ' + V.P.motions.filter(m => m.on).map(m => Motions.motionText(m, true).replace(/°/g, ' deg').replace(/ · /g, ', ')).join('; ') : '') + (Object.keys(V.P.limbAdj).length ? ', limbs: ' + Object.entries(V.P.limbAdj).map(([c, a]) => c + ' (' + Limbs.describe({ ...a, _c: c }).replace(/°/g, ' deg') + ')').join('; ') : '');
    try {
      const w = await Py.python(); status('Writing…');
      const cut = Clip.cropLimbs(V.adjustedLimbs(), R.a, rangeEnd());
      const limbs = Py.pyodide.toPy(cut.limbs), dms = cut.duration_ms;
      const note = (Math.round(R.a * 1000) > 0 || R.b != null ? `, cut to ${Math.round(R.a * 1000)}-${Math.round(rangeEnd() * 1000)} ms` : '') + (V.P.bridge ? `, loop bridged with ${V.P.bridge.ms} ms` : '');
      let bytes, name, notes = [];
      if (fmt === 'anim' || fmt === 'bvh') {
        const scale = (V.D.scale || 1) * V.P.heightScale;
        const r = Py.toJs(w.export_sl(limbs, dms, fmt, S.avatarId || null, scale, stem));
        bytes = r.data; notes = r.notes; name = stem + '.' + fmt;
      } else {
        bytes = Py.toJs(w.export_aw(limbs, dms, fmt, comment + note, stem)); name = stem + '.seq';
      }
      download(bytes, name, fmt === 'binary' || fmt === 'anim' ? 'application/octet-stream' : 'text/plain');
      status('Saved ' + name + (notes.length ? '; ' + notes.join('; ') : '') + '.');
    } catch (e) { status(Py.pyErr(e), true); }
  });

})();
