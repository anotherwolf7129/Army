// Check that the blog's copy of the simulator matches this repo's main.
//
//   node scripts/blog-check.mjs <website>/public/projects/source-tracking
//
// Two things have to hold. The code the blog serves must be what main
// produces, and the commit stamped into play.html must be on main, so that
// what is live can always be found in the repository. Exits non-zero and says
// what is wrong otherwise. Run it from a clone whose origin/main is current.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const site = process.argv[2];
if (!site) {
  console.error('Usage: node scripts/blog-check.mjs <website>/public/projects/source-tracking');
  process.exit(2);
}
if (!fs.existsSync(path.join(site, 'play.html'))) {
  console.error(`No play.html in ${site}`);
  process.exit(2);
}

const git = (cmd) => execSync(cmd, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const STAMP = /name="simulator-source" content="army@([^"]*)"/;
const problems = [];

// 1. The stamped commit must be on main.
const live = STAMP.exec(fs.readFileSync(path.join(site, 'play.html'), 'utf8'));
const stamp = live ? live[1] : null;
if (!stamp) problems.push('play.html carries no simulator-source stamp, so there is no telling where it came from.');
else if (stamp.endsWith('-unmerged')) problems.push(`The blog serves ${stamp}, a preview that was never merged. Merge it and copy again.`);
else if (stamp === 'unknown') problems.push('The blog serves a copy made outside a git checkout.');
else {
  try {
    git(`git merge-base --is-ancestor ${stamp} origin/main`);
  } catch {
    problems.push(`The blog serves army@${stamp}, which is not on origin/main. Nothing in the repository matches what is live.`);
  }
}

// 2. The code must be what main produces. Build from a clean worktree of
// origin/main, not from whatever is checked out here, so the answer does not
// depend on the branch you happen to be on. Seed the output folder with the
// live play.html first so the copy keeps the blog's own VWorld key.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-check-'));
fs.copyFileSync(path.join(site, 'play.html'), path.join(tmp, 'play.html'));
const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-main-'));
let head = null;
try {
  head = git('git rev-parse --short origin/main');
  fs.rmSync(tree, { recursive: true, force: true });
  git(`git worktree add --detach ${JSON.stringify(tree)} origin/main`);
} catch (err) {
  console.error('Could not check out origin/main to compare against. Is this a clone with origin fetched?');
  console.error(String(err.stderr || err.message).trim());
  process.exit(2);
}
try {
  execSync(`node ${JSON.stringify(path.join(tree, 'scripts', 'blog-copy.mjs'))} ${JSON.stringify(tmp)}`, {
    cwd: tree,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
} catch (err) {
  console.error('Could not build a copy to compare against:');
  console.error(String(err.stderr || err.message).trim());
  process.exit(2);
} finally {
  try {
    git(`git worktree remove --force ${JSON.stringify(tree)}`);
  } catch {}
}

// The stamp itself is allowed to differ: main moves for reasons that do not
// touch the simulator. Everything else must be identical.
const strip = (text) => text.replace(STAMP, 'name="simulator-source" content="army@STAMP"');
for (const name of fs.readdirSync(tmp)) {
  const mine = strip(fs.readFileSync(path.join(tmp, name), 'utf8'));
  const theirs = fs.existsSync(path.join(site, name)) ? strip(fs.readFileSync(path.join(site, name), 'utf8')) : null;
  if (theirs === null) problems.push(`${name} is missing from the blog.`);
  else if (mine !== theirs) problems.push(`${name} on the blog is not what main produces.`);
}
fs.rmSync(tmp, { recursive: true, force: true });

if (problems.length) {
  console.error('The blog copy and the repository do not match:\n');
  for (const p of problems) console.error(`  - ${p}`);
  console.error(`\nTo fix: git checkout main && git pull, then\n  node scripts/blog-copy.mjs ${site}\nand push the website.`);
  process.exit(1);
}
console.log(`The blog copy matches main (army@${stamp}${head && head !== stamp ? `, main is at ${head}` : ''}).`);
