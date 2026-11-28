/* limbo: what is loaded (S) and the part that plays (R). */
(function () {
  'use strict';

  const S = { source: null, avatarId: '', avatars: {}, D: null, direction: null };
  const R = { a: 0, b: null, keys: [] };            // seconds; b null = to the end
  const rangeEnd = () => (R.b == null ? limbo.Viewer.V.duration : R.b);   // the viewer loads after this part
  const MIN_SPAN = 1 / 30;

  Object.assign(limbo.State, { S, R, rangeEnd, MIN_SPAN });
})();
