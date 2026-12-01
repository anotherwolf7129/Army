// Make the blog's copy of the simulator from this repo.
//
//   node scripts/blog-copy.mjs <website>/public/projects/source-tracking
//
// Copies the three scripts unchanged and writes play.html from index.html with
// the blog's palette, a link back to the write-up, visible focus outlines,
// absolute script paths, and a note of which commit it came from.
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = process.argv[2];
if (!out) {
  console.error('Usage: node scripts/blog-copy.mjs <output folder>');
  process.exit(1);
}
fs.mkdirSync(out, { recursive: true });

const SCRIPTS = ['plume-core.js', 'terrain.js', 'wind.js', 'stations.js', 'basemap.js', 'stability.js'];
const BASE = '/projects/source-tracking/';

let commit = 'unknown';
try {
  commit = execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim();
} catch {}

let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const replace = (from, to) => {
  if (!html.includes(from)) throw new Error('index.html no longer contains: ' + from.slice(0, 60));
  html = html.replace(from, to);
};

replace(
  `    --surface-0: #f6f6f4;
    --surface-1: #ffffff;
    --border: #e2e2de;
    --grid: #ececea;
    --text-primary: #191919;
    --text-secondary: #666666;
    --accent: #257de0;`,
  `    --surface-0: #f7f3ea;
    --surface-1: #fffaf2;
    --border: #ded6c8;
    --grid: #ece5d8;
    --text-primary: #1f1f1c;
    --text-secondary: #6f6a60;
    --accent: #7a4f2a;`,
);
replace(
  `<header>
  <h1>Source Tracking Simulator</h1>`,
  `<header>
  <p class="back"><a href="/projects/source-tracking">&larr; How it works</a></p>
  <h1>Source Tracking Simulator</h1>`,
);
replace(
  '  header h1 { margin: 0; font-size: 20px; font-weight: 650; }',
  `  header h1 { margin: 0; font-size: 20px; font-weight: 650; }
  header .back { margin: 0 0 6px; font-size: 13px; }
  header .back a { color: var(--accent); }
  button:focus-visible, a:focus-visible, input:focus-visible, select:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }`,
);
for (const f of SCRIPTS) replace(`<script src="${f}"></script>`, `<script src="${BASE}${f}"></script>`);
replace('<meta charset="utf-8">', `<meta charset="utf-8">\n<meta name="simulator-source" content="army@${commit}">`);
// The blog site runs the KMA relay (app/api/kma/route.ts in the website repo).
replace('<meta name="kma-relay" content="">', '<meta name="kma-relay" content="/api/kma">');
// And the elevation relay (app/api/dem/route.ts).
replace('<meta name="dem-relay" content="">', '<meta name="dem-relay" content="/api/dem">');
// VWorld keys are issued for one site address, so the blog's key is never
// kept in this repo. It is given at copy time (VWORLD_KEY), or carried over
// from the blog's current copy so a later sync does not drop it.
let vworldKey = process.env.VWORLD_KEY || '';
if (!vworldKey) {
  try {
    const old = fs.readFileSync(path.join(out, 'play.html'), 'utf8');
    const m = old.match(/<meta name="vworld-key" content="([^"]*)">/);
    if (m) vworldKey = m[1];
  } catch {}
}
vworldKey = vworldKey.replace(/[^A-Za-z0-9-]/g, '');
if (vworldKey) replace('<meta name="vworld-key" content="">', `<meta name="vworld-key" content="${vworldKey}">`);

fs.writeFileSync(path.join(out, 'play.html'), html);
for (const f of SCRIPTS) fs.copyFileSync(path.join(root, f), path.join(out, f));
console.log(`Wrote play.html and ${SCRIPTS.join(', ')} to ${out} (from army@${commit}${vworldKey ? ', VWorld key kept' : ', no VWorld key'}).`);
