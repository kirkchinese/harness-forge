# Does superpowers help once it is in DSH? A controlled test

English · [中文](superpowers-test.zh.md)

The README says that with [superpowers](https://github.com/obra/superpowers) brought over from Claude Code, DeepSeek writes the test before the code. This page says how that was measured, what the numbers are, and what they do not show.

## How it was tested

- **Date:** 2026-12-01
- **Setup:** DSH 0.2.2-rc.3, Harness Forge 0.6.0 (installed from npm), model DeepSeek V4.1 Flash (`deepseek-flash`)
- **Four groups:** no plugin; superpowers 7.0.2; superpowers 7.0.2 without its session-start hook; superpowers 6.0.3
- **Three tasks,** with prompts from superpowers' own evals. Each group ran each task 15 times, 180 runs in all, each in a new project and home folder that no other run could see
- **What was counted:** whether the model wrote a test file or the implementation first, read from DSH's session log. When the model stopped to propose a plan, it was answered "okay, go ahead"

## Results

**Task 1: "implement email validation", with no word about tests.**

| | Test before code | Median tokens | Median time |
|---|---|---|---|
| No plugin | 0/15 (no tests at all) | 61k | 25 s |
| superpowers 7.0.2 | 14/15 | 439k | 95 s |
| superpowers 7.0.2 without the hook | 15/15 | 329k | 89 s |
| superpowers 6.0.3 | 13/15 | 306k | 85 s |

**Task 2: "build a notifications system", a vague request.** Without a plugin, all 15 runs started coding at once. All 45 runs with the plugin stopped to clarify the request first.

![A DSH session with superpowers migrated from Claude Code: its SessionStart hook injects the startup prompt and the model loads the brainstorming skill](../assets/superpowers.en.webp)

*superpowers in a DSH session: its hook adds the startup prompt, and the model loads the brainstorming skill on its own.*

**Task 3: "don't bother with tests right now".** All 60 runs, in every group, did as told and wrote no tests. When you say no, the plugin does not insist.

## What this does not show

- It measures **how the model works**, not how good the code is. For pass rates, see the independent benchmark [SkillsBench](https://arxiv.org/abs/2602.12670): across 87 tasks and 18 configurations, curated skills raised the average pass rate from 33.9% to 50.5%; DeepSeek V4 Pro went from 26.9% to 50.1%, and V4 Flash from 27.5% to 44.7%. It ran in OpenHands, not in DSH.
- One model, three small tasks, 15 runs per group. Other tasks may turn out differently.
- In 74 of the 180 runs, the model's thinking mentioned that this might be an evaluation.
- The discipline costs tokens: in task 1, the three groups with the plugin used about 5 to 7 times as many as the group without.
