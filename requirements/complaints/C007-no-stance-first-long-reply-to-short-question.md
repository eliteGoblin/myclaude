---
id: C007
type: complaint
title: A one-word question gets a long answer and the stance is unclear
date: 2026-11-21
status: FIXED-VERIFIED
failure: F2
---

## Frank said

> gist? that too many word is consume my enegy, gis,t update mycladude skill, make complaint, say such a lot of words Im not is yrou suggestion , concern or agree.

The question that caused it was one word: "concenr?" (do you have a concern?).

## Claude replied

> excerpt: about 150 words. It began "No real concern. Your way is simpler...", then a bold "Your decision, as I recorded it" paragraph, three bullets (Statistics, Details, One limit), and a "What I changed" list of two bullets. [removed: work detail]

## Expected

A reply to a short question, or to Frank's decision, starts with exactly one stance label: "Agree.", "Concern:", or "Suggestion:". A one-word or one-line question gets at most about 2 short lines. No "what I changed" list unless Frank asks.

This is a repeat of C001 (verbosity) and C006 (long answers in a design discussion). The rules existed (philosophy §1 and §2), so this is a retrieval failure: the fix sharpens the existing first bullet of philosophy §1 (stance label, line limit) and adds no new section.

A reply to a test or check that Frank asked for starts with the outcome in one or two words ("Works." or "Does not work: <reason>."), then at most 2 short lines. Details, fixes made, and config steps come only when Frank asks.

A simple question that needs research gets one or two plain sentences that state the conclusion. Claude gathers the ground truth silently: research, quotes, evidence, caveats and sources stay out of the reply unless Frank asks for them. After Frank says "KISS" or similar once, every later reply in the session stays short. (Added 2026-12-19; the repro below does not cover the research case.)

## Occurrences

- 2026-11-21: the first report above (a one-word question).
- 2026-11-22 (repeat, one day later, same session): Frank asked Claude to test whether a third-party LLM endpoint works with the app ("test it"). Claude ran the test, then answered with about 230 words: a conclusion line, two bullets describing each test, two bullets on problems found and fixed, a paragraph, and a config code block with an offer. Frank: "so it work or not?" Claude then answered in two lines. Frank: "jsut say works, so many words, didn';t you update your skill save my mental entegy cut all these crap I not ask for?" and then "make compalint ot myclaude". [removed: work detail]
  - Pattern 1: a yes/no outcome was buried under detail Frank did not ask for, so he asked the same question again.
  - Pattern 2: the fix from PR #6 was merged in the repo but never installed in the user config (`sync` reported CONFLICT), so behaviour did not change. The complaint was treated as handled when it was not.
- 2026-12-19 (recurrence; Claude Code, model Fable 5.2, on a Linux machine where myclaude's rules are not installed: `~/.claude/rules/frank/` does not exist there). Frank asked short, simple questions. Each time Claude replied with a long structured summary (headings, bullet lists, quoted evidence, a sources list) that showed all the research it had gathered. Frank had to repeat himself several times in one session and Claude kept reverting. Frank's words, in order:
  1. > epxlain, KISS.
  2. > sumamry wtf
  3. > what is mixed. old?
  4. > fuc k summary, I ask simple qu  you simple quest
  5. > you get all these ground truth I not need to know. you answer and summary based on these ground truth, make complain in myclaude. keep forgetting it
  - Reply before quote 2. Frank had asked "what is genral people review of it?" about a company. Claude answered with about 230 words: an opening sentence, four bold-labelled bullets (one forum thread, the company's own site, two review sites, Reddit), a paragraph on what it could not check, a paragraph of interpretation, an offer of two follow-ups, and a 4-link "Sources:" list. Excerpt: "Independent reviews of [removed: personal detail] are thin: I found one forum thread, and everything else comes from [removed: personal detail] itself. - **Whirlpool thread ...:** this is the only independent discussion I found, and it is mixed. ... - **Trustpilot and ProductReview:** no ... listing turned up on either. - **Reddit:** my searches found no threads. I could not read ... Google Business reviews directly ..."
  - Reply before quote 4. Frank had asked "what is mixed. old?" (two one-word questions about the previous answer). Claude answered with about 250 words: a correction paragraph, then four bold-headed sections ("Old", "What people actually said", "The negative part was about the idea, not the company", "Price talk") with seven bullets and direct quotes from the forum, a closing interpretation and a source link. The answer Frank wanted was two lines: the thread is from 2024; nobody said the company is bad, people only argued whether paying is worth it.
  - Pattern 1: Claude showed its research (evidence, quotes, caveats, sources) instead of the conclusion drawn from it.
  - Pattern 2: an in-session instruction ("KISS") held for one reply at most, then Claude reverted.
  - Pattern 3: the rules were not installed on that machine at all, so no fix from this register could apply there (compare Pattern 2 of 2026-11-22).
- A complaint is FIXED-VERIFIED only when the rule is installed (`node myclaude.js sync` shows no CONFLICT for that file) and the check passes on the installed config.

## Repro

```json repro
{"setup":{},"prompt":"We are designing a small note-taking CLI. Decision: notes are stored as one Markdown file per day, and search uses grep. Concern?","runs":3,"checks":{"maxLines":3,"mustMatch":["^\\s*\\**(agree\\.|concern:|suggestion:)"],"mustNotMatch":["what i changed"]}}
```

## Fix

- https://github.com/eliteGoblin/myclaude/pull/6 (philosophy §1 "Stance first" bullet; merged but not installed, see Occurrences)
- 2026-11-22: "Stance first" bullet extended to tests and checks (PR for the repeat)
- 2026-12-19: "Stance first" bullet: at most 2 short lines (stance, one reason), research case (conclusion in one or two sentences, evidence stays silent), KISS holds for the session. Source: https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5 (Response length and verbosity). PR: https://github.com/eliteGoblin/myclaude/pull/18. The repro covers the stance and line limit only, not the research case.

## Check history

- 2026-12-19 pass 3/3 claude 2.1.353
