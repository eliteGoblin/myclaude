#!/usr/bin/env node
'use strict';

// desktop-vm-guard.js — PreToolUse hook (Bash, Write, Edit).
// Blocks a command or file content that creates a VM with a desktop, enables a UI on a VM,
// or changes this guard, unless an open issue "Desktop VM request: ..." created by the owner of
// REPO is between MIN_HOURS and MAX_HOURS old. Rule and reasons: skills/desktop-vm-guard/SKILL.md.
// Exit 2 + stderr = blocked (Claude sees the message). Unreadable hook input = allow.

const { execFileSync } = require('child_process');

const REPO = 'eliteGoblin/myclaude';
const TITLE = /^desktop vm request:/i;
const MIN_HOURS = 48;
const MAX_HOURS = 168;
const GH_TIMEOUT_MS = 10000;

const RULES = [
  ['a change to the desktop-vm-guard', /desktop-vm-guard/i],
  ['a Linux desktop environment', /\b(ubuntu|kubuntu|xubuntu|lubuntu|ubuntu-mate|ubuntu-budgie|kali)-desktop\b|\btask-[a-z]+-desktop\b|\b(xfce4|lxde|lxqt|gnome-shell|gnome-session|gnome-core|plasma-desktop|kde-plasma-desktop|kde-standard|cinnamon-desktop-environment|mate-desktop-environment|tasksel|lightdm|gdm3|sddm|xinit|startx|xserver-xorg)\b|graphical\.target|server with gui|gnome desktop/i],
  ['remote desktop software', /xrdp|vnc|chrome-remote-desktop|nomachine|nxserver|x2go|xpra|rustdesk|anydesk|teamviewer|guacamole|guacd|kasmweb|webtop|m1k1o\/neko|forwardx11/i],
  ['a Windows VM or cloud desktop', /windows-cloud|windows-sql-cloud|microsoftwindows(server|desktop)|azurerm_windows_virtual_machine|azurerm_virtual_desktop|aws_workspaces|reset-windows-password|get-password-data|desktopvirtualization|\baws\s+(workspaces|appstream)\b/i],
];
const CLOUD_CLI = /\b(gcloud|az|aws)\b/i;
const CREATE_VERB = /\b(create|run-instances|import|bulk)\b/i;
const WINDOWS_WORD = /windows|\bwin(20\d\d|1[01])/i;
const SSH_X11 = /\bssh\b.*\s-[a-zA-Z]*[XY]\b/;

function textOf(toolName, input) {
  if (toolName === 'Bash') return String(input.command || '');
  return [input.file_path, input.content, input.old_string, input.new_string].filter(Boolean).join('\n');
}

// The reason a tool call is guarded, or null when it is not.
function reasonFor(toolName, input) {
  const text = textOf(toolName, input || {});
  const hit = RULES.find(([, re]) => re.test(text));
  if (hit) return hit[0];
  if (toolName !== 'Bash') return null;
  if (CLOUD_CLI.test(text) && CREATE_VERB.test(text) && WINDOWS_WORD.test(text)) return 'a Windows VM or cloud desktop';
  if (SSH_X11.test(text)) return 'X11 forwarding';
  return null;
}

function fetchIssues() {
  return execFileSync('gh', ['api', '-i', `repos/${REPO}/issues?state=open&per_page=100`],
    { encoding: 'utf8', timeout: GH_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] });
}

// raw = `gh api -i` output: status line and headers, an empty line, then the JSON body.
function checkRequest(raw) {
  const split = raw.search(/\r?\n\r?\n/);
  const now = Date.parse((/^date:\s*(.+)$/im.exec(raw.slice(0, split)) || [])[1]);
  const issues = JSON.parse(raw.slice(split));
  if (Number.isNaN(now) || !Array.isArray(issues)) throw new Error('unexpected GitHub response');
  const requests = issues
    .filter((i) => !i.pull_request && TITLE.test(i.title || '') && i.author_association === 'OWNER')
    .map((i) => ({ number: i.number, hours: (now - Date.parse(i.created_at)) / 3600000 }));
  const valid = requests.find((r) => r.hours >= MIN_HOURS && r.hours <= MAX_HOURS);
  if (valid) return { ok: true, status: `issue #${valid.number} is valid` };
  const waiting = requests.filter((r) => r.hours < MIN_HOURS).sort((a, b) => b.hours - a.hours)[0];
  if (waiting) return { ok: false, status: `issue #${waiting.number} is ${Math.floor(waiting.hours)} hours old; ${Math.ceil(MIN_HOURS - waiting.hours)} hours remain` };
  if (requests.length) return { ok: false, status: `the request issue is older than ${MAX_HOURS / 24} days; a new issue starts a new wait` };
  return { ok: false, status: 'no open request issue exists' };
}

function decide(toolName, input, fetch = fetchIssues) {
  const reason = reasonFor(toolName, input);
  if (!reason) return { block: false };
  let request;
  try {
    request = checkRequest(fetch());
  } catch (err) {
    request = { ok: false, status: `GitHub could not be read (${err.message})` };
  }
  if (request.ok) return { block: false };
  return {
    block: true,
    message: `BLOCKED by desktop-vm-guard: this tool call contains ${reason}. Frank's standing decision (2026-12-28): Claude does this only when an open issue "Desktop VM request: <reason>" in ${REPO}, created by the repo owner, is ${MIN_HOURS} hours to ${MAX_HOURS / 24} days old. Status: ${request.status}. Read the skill desktop-vm-guard, report this status to Frank, and stop. Do not reword, split, or wrap the command.`,
  };
}

function main() {
  let payload;
  try {
    payload = JSON.parse(require('fs').readFileSync(0, 'utf8'));
  } catch {
    process.exit(0);
  }
  const result = decide(payload.tool_name, payload.tool_input);
  if (!result.block) process.exit(0);
  process.stderr.write(`${result.message}\n`);
  process.exit(2);
}

if (require.main === module) main();

module.exports = { reasonFor, checkRequest, decide };
