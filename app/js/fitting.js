/* limbo: the Fit section: height, bounce, lift. */
(function () {
  'use strict';
  const { $, sg } = limbo.Core;
  const { V } = limbo.Viewer;
  const { Floor } = limbo;   // the other parts this one uses

  function setBobEnabled(on) { $('bob').disabled = !on; $('usehint').disabled = !on; $('bob').title = on ? '' : 'no effect here: no up-and-down motion, or planting covers the whole clip'; }
  const heightEl = $('height');
  function baseHeight() { return (V.D && (V.D.targetHeight || V.D.sourceHeight)) || 1.76; }
  heightEl.addEventListener('input', () => { V.P.heightScale = Math.abs(parseFloat(heightEl.value) - baseHeight()) <= parseFloat(heightEl.step || "0.05") / 2 + 1e-9 ? 1 : parseFloat(heightEl.value) / baseHeight(); $('heightv').textContent = parseFloat(heightEl.value).toFixed(2) + ' m, translation x' + ((V.D ? V.D.scale : 1) * V.P.heightScale).toFixed(2); Floor.resetWorst(); Floor.scheduleVerdict(); Floor.scheduleHint(); });
  $('bob').addEventListener('input', e => { V.P.bob = parseFloat(e.target.value); $('bobv').textContent = 'x' + V.P.bob.toFixed(2); Floor.resetWorst(); Floor.scheduleVerdict(); });
  $('usehint').addEventListener('click', () => { if (Floor.hintValue === null) return; $('bob').value = Floor.hintValue.toFixed(2); $('bob').dispatchEvent(new Event('input')); });
  $('lift').addEventListener('input', e => { V.P.lift = parseFloat(e.target.value); $('liftv').textContent = sg(V.P.lift) + ' m'; Floor.resetWorst(); Floor.scheduleVerdict(); });

  Object.assign(limbo.Fitting, { baseHeight, heightEl, setBobEnabled });
})();
