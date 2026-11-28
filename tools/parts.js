#!/usr/bin/env node
// How the app's parts (app/js/*.js) use each other: for each part, what it takes from the others,
// and every place where it changes another part's variable (those are the couplings to remove).
//   npm install          (once: the parser)
//   node tools/parts.js  [--uses]   (--uses lists every name, not only the counts)
//   node tools/parts.js --check     (quiet; fails when a part changes another part's variable)
'use strict';
const fs = require('fs'), path = require('path'), acorn = require('acorn'), walk = require('acorn-walk');
const DIR = path.join(__dirname, '..', 'app', 'js');
const order = fs.readFileSync(path.join(DIR, 'ORDER.txt'), 'utf8').split(/\s+/).filter(Boolean);
const showUses = process.argv.includes('--uses'), check = process.argv.includes('--check');
if (check) console.log = (() => { const out = []; const f = (...a) => out.push(a.join(' ')); f.out = out; return f; })();
const parts = order.map(f => {
  const src = fs.readFileSync(path.join(DIR, f), 'utf8');
  return { f, name: path.basename(f, '.js'), src, ast: acorn.parse(src, { ecmaVersion: 2022, locations: true }) };
});
let writes = 0, total = 0;
for (const p of parts) {
  const peers = new Set(), uses = {}, changes = [];
  walk.simple(p.ast, {   // const { A, B } = limbo;  names the parts this one uses
    VariableDeclarator(d) { if (d.init && d.init.type === 'Identifier' && d.init.name === 'limbo' && d.id.type === 'ObjectPattern') for (const q of d.id.properties) peers.add(q.key.name); },
  });
  walk.ancestor(p.ast, {
    MemberExpression(m, anc) {
      if (m.object.type !== 'Identifier' || !peers.has(m.object.name) || m.computed) return;
      const k = m.object.name + '.' + m.property.name; (uses[m.object.name] = uses[m.object.name] || new Set()).add(m.property.name);
      const par = anc[anc.length - 2];
      if (par && ((par.type === 'AssignmentExpression' && par.left === m) || par.type === 'UpdateExpression')) changes.push(`${k} (line ${m.loc.start.line})`);
    },
  });
  const n = Object.values(uses).reduce((a, s) => a + s.size, 0); total += n; writes += changes.length;
  console.log(`${p.f.padEnd(14)} uses ${String(n).padStart(3)} names from ${Object.keys(uses).length} parts` + (changes.length ? `, changes ${changes.length} of theirs` : ''));
  for (const [peer, s] of Object.entries(uses).sort()) console.log(`    ${peer.padEnd(10)} ${showUses ? [...s].sort().join(' ') : s.size}`);
  for (const c of changes) console.log(`    ! changes ${c}`);
}
console.log(`\n${parts.length} parts; ${total} names used across parts; ${writes} places change another part's variable.`);
if (check) {
  const bad = console.log.out.filter(l => l.includes('! changes'));
  if (bad.length) { process.stderr.write('A part changes another part\'s variable (call a function of that part instead):\n' + bad.join('\n') + '\n'); process.exit(1); }
}
