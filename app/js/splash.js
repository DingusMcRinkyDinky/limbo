/* limbo: the start-up splash: each loading step with its time. */
(function () {
  'use strict';
  const { $ } = limbo.Core;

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

  Object.assign(limbo.Splash, { splashEnd, splashFail, splashStep });
})();
