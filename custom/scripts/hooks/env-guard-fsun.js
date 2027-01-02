#!/usr/bin/env node
'use strict';

// PreToolUse Bash guard.
// Only ~/.claude/environments.local.json can declare sandbox or nonprod. A repo's own files can only
// tighten (.claude/environment = prod). Outside a sandbox, database clients and destructive SQL words ask.
// Infrastructure commands ask for production and unlabelled targets. Rules: env-guard-rules.json.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

let RULES = null;
let DESTRUCTIVE = null;
let WHOLE_COMMAND = null;
let loadError = null;
try {
  RULES = require('./env-guard-rules.json');
  DESTRUCTIVE = new RegExp(RULES.destructive, 'i');
  WHOLE_COMMAND = new RegExp(RULES.wholeCommandScan, 'i');
  for (const key of ['clients', 'alwaysAskClients', 'dataCommands', 'infraCommands', 'prodOnlyCommands', 'targetFlags', 'targetEnv']) {
    if (!RULES[key]) throw new Error(`rules file has no ${key}`);
  }
} catch (err) {
  loadError = err;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const VALID_ENVS = new Set(['sandbox', 'nonprod', 'prod']);
const ENV_RANK = { sandbox: 0, nonprod: 1, unlabelled: 2, prod: 3 };
const NONPROD_WORD = /(^|[^a-z0-9])(non-?prod|nonproduction|dev|development|test|staging|stage|sandbox|local)($|[^a-z0-9])/i;
const WRAPPER_VALUE_FLAGS = {
  sudo: ['-u', '-g', '-h', '-p', '-C', '-D', '-R', '-T'], doas: ['-u'], env: ['-u', '-C'], timeout: ['-k', '-s'], nice: ['-n'],
  xargs: ['-I', '-n', '-P', '-L', '-d', '-E', '-s'], command: [], exec: ['-a'], nohup: [], time: [], builtin: [],
  stdbuf: ['-i', '-o', '-e'], setsid: [], ionice: ['-c', '-n', '-p'], caffeinate: ['-t', '-w'], watch: ['-n', '-d'], chronic: [], unbuffer: [],
};
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const REMOTE_RUNNERS = new Set(['ssh', 'docker', 'podman', 'kubectl']);
const TEXT_ONLY = new Set(['echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'cat', 'sed', 'awk', 'head', 'tail']);
const MAX_SQL_BYTES = 256 * 1024;
const INDIRECT_SQL = /(^|[;\n])\s*(\\i|\\ir|\\include|\\!|\.read|\.shell|\.system|source)\s/i;
const KEYWORDS = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', '{', '}', '!', 'fi', 'done']);

function namesProd(text) {
  const cleaned = String(text).replace(/non-?prod(uction)?/gi, ' ');
  return /(^|[^a-z0-9])(prod|production|live)($|[^a-z0-9])/i.test(cleaned);
}

// ---- Shell parsing ----

function readBalanced(s, start) {
  let depth = 1;
  let quote = '';
  for (let i = start; i < s.length; i += 1) {
    const c = s[i];
    if (c === '\\' && quote !== "'") i += 1;
    else if (quote) { if (c === quote) quote = ''; } else if (c === "'" || c === '"') quote = c;
    else if (c === '(') depth += 1;
    else if (c === ')') { depth -= 1; if (depth === 0) return i; }
  }
  throw new Error('unbalanced substitution');
}

function substitutionsIn(text) {
  const subs = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\\') i += 1;
    else if (text[i] === '$' && text[i + 1] === '(') { const end = readBalanced(text, i + 2); subs.push(text.slice(i + 2, end)); i = end; } else if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end < 0) throw new Error('unbalanced backtick');
      subs.push(text.slice(i + 1, end));
      i = end;
    }
  }
  return subs;
}

function newCommand() { return { words: [], stdinFiles: [], stdinText: [], opaqueStdin: false, op: '', pipedFrom: null }; }

function parse(script) {
  const items = [];
  const subs = [];
  let cmd = newCommand();
  let word = null;
  let redirect = '';
  let pendingHeredocs = [];
  const startWord = () => { if (!word) word = { text: '', dynamic: false, quoted: false }; };
  const endWord = () => {
    if (!word) return;
    const w = word;
    word = null;
    if (redirect === '<') cmd.stdinFiles.push(w);
    else if (redirect === '<<<') cmd.stdinText.push(w);
    else if (redirect === '<<' || redirect === '<<-') pendingHeredocs.push({ delim: w.text, strip: redirect === '<<-', expand: !w.quoted, cmd });
    else if (!redirect) cmd.words.push(w);
    redirect = '';
  };
  const endCommand = (op) => {
    endWord();
    cmd.op = op;
    const previous = cmd;
    items.push({ type: 'cmd', cmd: previous });
    cmd = newCommand();
    if (op === '|' || op === '|&') cmd.pipedFrom = previous;
  };
  const readSub = (i) => {
    const end = readBalanced(script, i + 2);
    subs.push(script.slice(i + 2, end));
    startWord();
    word.dynamic = true;
    word.text += '$()';
    return end;
  };
  const readBacktick = (i) => {
    const end = script.indexOf('`', i + 1);
    if (end < 0) throw new Error('unbalanced backtick');
    subs.push(script.slice(i + 1, end));
    startWord();
    word.dynamic = true;
    word.text += '$()';
    return end;
  };
  let i = 0;
  while (i < script.length) {
    const c = script[i];
    const next = script[i + 1];
    if (c === '\\') { if (next !== '\n') { startWord(); word.text += next || ''; word.quoted = true; } i += 2; } else if (c === "'") {
      const end = script.indexOf("'", i + 1);
      if (end < 0) throw new Error('unterminated quote');
      startWord(); word.quoted = true; word.text += script.slice(i + 1, end); i = end + 1;
    } else if (c === '"') {
      startWord(); word.quoted = true; i += 1;
      while (i < script.length && script[i] !== '"') {
        if (script[i] === '\\') { if (!'$`"\\\n'.includes(script[i + 1] || ' ')) word.text += '\\'; if (script[i + 1] !== '\n') word.text += script[i + 1] || ''; i += 2; } else if (script[i] === '$' && script[i + 1] === '(') i = readSub(i) + 1;
        else if (script[i] === '`') i = readBacktick(i) + 1;
        else { if (script[i] === '$') word.dynamic = true; word.text += script[i]; i += 1; }
      }
      if (i >= script.length) throw new Error('unterminated quote');
      i += 1;
    } else if (c === '$' && next === '(') { i = readSub(i) + 1; } else if (c === '`') { i = readBacktick(i) + 1; } else if (c === '$') { startWord(); word.dynamic = true; word.text += c; i += 1; } else if (c === '#' && !word) {
      while (i < script.length && script[i] !== '\n') i += 1;
    } else if (c === '\n') {
      endCommand('\n');
      i += 1;
      for (const h of pendingHeredocs) {
        const lines = [];
        let closed = false;
        while (i < script.length) {
          let eol = script.indexOf('\n', i);
          if (eol < 0) eol = script.length;
          const line = script.slice(i, eol);
          i = eol + 1;
          if ((h.strip ? line.replace(/^\t+/, '') : line) === h.delim) { closed = true; break; }
          lines.push(line);
        }
        if (!closed) i = script.length;
        const body = lines.join('\n');
        h.cmd.stdinText.push({ text: body, dynamic: h.expand && /\$|`/.test(body), quoted: true });
        if (h.expand) subs.push(...substitutionsIn(body));
      }
      pendingHeredocs = [];
    } else if (c === ' ' || c === '\t') { endWord(); i += 1; } else if (c === ';') { endCommand(';'); i += next === ';' ? 2 : 1; } else if (c === '&' && next === '&') { endCommand('&&'); i += 2; } else if (c === '|' && next === '|') { endCommand('||'); i += 2; } else if (c === '|' && next === '&') { endCommand('|&'); i += 2; } else if (c === '|') { endCommand('|'); i += 1; } else if (c === '&' && next === '>') { endWord(); redirect = '>'; i += script[i + 2] === '>' ? 3 : 2; } else if (c === '&') { endCommand('&'); i += 1; } else if (c === '(') { endCommand(';'); items.push({ type: 'open' }); i += 1; } else if (c === ')') { endCommand(';'); items.push({ type: 'close' }); i += 1; } else if ((c === '<' || c === '>') && next === '(') {
      const end = readBalanced(script, i + 2);
      subs.push(script.slice(i + 2, end));
      if (c === '<') { if (redirect === '<') { cmd.opaqueStdin = true; redirect = ''; } else { startWord(); word.dynamic = true; word.text += '$()'; } }
      i = end + 1;
    } else if (c === '<' || c === '>') {
      if (word && /^\d+$/.test(word.text) && !word.quoted) word = null;
      endWord();
      if (c === '>') { redirect = '>'; i += next === '>' ? 2 : 1; if (script[i] === '&') i += 1; } else if (script.startsWith('<<<', i)) { redirect = '<<<'; i += 3; } else if (script.startsWith('<<-', i)) { redirect = '<<-'; i += 3; } else if (next === '<') { redirect = '<<'; i += 2; } else { redirect = '<'; i += 1; }
    } else { startWord(); word.text += c; i += 1; }
  }
  endCommand('');
  return { items: items.filter((x) => x.type !== 'cmd' || x.cmd.words.length || x.cmd.stdinText.length || x.cmd.stdinFiles.length), subs };
}

// ---- Environment ----

function real(p) { try { return fs.realpathSync(p); } catch { return path.resolve(p); } }
function within(dir, root) { return dir === root || dir.startsWith(root.endsWith(path.sep) ? root : root + path.sep); }

function registry(home) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'environments.local.json'), 'utf8'));
    // 'personal' (Frank's own machine or project) behaves as a sandbox: no prompt.
    return Object.entries(data).map(([p, v]) => [p, v === 'personal' ? 'sandbox' : v]).filter(([p, v]) => path.isAbsolute(p) && VALID_ENVS.has(v)).map(([p, v]) => [real(p), v]);
  } catch { return []; }
}

// A git worktree belongs to the repository that made it. The main repository root is found from the
// worktree's own `.git` file and checked by git's back-link, so a forged `.git` file cannot borrow a label.
function mainRepoOf(dir) {
  try {
    for (let d = dir; ; d = path.dirname(d)) {
      const dotGit = path.join(d, '.git');
      let st = null;
      try { st = fs.statSync(dotGit); } catch { /* none at this level */ }
      if (st && st.isFile()) {
        const m = fs.readFileSync(dotGit, 'utf8').match(/^gitdir:\s*(.+)$/m);
        if (!m) return null;
        const gitdir = real(path.resolve(d, m[1].trim()));
        if (real(fs.readFileSync(path.join(gitdir, 'gitdir'), 'utf8').trim()) !== path.join(real(d), '.git')) return null;
        const common = real(path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim()));
        return path.basename(common) === '.git' ? path.dirname(common) : null;
      }
      if (st || d === path.dirname(d)) return null;
    }
  } catch { return null; }
}

function isTempDir(dir) {
  return ['/tmp', '/private/tmp', '/var/tmp', '/var/folders', '/private/var/folders', os.tmpdir(), real(os.tmpdir())].some((r) => dir !== r && within(dir, r));
}

function listedMatch(dir, home) {
  const matches = registry(home).filter(([p]) => within(dir, p)).sort((a, b) => b[0].length - a[0].length);
  return matches.length ? matches[0][1] : null;
}

function listedEnv(cwd, home) {
  if (!cwd || !path.isAbsolute(cwd)) return null;
  const dir = real(cwd);
  const direct = listedMatch(dir, home);
  if (direct) return direct;
  const main = mainRepoOf(dir);
  return main ? listedMatch(main, home) : null;
}

// A repo file can only tighten to prod. Sandbox and nonprod come from the local list only.
// A worktree takes the label of its main repository. A temp folder (the session scratchpad) takes the
// label of the session's project (projectDir, CLAUDE_PROJECT_DIR); with no project it stays unlabelled.
function declaredEnv(cwd, home = os.homedir(), projectDir = process.env.CLAUDE_PROJECT_DIR, inner = false) {
  if (!cwd || !path.isAbsolute(cwd)) return 'unlabelled';
  const dir = real(cwd);
  const realHome = real(home);
  const walk = (start) => {
    for (let d = start; d !== path.dirname(d) && d !== realHome && d !== '/tmp' && d !== '/private/tmp'; d = path.dirname(d)) {
      try {
        if (fs.readFileSync(path.join(d, '.claude', 'environment'), 'utf8').trim().toLowerCase() === 'prod') return true;
      } catch { /* no declaration at this level */ }
    }
    return false;
  };
  if (walk(dir)) return 'prod';
  const main = mainRepoOf(dir);
  if (main && walk(real(main))) return 'prod';
  const listed = listedEnv(cwd, home);
  if (listed) return listed;
  if (!inner && isTempDir(dir) && projectDir && path.isAbsolute(projectDir)) return declaredEnv(projectDir, home, undefined, true);
  return 'unlabelled';
}

// A label for one working session: ~/.claude/session-env/<session_id> holds "<label> <epoch ms>" and
// lasts one day. It sets every directory of that session except one that declares or is listed prod.
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
function sessionLabel(id, home) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(id)) return null;
  try {
    const [label, at] = fs.readFileSync(path.join(home, '.claude', 'session-env', id), 'utf8').trim().split(/\s+/);
    if (!(Date.now() - Number(at) < SESSION_TTL_MS && Date.now() >= Number(at) - 60000)) return null;
    return label === 'personal' ? 'sandbox' : (label === 'sandbox' || label === 'nonprod' ? label : null);
  } catch { return null; }
}

function strictestEnv(cwd, visited, home, projectDir, session = null) {
  const envOf = (dir) => { const e = dir ? declaredEnv(dir, home, projectDir) : 'unlabelled'; return session && e !== 'prod' ? session : e; };
  let worst = envOf(cwd);
  for (const dir of visited) {
    const value = envOf(dir);
    if (ENV_RANK[value] > ENV_RANK[worst]) worst = value;
  }
  return worst;
}

function quiet(cmd, args, cwd) {
  try { return execFileSync(cmd, args, { cwd: cwd || undefined, encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; }
}

function realStateTargets(tool, cwd, home) {
  const out = [];
  const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
  if (tool === 'kubectl' || tool === 'helm') out.push(quiet('kubectl', ['config', 'current-context'], cwd));
  if (tool === 'gcloud') {
    const active = read(path.join(home, '.config', 'gcloud', 'active_config')) || 'default';
    const m = read(path.join(home, '.config', 'gcloud', 'configurations', `config_${active}`)).match(/^project\s*=\s*(.+)$/m);
    if (m) out.push(m[1]);
  }
  return out.filter(Boolean);
}

// ---- Classification ----

function flagValues(words, flags) {
  const out = [];
  words.forEach((w, i) => {
    for (const f of flags) {
      if (w.text === f && words[i + 1]) out.push(words[i + 1]);
      else if (f.startsWith('--') && w.text.startsWith(`${f}=`)) out.push({ ...w, text: w.text.slice(f.length + 1) });
      else if (f.length === 2 && /^-[A-Za-z]{2,}$/.test(w.text) && w.text.endsWith(f[1]) && words[i + 1]) out.push(words[i + 1]);
      else if (f.length === 2 && w.text.length > 2 && w.text.startsWith(f)) out.push({ ...w, text: w.text.slice(2) });
    }
  });
  return out;
}

function isTempPath(file, cwd) {
  if (!file || file.includes('..')) return false;
  const abs = path.isAbsolute(file) ? file : (cwd ? path.join(cwd, file) : null);
  if (!abs) return false;
  const roots = ['/tmp', '/private/tmp', '/var/folders', '/private/var/folders', os.tmpdir(), real(os.tmpdir())];
  const resolved = path.join(real(path.dirname(abs)), path.basename(abs));
  return roots.some((r) => resolved !== r && within(resolved, r));
}

function targetIsLocal(tool, rule, args, env, cwd, remote) {
  if (remote) return false;
  if (tool === 'sqlite3') {
    const valueFlags = new Set(rule.value || []);
    let db = null;
    for (let i = 0; i < args.length && !db; i += 1) {
      if (valueFlags.has(args[i].text)) i += 1;
      else if (!args[i].text.startsWith('-')) db = args[i];
    }
    if (!db) return true;
    if (db.dynamic) return false;
    return db.text === ':memory:' || isTempPath(db.text, cwd);
  }
  if (tool === 'bq') return false;
  const hosts = [];
  for (const v of flagValues(args, rule.host || [])) { if (v.dynamic) return false; hosts.push(v.text); }
  for (const w of args) {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(w.text)) {
      if (w.dynamic) return false;
      try {
        const url = new URL(w.text);
        if (/host|service/i.test(url.search)) return false;
        hosts.push(url.hostname);
      } catch { return false; }
    } else if (/\b(hostaddr|service)\s*=/i.test(w.text) || /^--(defaults-file|defaults-extra-file|login-path)\b/.test(w.text)) return false;
    else if (/\bhost\s*=/i.test(w.text)) {
      if (w.dynamic) return false;
      for (const m of w.text.matchAll(/\bhost\s*=\s*'?([^\s']+)/gi)) hosts.push(m[1]);
    }
  }
  for (const k of ['PGHOSTADDR', 'PGSERVICE']) if (env[k] !== undefined || process.env[k]) return false;
  if (tool === 'psql' && env.PGHOST !== undefined) hosts.push(env.PGHOST);
  else if (tool === 'psql' && process.env.PGHOST) hosts.push(process.env.PGHOST);
  if (tool === 'mysql' || tool === 'mariadb') { const h = env.MYSQL_HOST ?? process.env.MYSQL_HOST; if (h) hosts.push(h); }
  return hosts.length > 0 && hosts.every((h) => LOCAL_HOSTS.has(h.toLowerCase()));
}

function readSqlFile(word, cwd) {
  if (word.dynamic) return null;
  try {
    const f = path.isAbsolute(word.text) ? word.text : path.join(cwd || '.', word.text);
    if (fs.statSync(f).size > MAX_SQL_BYTES) return null;
    return fs.readFileSync(f, 'utf8');
  } catch { return null; }
}

function sqlPayload(tool, rule, args, cmd, cwd) {
  const parts = [];
  let opaque = cmd.opaqueStdin;
  const addFile = (w) => { const t = readSqlFile(w, cwd); if (t === null) opaque = true; else parts.push(t); };
  for (const v of flagValues(args, rule.sql || [])) { if (v.dynamic) opaque = true; parts.push(v.text); }
  for (const v of flagValues(args, rule.file || [])) addFile(v);
  if (rule.positional || tool === 'bq') {
    const valueFlags = new Set(rule.value || []);
    let firstPositional = true;
    for (let i = 0; i < args.length; i += 1) {
      const w = args[i];
      if (valueFlags.has(w.text)) { i += 1; } else if (!w.text.startsWith('-')) {
        const isDb = tool === 'sqlite3' && firstPositional;
        firstPositional = false;
        if (!isDb) { if (w.dynamic) opaque = true; parts.push(w.text); }
      }
    }
  }
  for (const w of cmd.stdinText) { if (w.dynamic) opaque = true; parts.push(w.text); }
  for (const w of cmd.stdinFiles) addFile(w);
  if (cmd.pipedFrom) {
    const src = cmd.pipedFrom.words;
    const name = src[0] ? path.basename(src[0].text) : '';
    if (name === 'echo' || name === 'printf') { for (const w of src.slice(1)) { if (w.dynamic) opaque = true; parts.push(w.text); } } else if (name === 'cat' && src.length > 1) src.slice(1).filter((w) => !w.text.startsWith('-')).forEach(addFile);
    else if (name === 'cat' && (cmd.pipedFrom.stdinText.length || cmd.pipedFrom.stdinFiles.length)) {
      cmd.pipedFrom.stdinText.forEach((w) => { if (w.dynamic) opaque = true; parts.push(w.text); });
      cmd.pipedFrom.stdinFiles.forEach(addFile);
    } else opaque = true;
  }
  parts.push(...args.map((w) => w.text));
  const raw = parts.join('\n');
  if (raw.length > MAX_SQL_BYTES) return { text: '', opaque: true };
  if (INDIRECT_SQL.test(raw)) opaque = true;
  const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
  return { text: `${raw}\n${stripped}`, opaque };
}

function matchWord(word, pattern) { return pattern.endsWith('*') ? word.startsWith(pattern.slice(0, -1)) : word === pattern; }

function forcePushInfo(args, cwd) {
  const texts = args.map((w) => w.text);
  const pushIdx = texts.indexOf('push');
  const rest = pushIdx >= 0 ? args.slice(pushIdx + 1) : [];
  const flags = rest.filter((w) => w.text.startsWith('-')).map((w) => w.text);
  const positional = [];
  for (let i = 0; i < rest.length; i += 1) {
    if (['--repo', '-o', '--push-option', '--receive-pack', '--exec'].includes(rest[i].text)) i += 1;
    else if (!rest[i].text.startsWith('-')) positional.push(rest[i]);
  }
  const refspecs = positional.slice(1);
  const deleteFlag = flags.some((f) => f === '--delete' || /^-[a-zA-Z]*d/.test(f));
  const force = flags.some((f) => f === '--force' || f.startsWith('--force-with-lease') || f === '--force-if-includes' || /^-[a-zA-Z]*f/.test(f)) || refspecs.some((r) => r.text.startsWith('+'));
  const del = deleteFlag || refspecs.some((r) => r.text.startsWith(':'));
  const wide = flags.some((f) => ['--mirror', '--all', '--branches', '--tags'].includes(f));
  if (!force && !del && !wide) return null;
  let branches = refspecs.map((r) => (r.dynamic ? '*' : r.text.replace(/^\+/, '').split(':').pop().replace(/^refs\/heads\//, '')));
  if (deleteFlag) branches = refspecs.map((r) => (r.dynamic ? '*' : r.text.replace(/^refs\/heads\//, '')));
  if (branches.includes('HEAD') || !branches.length) {
    const current = quiet('git', ['rev-parse', '--abbrev-ref', 'HEAD'], cwd) || '*';
    branches = branches.length ? branches.map((b) => (b === 'HEAD' ? current : b)) : [current];
  }
  const protectedRef = wide || branches.some((b) => b === '*' || b === 'HEAD' || b === 'main' || b === 'master' || b.startsWith('release/'));
  return { protectedRef };
}

function gitFinding(args, cwd) {
  const texts = args.map((w) => w.text);
  if (texts.includes('push')) {
    const info = forcePushInfo(args, cwd);
    if (!info) return null;
    return info.protectedRef ? { cls: 'protected', why: 'force or delete push to a protected branch' } : { cls: 'infra', why: 'force or delete push' };
  }
  if (texts.includes('reset') && texts.includes('--hard')) return { cls: 'infra', why: 'git reset --hard' };
  if (texts.includes('branch') && texts.some((t) => t === '-D' || (t === '--delete' && texts.includes('--force')))) return { cls: 'infra', why: 'git branch -D' };
  return null;
}

function infraFinding(tool, args) {
  const texts = args.map((w) => w.text);
  if (tool === 'rm' && texts.some((t) => /^-[a-zA-Z]*[rR]/.test(t) || t === '--recursive')) return 'recursive rm';
  if (tool === 'find' && (texts.includes('-delete') || texts.some((t, i) => ['-exec', '-execdir'].includes(t) && path.basename(texts[i + 1] || '') === 'rm'))) return 'find delete';
  if ((tool === 'terraform' || tool === 'tofu') && texts.includes('state') && texts.some((t) => ['rm', 'mv', 'push', 'replace-provider'].includes(t))) return `${tool} state change`;
  if (tool === 'gh' && texts[0] === 'release' && texts[1] === 'create') return 'gh release create';
  const words = RULES.infraCommands[tool];
  if (words && texts.some((t) => words.some((p) => matchWord(t, p)))) return `${tool} ${texts.find((t) => words.some((p) => matchWord(t, p)))}`;
  return null;
}

function prodOnlyFinding(tool, args) {
  const words = RULES.prodOnlyCommands[tool];
  const hit = words && args.find((w) => words.includes(w.text));
  return hit ? `${tool} ${hit.text}` : null;
}

// A nonprod label counts only from the command itself or real state outside the repo.
// The process environment and .terraform/environment can only tighten.
function targetLabel(tool, args, env, cwd, home) {
  const explicit = flagValues(args, RULES.targetFlags).map((w) => w.text);
  for (const k of RULES.targetEnv) if (env[k] !== undefined) explicit.push(env[k]);
  const tighten = RULES.targetEnv.map((k) => process.env[k]).filter(Boolean);
  if ((tool === 'terraform' || tool === 'tofu') && cwd) {
    try { tighten.push(fs.readFileSync(path.join(cwd, '.terraform', 'environment'), 'utf8').trim()); } catch { /* no workspace file */ }
  }
  const external = explicit.length ? [] : realStateTargets(tool, cwd, home);
  const trusted = process.env.KUBECONFIG ? [] : external;
  const values = [...explicit, ...trusted];
  if ([...values, ...external, ...tighten].some(namesProd)) return 'prod';
  return values.length && values.every((v) => NONPROD_WORD.test(v)) ? 'nonprod' : 'none';
}

function unwrap(words, env) {
  let rest = words.slice();
  for (;;) {
    while (rest.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(rest[0].text)) {
      const eq = rest[0].text.indexOf('=');
      env[rest[0].text.slice(0, eq)] = rest[0].dynamic ? '$dynamic' : rest[0].text.slice(eq + 1);
      rest = rest.slice(1);
    }
    while (rest.length && KEYWORDS.has(rest[0].text)) rest = rest.slice(1);
    if (!rest.length) return rest;
    const name = path.basename(rest[0].text);
    if (!(name in WRAPPER_VALUE_FLAGS)) return rest;
    if (name === 'env' || name === 'sudo') {
      const c = rest.findIndex((w) => ['-C', '-D', '--chdir'].includes(w.text) || w.text.startsWith('--chdir='));
      if (c > 0) env.__chdir = rest[c].text.startsWith('--chdir=') ? { ...rest[c], text: rest[c].text.slice(8) } : (rest[c + 1] || { text: '', dynamic: true });
    }
    if (name === 'env' && rest.some((w) => w.text === '-S' || w.text.startsWith('--split-string'))) throw new Error('env -S is not parsed');
    const valueFlags = WRAPPER_VALUE_FLAGS[name];
    let i = 1;
    while (i < rest.length) {
      const t = rest[i].text;
      if (valueFlags.includes(t)) i += 2;
      else if (t.startsWith('-')) i += 1;
      else if (name === 'timeout' && /^\d/.test(t)) i += 1;
      else break;
    }
    rest = rest.slice(i);
  }
}

// Absolute, ~ and .. paths can reach outside the project. Plain relative paths stay under cwd.
function reachedPath(word, cwd, home) {
  const t = word.text;
  if (word.dynamic && !path.isAbsolute(t)) return undefined;
  if (word.dynamic) return null;
  if (t === '~' || t.startsWith('~/')) return path.join(home, t.slice(1));
  if (t.startsWith('~')) return null;
  if (path.isAbsolute(t)) return path.resolve(t);
  if (t.split('/').includes('..')) return cwd ? path.resolve(cwd, t) : null;
  return undefined;
}

function deletePathArgs(tool, args) {
  if (tool === 'rm') {
    const end = args.findIndex((w) => w.text === '--');
    return end >= 0 ? [...args.slice(0, end).filter((w) => !w.text.startsWith('-')), ...args.slice(end + 1)] : args.filter((w) => !w.text.startsWith('-'));
  }
  let i = 0;
  while (i < args.length && /^-([HLP]|O\d*|D)$/.test(args[i].text)) i += args[i].text === '-D' ? 2 : 1;
  const out = [];
  for (; i < args.length && !/^(-|\(|!)/.test(args[i].text); i += 1) out.push(args[i]);
  return out;
}

function recordReached(words, cwd, state) {
  for (const w of words) {
    const reached = reachedPath(w, cwd, state.home);
    if (reached !== undefined) state.visited.push(reached);
  }
}

// A directory word that is one simple variable ($S, ${S}, "$S", optionally followed by a literal /path) is
// read from a literal assignment seen earlier in the same command, or from HOME, PWD or TMPDIR. Anything else
// (command substitution, another variable, an unknown name) stays dynamic and is judged as an unknown directory.
function resolveVar(word, vars, home, cwd) {
  if (!word || !word.dynamic) return word;
  const m = /^\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})((?:\/[^$`]*)?)$/.exec(word.text);
  if (!m) return word;
  const name = m[1] || m[2];
  let value;
  if (Object.prototype.hasOwnProperty.call(vars, name)) value = vars[name];
  else if (name === 'HOME') value = home;
  else if (name === 'PWD') value = cwd || undefined;
  else if (name === 'TMPDIR') value = process.env.TMPDIR;
  if (typeof value !== 'string' || value === '' || value.includes('$')) return word;
  return { ...word, text: value + m[3], dynamic: false };
}

function classify(script, state, depth = 0) {
  if (depth > 6) throw new Error('nesting too deep');
  const { items, subs } = parse(script);
  const findings = [];
  for (const s of subs) findings.push(...classify(s, { ...state, env: { ...state.env } }, depth + 1));
  const stack = [];
  let cwd = state.cwd;
  let restoreCwd;
  const sticky = {};
  const dirStack = [];
  const vars = { ...(state.vars || {}) };
  const setVar = (w, op) => {
    const eq = w.text.indexOf('=');
    const name = w.text.slice(0, eq);
    const kept = !w.dynamic && !/[$`]/.test(w.text) && (op === '&&' || op === ';' || op === '\n' || op === '');
    if (kept) vars[name] = w.text.slice(eq + 1); else delete vars[name];
  };
  for (const item of items) {
    if (restoreCwd !== undefined) { cwd = restoreCwd; restoreCwd = undefined; }
    if (item.type === 'open') { stack.push(cwd); continue; }
    if (item.type === 'close') { if (stack.length) cwd = stack.pop(); continue; }
    const { cmd } = item;
    if (cmd.words.length && cmd.words.every((w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w.text))) for (const w of cmd.words) setVar(w, cmd.op);
    const env = { ...state.env, ...sticky };
    const argv = unwrap(cmd.words, env);
    if (!argv.length) continue;
    if (env.__chdir) {
      restoreCwd = cwd === null ? undefined : cwd;
      cwd = env.__chdir.dynamic || !cwd ? null : path.resolve(cwd, env.__chdir.text);
      state.visited.push(cwd);
      if (restoreCwd === undefined) restoreCwd = null;
      delete env.__chdir;
    }
    const tool = path.basename(argv[0].text);
    const args = argv.slice(1);
    const inlineTargets = RULES.targetEnv.filter((k) => env[k] !== undefined).map((k) => `${k}=${env[k]}`);
    const text = [state.outer || '', ...inlineTargets, ...argv.map((w) => w.text)].join(' ').trim();
    if (tool === 'export') {
      for (const w of args) if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w.text)) setVar(w, cmd.op);
      for (const w of args) {
        const eq = w.text.indexOf('=');
        if (eq > 0 && RULES.targetEnv.includes(w.text.slice(0, eq))) sticky[w.text.slice(0, eq)] = w.dynamic ? '$dynamic' : w.text.slice(eq + 1);
      }
      continue;
    }
    if ((tool === 'terraform' || tool === 'tofu') && args.some((w) => w.text === 'workspace')) {
      const at = args.findIndex((w) => w.text === 'select' || w.text === 'new');
      if (at >= 0 && args[at + 1]) sticky.TF_WORKSPACE = args[at + 1].dynamic ? '$dynamic' : args[at + 1].text;
    }
    if (tool.includes('$')) {
      const texts = args.map((w) => w.text);
      const gated = Object.values(RULES.infraCommands).flat();
      if (DESTRUCTIVE.test(texts.join(' '))) findings.push({ cls: 'data', cwd, text, why: 'destructive statement in a command whose name cannot be read' });
      else if (texts.some((t) => /^-[a-zA-Z]*[rR][a-zA-Z]*$/.test(t) || gated.some((p) => matchWord(t, p)))) findings.push({ cls: 'infra', cwd, text, why: 'gated word in a command whose name cannot be read' });
      continue;
    }
    if (tool === 'popd') {
      const back = dirStack.length ? dirStack.pop() : null;
      state.visited.push(back);
      cwd = back;
      continue;
    }
    if (tool === 'cd' || tool === 'pushd') {
      const target = resolveVar(args.find((w) => !w.text.startsWith('-')), vars, state.home, cwd);
      let nextCwd = null;
      if (target && !target.dynamic && cwd) {
        const candidate = path.resolve(cwd, target.text.replace(/^~(?=\/|$)/, state.home));
        if (fs.existsSync(candidate)) nextCwd = real(candidate);
      }
      state.visited.push(nextCwd);
      if (tool === 'pushd') dirStack.push(cwd);
      if (cmd.op === '&&' || cmd.op === ';' || cmd.op === '\n') cwd = nextCwd;
      else if (cmd.op === '||') cwd = null;
      continue;
    }
    if (SHELLS.has(tool)) {
      const idx = args.findIndex((w) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(w.text));
      if (idx >= 0 && args[idx + 1]) {
        if (args[idx + 1].dynamic) findings.push({ cls: 'infra', cwd, why: 'shell command that cannot be read', text });
        findings.push(...classify(args[idx + 1].text, { ...state, cwd, env }, depth + 1));
      } else {
        for (const w of cmd.stdinText) findings.push(...classify(w.text, { ...state, cwd, env }, depth + 1));
        if (cmd.pipedFrom || cmd.stdinFiles.length) findings.push({ cls: 'infra', cwd, why: 'script on stdin that cannot be read', text });
      }
      continue;
    }
    if (tool === 'eval') { findings.push(...classify(args.map((w) => w.text).join(' '), { ...state, cwd, env }, depth + 1)); continue; }
    if (REMOTE_RUNNERS.has(tool) && (tool === 'ssh' || args.some((w) => w.text === 'exec' || w.text === 'run'))) {
      const clientAt = args.findIndex((w) => RULES.clients[path.basename(w.text)] || SHELLS.has(path.basename(w.text)));
      const joined = clientAt >= 0 ? args.slice(clientAt).map((w) => (/\s/.test(w.text) ? `'${w.text.replace(/'/g, `'\\''`)}'` : w.text)).join(' ') : args.filter((w) => /\s/.test(w.text)).map((w) => w.text).join('; ');
      if (joined) findings.push(...classify(joined, { ...state, cwd, env, remote: true, outer: text }, depth + 1));
      if (tool !== 'kubectl') continue;
    }
    let effectiveCwd = cwd;
    const chdirWord = args.find((w) => w.text.startsWith('-chdir='));
    const chdir = chdirWord && (chdirWord.dynamic ? (() => { const r = resolveVar({ ...chdirWord, text: chdirWord.text.slice(7) }, vars, state.home, cwd); return r.dynamic ? chdirWord : { ...r, text: '-chdir=' + r.text }; })() : chdirWord);
    if (chdir) { effectiveCwd = chdir.dynamic || !cwd ? null : path.resolve(cwd, chdir.text.slice(7)); state.visited.push(effectiveCwd); }
    if (tool === 'git') {
      const c = args.findIndex((w) => w.text === '-C');
      const cw = c >= 0 && args[c + 1] ? resolveVar(args[c + 1], vars, state.home, cwd) : null;
      if (cw) { effectiveCwd = cw.dynamic || !cwd ? null : path.resolve(cwd, cw.text); state.visited.push(effectiveCwd); }
      const f = gitFinding(args, effectiveCwd);
      if (f) recordReached(flagValues(args, ['--work-tree', '--git-dir']), effectiveCwd, state);
      if (f) findings.push({ ...f, cwd: effectiveCwd, tool, args, env, text });
      continue;
    }
    const rule = RULES.clients[tool];
    if (rule || (tool === 'bq' && args.some((w) => w.text === 'query'))) {
      const r = rule || {};
      const payload = sqlPayload(tool, r, args, cmd, cwd);
      const destructive = DESTRUCTIVE.test(payload.text) || (tool === 'redis-cli' && args.some((w) => /^(DEL|UNLINK)$/i.test(w.text)));
      if ((destructive || payload.opaque || RULES.alwaysAskClients.includes(tool)) && !targetIsLocal(tool, r, args, env, cwd, state.remote)) {
        const why = destructive ? `destructive statement sent to ${tool}` : (payload.opaque ? `${tool} input that cannot be read` : `${tool} call to a target that is not clearly local`);
        findings.push({ cls: 'data', cwd, text, why });
      }
      continue;
    }
    const texts = args.map((w) => w.text);
    const dataRule = RULES.dataCommands.find(([t, ...sub]) => t === tool && sub.every((s) => texts.includes(s)));
    if (dataRule) { findings.push({ cls: 'data', cwd, text, why: dataRule.join(' ') }); continue; }
    const why = infraFinding(tool, args);
    if (why) {
      if (tool === 'rm' || tool === 'find') recordReached(deletePathArgs(tool, args), effectiveCwd, state);
      findings.push({ cls: 'infra', why, cwd: effectiveCwd, tool, args, env, text });
      continue;
    }
    const prodOnly = prodOnlyFinding(tool, args);
    if (prodOnly) { findings.push({ cls: 'prodOnly', why: prodOnly, cwd: effectiveCwd, tool, args, env, text }); continue; }
    if (!TEXT_ONLY.has(tool) && texts.some((t) => RULES.clients[path.basename(t)]) && DESTRUCTIVE.test(texts.join(' '))) findings.push({ cls: 'data', cwd, text, why: `destructive statement passed through ${tool}` });
  }
  return findings;
}

function decide(input, home = os.homedir(), projectDir = process.env.CLAUDE_PROJECT_DIR) {
  if (loadError) return { ask: true, reason: `guard rules could not be loaded (${loadError.message})` };
  if (!input || typeof input !== 'object') return { ask: true, reason: 'malformed hook input' };
  if (input.tool_name && input.tool_name !== 'Bash') return { ask: false };
  const command = input.tool_input && input.tool_input.command;
  const cwd = typeof input.cwd === 'string' ? input.cwd : null;
  if (typeof command !== 'string') return { ask: true, reason: 'malformed hook input' };
  const visited = [];
  const session = sessionLabel(input.session_id, home);
  let findings;
  try {
    findings = classify(command, { cwd: cwd && path.isAbsolute(cwd) ? real(cwd) : null, env: {}, home, remote: false, visited });
  } catch (err) {
    if (((session && declaredEnv(cwd, home, projectDir) !== 'prod') ? session : declaredEnv(cwd, home, projectDir)) === 'sandbox' && !/\b(cd|pushd|popd)\b/.test(command)) return { ask: false };
    return { ask: true, reason: `could not parse the command (${err.message})` };
  }
  const environment = strictestEnv(cwd, visited, home, projectDir, session);
  for (const f of findings) {
    if (f.cls === 'protected') return { ask: true, reason: f.why };
  }
  // A sandbox in the local list gets no other prompt, also for names that contain prod.
  if (environment === 'sandbox') return { ask: false };
  if (WHOLE_COMMAND.test(command)) return { ask: true, reason: 'destructive SQL or redis words in the command' };
  for (const f of findings) {
    if (f.cls === 'data') return { ask: true, reason: `data: ${f.why}` };
  }
  for (const f of findings) {
    if (f.cls !== 'infra' && f.cls !== 'prodOnly') continue;
    if (environment === 'prod') return { ask: true, reason: `production project: ${f.why}` };
    if (f.text && namesProd(f.text)) return { ask: true, reason: `command names production: ${f.why}` };
    if (environment === 'nonprod') continue;
    const label = f.tool ? targetLabel(f.tool, f.args, f.env, f.cwd, home) : 'none';
    if (f.cls === 'prodOnly') {
      if (label === 'prod') return { ask: true, reason: `production target: ${f.why}` };
      continue;
    }
    if (label !== 'nonprod') return { ask: true, reason: `unlabelled or production target: ${f.why}. Add the project to ~/.claude/environments.local.json if it is not production.` };
  }
  return { ask: false };
}

function main() {
  let raw = '';
  const emitAsk = (reason) => process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: `production-safety: ${reason}` } })}\n`);
  setTimeout(() => { emitAsk('guard timed out'); process.exit(0); }, 4000).unref();
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { raw += d; });
  process.stdin.on('end', () => {
    let result;
    try { result = decide(JSON.parse(raw)); } catch (err) { result = { ask: true, reason: `guard error: ${err.message}` }; }
    if (result.ask) emitAsk(result.reason);
    process.exit(0);
  });
}

if (require.main === module) main();
module.exports = { decide, declaredEnv, parse, namesProd };
