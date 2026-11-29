#!/usr/bin/env node
// How the app's parts (app/js/*.js) use each other: for each part, what it takes from the others,
// and every place where it changes another part's variable (those are the couplings to remove).
//   npm install          (once: the parser)
//   node tools/parts.js  [--uses]   (--uses lists every name, not only the counts)
//   node tools/parts.js --check     (quiet; fails when a part changes another part's variable, or writes a
//                                    viewer setting (V.P.x) it does not own: see P_OWNERS)
'use strict';
const fs = require('fs'), path = require('path'), acorn = require('acorn'), walk = require('acorn-walk');
const DIR = path.join(__dirname, '..', 'app', 'js');
const order = fs.readFileSync(path.join(DIR, 'ORDER.txt'), 'utf8').split(/\s+/).filter(Boolean);
const showUses = process.argv.includes('--uses'), check = process.argv.includes('--check');
if (check) console.log = (() => { const out = []; const f = (...a) => out.push(a.join(' ')); f.out = out; return f; })();
// The viewer's settings (V.P, in viewer.js) are shared: every one has an owner, the part that sets it; a few
// others may write it too, each for the reason given. A part that needs other settings for a while (measuring
// without the snap, say) uses V.withP(settings, fn), which puts them back. A new setting goes in this table.
const P_OWNERS = {
  motions: ['motions', 'seam: an applied bridge cuts and shifts them', 'hist: undo'],
  preview: ['motions'], axisPickOf: ['motions'], pickCursor: ['motions'],
  limbAdj: ['limbs', 'feet: its automatic corrections', 'seam: an applied bridge cuts them', 'clip: a new clip', 'hist: undo'],
  selected: ['limbs'], mirrorShown: ['limbs'],
  bridge: ['seam', 'timeline: a bracket moved, it no longer fits', 'clip: a new clip', 'hist: undo'],
  plantCurve: ['floor'], plantPart: ['floor'], plantMeasure: ['floor'], plantThreshold: ['floor'], srcBob: ['floor'],
  floorOff: ['floor', 'clip: kept across a new clip', 'hist: undo'],
  bob: ['fitting'], lift: ['fitting'], heightScale: ['fitting'],
  showOriginal: ['windows'], hideAuto: ['windows'], hideFloor: ['windows'], hideBridge: ['windows'], hideMotions: ['windows'],
  showAxes: ['settings'], skelDistManual: ['settings'], turn: ['settings'], lock: ['settings', 'clip: a new clip'],
  focusOf: ['tools'], jointClick: ['tools'],
};
const pOwners = Object.fromEntries(Object.entries(P_OWNERS).map(([k, v]) => [k, v.map(x => x.split(':')[0])]));
const pBad = [];
const parts = order.map(f => {
  const src = fs.readFileSync(path.join(DIR, f), 'utf8');
  return { f, name: path.basename(f, '.js'), src, ast: acorn.parse(src, { ecmaVersion: 2022, locations: true }) };
});
let writes = 0, total = 0;
for (const p of parts) {
  const peers = new Set(), uses = {}, changes = [];
  const local = {};   // local name -> part: const { A, B: Bee } = limbo;
  walk.simple(p.ast, {
    VariableDeclarator(d) { if (d.init && d.init.type === 'Identifier' && d.init.name === 'limbo' && d.id.type === 'ObjectPattern') for (const q of d.id.properties) { peers.add(q.key.name); local[q.value.name || q.key.name] = q.key.name; } },
  });
  // a write is an assignment, ++/--, delete, or a destructuring target whose innermost object is another part
  const rootOf = (n) => { while (n && n.type === 'MemberExpression') n = n.object; return n; };
  const targets = (n, out = []) => {
    if (!n) return out;
    if (n.type === 'MemberExpression') out.push(n);
    else if (n.type === 'ObjectPattern') n.properties.forEach(q => targets(q.value || q.argument, out));
    else if (n.type === 'ArrayPattern') n.elements.forEach(e => targets(e, out));
    else if (n.type === 'AssignmentPattern') targets(n.left, out);
    else if (n.type === 'RestElement') targets(n.argument, out);
    return out;
  };
  const noteWrite = (m) => {
    const r = rootOf(m); if (r && r.type === 'Identifier' && local[r.name]) changes.push(`${local[r.name]}${src(m).slice(r.name.length)} (line ${m.loc.start.line})`);
    const c = []; for (let n = m; n && n.type === 'MemberExpression'; n = n.object) c.unshift(n.computed ? '[]' : n.property.name);
    if (r && r.type === 'Identifier' && r.name === 'V' && c[0] === 'P' && c[1] && c[1] !== '[]') {   // a viewer setting
      const ok = pOwners[c[1]]; if (!ok) pBad.push(`${p.f} line ${m.loc.start.line}: V.P.${c[1]} has no owner in P_OWNERS`);
      else if (!ok.includes(p.name)) pBad.push(`${p.f} line ${m.loc.start.line}: writes V.P.${c[1]}, which ${ok[0]}.js owns (allowed: ${ok.join(', ')})`);
    }
  };
  const src = (n) => p.src.slice(n.start, n.end);
  walk.simple(p.ast, {
    MemberExpression(m) {
      if (m.object.type !== 'Identifier' || !local[m.object.name] || m.computed) return;
      const part = local[m.object.name]; (uses[part] = uses[part] || new Set()).add(m.property.name);
    },
    AssignmentExpression(a) { targets(a.left).forEach(noteWrite); },
    UpdateExpression(u) { targets(u.argument).forEach(noteWrite); },
    UnaryExpression(u) { if (u.operator === 'delete') targets(u.argument).forEach(noteWrite); },
    ForOfStatement(f) { if (f.left.type !== 'VariableDeclaration') targets(f.left).forEach(noteWrite); },
    ForInStatement(f) { if (f.left.type !== 'VariableDeclaration') targets(f.left).forEach(noteWrite); },
  });
  const n = Object.values(uses).reduce((a, s) => a + s.size, 0); total += n; writes += changes.length;
  console.log(`${p.f.padEnd(14)} uses ${String(n).padStart(3)} names from ${Object.keys(uses).length} parts` + (changes.length ? `, changes ${changes.length} of theirs` : ''));
  for (const [peer, s] of Object.entries(uses).sort()) console.log(`    ${peer.padEnd(10)} ${showUses ? [...s].sort().join(' ') : s.size}`);
  for (const c of changes) console.log(`    ! changes ${c}`);
}
console.log(`\n${parts.length} parts; ${total} names used across parts; ${writes} places change another part's variable.`);
if (pBad.length && !check) console.log('\nViewer settings written outside their owners:\n  ' + pBad.join('\n  '));
if (check) {
  const bad = console.log.out.filter(l => l.includes('! changes'));
  if (bad.length) { process.stderr.write('A part changes another part\'s variable (call a function of that part instead):\n' + bad.join('\n') + '\n'); process.exit(1); }
  if (pBad.length) { process.stderr.write('A part writes a viewer setting it does not own (call the owner, or V.withP for a while):\n' + pBad.join('\n') + '\n'); process.exit(1); }
}
