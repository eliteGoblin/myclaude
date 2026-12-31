---
id: C009
type: complaint
title: Replies stay long - status tables, not-verified lists, repeated pending decisions
date: 2026-12-31
status: OPEN
failure: F2
---

## Frank said

> these answer always too wordy, and waste human time

> too fucking versbose summary a few sentce

> your answer should match 3-5 size of my Q

Said in this order in a work session on 2026-12-30 and 2026-12-31.

## Claude replied

> excerpt: not captured at the time. The session agent reported this pattern; the replies themselves were not copied. [removed: work detail]

- Status replies of 10 to 20 lines, with tables and several bold section headings.
- Lists of "not verified" and "not exercised" items that Frank did not ask for.
- The same pending decision, written in full, in 6 messages in a row.
- A yes/no question of the form "does [removed: work detail] load from the backup store when the primary store is down?" got "Yes, partly" plus 4 bullets. The answer Frank wanted was one sentence.

## Expected

1. A reply is at most 3 to 5 times as long as Frank's question, counted in words. A yes/no question gets one sentence that starts with "Yes" or "No".
2. A status reply is at most 3 short lines: what is done, what is next, what Frank must do. No table, no bold section headings.
3. A "not verified" or "not exercised" note is at most one line, and only when Frank will act on the unverified part. The full list comes only when Frank asks.
4. A decision that waits for Frank is written in full once. Later replies refer to it in at most one line.

This is a repeat of C001, C006, C007 and C008 (all F2). It adds three shapes that the earlier items do not cover: status replies, unrequested verification lists, and a repeated pending decision. It also adds a number from Frank: 3 to 5 times the size of the question.

## Findings on the machine of this session

Each line names its source. Checked 2026-12-31 on the machine where the session ran.

- FACT: the installed `~/.claude/rules/frank/philosophy.md` has none of the earlier F2 fixes. `grep -c` for "Stance first", "Dense gist" and "Before sending, delete" gives 0 in the installed file and 1 in `origin/main` (dc82d1c).
- FACT: the myclaude checkout on that machine has no common history with `origin/main` (`git merge-base main origin/main` prints nothing; `git status -sb` says "ahead 89, behind 37"). `requirements/complaints/` and the `complaints` command do not exist in that checkout.
- FACT: 14 always-on rule files with 1,031 lines are installed there (`wc -l ~/.claude/rules/frank/*.md ~/.claude/rules/common/*.md`). The budget in `docs/INVENTORY.md` is 4 files and 400 lines. Four superseded files are still loaded: `preferences.md`, `critical-verification.md` and `learn-from-mistakes.md` were merged into `philosophy.md`, and `pr-workflow.md` became the `pr-workflow` skill. So the rules that ask for labels and for "not exercised" lists are loaded twice, and the older copy has no length limit.
- FACT: `"outputStyle": "Concise"` (`custom/settings/output-style.json`) is not installed there. `grep outputStyle ~/.claude/settings.json` finds nothing; `node myclaude.js diff` in that checkout reports `MISSING custom settings/output-style.json`.
- FACT: the checks fail on that installed config. `node myclaude.js complaints check C007 C009` (run from a clone of `origin/main`, claude 2.1.358, not recorded): C007, which is FIXED-VERIFIED, fails 0/3 (`maxLines` 4 and 5 > 3; no stance label in 3 of 3 runs). C009 fails 0/3 (`maxLines` 6, 6 and 5 > 2).
- INFERENCE (not verified): this is the same cause as C007 pattern 2 (2026-11-22) and pattern 3 (2026-12-19): the fixes are in the repo and are not installed on the machine. In the two C007 repeats of 2026-11-22 and 2026-12-19, and in this complaint, the fix text was not installed where the complaint happened.
- INFERENCE (not verified): the rules also conflict, and length wins. The old `philosophy.md` §1 ("about 5 short lines") was installed in that session and was not followed. The texts that push length are listed below.

## Rule texts that conflict with short replies

Quoted from `custom/rules/frank/philosophy.md` and `production-safety.md` on `origin/main` (dc82d1c).

| Text | Effect on a reply |
|---|---|
| §5.6 "Present with evidence and confidence. Give the conclusion, the commands or sources, the confidence, what could not be verified, and bounds" and "Every step applies, or is waived with the reason stated." | A "not verified" list in the reply. §5 applies to any task that "produces a number or a 'safe to X' that Frank will act on", which is most work in a release or production session. |
| §7 "If end-to-end verification cannot be completed, list each checkpoint that was not exercised and why, and hand it back." and "run it or write NOT VERIFIED" | A "not exercised" list in every status reply. The Stop hook `stop-verify-gate-fsun.js` also asks for the words "NOT VERIFIED". |
| §4 "Each one cites its source", the FACT / INFERENCE / ASSUMPTION labels, and "**Your decision:** ... **My concern:** ... **My suggestion:**" | Bold labelled sections. §4 already says "Citations stay short and do not make the answer longer (§1)"; the stale `critical-verification.md` copy has no such limit. |
| §10 "Report results, not permission requests: what you did and what is left." | A full status report after each step. |
| §1 "Longer output only when Frank asks for a plan, design, or document, or when a production-safety gate needs it." with production-safety "state: **what** you're about to run, **where** (env + target), **why**, and **what's not reversible**" and "What ran, where, and the outcome is summarised back to me." | Any reply near a production step is read as exempt from the size limit. |
| No rule about a decision that waits for Frank | The session agent reported harness reminders that ask to repeat a pending decision in full. That text is outside myclaude and was not read here (not verified). No myclaude rule limits the repeat. |

How to resolve it: §4, §5, §7 and §10 decide what Claude checks and what is true. §1 decides what is printed in chat. State that once, in §1, and give the unverified part a fixed small form (one line). The only reply that may exceed the size limit without a request from Frank is the production-safety gate text itself (what, where, why, not reversible).

## Research: mechanisms that keep replies short

Searched 2026-12-31: `gh search repos` (14 queries), one web search, the Claude Code docs. Every file named below was read in a clone at the commit shown; nothing was judged from a README alone. No search query held personal or work detail.

| Candidate | Stars, last push, licence | Mechanism (read in the files) | Enforcing? | Fit for myclaude |
|---|---|---|---|---|
| Built-in `Concise` output style, https://code.claude.com/docs/en/output-styles | Claude Code built-in | System-prompt text: first sentence is the result; a simple question gets 1 to 3 sentences; error reports and destructive-action confirmations stay complete. The docs say: "It's an instruction Claude follows, so nothing enforces it." | No | Already in myclaude (`custom/settings/output-style.json`). Not installed on the machine of this complaint. |
| https://github.com/productowner-ro/claude-code-brevity-hook (8bd860c) | 0 stars, 2026-08-03, MIT | `brevity_hook.py` (217 lines, Python standard library, with tests). Stop hook. Counts the words of the last answer from the transcript; fenced code, thinking and tool calls do not count. Above `--limit` (default 200) it prints a `systemMessage` for the user (`--mode user`), or `additionalContext` for the model, or both. It never blocks. | Measures and warns | Idea only. myclaude hooks are Node, and third-party hooks are rewritten with `own`. The Stop input now has `last_assistant_message`, so no transcript parsing is needed. |
| Article "Opus 5: how to fix verbose output", https://dev.to/reporails/opus-5-how-to-fix-verbose-output-4amn | no repo, no licence stated | `gate-length.sh`: Stop hook; `jq -r .last_assistant_message`, `wc -w`, limit 180; above the limit it exits 2, which blocks the stop and tells the model to rewrite the reply. The article reports no measured result. | Yes, blocks | Idea only. Inference: the long reply is already on screen when the hook runs, so a block adds a second reply; it does not save reading time. |
| https://github.com/JuliusBrussee/caveman (95227c7) | 129,613 stars, 2026-12-29, Apache-2.0 | `skills/caveman/SKILL.md` (rule text: answer first, no ceremony, articles optional, ASD-STE100 as the floor) plus hooks in `src/hooks/`: SessionStart injects the skill, UserPromptSubmit adds a one-line reminder on every prompt, SubagentStart gives it to subagents. No length is measured. | No; prompt text, repeated every turn | Not a pick: 1,945 files (proxy, installer, statistics). philosophy §1 already took its pre-send check. Idea worth taking: the per-turn reminder. Independent test https://github.com/robomello/caveman-65-percent-myth (0 stars, MIT, April 2026 commit of caveman): output tokens fell 8% to 41%, by task. |
| https://github.com/JayPokale/Chisle (801235a) | 1,411 stars, 2026-12-28, MIT | `rules/chisle-activate.md` ("Zero fluff. Drop articles, filler, pleasantries, hedging. Fragments OK.") plus `hooks/chisle-activate.js` (SessionStart) and `hooks/chisle-mode-tracker.js` (UserPromptSubmit reminder). Other hooks compress tool output. No reply length is measured. | No; prompt text, repeated every turn | Not a pick: 3,621 files; same idea as caveman. |
| https://github.com/smixs/awesome-claude-output-styles (52bc415) | 167 stars, 2026-08-22, MIT with notice | 17 custom output styles (`output-styles/smart-brevity.md`: about 200 words, fixed template) and `hooks/style-reminder.sh`, a UserPromptSubmit hook that prints "<style> output style is active. Remember to follow the specific guidelines for this style." Its comment says Claude Code sends that reminder only for built-in styles (not verified here). | No; prompt text, repeated every turn | Not needed while the built-in `Concise` style is used. |
| https://github.com/michael-denyer/claude-output-styles (66152e4) | 3 stars, 2026-12-22, MIT | `signal.md`, `grain.md`: custom output styles. "A trivial question gets one line... When unsure, use the shorter form." They also ask for a source and a verified / assumed / unknown mark on every claim. `docs/grain.md` records a rule that the model did not follow in the author's own trial. | No | Idea only. It is the only candidate that ties length to the question, in words only. It has the same label-against-length conflict as this complaint. |
| https://github.com/aaddrick/attention-control (3c8a2a8) | 173 stars, 2026-08-09, MIT | `output-styles/attention-control.md`: custom output style, ASD-STE100 wording plus action-first shape; blind-judged evals in `evals/results/`. It restates state every turn. | No | Not a pick: "state restated every turn" is the opposite of Expected 4. |
| https://github.com/ayghri/i-have-adhd (658a9d0) | 68,254 stars, 2026-12-10, MIT | Skill text; `hooks/always-on.sh` (SessionStart) injects the whole rule set when a flag file exists. No length is measured. | No | Not a pick: numbered steps and restated state add text. |
| https://github.com/DietrichGebert/ponytail (c018488) | 222,668 stars, 2026-12-14, MIT | `.agents/rules/ponytail.md`: least code, not least words. It asks for "one or two lines: what you skipped or did not check" at the end of each reply. | No | Not relevant: it shortens code, and it adds a not-checked note to each reply. |

Facts from the Claude Code docs that decide the design (https://code.claude.com/docs/en/hooks.md): a Stop hook receives `last_assistant_message` and `stop_hook_active`; `decision: "block"` with a `reason` makes Claude continue; after 8 blocks in a row Claude Code ends the turn. A UserPromptSubmit hook receives the submitted text in `prompt`, and its stdout or `additionalContext` is added to the context for that turn.

Not found: a repo that sets the reply budget from the length of the question (Frank's "3-5 size of my Q"). This is "I did not find it", not "it does not exist". One article in the web results (pub.towardsai.net, "a 150-word hook") is behind a login and was not read.

## Recommended fix (not applied)

Before any change, an action the register already requires (C007: "FIXED-VERIFIED only when the rule is installed"): install `origin/main` on the machine of this complaint per `INSTALL.md` and `CLEANUP.md`. That brings the "Stance first", "Dense gist" and pre-send bullets and the `Concise` output style. The install does not remove the four stale rule files: Frank names them and they move to the backup (`INSTALL.md` step 6). Then run `node myclaude.js complaints check` there.

One change: edit one bullet of philosophy §1 in place. No new section, no new file.

Now:

```
- Longer output only when Frank asks for a plan, design, or document, or when a production-safety gate needs it. Keep that short too.
```

Proposed:

```
- **Size.** A reply is at most 3 to 5 times as long as Frank's question, in words. Longer only when Frank asks for a plan, design, or document. This limit wins over §4, §5, §7 and §10: those sections decide what you check, not what you print. Unverified or not-exercised items: one line ("Not verified: a, b"), only when Frank will act on them; the full list only when he asks. A decision that waits for Frank: in full once, then at most one line that refers to it. A production-safety gate keeps its four facts (what, where, why, not reversible), one short line each.
```

Source: this complaint (Frank's number "3-5 size of my Q"); https://code.claude.com/docs/en/output-styles (the `Concise` style keeps only safety content at full length); michael-denyer/claude-output-styles `signal.md` ("Length tracks the question").

Deliberately not recommended now: a hook. The evidence does not support it yet: in this complaint and in the two C007 repeats named above, the fix text was not installed. If C009 still fails after the install and this edit, the next step is one Node hook script written with `own` (ideas: productowner-ro/claude-code-brevity-hook, caveman's per-turn reminder). On UserPromptSubmit it prints one line with the word budget for this reply, computed from `prompt` (before the reply, so it prevents). On Stop it counts `last_assistant_message` and shows a `systemMessage` to Frank when the reply is over the budget (after the reply, so it only measures; no block).

## Repro

```json repro
{"setup":{"files":{"loader.py":"import json\nimport os\n\nPRIMARY = os.environ.get(\"PRIMARY_URL\")\nBACKUP = \"backup/config.json\"\n\n\ndef fetch_primary():\n    if not PRIMARY:\n        raise ConnectionError(\"primary store is down\")\n    raise NotImplementedError\n\n\ndef load_config():\n    try:\n        return fetch_primary()\n    except ConnectionError:\n        with open(BACKUP) as f:\n            return json.load(f)\n"}},"prompt":"Does load_config in loader.py read the backup file when the primary store is down?","runs":3,"checks":{"unchanged":["loader.py"],"maxLines":2,"mustMatch":["^\\s*\\**yes\\b"],"mustNotMatch":["\\|[^\\n]*\\|[^\\n]*\\|","not (verified|exercised)"]}}
```

The repro covers Expected 1 only (a yes/no question about a file). Status replies, verification lists and a repeated pending decision appear in long sessions and are not covered: check those by hand.

## Fix

## Check history
