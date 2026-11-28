/* limbo: playing: the playhead, speed, and the frame loop. */
(function () {
  'use strict';
  const { $ } = limbo.Core;
  const { S, R, rangeEnd } = limbo.State;
  const { V } = limbo.Viewer;
  const { Timeline, Seam, Limbs, Floor } = limbo;   // the other parts this one uses

  let playing = true, speed = 1, t = 0, last = performance.now(), lastMomentKey = '';
  // where playback loops back: after a previewed bridge; with Loop seam's 'show original' before any bridge (an applied
  // bridge is the clip's last few ms when playing to the end)
  function shownBridge() { return V.P.hideBridge ? null : V.P.bridge; }
  function appliedTail() { return V.P.hideBridge && S.ops && S.ops.length && R.b == null ? S.ops[S.ops.length - 1].ms / 1000 : 0; }
  function playEnd() { const br = shownBridge(); return br ? rangeEnd() + br.ms / 1000 : Math.max(R.a + 0.01, rangeEnd() - appliedTail()); }
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = (now - last) / 1000; last = now;
    if (!V.D) return;
    const dur = V.duration;
    const a = R.a, b = playEnd();   // a previewed bridge plays after the end bracket
    if (Seam.seamPlay) t = Seam.seamPlayTime(dt);
    else if (playing) { t += dt * speed; if (t > b) t = a + ((t - b) % Math.max(1e-6, b - a)); }
    if (t < a) t = a; if (t > b) t = b;
    $('playhead').style.left = (Math.min(t, dur) / dur * 100) + '%'; $('curve-head').style.left = (Math.min(t, dur) / dur * 100) + '%'; $('lane-head').style.left = $('curve-head').style.left;
    $('time').textContent = String(Math.round(t * 1000)).padStart(5, ' ') + ' / ' + Math.round(dur * 1000) + ' ms';
    V.layout(); V.update(t);
    if (V.P.selected && !$('limb-panel').hidden) { const key = (playing ? 'p' : 's') + Math.round(t * 1000); if (key !== lastMomentKey) { lastMomentKey = key; Limbs.showMoment(); if (Limbs.panelTab === 'key') Timeline.drawTicks(); } }

    const c = V.clearance();
    Floor.noteClearance(c);
    V.render();
    Floor.updateHereHint();   // after drawing: it measures at the same moment and leaves the pose as it was
  }
  $('play').addEventListener('click', () => { Seam.stopSeamModes(); playing = !playing; $('play').textContent = playing ? 'Pause' : 'Play'; });

  $('speed').addEventListener('input', e => { speed = parseFloat(e.target.value); $('speedv').textContent = speed.toFixed(1) + 'x'; });

  const start = () => requestAnimationFrame(frame);   // Main starts the loop once every part has loaded
  function setTime(ts) { t = ts; }
  function play() { playing = true; $('play').textContent = 'Pause'; }
  function pause() { playing = false; $('play').textContent = 'Play'; }
  Object.assign(limbo.Playback, { playEnd, shownBridge, start, setTime, play, pause });
  Object.defineProperties(limbo.Playback, {   // read only: change them with setTime, play, pause
    playing: { get: () => playing, enumerable: true },
    t: { get: () => t, enumerable: true },
  });
})();
