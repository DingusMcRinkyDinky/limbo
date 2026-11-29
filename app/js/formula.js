/* limbo: the formula reader for Motion: numbers, u, t, pi, e, + - * / ^, brackets, functions, the joint's own values
   (tilt, roll, yaw, left, up, fwd) and other joints' (head.tilt). Pure: it knows nothing of the viewer. */
(function () {
  'use strict';

  const VALUE_NAMES = ['tilt', 'roll', 'yaw', 'left', 'up', 'fwd'];   // degrees, then cm
  // compile(src, joints) -> f(u, t, c), where c(joint or null, name) gives a joint's value at that moment; joints says
  // which joints a formula may name ({ known(j), moving() }, for the error message). Throws an Error with a plain
  // message when the formula does not read.
  function compile(src, joints = { known: () => false, moving: () => [] }) {
    const toks = [], re = /\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+)|([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)|(\*\*|[-+*\/^(),]))/y; let i = 0; src = String(src);
    while (i < src.length) {
      if (/^\s*$/.test(src.slice(i))) break;
      re.lastIndex = i; const m = re.exec(src); if (!m) throw new Error('cannot read "' + src.slice(i).trim().slice(0, 10) + '"');
      i = re.lastIndex; toks.push(m[1] != null ? { n: parseFloat(m[1]) } : m[2] != null ? { id: m[2] } : { op: m[3] === '**' ? '^' : m[3] });
    }
    if (!toks.length) throw new Error('the formula is empty');
    let k = 0; const peek = () => toks[k], next = () => toks[k++];
    const FN = { sin: Math.sin, cos: Math.cos, tan: Math.tan, abs: Math.abs, sqrt: Math.sqrt, exp: Math.exp, log: Math.log, floor: Math.floor, round: Math.round, min: Math.min, max: Math.max, pow: Math.pow, sign: Math.sign };
    const CONST = { pi: Math.PI, e: Math.E };
    const close = () => { const c = next(); if (!c || c.op !== ')') throw new Error('a bracket is not closed'); };
    function sum() { let x = product(); while (peek() && (peek().op === '+' || peek().op === '-')) { const o = next().op, y = product(), x0 = x; x = o === '+' ? (u, t, c) => x0(u, t, c) + y(u, t, c) : (u, t, c) => x0(u, t, c) - y(u, t, c); } return x; }
    function product() { let x = unary(); while (peek() && (peek().op === '*' || peek().op === '/')) { const o = next().op, y = unary(), x0 = x; x = o === '*' ? (u, t, c) => x0(u, t, c) * y(u, t, c) : (u, t, c) => x0(u, t, c) / y(u, t, c); } return x; }
    function unary() { if (peek() && (peek().op === '-' || peek().op === '+')) { const o = next().op, x = unary(); return o === '-' ? (u, t, c) => -x(u, t, c) : x; } return power(); }
    function power() { const x = atom(); if (peek() && peek().op === '^') { next(); const y = unary(); return (u, t, c) => Math.pow(x(u, t, c), y(u, t, c)); } return x; }
    function atom() {
      const tk = next(); if (!tk) throw new Error('the formula ends too early');
      if (tk.n != null) return () => tk.n;
      if (tk.op === '(') { const x = sum(); close(); return x; }
      if (tk.id) {
        const id = tk.id.toLowerCase();
        if (id === 'u') return (u) => u; if (id === 't') return (u, t) => t; if (id in CONST) return () => CONST[id];
        if (VALUE_NAMES.includes(id)) return (u, t, c) => c(null, id);   // this joint's own value at that moment
        if (id.includes('.')) {   // another joint's: lfknee.tilt
          const [j, comp] = id.split('.');
          if (!VALUE_NAMES.includes(comp)) throw new Error('"' + tk.id + '": after the dot use ' + VALUE_NAMES.join(', '));
          if (!joints.known(j)) throw new Error('unknown joint "' + j + '" (this sequence moves: ' + joints.moving().slice(0, 8).join(', ') + ', ...)');
          return (u, t, c) => c(j, comp);
        }
        if (id in FN) { const o = next(); if (!o || o.op !== '(') throw new Error(id + ' needs brackets: ' + id + '(...)');
          const args = [sum()]; while (peek() && peek().op === ',') { next(); args.push(sum()); } close(); const f = FN[id]; return (u, t, c) => f(...args.map(g => g(u, t, c))); }
        throw new Error('unknown word "' + tk.id + '" (use u, t, tilt, roll, yaw, left, up, fwd, pi, sin, cos, abs, min, max, ...)');
      }
      throw new Error('unexpected "' + tk.op + '"');
    }
    const f = sum(); if (k < toks.length) { const x = toks[k]; throw new Error('unexpected "' + (x.op || x.id || x.n) + '" (an operator missing?)'); }
    return f;
  }

  Object.assign(limbo.Formula, { compile, VALUE_NAMES });
})();
