/* limbo: the Fit section: height, bounce, lift, and Fit as a walk. */
(function () {
  'use strict';
  const { $, num, sg, status, edited } = limbo.Core;
  const { V } = limbo.Viewer;
  const { Floor } = limbo;   // the other parts this one uses

  function setBobEnabled(on) { $('bob').disabled = !on; $('usehint').disabled = !on; $('bob').title = on ? '' : 'no effect here: no up-and-down motion, or planting covers the whole clip'; }
  const heightEl = $('height');
  function baseHeight() { return (V.D && (V.D.targetHeight || V.D.sourceHeight)) || 1.76; }
  heightEl.addEventListener('input', () => { V.P.heightScale = Math.abs(parseFloat(heightEl.value) - baseHeight()) <= parseFloat(heightEl.step || "0.05") / 2 + 1e-9 ? 1 : parseFloat(heightEl.value) / baseHeight(); $('heightv').textContent = parseFloat(heightEl.value).toFixed(2) + ' m, translation x' + ((V.D ? V.D.scale : 1) * V.P.heightScale).toFixed(2); edited('height'); });
  $('bob').addEventListener('input', e => { V.P.bob = parseFloat(e.target.value); $('bobv').textContent = 'x' + V.P.bob.toFixed(2); edited('fit'); });
  $('usehint').addEventListener('click', () => { if (Floor.hintValue === null) return; $('bob').value = Floor.hintValue.toFixed(2); $('bob').dispatchEvent(new Event('input')); });
  $('lift').addEventListener('input', e => { V.P.lift = parseFloat(e.target.value); $('liftv').textContent = sg(V.P.lift) + ' m'; edited('fit'); });

  // the height slider spans half to one and a half times the avatar's own height, so a cat or a giant starts at x1.00
  function fitHeightSlider(reset) {
    const bh = baseHeight(), step = bh < 0.5 ? 0.01 : 0.05;
    heightEl.min = (Math.floor(bh * 0.5 / step) * step).toFixed(2); heightEl.max = (Math.ceil(bh * 1.5 / step) * step).toFixed(2); heightEl.step = String(step);
    if (reset) heightEl.value = bh.toFixed(2);
    heightEl.dispatchEvent(new Event('input'));
  }
  const height = () => parseFloat(heightEl.value);   // metres, as set
  // Fit as a walk: the usual steps in one go, each left as an ordinary setting to adjust afterwards
  $('fitwalk').addEventListener('click', () => {
    const done = [];
    if (Floor.hintValue !== null && !$('usehint').disabled) { $('usehint').click(); done.push('bounce x' + Floor.hintValue.toFixed(2) + ' (the guess)'); }
    if (!$('snap-on').checked) { $('snap-on').checked = true; $('snap-on').dispatchEvent(new Event('change')); }
    done.push('footfalls snapped onto the floor');
    if (!$('level-toes').checked) { $('level-toes').checked = true; $('level-toes').dispatchEvent(new Event('change')); }
    done.push('toes kept out of the floor' + (num('toes-sink', 0) ? ' (sinking up to ' + num('toes-sink', 0) + ' cm)' : ''));
    status('Fit as a walk: ' + done.join(', ') + '. Each can be changed in the sliders and in Set floor.');
  });

  Object.assign(limbo.Fitting, { baseHeight, setBobEnabled, fitHeightSlider, height });
})();
