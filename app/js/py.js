/* limbo: the Python bridge: Pyodide and the limbo package. */
(function () {
  'use strict';
  const { PYODIDE_URL, versioned, status } = limbo.Core;
  const { Splash } = limbo;   // the other parts this one uses

  let pyodide = null, web = null, pyLoading = null;
  async function python() {
    if (web) return web;
    if (pyLoading) return pyLoading;
    pyLoading = (async () => {
      status('Starting the converter…'); Splash.splashStep('py');
      if (!window.loadPyodide) {
        await new Promise((res, rej) => { const s = document.createElement('script'); s.src = PYODIDE_URL + 'pyodide.js'; s.onload = res; s.onerror = () => rej(new Error('vendor/pyodide is missing: run tools/fetch_vendor.py once')); document.head.appendChild(s); });
      }
      pyodide = await loadPyodide({ indexURL: PYODIDE_URL });
      Splash.splashStep('code');
      const zip = await fetch(versioned('limbo.zip'));
      if (!zip.ok) throw new Error('limbo.zip is missing next to the page (run tools/build_app.py)');
      pyodide.unpackArchive(await zip.arrayBuffer(), 'zip');
      pyodide.runPython("import sys; sys.path.insert(0, '.')");
      web = pyodide.pyimport('limbo.web');
      status('');
      return web;
    })();
    try { return await pyLoading; } catch (e) { pyLoading = null; status(e.message, true); throw e; }
  }
  const toJs = (proxy) => { const v = proxy.toJs({ dict_converter: Object.fromEntries }); if (proxy.destroy) proxy.destroy(); return v; };
  function pyErr(e) { const m = String(e.message || e); const i = m.lastIndexOf('Error: '); return i >= 0 ? m.slice(i + 7).trim() : m; }

  Object.assign(limbo.Py, { pyErr, python, toJs });
  Object.defineProperties(limbo.Py, {   // variables other parts read
    pyodide: { get: () => pyodide, set: (v) => { pyodide = v; }, enumerable: true },
  });
})();
