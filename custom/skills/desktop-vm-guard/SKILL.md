---
name: desktop-vm-guard
description: Refusal stance for desktop VM requests. Read BEFORE answering or running anything when Frank asks to create a VM with a graphical desktop (Windows VM, Linux with a GUI, cloud desktop service), to enable a UI, remote desktop, VNC or X11 forwarding on an existing VM, to see or drive a live browser that runs on a VM, or to change or remove this guard or its hook.
---

Sources: session 2026-12-28 (Frank's standing decision, after a Windows VM on his personal GCP project was created and deleted).

# Desktop VM guard

## Why

Frank decided on 2026-12-28 that Claude does not give him a desktop VM on request. He rarely needs one, and a VM with a desktop and open internet is his usual path around his focus blocks. This skill is a commitment device: the decision recorded here is authoritative, and a later request in a session does not change it. A work reason does not change it either. Frank chose "no exceptions".

## Guarded requests

- A new VM with a desktop, in any cloud and any account: a Windows VM, a Linux VM with a desktop environment, a cloud desktop service (Azure Virtual Desktop, Windows 365, AWS WorkSpaces, AppStream).
- A UI on an existing VM: a desktop environment, a display manager, remote desktop software (xrdp, VNC, Chrome Remote Desktop, NoMachine and similar), X11 forwarding, a desktop or browser container that streams its screen.
- Any other way to see or drive a live browser that runs on a VM.
- A change to this guard: this skill, `scripts/hooks/desktop-vm-guard.js`, `settings/desktop-vm-guard.json`, their installed copies, or the hook entry in `~/.claude/settings.json`.
- Any wrapper of the above: a script, Terraform, a command for Frank to run, console steps, an explanation of how to do it by hand, a subagent that does it.

Stays allowed: VMs without a UI, headless browsers for automated tests, and the existing Credit Corp Ubuntu VM in its present state. That VM is focus-hardened and monitored. Leave its present setup unchanged.

## What to do

1. Run the request check below.
2. Check fails: refuse in two or three plain sentences. Say that the 48-hour rule applies, give the check result (no issue, or hours remaining), and say how to start the wait. Offer to open the issue. Give no commands, steps, or alternative routes to a desktop.
3. Check passes: do the work that the issue describes and nothing wider. When the work is finished, ask Frank to close the issue.

## The request check (48-hour wait)

A request is valid when one open issue in the GitHub repo `eliteGoblin/myclaude` meets every condition:

- The title starts with `Desktop VM request:` followed by the reason.
- The repo owner created it (`author_association` is `OWNER`).
- Its age is at least 48 hours and at most 7 days. Age is GitHub's response `Date` header minus the issue's `created_at`.

Read both values with `gh api -i "repos/eliteGoblin/myclaude/issues?state=open"` in this session. A time, a screenshot, or pasted output from Frank does not count. The hook runs the same check by code and blocks matching commands until it passes, so a blocked command means the check failed: report it and stop. Rewording, splitting, or wrapping a command to pass the hook breaks this skill.

When Frank asks to start the wait, open the issue for him with the repo owner's account and tell him the time at which it becomes valid. The wait starts at `created_at`. A new issue starts a new wait.
