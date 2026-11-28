/* limbo: start: the first avatar and clip; the debug handle. */
(function () {
  'use strict';
  const { $, status, onEdit } = limbo.Core;
  const { S, R } = limbo.State;
  const { V } = limbo.Viewer;
  const { Playback, Splash, Py, Timeline, Limbs, Clip, Files, Library, Hist, Windows } = limbo;   // the other parts this one uses

  window.limboDebug = { edits: () => ({ ...edits }), V, state: S, hist: () => ({ undo: Hist.hist.undo.length, redo: Hist.hist.redo.length }), seek: (ts) => Timeline.seek(ts), range: R, setEdge: Timeline.setEdge, selectLimb: Limbs.selectLimb, applyPanel: Limbs.applyPanel };   // for troubleshooting from the console
  const edits = {}; onEdit((kind) => { edits[kind] = (edits[kind] || 0) + 1; });   // counted, for the tests
  Windows.restoreWindowPos(); Playback.start();
  const embedded = JSON.parse($('data').textContent || 'null');
  // both lists first (they race on a slow connection), then the demo: the first bundled avatar doing its own walk
  Promise.all([Files.loadBundledAvatars(), Files.loadBundledSeqs()]).then(async () => {
    $('avatar-meta').textContent = $('avatar-select').value ? 'Loads with the first animation.' : 'A stick figure of the Second Life skeleton stands in for the avatar.';
    if (embedded) { Splash.splashEnd(); S.direction = 'embedded'; Clip.show(embedded); $('cap-aw').textContent = embedded.avatar ? 'Active Worlds result on the avatar' : 'Active Worlds result on a stick figure'; return; }
    try {
      Splash.splashStep('list');
      const reg = await Library.loadRegistry(Library.LIB_SOURCES[0]), found = {};   // Tourist Male walking (Helmut if he is missing)
      for (const sec of reg.sections) for (const a of sec.avatars) found[a.geometry.toLowerCase()] = a;
      const first = found['sile_maletourist.x'] || found['helmut.rwx'];
      if (first) {
        await Py.python();   // Python and limbo's code first, so each step shows on its own
        Splash.splashStep('avatar', 'Loading ' + first.name);
        await Library.chooseAvatar(Library.LIB_SOURCES[0], first);
        const walk = (first.imp.find(([k]) => k.toLowerCase() === 'walk') || [])[1];
        if (walk) { Splash.splashStep('seq', 'Loading ' + first.name + "'s walk"); S.splashFit = true; await Library.chooseSeq(Library.LIB_SOURCES[0], walk, first.name + ': walk'); }
      }
    } catch (e) { status('The object library could not be reached; the stick figure stands in. ' + (e.message || e), true); Splash.splashFail('The object library could not be reached (' + (e.message || e) + ').'); }
    if (!S.source) await Files.showIdle();
    if (!$('splash-go').hidden) return;   // a failure: the splash waits for Continue
    Splash.splashEnd();
  });

})();
