'use strict';

// `myclaude env <personal|sandbox|nonprod|prod> [dir]` labels a repository (its main root, so worktrees follow) in
// ~/.claude/environments.local.json. `--session [id]` labels only one working session (default: CLAUDE_CODE_SESSION_ID)
// for one day, in ~/.claude/session-env/<id>. `env` alone shows the list. Claude runs this only on Frank's word.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const LABELS = ['personal', 'sandbox', 'nonprod', 'prod'];
const SESSION_LABELS = ['personal', 'sandbox', 'nonprod'];
const HELP = `myclaude env — label a project or one session for the production-safety guard

  env                                   show the labelled paths
  env <label> [dir]                     label the repository of dir (default: cwd; its main root, so worktrees follow)
  env <label> --session [id]            label this working session only, for one day (id default: $CLAUDE_CODE_SESSION_ID)
  labels: personal (same as sandbox), sandbox, nonprod, prod (repository only; a session label can never lower a prod one)
`;

function git(args, cwd) { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }

function repoRoot(dir) {
  try {
    const common = path.resolve(dir, git(['rev-parse', '--git-common-dir'], dir));
    return fs.realpathSync(path.basename(common) === '.git' ? path.dirname(common) : git(['rev-parse', '--show-toplevel'], dir));
  } catch { return fs.realpathSync(dir); }
}

function main(args) {
  const home = process.env.MYCLAUDE_CLAUDE_HOME || path.join(os.homedir(), '.claude');
  const file = path.join(home, 'environments.local.json');
  if (!args.length || args[0] === 'help' || args[0] === '--help') {
    if (args.length) { process.stdout.write(HELP); return 0; }
    try { process.stdout.write(`${fs.readFileSync(file, 'utf8').trim()}\n`); } catch { process.stdout.write('{}\n'); }
    return 0;
  }
  const label = args[0];
  if (!LABELS.includes(label)) { process.stderr.write(`unknown label: ${label}\n\n${HELP}`); return 2; }
  const at = args.indexOf('--session');
  if (at >= 0) {
    const id = args[at + 1] && !args[at + 1].startsWith('-') ? args[at + 1] : process.env.CLAUDE_CODE_SESSION_ID;
    if (!SESSION_LABELS.includes(label)) { process.stderr.write('a session can be personal, sandbox or nonprod only\n'); return 2; }
    if (!id || !/^[A-Za-z0-9_-]{1,80}$/.test(id)) { process.stderr.write('no valid session id (give one after --session)\n'); return 2; }
    const dir = path.join(home, 'session-env');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const f of fs.readdirSync(dir)) { try { if (Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > 2 * 86400000) fs.unlinkSync(path.join(dir, f)); } catch { /* gone */ } }
    fs.writeFileSync(path.join(dir, id), `${label} ${Date.now()}\n`, { mode: 0o600 });
    process.stdout.write(`session ${id}: ${label} for 24 hours\n`);
    return 0;
  }
  const target = repoRoot(path.resolve(args.slice(1).find((a) => !a.startsWith('-')) || process.cwd()));
  let list = {};
  try { list = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { if (err.code !== 'ENOENT') { process.stderr.write(`cannot read ${file}: ${err.message}\n`); return 1; } }
  list[target] = label;
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(list, null, 2)}\n`);
  process.stdout.write(`${target}: ${label}\n`);
  return 0;
}

module.exports = { main };
