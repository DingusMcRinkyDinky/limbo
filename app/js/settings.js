/* limbo: settings: display options, saved settings. */
(function () {
  'use strict';
  const { $, SETTINGS_KEY, store } = limbo.Core;
  const { S } = limbo.State;
  const { V } = limbo.Viewer;
  const { Floor } = limbo;   // the other parts this one uses

  for (const id of ['overlay', 'bones', 'texture']) $(id).addEventListener('change', () => V.layout());
  $('skelplace').addEventListener('change', () => { V.P.skelDistManual = null; V.layout(); });
  $('skeldist').addEventListener('input', e => { V.P.skelDistManual = parseFloat(e.target.value); V.layout(); });
  $('skeldist').addEventListener('dblclick', () => { V.P.skelDistManual = null; V.layout(); });
  $('turn').addEventListener('change', e => { V.P.turn = e.target.checked; $('turn-btn').setAttribute('aria-pressed', String(e.target.checked)); V.layout(); });
  $('turn-btn').addEventListener('click', () => { $('turn').checked = !$('turn').checked; $('turn').dispatchEvent(new Event('change')); });
  $('lock').addEventListener('change', e => { V.P.lock = e.target.checked; syncLockNote(); Floor.resetWorst(); Floor.scheduleVerdict(); });
  function syncLockNote() {
    const mode = $('lock-mode').value, tr = S.travel;
    $('lock-note').textContent = mode === 'auto' ? ($('lock').checked ? `(locked now: the clip travels ${tr ? tr.net.toFixed(2) + ' m' : ''} one way)` : '(not locked now: the clip stays on the spot)') : '';
  }
  $('lock-mode').addEventListener('change', () => {
    const mode = $('lock-mode').value; $('lock').checked = mode === 'on' ? true : mode === 'off' ? false : !!S.travel;
    $('lock').dispatchEvent(new Event('change')); saveSettings();
  });
  $('show-axes').addEventListener('change', () => { V.P.showAxes = $('show-axes').checked; V.drawJoints(); saveSettings(); });
  function saveSettings() {
    store.set(SETTINGS_KEY, { bones: $('bones').checked, skelplace: $('skelplace').value, skeldist: V.P.skelDistManual, axes: $('show-axes').checked, overlay: $('overlay').checked, lock: $('lock-mode').value, rememberPos: $('remember-pos').checked });
  }
  for (const id of ['bones', 'skelplace', 'overlay', 'remember-pos']) $(id).addEventListener('change', saveSettings);
  $('skeldist').addEventListener('change', saveSettings);
  (function loadSettings() {
    const st = store.get(SETTINGS_KEY); if (!st) return;
    if (typeof st.bones === 'boolean') $('bones').checked = st.bones;
    if (st.skelplace) $('skelplace').value = st.skelplace;
    if (st.skeldist != null) V.P.skelDistManual = st.skeldist;
    if (typeof st.axes === 'boolean') { $('show-axes').checked = st.axes; V.P.showAxes = st.axes; }
    if (typeof st.overlay === 'boolean') $('overlay').checked = st.overlay;
    if (st.lock) $('lock-mode').value = st.lock;
    if (typeof st.rememberPos === 'boolean') $('remember-pos').checked = st.rememberPos;
  })();

  Object.assign(limbo.Settings, { syncLockNote });
})();
