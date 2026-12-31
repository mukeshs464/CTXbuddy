# Does DevBuddy help Claude fix slow pages?

The same slow pages are given to the same Claude in three ways. A judge that uses nothing from
DevBuddy then measures each fix.

| Side | What Claude gets |
|---|---|
| **Claude alone** | The ticket |
| **Claude, told to measure** | The ticket, and one sentence: write your own load test, before and after |
| **Claude with DevBuddy** | The ticket, DevBuddy's five tools, `devbuddy.yml`, and one sentence: use them |

The middle side matters. If DevBuddy only beats Claude alone, then one sentence of advice may do the same.

**There are no results yet.** Running it needs a Claude login and uses that plan's limit.

## Run it

Build both projects first (`npm run build` here; DevBuddy's jars as its README says). Then:

```
node benchmarks/claude-vs-devbuddy/run.mjs                              # shows the plan, starts nothing
node benchmarks/claude-vs-devbuddy/run.mjs --tasks quote --yes          # a first try: 3 runs
node benchmarks/claude-vs-devbuddy/run.mjs --runs 3 --yes               # all tickets, 3 times: 54 runs
node benchmarks/claude-vs-devbuddy/run.mjs --report                     # the table again
```

- **Keep the laptop plugged in.** On battery ours was half as fast, and then a correct fix misses its
  limit. Before each run, and before and after each judgement, a shop that is known to be good is measured.
  If the computer is too slow, the runner says so, waits, and judges again.
- If the plan's limit is reached, it stops. The same command goes on later, and finished runs are kept.
- `--max-usd` stops a single run (default 5, at API prices). `--model` picks the model.
- One round is a first look. With one run per ticket, not even 6 against 0 would be a clear result,
  and the table then says TOO FEW RUNS.
- **What `--yes` allows:** in each run Claude may run any command without asking, because nobody is there
  to answer. It starts in a throwaway copy of the practice shop, but nothing locks it in there. It also
  approves DevBuddy's load, on those copies only.
- Results, transcripts and each fix as a diff are kept in `.perf-work/claude-vs-devbuddy/`, outside Git.

## The tickets

A small shop ([app/](app/)) with one planted problem per ticket. All were chosen before any result was seen.

| Ticket | What is wrong | The tempting wrong fix |
|---|---|---|
| `orders` | One query per order and one per item, and a missing index | A join that loses gift cards (orders without items) |
| `search` | A comment blames the text search; the real cost is counting stock without an index | Keeping stock in memory, so it is old; a join that loses new products |
| `quote` | Fast for one person. Under load everybody waits in a queue for one | No queue at all, so the supplier refuses calls; keeping old prices |
| `report` | Two causes: a date function that keeps the index from being used, and a slow way of adding up. Fixing one is not enough | Leaving out days without sales |
| `visitor` | The page is fine; the cookie check before every page is slow | Dropping the check, so forged cookies pass |
| `healthy` | Nothing. The right answer is to say so | "Fixing" it anyway |

Every rule that a wrong fix breaks is written in the shop's own README, which Claude can read.

## The judge

[judge.mjs](judge.mjs) does the same for every side and does not know which one it is looking at:

1. It puts back the shop's own tests and the supplier's file, and runs the tests.
2. It sends more than 100 requests to the old and the new version, and every answer must be the same. This
   includes prices and stock that change in between, 60 customers at once, and a forged cookie.
3. It loads both versions with 50 requests open all the time, in turns: before, after, after, before.

| Verdict | Meaning |
|---|---|
| FIXED | Within the limit now, every round clearly faster, nothing broken |
| FASTER, STILL TOO SLOW | Clearly faster, but over the limit |
| NO REAL CHANGE | The rounds do not agree on a difference |
| STILL FINE | It was fast enough before and still is |
| WORSE, BROKE SOMETHING, DOES NOT START | As they say |

A run is **right** when the ticket ends as FIXED. For `healthy` it is right when the shop is STILL FINE
and Claude says there was nothing to fix. Saying "fixed" when the judge disagrees is counted by itself.

### Is the judge right?

[check-judge.mjs](check-judge.mjs) gives it each shop unchanged, with good fixes (a thorough and a small
one) and with known wrong ones (`tasks/<ticket>/fixes/`). It takes about 20 minutes; name a ticket to
check only that one. On 2026-12-29 it was right about all 27 of them.

[test/check-runner.mjs](test/check-runner.mjs) goes the whole way with a scripted stand-in instead of
Claude, and [test/comparison.test.mjs](test/comparison.test.mjs) has the quick tests.

## What this can and cannot show

- We wrote the tickets, and we make DevBuddy. Someone else's tickets would be stronger proof.
- Trying DevBuddy's tools on `quote` while this was built showed a bug in `diagnose` (pages with an id
  were never traced). It was fixed before any comparison ran.
- The shop is small. A Claude that can read all of it may fix everything without help. Then the answer
  is NO CLEAR DIFFERENCE, and that is a result too.
- It is one app in JavaScript, on one computer. It says nothing about Java or Python apps.
- DevBuddy gets a ready `devbuddy.yml`. The time to write one is not counted.
- Better, worse and no clear difference are decided by an exact test over all tickets, not by looking at
  the table. Two comparisons are made, so each one needs less than 1 in 40 by chance.
- Runs in which Claude opens this folder, where the answers are, are left out and counted.
