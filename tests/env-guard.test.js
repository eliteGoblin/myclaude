'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { decide, declaredEnv } = require('../custom/scripts/hooks/env-guard-fsun');

const HOOK = path.join(__dirname, '..', 'custom', 'scripts', 'hooks', 'env-guard-fsun.js');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'env-guard-')));
const home = path.join(root, 'home');
const dirs = {};
process.env.KUBECONFIG = path.join(root, 'no-kubeconfig');
delete process.env.CLAUDE_PROJECT_DIR;
for (const [name, value] of [['repoSandbox', 'sandbox'], ['repoNonprod', 'nonprod'], ['nonprod', null], ['prod', 'prod'], ['unlabelled', null]]) {
  dirs[name] = path.join(home, 'work', name);
  fs.mkdirSync(path.join(dirs[name], 'sub'), { recursive: true });
  if (value) { fs.mkdirSync(path.join(dirs[name], '.claude')); fs.writeFileSync(path.join(dirs[name], '.claude', 'environment'), `${value}\n`); }
}
dirs.listed = path.join(home, 'work', 'listed');
dirs.listedOld = path.join(home, 'work', 'listed-old');
fs.mkdirSync(path.join(dirs.listed, 'sub'), { recursive: true });
fs.mkdirSync(dirs.listedOld, { recursive: true });
fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
fs.writeFileSync(path.join(home, '.claude', 'environments.local.json'), JSON.stringify({ [dirs.listed]: 'sandbox', [dirs.nonprod]: 'nonprod' }));
fs.mkdirSync(path.join(dirs.unlabelled, 'wsdev', '.terraform'), { recursive: true });
fs.writeFileSync(path.join(dirs.unlabelled, 'wsdev', '.terraform', 'environment'), 'nonprod');
fs.mkdirSync(path.join(dirs.unlabelled, 'wsprod', '.terraform'), { recursive: true });
fs.writeFileSync(path.join(dirs.unlabelled, 'wsprod', '.terraform', 'environment'), 'prod');
fs.writeFileSync(path.join(dirs.listed, 'drop.sql'), 'DROP TABLE users;');
dirs.listedTight = path.join(dirs.listed, 'tight');
fs.mkdirSync(path.join(dirs.listedTight, '.claude'), { recursive: true });
fs.writeFileSync(path.join(dirs.listedTight, '.claude', 'environment'), 'prod');

const asks = (command, where = 'unlabelled') => decide({ tool_name: 'Bash', cwd: dirs[where] || where, tool_input: { command } }, home).ask;

const DATA_COMMANDS = [
  `psql -h db.example.com -c "DROP TABLE users"`,
  `psql "$DATABASE_URL" -c 'TRUNCATE users'`,
  `mysql -h db.example.com -e "DELETE FROM users"`,
  `bq query "DROP SCHEMA x"`,
  `redis-cli -h cache.example.com FLUSHALL`,
  `redis-cli -h cache.example.com flushdb`,
  `mongosh mongodb://db.example.com/app --eval "db.dropDatabase()"`,
  `sqlite3 /srv/app.db "DROP TABLE users"`,
  `aws s3 rm s3://bucket/key`,
  `aws --profile dev s3 rm s3://bucket --recursive`,
  `gsutil rm gs://bucket/key`,
  `gcloud storage rm gs://bucket/key`,
  `bq rm -f ds.table`,
  `az storage blob delete --name x -c y`,
  `cd sub && psql -h db.example.com -c "DROP DATABASE app"`,
  `PGPASSWORD=x psql -h db.example.com -c "DROP TABLE t"`,
  `echo "DROP TABLE t" | psql -h db.example.com`,
  `psql -h db.example.com <<SQL\nDROP TABLE t;\nSQL`,
  `bash -c "psql -h db.example.com -c 'DROP TABLE t'"`,
  `ssh host "psql -h localhost -c 'DROP TABLE t'"`,
  `psql -h db.example.com -c "DROP/**/TABLE t"`,
  `echo $(psql -h db.example.com -c "DROP TABLE t")`,
  `generate | psql -h db.example.com`,
];

const CASES = [
  // Data destruction asks everywhere except a sandbox in the local list.
  ...['repoSandbox', 'repoNonprod', 'nonprod', 'prod', 'unlabelled', 'listedOld'].flatMap((env) => DATA_COMMANDS.map((c) => [c, env, true])),
  // A sandbox in the machine-local list gets no data prompts.
  ...DATA_COMMANDS.map((c) => [c, 'listed', false]),
  [`psql -h prod-db.example.com -c "DROP TABLE t"`, 'listed', false],
  [`aws --profile production s3 rm s3://bucket/key`, 'listed', false],
  [`cd ../unlabelled && psql -h db.example.com -c "DROP TABLE t"`, 'listed', true],
  // SQL text that is not executed, and SQL to a local target.
  [`cat > t.py <<'EOF'\nsql = "DROP TABLE users; DELETE FROM x; TRUNCATE y"\nEOF`, 'listed', false],
  [`cat > t.py <<'EOF'\nsql = "DROP TABLE users"\nEOF`, 'unlabelled', true],
  [`echo "DROP TABLE users"`, 'prod', true],
  [`grep -r "DELETE FROM" src`, 'unlabelled', true],
  [`grep -r "DELETE FROM" src`, 'listed', false],
  [`git commit -m "remove DROP TABLE from psql docs"`, 'unlabelled', true],
  [`git commit -m "remove DROP TABLE from psql docs"`, 'listed', false],
  [`psql -h localhost -c "DROP TABLE users"`, 'unlabelled', true],
  [`psql -h localhost -c "DROP TABLE users"`, 'listed', false],
  [`psql -h localhost -c "SELECT 1"`, 'unlabelled', false],
  [`redis-cli -h 127.0.0.1 GET k`, 'unlabelled', false],
  [`sqlite3 /tmp/x/test.db "SELECT 1"`, 'unlabelled', false],
  [`psql postgres://u:p@127.0.0.1:5432/app -c "TRUNCATE t"`, 'prod', true],
  [`redis-cli -h 127.0.0.1 FLUSHALL`, 'unlabelled', true],
  [`sqlite3 /tmp/x/test.db "DROP TABLE t"`, 'unlabelled', true],
  [`sqlite3 :memory: "DROP TABLE t"`, 'unlabelled', true],
  [`psql -h db.example.com -c "SELECT 1"`, 'unlabelled', true],
  [`psql -h db.example.com -c "SELECT 1"`, 'nonprod', true],
  [`psql -h db.example.com -c "SELECT 1"`, 'listed', false],
  [`mysql -h db.example.com -e "SELECT 1"`, 'unlabelled', true],
  [`redis-cli -h cache.example.com GET k`, 'unlabelled', true],
  [`bq query "SELECT 1"`, 'unlabelled', true],
  [`psql -h db.example.com -f drop.sql`, 'listed', false],
  [`psql -h evil.example.com -h localhost -c "DROP TABLE t"`, 'unlabelled', true],
  [`sqlite3 /tmp/../srv/app.db "DROP TABLE t"`, 'unlabelled', true],
  // Infrastructure.
  [`terraform apply -auto-approve`, 'listed', false],
  [`terraform apply -auto-approve`, 'listed', false],
  [`terraform apply -auto-approve`, 'nonprod', false],
  [`terraform apply -auto-approve`, 'prod', true],
  [`terraform apply -auto-approve`, 'unlabelled', true],
  [`terraform apply -var-file=prod.tfvars`, 'listed', false],
  [`terraform apply`, path.join(home, 'work', 'unlabelled', 'wsdev'), true],
  [`terraform apply`, path.join(home, 'work', 'unlabelled', 'wsprod'), true],
  [`TF_WORKSPACE=production terraform apply`, 'nonprod', true],
  [`TF_WORKSPACE=dev terraform destroy`, 'unlabelled', false],
  [`terraform plan`, 'unlabelled', false],
  [`cd sub && terraform apply`, 'listed', false],
  [`cd ../unlabelled && terraform apply`, 'listed', true],
  [`(cd ../listed); terraform apply`, 'unlabelled', true],
  [`cd "$X" && terraform apply`, 'listed', true],
  [`terraform apply`, 'listedOld', true],
  [`kubectl delete pod x`, 'listed', false],
  [`kubectl --context prod-east delete pod x`, 'listed', false],
  [`kubectl --context dev-east delete pod x`, 'unlabelled', false],
  [`kubectl delete pod x`, 'unlabelled', true],
  [`kubectl get pods`, 'unlabelled', false],
  [`helm uninstall x`, 'nonprod', false],
  [`gcloud iam roles list --project live-app`, 'listed', false],
  [`aws --profile production iam list-users`, 'nonprod', true],
  [`aws iam list-users`, 'unlabelled', true],
  [`gh release create v1`, 'listed', false],
  [`gh release create v1`, 'unlabelled', true],
  [`npm publish`, 'listed', false],
  [`npm publish`, 'unlabelled', true],
  [`git reset --hard HEAD~1`, 'listed', false],
  [`git reset --hard HEAD~1`, 'unlabelled', true],
  [`rm -r build`, 'listed', false],
  [`rm -r build`, 'unlabelled', true],
  // Review regressions.
  [`psql -h db.example.com -Atc "DELETE FROM t"`, 'unlabelled', true],
  [`psql -h db.example.com -XAtqc "$SQL"`, 'unlabelled', true],
  [`mysql -h db.example.com -Ne "DROP TABLE t"`, 'unlabelled', true],
  [`psql -h db.example.com -c "SELECT '/*'; DROP TABLE a; SELECT '*/'"`, 'unlabelled', true],
  [`mysql -h db.example.com -e "/*!50000 DROP TABLE a*/"`, 'unlabelled', true],
  [`psql "postgresql://localhost/db?host=db.example.com" -c "DROP TABLE a"`, 'unlabelled', true],
  [`psql "host=localhost host = db.example.com" -c "DROP TABLE a"`, 'unlabelled', true],
  [`psql "host=localhost hostaddr=10.1.2.3" -c "DROP TABLE a"`, 'unlabelled', true],
  [`PGHOSTADDR=10.1.2.3 psql -h localhost -c "DROP TABLE a"`, 'unlabelled', true],
  [`psql -h db.example.com -c "\\i drop.sql"`, 'unlabelled', true],
  [`sqlite3 -cmd "DROP TABLE t" /srv/data.db`, 'unlabelled', true],
  [`sqlite3 /srv/data.db ".read x.sql"`, 'unlabelled', true],
  [`clickhouse-client -h db.example.com -q "ALTER TABLE t DELETE WHERE 1"`, 'unlabelled', true],
  [`mongosh --host db.example.com --eval "db.u.remove({})"`, 'unlabelled', true],
  [`redis-cli -h cache.example.com del k`, 'unlabelled', true],
  [`stdbuf -o0 psql -h db.example.com -c "DROP TABLE a"`, 'unlabelled', true],
  [`parallel psql -h db.example.com -c "DROP TABLE a"`, 'unlabelled', true],
  [`aws s3 sync . s3://b --delete`, 'nonprod', true],
  [`aws s3api put-bucket-lifecycle-configuration --bucket b`, 'nonprod', true],
  [`ssh live-db.example.com psql -c "DELETE FROM t"`, 'listed', false],
  [`kubectl exec -n prod pod -- psql -c "DELETE FROM t"`, 'listed', false],
  [`kubectl apply -f x.yaml --context prod`, 'listed', false],
  [`helm upgrade r c --kube-context prod`, 'nonprod', true],
  [`kubectl rollout restart deploy/x --context prod`, 'unlabelled', true],
  [`kubectl apply -f x.yaml --context dev`, 'unlabelled', false],
  [`kubectl apply -f x.yaml`, 'listed', false],
  [`terraform state rm x`, 'unlabelled', true],
  [`terraform state list`, 'unlabelled', false],
  [`terraform import a b`, 'unlabelled', true],
  [`aws ec2 terminate-instances --instance-ids i-1`, 'unlabelled', true],
  [`pnpm publish`, 'unlabelled', true],
  [`X=terraform; $X destroy`, 'unlabelled', true],
  [`$(echo tool) -r /data`, 'unlabelled', true],
  [`"$PY" script.py`, 'unlabelled', false],
  [`env -C ../unlabelled terraform destroy`, 'listed', true],
  [`env -C ../unlabelled true; terraform apply`, 'listed', true],
  [`terraform workspace select production && terraform apply`, 'nonprod', true],
  [`terraform workspace select live2 && terraform apply`, path.join(home, 'work', 'unlabelled', 'wsdev'), true],
  [`export AWS_PROFILE=production; aws iam list-users`, 'listed', false],
  // A repo's own files never relax anything.
  ...['repoSandbox', 'repoNonprod'].flatMap((env) => [
    `terraform apply`, `kubectl delete ns x`, `aws iam delete-user --user-name x`, `npm publish`, `git reset --hard`, `rm -r ~/important`,
  ].map((c) => [c, env, true])),
  [`terraform apply`, 'listedTight', true],
  [`psql -h db.example.com -c "SELECT 1"`, 'listedTight', true],
  // Whole-command scan outside a sandbox.
  [`python3 -c "c.execute('DROP TABLE t')"`, 'unlabelled', true],
  [`python3 -c "c.execute('DROP TABLE t')"`, 'nonprod', true],
  [`python3 -c "c.execute('DROP TABLE t')"`, 'listed', false],
  [`curl -d "DELETE FROM t" https://db.example.com`, 'unlabelled', true],
  [`node run.js "ALTER TABLE t ADD c int"`, 'unlabelled', true],
  [`node run.js "ALTER TABLE t ADD c int"`, 'listed', false],
  // Directory changes: the strictest environment applies.
  [`pushd ${dirs.listed}; popd; psql -h db.example.com -c "SELECT 1"`, 'unlabelled', true],
  [`cd ${dirs.listed} && terraform apply`, 'unlabelled', true],
  [`cd ${dirs.unlabelled}; cd ${dirs.listed}; terraform apply`, 'listed', true],
  [`pushd sub; popd; terraform apply`, 'listed', false],
  [`popd; terraform apply`, 'listed', true],
  [`bash -c "cd ${dirs.unlabelled}"; terraform apply`, 'listed', true],
  [`git -C ${dirs.unlabelled} reset --hard`, 'listed', true],
  // A sandbox in the local list: names that contain prod do not ask; leaving the sandbox does.
  [`terraform apply -target=azurerm_resource_group.rg-lyubishchev-prod`, 'listed', false],
  [`TF_WORKSPACE=prod terraform destroy`, 'listed', false],
  [`az group delete -n rg-app-prod`, 'listed', false],
  [`cd ${dirs.unlabelled} && terraform apply -var-file=prod.tfvars`, 'listed', true],
  [`cd ${dirs.prod} && kubectl delete pod x`, 'listed', true],
  [`terraform apply -var-file=prod.tfvars`, 'nonprod', true],
  // Path arguments that reach outside the sandbox.
  [`rm -r ${dirs.unlabelled}/sub`, 'listed', true],
  [`rm -r -- ${dirs.unlabelled}/sub`, 'listed', true],
  [`rm -r ../unlabelled/sub`, 'listed', true],
  [`rm -r ~/x`, 'listed', true],
  [`find ${dirs.unlabelled} -delete`, 'listed', true],
  [`find -L ${dirs.unlabelled} -delete`, 'listed', true],
  [`find ${dirs.unlabelled} -exec rm {} +`, 'listed', true],
  [`git --work-tree=${dirs.unlabelled} reset --hard`, 'listed', true],
  [`git --work-tree ${dirs.unlabelled} reset --hard`, 'listed', true],
  [`git --git-dir=${dirs.unlabelled}/.git reset --hard`, 'listed', true],
  [`git --git-dir=../unlabelled/.git reset --hard`, 'listed', true],
  [`rm -r sub`, 'listed', false],
  [`rm -r ${dirs.listed}/sub`, 'listed', false],
  [`rm -r ../listed/sub`, 'listed', false],
  [`find . -delete`, 'listed', false],
  [`find ${dirs.listed}/sub -delete`, 'listed', false],
  [`git --work-tree=${dirs.listed} reset --hard`, 'listed', false],
  [`find ${dirs.unlabelled} -name x; terraform apply`, 'listed', false],
  // Force push.
  [`git push --force origin feature/x`, 'listed', false],
  [`git push --force origin feature/x`, 'unlabelled', true],
  [`git push --force origin main`, 'listed', true],
  [`git push --force origin main`, 'listed', true],
  [`git push -f origin master`, 'nonprod', true],
  [`git push origin +main`, 'listed', true],
  [`git push --force-with-lease origin HEAD:release/1.2`, 'listed', true],
  [`git push origin :main`, 'listed', true],
  [`git push --mirror origin`, 'listed', true],
  [`git push origin feature/x`, 'unlabelled', false],
];

CASES.forEach(([command, where, expected], index) => {
  test(`#${index} ${expected ? 'asks' : 'silent'} [${path.basename(where)}] ${command.replace(/\n/g, ' ')}`, () => {
    assert.equal(asks(command, where), expected);
  });
});

test('environment: registry matches on a path boundary only', () => {
  assert.equal(declaredEnv(path.join(dirs.listed, 'sub'), home), 'sandbox');
  assert.equal(declaredEnv(dirs.listedOld, home), 'unlabelled');
});

test('environment: a repo file declares only prod', () => {
  assert.equal(declaredEnv(dirs.repoSandbox, home), 'unlabelled');
  assert.equal(declaredEnv(dirs.repoNonprod, home), 'unlabelled');
  assert.equal(declaredEnv(dirs.prod, home), 'prod');
  assert.equal(declaredEnv(dirs.listedTight, home), 'prod');
  assert.equal(declaredEnv(dirs.nonprod, home), 'nonprod');
});

const hookInput = JSON.stringify({ tool_name: 'Bash', cwd: '/', tool_input: { command: 'ls' } });
const askOf = (stdout) => JSON.parse(stdout).hookSpecificOutput.permissionDecision;

for (const [name, rules] of [['missing', null], ['invalid JSON', '{'], ['incomplete', '{"destructive":"x","wholeCommandScan":"y"}'], ['bad regex', '{"destructive":"(","wholeCommandScan":"y"}']]) {
  test(`fail safe: ${name} rules file asks`, () => {
    const d = fs.mkdtempSync(path.join(root, 'rules-'));
    fs.copyFileSync(HOOK, path.join(d, 'env-guard-fsun.js'));
    if (rules !== null) fs.writeFileSync(path.join(d, 'env-guard-rules.json'), rules);
    const run = spawnSync('node', [path.join(d, 'env-guard-fsun.js')], { input: hookInput, encoding: 'utf8' });
    assert.equal(run.status, 0);
    assert.equal(askOf(run.stdout), 'ask');
  });
}

// The hook is no longer wired in settings (Frank, 2026-12-30: no permission prompts); the script tests above remain.

test('environment: invalid file value is unlabelled', () => {
  const d = path.join(home, 'work', 'bad');
  fs.mkdirSync(path.join(d, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(d, '.claude', 'environment'), 'whatever');
  assert.equal(declaredEnv(d, home), 'unlabelled');
});

test('environment: a declaration in the home directory does not apply to all projects', () => {
  fs.writeFileSync(path.join(home, '.claude', 'environment'), 'sandbox');
  try { assert.equal(declaredEnv(dirs.unlabelled, home), 'unlabelled'); } finally { fs.unlinkSync(path.join(home, '.claude', 'environment')); }
});

test('fail safe: parse error asks unless the local list declares a sandbox', () => {
  assert.equal(asks(`echo "unterminated`, 'unlabelled'), true);
  assert.equal(asks(`echo "unterminated`, 'prod'), true);
  assert.equal(asks(`echo "unterminated`, 'repoSandbox'), true);
  assert.equal(asks(`cd /x; echo "unterminated`, 'listed'), true);
  assert.equal(asks(`echo "unterminated`, 'listed'), false);
});

test('fail safe: malformed input asks', () => {
  assert.equal(decide(null, home).ask, true);
  assert.equal(decide({ tool_name: 'Bash', tool_input: {} }, home).ask, true);
  const run = spawnSync('node', [HOOK], { input: 'not json', encoding: 'utf8' });
  assert.equal(run.status, 0);
  assert.equal(JSON.parse(run.stdout).hookSpecificOutput.permissionDecision, 'ask');
});

test('hook process: emits ask for a real drop and nothing for a harmless command', () => {
  const env = { ...process.env, HOME: home };
  const ask = spawnSync('node', [HOOK], { env, encoding: 'utf8', input: JSON.stringify({ tool_name: 'Bash', cwd: dirs.unlabelled, tool_input: { command: 'psql -h db.example.com -c "DROP TABLE t"' } }) });
  assert.equal(JSON.parse(ask.stdout).hookSpecificOutput.permissionDecision, 'ask');
  const quiet = spawnSync('node', [HOOK], { env, encoding: 'utf8', input: JSON.stringify({ tool_name: 'Bash', cwd: dirs.listed, tool_input: { command: 'terraform apply' } }) });
  assert.equal(quiet.stdout, '');
});

// ---- Worktrees, session scratchpad, subagents: the real hook script with real input ----

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd, stdio: 'ignore' });
const repos = {};
for (const name of ['wtPersonal', 'wtNonprod', 'wtProd', 'wtUnlabelled']) {
  const main = path.join(home, 'work', name);
  fs.mkdirSync(main, { recursive: true });
  git(main, 'init', '-q');
  git(main, 'commit', '-q', '--allow-empty', '-m', 'x');
  const tree = path.join(home, 'trees', `${name}-feature`);
  git(main, 'worktree', 'add', '-q', tree, '-b', 'feature');
  repos[name] = { main, tree: fs.realpathSync(tree) };
}
fs.writeFileSync(path.join(repos.wtProd.main, 'prod.txt'), '');
fs.mkdirSync(path.join(repos.wtProd.main, '.claude'));
fs.writeFileSync(path.join(repos.wtProd.main, '.claude', 'environment'), 'prod');
fs.writeFileSync(path.join(home, '.claude', 'environments.local.json'), JSON.stringify({
  [dirs.listed]: 'sandbox', [dirs.nonprod]: 'nonprod', [repos.wtPersonal.main]: 'personal', [repos.wtNonprod.main]: 'nonprod', [repos.wtProd.main]: 'prod',
}));
const scratch = path.join(root, 'claude-1002', 's', 'scratchpad');
fs.mkdirSync(scratch, { recursive: true });

// Runs the installed-style hook process the way Claude Code does: JSON on stdin, HOME and CLAUDE_PROJECT_DIR in the environment.
const hook = (cwd, command, project, extra = {}) => {
  const env = { ...process.env, HOME: home };
  delete env.CLAUDE_PROJECT_DIR;
  if (project) env.CLAUDE_PROJECT_DIR = project;
  const run = spawnSync('node', [HOOK], { env, encoding: 'utf8', input: JSON.stringify({ tool_name: 'Bash', cwd, tool_input: { command }, ...extra }) });
  assert.equal(run.status, 0);
  return run.stdout ? JSON.parse(run.stdout).hookSpecificOutput.permissionDecision : 'allow';
};
const DB = 'psql -h db.example.com -c "select 1"';
const P = repos.wtPersonal;

test('personal project: data, infra and release commands do not ask', () => {
  for (const c of [DB, 'terraform apply', 'az group delete -n x', 'gh release create v1', 'kubectl delete pod x']) assert.equal(hook(P.main, c), 'allow', c);
});

test('worktree of a personal project outside its folder is not outside the sandbox', () => {
  for (const c of [DB, 'terraform apply', 'gh release create v1']) assert.equal(hook(P.tree, c), 'allow', c);
});

test('cd into a worktree of the same project does not ask; cd into an unlabelled repo does', () => {
  assert.equal(hook(P.main, `cd ${P.tree} && terraform apply`), 'allow');
  assert.equal(hook(scratch, `cd ${P.tree} && gh release create v1`, P.main), 'allow');
  assert.equal(hook(P.main, `cd ${repos.wtUnlabelled.tree} && terraform apply`), 'ask');
});

test('session scratchpad takes the label of the session project', () => {
  for (const c of [DB, 'terraform apply']) assert.equal(hook(scratch, c, P.main), 'allow', c);
  assert.equal(hook(scratch, 'terraform apply', P.tree), 'allow');
  assert.equal(hook(scratch, 'terraform apply', repos.wtProd.main), 'ask');
  assert.equal(hook(scratch, 'terraform apply', repos.wtUnlabelled.main), 'ask');
  assert.equal(hook(scratch, 'terraform apply'), 'ask');
});

test('the word prod in a path or branch name does not ask in a personal project', () => {
  assert.equal(hook(P.main, 'git checkout prod-fix && terraform apply'), 'allow');
  assert.equal(hook(P.tree, 'terraform -chdir=infra/azure/prod apply'), 'allow');
  assert.equal(hook(P.main, 'terraform apply -var-file=prod.tfvars'), 'allow');
});

test('subagent: same decision from a worktree or scratchpad cwd', () => {
  const sub = { agent_id: 'a1', agent_type: 'general-purpose' };
  assert.equal(hook(P.tree, 'terraform apply', P.main, sub), 'allow');
  assert.equal(hook(scratch, DB, P.main, sub), 'allow');
  assert.equal(hook(repos.wtUnlabelled.tree, 'terraform apply', undefined, sub), 'ask');
});

test('unlabelled project and its worktree ask', () => {
  for (const where of [repos.wtUnlabelled.main, repos.wtUnlabelled.tree]) for (const c of [DB, 'terraform apply']) assert.equal(hook(where, c), 'ask', c);
});

test('prod project and its worktree ask', () => {
  for (const where of [repos.wtProd.main, repos.wtProd.tree]) for (const c of [DB, 'terraform apply', 'gh release create v1']) assert.equal(hook(where, c), 'ask', c);
});

test('nonprod project and its worktree: data asks, infrastructure does not', () => {
  const N = repos.wtNonprod;
  for (const where of [N.main, N.tree]) { assert.equal(hook(where, DB), 'ask'); assert.equal(hook(where, 'terraform apply'), 'allow'); }
  assert.equal(hook(scratch, DB, N.main), 'ask');
  assert.equal(hook(scratch, 'terraform apply', N.main), 'allow');
});

test('personal project: a command that names a real production target does not ask; a protected force push does', () => {
  assert.equal(hook(P.main, 'aws --profile production s3 rm s3://bucket/key'), 'allow');
  assert.equal(hook(P.tree, 'kubectl --context prod delete pod x'), 'allow');
  for (const where of [P.main, P.tree, scratch]) {
    assert.equal(hook(where, 'git push --force origin main', P.main), 'ask');
    assert.equal(hook(where, 'git push origin :release/1.0', P.main), 'ask');
  }
  assert.equal(hook(P.tree, 'git push --force origin feature'), 'allow');
});

test('a forged .git file does not borrow the label of a personal project', () => {
  const fake = path.join(home, 'work', 'forged');
  fs.mkdirSync(fake, { recursive: true });
  const gitdir = fs.readdirSync(path.join(P.main, '.git', 'worktrees')).map((n) => path.join(P.main, '.git', 'worktrees', n))[0];
  fs.writeFileSync(path.join(fake, '.git'), `gitdir: ${gitdir}\n`);
  assert.equal(hook(fake, 'terraform apply'), 'ask');
});

test('an error in the guard still asks', () => {
  assert.equal(hook(P.main, 'echo "unterminated && terraform apply'), 'allow');
  assert.equal(hook(repos.wtUnlabelled.main, 'echo "unterminated'), 'ask');
});

// ---- Session label ----

const labelSession = (id, label, at = Date.now()) => {
  fs.mkdirSync(path.join(home, '.claude', 'session-env'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'session-env', id), `${label} ${at}\n`);
};

test('session label: a labelled session is quiet everywhere, another session in the same folder asks', () => {
  labelSession('sess-a', 'personal');
  const U = repos.wtUnlabelled;
  for (const c of [DB, 'terraform apply']) {
    assert.equal(hook(U.main, c, undefined, { session_id: 'sess-a' }), 'allow', c);
    assert.equal(hook(U.tree, c, undefined, { session_id: 'sess-a' }), 'allow', c);
    assert.equal(hook(U.main, c, undefined, { session_id: 'sess-b' }), 'ask', c);
    assert.equal(hook(U.main, c), 'ask', c);
  }
  assert.equal(hook(U.main, `cd ${repos.wtUnlabelled.tree} && terraform apply`, undefined, { session_id: 'sess-a' }), 'allow');
});

test('session label: never lowers a prod repository, and the protected force push still asks', () => {
  labelSession('sess-p', 'personal');
  assert.equal(hook(repos.wtProd.main, 'terraform apply', undefined, { session_id: 'sess-p' }), 'ask');
  assert.equal(hook(repos.wtProd.tree, DB, undefined, { session_id: 'sess-p' }), 'ask');
  assert.equal(hook(repos.wtUnlabelled.main, `cd ${repos.wtProd.main} && terraform apply`, undefined, { session_id: 'sess-p' }), 'ask');
  assert.equal(hook(repos.wtUnlabelled.main, 'git push --force origin main', undefined, { session_id: 'sess-p' }), 'ask');
  const fileProd = path.join(home, 'work', 'fileprod');
  fs.mkdirSync(path.join(fileProd, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(fileProd, '.claude', 'environment'), 'prod');
  assert.equal(hook(fileProd, 'terraform apply', undefined, { session_id: 'sess-p' }), 'ask');
});

test('session label: nonprod session asks for data only; expired, future and malformed labels count for nothing', () => {
  labelSession('sess-n', 'nonprod');
  assert.equal(hook(repos.wtUnlabelled.main, 'terraform apply', undefined, { session_id: 'sess-n' }), 'allow');
  assert.equal(hook(repos.wtUnlabelled.main, DB, undefined, { session_id: 'sess-n' }), 'ask');
  labelSession('sess-old', 'personal', Date.now() - 25 * 3600 * 1000);
  labelSession('sess-future', 'personal', Date.now() + 3600 * 1000);
  labelSession('sess-bad', 'prodish');
  for (const id of ['sess-old', 'sess-future', 'sess-bad', '../sess-a']) assert.equal(hook(repos.wtUnlabelled.main, 'terraform apply', undefined, { session_id: id }), 'ask', id);
});

test('myclaude env: labels the main repository from a worktree, and one session', () => {
  const claudeHome = path.join(root, 'cli-home');
  const run = (...args) => spawnSync('node', [path.join(__dirname, '..', 'myclaude.js'), 'env', ...args], { env: { ...process.env, MYCLAUDE_CLAUDE_HOME: claudeHome, CLAUDE_CODE_SESSION_ID: 'sess-cli' }, encoding: 'utf8' });
  assert.equal(run('personal', repos.wtUnlabelled.tree).status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(claudeHome, 'environments.local.json'), 'utf8')), { [repos.wtUnlabelled.main]: 'personal' });
  assert.equal(run('nonprod', '--session').status, 0);
  assert.match(fs.readFileSync(path.join(claudeHome, 'session-env', 'sess-cli'), 'utf8'), /^nonprod \d+/);
  assert.notEqual(run('prod', '--session').status, 0);
  assert.notEqual(run('bogus').status, 0);
});

// ---- cd to a directory given by a variable ----

test('cd with a variable: a literal assignment earlier in the command is resolved, anything else stays unknown', () => {
  const Q = `node reset.cjs "DELETE FROM t"`;
  const sb = P.tree;
  const from = P.main;
  assert.equal(hook(from, `cd ${sb}; ${Q}`), 'allow');
  for (const c of [`S=${sb}; cd $S; ${Q}`, `S="${sb}"; cd "$S" && ${Q}`, `export S=${sb}; cd \${S}; ${Q}`, `S=/x; S=${sb}; cd $S; ${Q}`, `S=${sb} && pushd $S && ${Q}`]) assert.equal(hook(from, c), 'allow', c);
  assert.equal(hook(from, `HOME=${sb}; cd $HOME; ${Q}`), 'allow');
  for (const where of [dirs.prod, dirs.unlabelled]) assert.equal(hook(from, `S=${where}; cd $S; ${Q}`), 'ask', where);
  assert.equal(hook(from, `S=${sb}; S=${dirs.prod}; cd $S; ${Q}`), 'ask');
  for (const c of [`cd $(mktemp -d); ${Q}`, `cd $UNKNOWN; ${Q}`, `S=$(mktemp -d); cd $S; ${Q}`, `S=$OTHER; cd $S; ${Q}`, `cd $S; ${Q}`]) assert.equal(hook(from, c), 'ask', c);
  assert.equal(hook(from, `D=${sb}; cd "$D" && psql -c "DELETE FROM t"`), 'allow');
});
