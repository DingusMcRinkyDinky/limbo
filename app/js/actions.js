/* limbo: Actions: one-click fits. */
(function () {
  'use strict';
  const { $, num } = limbo.Core;
  const { Floor } = limbo;   // the other parts this one uses

  // Fit as a walk: the usual steps in one go, each left as an ordinary setting to adjust afterwards
  $('fitwalk').addEventListener('click', () => {
    const done = [];
    if (Floor.hintValue !== null && !$('usehint').disabled) { $('usehint').click(); done.push('bounce x' + Floor.hintValue.toFixed(2) + ' (the guess)'); }
    if (!$('snap-on').checked) { $('snap-on').checked = true; $('snap-on').dispatchEvent(new Event('change')); }
    done.push('footfalls snapped onto the floor');
    if (!$('level-toes').checked) { $('level-toes').checked = true; $('level-toes').dispatchEvent(new Event('change')); }
    done.push('toes kept out of the floor' + (num('toes-sink', 0) ? ' (sinking up to ' + num('toes-sink', 0) + ' cm)' : ''));
    $('fitwalk-note').textContent = 'Last action: Fit as a walk (' + done.join(', ') + '). Each can be changed in the sliders and in Set floor.';
  });

})();
