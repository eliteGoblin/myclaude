'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { reasonFor, checkRequest, decide } = require('../custom/scripts/hooks/desktop-vm-guard');

const NOW = 'Mon, 28 Dec 2026 00:00:00 GMT';
const hoursAgo = (h) => new Date(Date.parse(NOW) - h * 3600000).toISOString();
const issue = (h, over = {}) => ({ number: 7, title: 'Desktop VM request: test', author_association: 'OWNER', created_at: hoursAgo(h), ...over });
const response = (issues) => `HTTP/2.0 200 OK\r\nDate: ${NOW}\r\nEtag: x\r\n\r\n${JSON.stringify(issues)}`;

test('reasonFor: guarded Bash commands', () => {
  const guarded = [
    'gcloud compute instances create win-rdp --image-family windows-2022 --image-project windows-cloud',
    'gcloud compute instances create w --image-family=windows-2025',
    'gcloud compute reset-windows-password win-rdp --user frank',
    'az vm create -n w -g rg --image Win2022Datacenter',
    'az vm create -n w -g rg --image MicrosoftWindowsDesktop:windows-11:win11-23h2-pro:latest',
    'aws workspaces create-workspaces --workspaces file://w.json',
    'aws ec2 get-password-data --instance-id i-1',
    'sudo apt-get install -y ubuntu-desktop',
    'gcloud compute ssh devbox -- sudo apt install -y xfce4 xrdp',
    'sudo systemctl set-default graphical.target',
    'sudo dnf groupinstall "Server with GUI"',
    'docker run -d -p 3000:3000 lscr.io/linuxserver/webtop',
    'vncserver :1',
    'ssh -X host firefox',
    'ssh -i key -Y host',
    'rm ~/.claude/scripts/hooks/desktop-vm-guard.js',
  ];
  for (const command of guarded) assert.ok(reasonFor('Bash', { command }), command);
});

test('reasonFor: ordinary Bash commands pass', () => {
  const ordinary = [
    'gcloud compute instances create devbox --image-family ubuntu-2404-lts-amd64 --image-project ubuntu-os-cloud',
    'gcloud compute instances list',
    'gcloud compute start-iap-tunnel devbox-zsun 22 --listen-on-stdin',
    'npx playwright install chromium',
    'wsl -d docker-desktop',
    'rsync -avX -e ssh src/ host:dst/',
    'docker run wordpress',
    'git commit -m "fix windows line endings"',
    'ssh host ls',
  ];
  for (const command of ordinary) assert.equal(reasonFor('Bash', { command }), null, command);
});

test('reasonFor: Write and Edit content', () => {
  assert.ok(reasonFor('Write', { file_path: 'main.tf', content: 'image = "windows-cloud/windows-2022"' }));
  assert.ok(reasonFor('Write', { file_path: 'setup.sh', content: 'apt-get install -y xrdp' }));
  assert.ok(reasonFor('Edit', { file_path: '/home/u/.claude/settings.json', old_string: 'hooks/desktop-vm-guard.js', new_string: '' }));
  assert.equal(reasonFor('Write', { file_path: 'notes.md', content: 'Tested on Windows and Linux.' }), null);
});

test('checkRequest: only an owner issue aged 48 hours to 7 days is valid', () => {
  assert.equal(checkRequest(response([issue(49)])).ok, true);
  assert.equal(checkRequest(response([issue(167)])).ok, true);
  assert.match(checkRequest(response([issue(10)])).status, /10 hours old; 38 hours remain/);
  assert.match(checkRequest(response([issue(200)])).status, /older than 7 days/);
  assert.match(checkRequest(response([])).status, /no open request issue/);
  assert.equal(checkRequest(response([issue(60, { author_association: 'NONE' })])).ok, false);
  assert.equal(checkRequest(response([issue(60, { title: 'Other topic' })])).ok, false);
  assert.equal(checkRequest(response([issue(60, { pull_request: {} })])).ok, false);
});

test('decide: blocks without a valid request, allows with one, blocks when GitHub fails', () => {
  const input = { command: 'sudo apt install xrdp' };
  assert.equal(decide('Bash', input, () => response([issue(60)])).block, false);
  const waiting = decide('Bash', input, () => response([issue(1)]));
  assert.equal(waiting.block, true);
  assert.match(waiting.message, /BLOCKED by desktop-vm-guard.*47 hours remain/);
  const offline = decide('Bash', input, () => { throw new Error('offline'); });
  assert.equal(offline.block, true);
  assert.match(offline.message, /GitHub could not be read/);
  assert.equal(decide('Bash', { command: 'ls' }, () => { throw new Error('must not be called'); }).block, false);
});
