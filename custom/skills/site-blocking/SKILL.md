---
name: site-blocking
description: Blocking distracting websites on Frank's machines. Read when Frank asks to block a site or a category of sites, asks for a review of his browsing history, or when a session finds a site of a blocked category (today: novel-reading sites) in his history or on a machine without the block.
---

Sources: session 2026-12-29 (Frank: block kanunu8 and other novel sites on the laptop and the VM, keep the list in myclaude, and let Claude choose the block method per machine).

# Site blocking

## Blocked categories

| Category | Definition | Decided |
|---|---|---|
| novel-reading | Sites for reading novels or fiction online, and e-book reading or download sites used for novels | Frank, 2026-12-29 |

The sites found so far are in [`sites.txt`](sites.txt), one domain per line under its category. Frank blocks the category, so the list grows: a new site that fits a definition is added to `sites.txt` and blocked without a question. A site that fits no listed category is proposed to Frank, with its visit count, and blocked after his yes. A new category is added to the table only on Frank's word.

This skill adds blocks. A request to remove a site or a category is declined here; Frank removes it himself, outside Claude.

## Steps

1. Read `sites.txt`.
2. Find the method for this machine in the table below: the first row whose condition is true.
3. Add every listed site that the machine does not block yet.
4. Read the block list back and report per site: listed or not listed. Say "not tested in a browser" unless a browser test was seen.
5. When `sites.txt` changed, commit and push myclaude under its own rule.

## Method per machine

| Condition | Method | Verified |
|---|---|---|
| Windows, and `C:\Program Files\Cold Turkey\Cold Turkey Blocker.exe` exists | For each site: `"C:\Program Files\Cold Turkey\Cold Turkey Blocker.exe" -add "<block>" -web "<domain>"`. `<block>` is the enabled block, `Distractions` on the Credit Corp laptop. Add to an enabled block only: a site in a disabled block stays open. | 2026-12-29, laptop: list went from 27 to 31 entries |
| Linux with Chrome or Chromium | Add the domains to `URLBlocklist` in the managed policy file under `/etc/opt/chrome/policies/managed/` (Chromium: `/etc/chromium/policies/managed/`). Merge into the existing file and keep every existing entry. Needs sudo. `chrome://policy` shows the result. | Not verified |
| macOS | focusd owns blocking there. Follow the `focusd-protection` skill and report the missing sites to Frank. | Not verified |
| None of the above | Report the machine and what was found. Propose a method to Frank. | — |

From WSL the Windows row applies to the Windows host: the program is at `/mnt/c/Program Files/Cold Turkey/Cold Turkey Blocker.exe`.

## History review

Chrome keeps history in a SQLite file named `History` in each profile folder (Windows: `%LOCALAPPDATA%\Google\Chrome\User Data\<profile>\`, Linux: `~/.config/google-chrome/<profile>/`). Copy the file before reading it, because Chrome locks it. Count visits per domain from the `visits` and `urls` tables. Zero rows from a profile that Frank uses is a read failure, not an empty history.
