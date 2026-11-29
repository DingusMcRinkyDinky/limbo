/* limbo: the confirmation window: "Remove this?" with a yes and a no, for any part that needs one. */
(function () {
  'use strict';
  const { $ } = limbo.Core;

  // Ask.confirm({ title, text, ok, cancel, danger }) shows a small window over everything and resolves true (ok) or
  // false (cancel, Escape, a click outside). The focus starts on cancel, stays inside, and goes back where it was.
  const back = $('ask'), yes = $('ask-yes'), no = $('ask-no');
  let done = null, before = null;
  function finish(answer) {
    if (!done) return;
    const d = done; done = null; back.hidden = true;
    if (before && before.isConnected) before.focus();
    d(answer);
  }
  function confirm({ title, text = '', ok = 'OK', cancel = 'Cancel', danger = false }) {
    if (done) finish(false);
    before = document.activeElement;
    $('ask-title').textContent = title; $('ask-text').textContent = text; $('ask-text').hidden = !text;
    yes.textContent = ok; no.textContent = cancel; yes.classList.toggle('danger', !!danger);
    back.hidden = false; no.focus();
    return new Promise(res => { done = res; });
  }
  yes.addEventListener('click', () => finish(true));
  no.addEventListener('click', () => finish(false));
  back.addEventListener('pointerdown', e => { if (e.target === back) finish(false); });
  // its keys wherever the focus is (a click on its text leaves the focus on the page): no shortcuts behind it (O,
  // Ctrl+Z) while it asks, and the focus kept on its buttons
  document.addEventListener('focusin', e => { if (done && !back.contains(e.target)) no.focus(); });
  window.addEventListener('keydown', e => {
    if (!done) return;
    e.stopImmediatePropagation();
    if (e.key !== 'Tab' && e.key !== 'Escape' && !back.contains(e.target)) { e.preventDefault(); return; }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === yes ? no : yes).focus(); }   // only the two buttons
  }, true);

  Object.assign(limbo.Ask, { confirm });
})();
