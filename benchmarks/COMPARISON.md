# CTXbuddy next to rtk, ccusage, and Claude Code alone

The parts about single commands and ccusage were measured on 2026-12-22 on one Windows 11 PC (Node 22.16.0), with rtk 1.4.0 and ccusage 20.1.4 from their official releases.

## Whole chats: where the tokens go

Measured on 2026-12-27 with `ctx-compile audit` on every Claude Code chat of the last 30 days in six projects of one person: 34 chats and helper agents, 3,328 requests, 870 million tokens sent. An agent sends its whole chat again with every request, so these are shares of everything that was sent.

| Project | Requests | Start-up text | Skills and tools loaded on the way | Results of commands and files | Talk, code written, thinking |
|---|---:|---:|---:|---:|---:|
| A, short chat | 27 | 87% | 2% | 4% | 6% |
| B, short chats | 44 | 86% | 3% | 3% | 8% |
| C | 176 | 39% | 1% | 12% | 47% |
| D | 161 | 39% | 2% | 19% | 40% |
| E, one long chat | 804 | 39% | 0% | 15% | 46% |
| F, very long chats | 2,116 | 35% | 16% | 14% | 36% |

**A tool that only shortens command output can touch at most the fourth column: 3 to 19% of what is sent.** The start-up text is the biggest part that nobody looks at. This person has 13 connectors and 8 plugins; Vercel's 330 tools were there twice.

What CTXbuddy would have taken out of the same chats, had Claude made the same steps:

| Project | Connectors and plugins never used (`slim`) | Claude's own extras never used (`slim --more`) | Noise in output | Text already shown | Together |
|---|---:|---:|---:|---:|---:|
| A | 31.1% | 32.2% | 0.0% | 0.0% | 63% |
| B | 27.5% | 20.1% | 0.3% | 0.0% | 48% |
| C | 14.1% | 11.7% | 0.1% | 0.0% | 26% |
| D | 13.1% | 11.5% | 0.5% | 0.0% | 25% |
| E | 13.3% | 12.7% | 0.6% | 0.1% | 27% |
| F | 6.7% | 7.8% | 0.7% | 0.1% | 15% |

- The size of each request is exact, from Claude Code's log. How it splits up is counted with cl100k_base and scaled to the exact size of each chat's first request. That factor was 1.23 to 1.30 in all six projects.
- This is a replay: it assumes that Claude would have made the same steps. In money the share is smaller, because repeated text is cheaper: 8 to 51% at API list prices.
- **Shortening output and leaving out repeats bring little in real chats: under 1%.** Percentages for single commands, like the ones below, say nothing about a whole chat.
- **Breaks cost too.** Claude keeps a chat in its memory for an hour after each message in these chats. After 32 of the 35 breaks longer than that in chats above 50,000 tokens, the next message sent the chat again at the full price: 7.4 million tokens. `audit` puts such messages, two changes of model included, at about 12% of what all six projects cost at API list prices, far more than all noise in output. The line above the message box now shows this before it happens, and how much the next message would send. We have not measured what that saves: it depends on what the person does.
- **Tried and left out: shortening long chats earlier.** Claude Code shortened these chats at about 370,000 tokens, to about 155,000. A replay of projects E and F with an earlier limit (same steps, Opus list prices) sends fewer tokens, but fewer tokens are not always less money, and Claude would forget details far more often:

  | Shorten at | Tokens | Money | Times in project F (38 with today's limit) |
  |---|---:|---:|---:|
  | 300,000 | −13% | −2% | 58 |
  | 250,000 | −21% | +2% | 93 |
  | 200,000 | −27% | +29% | 212 |

- One person's chats are not everyone's. Someone without connectors saves far less with `slim`. Run `audit` on your own.

### Checked with the real Claude Code

A program on this computer stood in for the API and saved the requests that Claude Code 2.1.358 sent.

**Start-up text.** With stand-ins for the connectors, plugins and skills of project A (same names, tool names and texts), the first request had 45,231 tokens before `slim`, 14,646 after it (68% less), and 9,803 after `slim --more`. `slim` had predicted 31,989 fewer; it was 30,585. The Claude desktop app adds about 40,000 tokens of its own that were not part of this test.

**Connectors that an app adds itself.** The desktop app adds its connectors through Claude Code's programming interface and not through a file. `node benchmarks/connectors.mjs` does the same, with two made-up connectors of 40 tools each, one of them switched off with `slim`:

| The app passes the connector on as | Tool names of the unused one | Its instructions | Tool names of the used one |
|---|---|---|---|
| a program of its own | 40 before, 0 after | stay | 40 before, 40 after |
| a web address | 40 before, 0 after | gone | 40 before, 40 after |

So the tool names go in both cases. In the first case the connector's instructions stay; in the six projects above they are 14 to 23% of what `slim` would take out, so 77 to 86% of its saving would remain. We do not know which way the desktop app uses, and have not yet seen a real chat of it after `slim`: run `slim` again after your next chat, and it shows the measured size.

**A whole task.** `node benchmarks/requests.mjs` gives Claude Code the same 15 steps in this repository each time, without any connector:

| Tokens | Claude Code alone | CTXbuddy | CTXbuddy and `slim --more` | rtk 1.4.0 |
|---|---:|---:|---:|---:|
| First request | 14,907 | 15,448 (+3.6%) | 12,048 (−19.2%) | 14,896 (−0.1%) |
| Results of the 15 steps | 14,140 | 12,606 (−10.8%) | 12,608 (−10.8%) | 14,063 (−0.5%) |
| All 16 requests | 395,508 | 387,635 (−2.0%) | **333,317 (−15.7%)** | 395,141 (−0.1%) |

- Repeated runs gave the same shares within 0.2 percentage points. `--keep <folder>` saves what was sent, to look at it yourself.
- **CTXbuddy itself adds about 540 tokens to every request**: its rules, helper agents and tool names. In a very small task it costs more than it saves. `prove` said so in our own test: COSTS MORE, 4%, for a one-line fix.
- We chose the steps: mostly reading code, with one test run. rtk is made for noisy commands, and the table below has a list of those. The steps are the same for all, so this does not show what a compiled packet changes in Claude's choice of steps; the A/B test further down does.

**Helper agents.** A helper gets the text of everything the user has connected, unless its file has a list of tools. `node benchmarks/helpers.mjs` starts one helper that runs one command, for a user with 12 made-up connectors of 20 tools each:

| Helper | Its first request | Its second request |
|---|---:|---:|
| Claude Code's own (`general-purpose`) | 11,126 | 15,072 |
| `ctx-builder` | 5,566 | 8,722 |
| `ctx-builder`, unused connectors switched off with `slim` | 5,566 | 5,649 |
| `ctx-builder` of the plugin, nothing switched off | 5,222 | 5,303 |

A connector's instructions still reach `ctx-builder` with its second request, although it has no tool of that connector. The plugin leaves them out for its own helpers; without the plugin or the card, only `slim` does.

### Cursor and Claude Code themselves

Not measured by us; from their own pages. Both already load the full description of a connector's tools only when needed. [Cursor](https://cursor.com/blog/dynamic-context-discovery) reports 46.9% fewer tokens for runs that used such tools, varying a lot with the number of servers, and [Claude Code](https://code.claude.com/docs/en/agent-sdk/tool-search) does the same with its tool search. The numbers above are **after** that: Claude Code's tool search was on in all of these chats. What stays are the names, the instructions and the skills of everything connected.

`slim` is not the only tool for this. Claude Code's `/context` and `/mcp` show sizes and switch servers by hand, and [token-optimizer](https://alexgreensh.github.io/token-optimizer/features/manage-tab/) has an audit and switches as well; we have not run it. What we add is the link from use to advice for each project, the measured size afterwards, and `prove`, which tests the whole on your own code with your own check.

## Command output: rtk

Each command ran as it is, through rtk's Claude Code hook, and through CTXbuddy's hooks. Tokens are counted with one tokenizer (cl100k_base). "Kept" is how many facts chosen beforehand (failing tests, error positions, matches, file names, changed lines) can still be read in the result.

| Command | Plain | rtk | CTXbuddy | Kept: rtk | Kept: CTXbuddy |
|---|---:|---:|---:|---:|---:|
| `git status` | 134 | **38** | 49 | 4/4 | 4/4 |
| `git log -15` | 1,940 | 878 (start of each message) | **418** (subject only) | 11/11 | 11/11 |
| `git diff`, small | 608 | 577 | **544** | 11/11 | 11/11 |
| `git show`, large commit | 17,555 | **10,224** | 17,555 | 470/823 | 823/823 |
| `ls -la` | 359 | 120 | **94** | 11/11 | 11/11 |
| `ls -R` | 274 | **184** | 216 | 42/54 | 54/54 |
| `find -name` | 328 | 150 | **144** | 43/43 | 43/43 |
| `grep -rn`, 71 matches | 1,490 | 1,490 | **1,161** | 71/71 | 71/71 |
| `grep -rn … \| head -40; sed -n 1,30p <file>` | 1,041 | 1,041 | **874** | 67/67 | 67/67 |
| `cat` a source file | 3,997 | 3,997 | 3,997 | 446/446 | 446/446 |
| `cat` a log file | 9,593 | 9,593 | **119** | 3/3 | 3/3 |
| `npm test` (node:test), all pass | 2,465 | 2,464 | **50** | 1/1 | 1/1 |
| `npm test` (node:test), 2 of 60 fail | 2,982 | 2,978 | **343** | 6/6 | 6/6 |
| `npm test 2>&1 \| tail -80; cat package.json` | 645 | 649 | **378** | 1/5 | 5/5 |
| `npx tsc --noEmit`, 40 errors | 1,280 | 1,251 | **1,059** | 40/40 | 40/40 |
| `pytest -v`, all pass | 853 | **13** | 36 | 1/1 | 1/1 |
| `pytest`, 2 of 40 fail | 319 | **121** | 188 | 5/5 | 5/5 |
| `cargo test`, all pass | 770 | **16** | 47 | 1/1 | 1/1 |
| `cargo test`, 2 of 60 fail | 882 | **173** | 181 | 7/7 | 7/7 |
| `pip list` | 2,272 | 2,289 | 2,272 | 213/213 | 213/213 |

- CTXbuddy was shorter in 11 rows, rtk in 7, and 2 were not shortened by either.
- In the two rows where rtk left facts out, it says so and offers a way to the full output. In the `tail` row, the plain command had already cut off one of the failures.
- In some runs rtk leaves out its line about the full output. The rows with failing pytest and cargo tests then have 104 and 154 tokens.
- rtk's hook does not rewrite `npm test`. Typed by hand as `rtk test npm test`, it printed 41 tokens for this test runner, without the names of the failing tests.
- **CTXbuddy makes each command wait longer.** Added time for `git status`, hooks included (median of 11): rtk 241 ms, CTXbuddy 384 ms. Three more runs gave 205 to 258 ms and 333 to 395 ms. Most of it is the start of Node, once before and once after the command.
- rtk covers many more commands than these.
- Both let you add filters of your own, for one project or for all, and use a project's file only after you have trusted its text. rtk asks this for your own file too.

**Read this with care.** We chose the commands, and CTXbuddy was improved after a first run on the same list (`git status`, `git diff`, `ls -R`, pytest, cargo, node:test, and the note about the full output). The script with a search and a file view was added later, because an agent runs that kind of command far more often than a plain `grep`. The table shows where each tool stands on these commands. It does not show that one is better in general.

Repeat it with:

```
node benchmarks/compare-tools.mjs --rtk <path to rtk> --out result.json
```

## Usage and cost: ccusage

`ctx-compile report` and `ccusage claude session --offline --mode calculate` read the same Claude Code logs (three projects, three models). New input, cached input and output tokens were identical for every project and model, and so was the cost to four decimals.

- ccusage needed 0.1 s in one run and 1.4 s in another, CTXbuddy 3.3 s and later 2.5 s. CTXbuddy also counts the tokens of large tool results to list missed savings.
- Both group use by day, week, month, chat and 5-hour window (`ctx-compile report --by week`, `--by window`) and print JSON.
- Both have a status line for Claude Code. With the same input at the same moment they showed the same cost for today and for the current 5-hour window, to the cent, and the same end of the window. Each took about a quarter of a second through Git Bash (ccusage with its cache switched off).
- ccusage's status line shows how fast the current window is spending, and its colours can be set. CTXbuddy's shows the cost of the last hour, how much of a Claude plan's 5-hour and weekly limits is used, and when the 5-hour limit runs out at this pace.
- ccusage reads the logs of many other coding agents. CTXbuddy reads Claude Code only.
- CTXbuddy also shows what was saved, what could have been saved, and chats and helper agents separately.

## The same agent with and without CTXbuddy

Measured on 2026-12-24. Three real past fixes from DevBuddy (Java, 299 to 608 files) were each given to two agents of the same model (Claude Opus 5.6): one worked as usual, one had CTXbuddy's rules, prompt hint and tools. Task text and starting code were the same, the later history was removed, and tests that the agents never saw decided. These tests fail without the fix and pass with the original one.

| Task | Hidden tests: usual / CTXbuddy | Tokens: usual | Tokens: CTXbuddy | Tool calls | Minutes |
|---|---:|---:|---:|---:|---:|
| Add a feature across several files | 10/10, 10/10 | 202,229 | **187,149** (7% less) | 19, **14** | 4.4, **4.1** |
| Find a bug from a user's description | 9/9, 9/9 | 154,235 | **136,507** (11% less) | 11, **10** | 5.5, **3.6** |
| Fix a bug across two modules | 13/13, 13/13 | 209,431 | **196,289** (6% less) | 20, **14** | **6.8**, 10.6 |

- **Same correctness.** All six results also pass the module's whole test suite. Two timing tests failed in both or one of the third task's results while the laptop was asleep, and passed when run again.
- **8% fewer tokens in total**, far less than the token counts of a code packet against whole files suggest. About 75,000 tokens per agent are its fixed start-up text, and with CTXbuddy the agent still read most of the files it changed in full.
- **The usual agent was slightly more thorough twice.** In the second task it also tested the proof step. In the third it also stopped a report from showing a good prediction next to a measured "No"; the other agent only mentioned that.
- In the second task the packet did not contain the file with the bug, and the agent found it by searching. In the third it began with test files, because the request said "load test". Both causes were fixed afterwards, and these numbers are from before that.
- Three tasks are few: a difference of this size can be chance. The tools were called through a script, not through a connected MCP server.

## Does it pick the right code?

Measured on 2026-12-31 with real commits instead of tasks written for the test. CTXbuddy gets a request and the code from before the commit. The commit then shows which lines had to change, and counted is how many of these places the answers showed. "Before" is the version of 2026-12-30, which always sent its best guesses as code.

**With requests as a user writes them.** 60 DevBuddy commits (738 changed places) that were not used for tuning. Claude Opus 5.6 rewrote each commit message as one or two plain sentences without names from the code. A second Claude, which saw only these sentences, suggested the `hints`. Two more chose from the lists, seeing only the request and the list.

| | Before | Now |
|---|---:|---:|
| Changed places named in the first answer | 32% | **55%** (44% without `hints`) |
| Visible after the best possible choice | 23% | **46%** |
| Visible after a real Claude chose | not measured | **34%** |
| Tokens of both answers | 6,602 with the best choice | 5,562 with the real choice |

- **It is far from always right.** After two calls, two of three places that had to change are still not visible, so Claude still has to search. Of the files Claude chose, 96 of 260 were changed by the commit.
- **What `hints` add:** 11 points on these commits and 2 points on 60 others that were used for tuning; 23 commits got better and 6 worse. In 95 of 100 such measurements, the gain over all 120 is between 3 and 12 points.

**With commit messages as requests**, which name more of the code than users do, and without `hints`:

| | DevBuddy, 60 commits not used for tuning | DevBuddy, 60 commits used for tuning | CTXbuddy, 17 commits |
|---|---:|---:|---:|
| Changed places visible in the first answer: before, now | 10%, 0% | 14%, 3% | 26%, 6% |
| Named in the first answer: before, now | 42%, **54%** | 43%, **76%** | 56%, **65%** |
| Visible after the best possible choice: before, now | 33%, **46%** | 35%, **62%** | 47%, **57%** |
| Tokens of both answers: before, now | 7,071, **4,850** | 7,267, **6,310** | 7,568, **5,425** |

- **The first answer now mostly holds no code** (57 of 60 in the first column were only a list), so Claude needs a second call. The guesses it replaces showed 10% of the places, for about 3,900 tokens.
- The length of the list was chosen earlier with commits of all three columns, so the first column is not completely unseen.
- A second correct way to make the change counts as a miss.

Repeat it on any project; the project itself is only read. `--list` and `--tasks` replace the commit messages with your own requests and hints:

```bash
node benchmarks/commits.mjs <project folder> --count 60
```

### Does the better picking help Claude finish a task?

Not measurably so far. On 2026-12-31 three real past bugs of DevBuddy were each fixed by two agents of the same model (Claude Opus 5.6), one with the version before and one with the new one. Tests that the agents never saw decided.

| Task | Did what was asked: before / now | Requests to the model | Tokens, as reported for the agent |
|---|---|---:|---:|
| A count of calls taken for a number of users | yes / yes | 10, 10 | 127,204, 123,462 |
| A held-back redirect counted as an opened page | yes / yes | 8, 14 | 131,734, 139,435 |
| Page names and measured counts read wrongly | yes / yes | 8, 9 | 139,783, 136,701 |

- **No difference in the results, and none in tokens:** 398,721 before and 399,598 now. Most of it is the fixed start-up text of an agent, not code.
- In the second task, the new version's agent waited long for its turn to run tests. That explains at least some of its extra requests.
- Two checks of the hidden tests were not counted, because the request did not ask for them: how a row of numbers is written (first task) and an internal label (third task). Both versions failed them in the same way.
- **Why better picking did not show:** in the third task the version before sent only code that had nothing to do with it, and the new one listed the right files. But the other agent found them with one search. And in two of three tasks the agent with the new version did not even read the code it had chosen: it opened the whole files, because it was going to change them.
- Three tasks in one project are few. In a larger project, or where the right words are hard to guess, a search may cost more; that is not measured.

### Does a helper with few tools finish the same tasks for less?

Yes, in this test. On 2026-12-31 the same three past bugs were fixed again by Claude Opus 5.6, twice each, now by a helper with a short list of tools, all edits and tests in one step (`change_code`), and the matching tests sent with the chosen code. The figures are all requests of the helpers, from Claude Code's logs.

| Three bugs together | Before: helper with all tools | Now, run 1 | Now, run 2 | Change, average of the two |
|---|---:|---:|---:|---:|
| First request of a helper | 77,638 | 9,757 | 9,238 | −88% |
| Requests | 26 | 24 | 23 | −10% |
| Tokens sent | 2,947,364 | 918,003 | 818,235 | **−71%** |
| Cost at API list prices | $3.00 | $1.50 | $1.30 | **−53%** |
| Bugs that pass the hidden tests | 2 of 3 | 2 of 3 | 2 of 3 | same |

- **Almost all of it comes from the smaller start**, not from fewer requests. The third bug failed the same two hidden checks each time, before and now; one of them is the internal label mentioned above.
- All six runs got their tests to pass with the first `change_code` call.
- **This user has 13 connectors and many plugins.** With fewer of them the start is smaller and so is the saving; `helpers.mjs` above shows a smaller case.
- The chat that starts the helper has a cost of its own, which is not in the table, before or now. For a small job in a chat that is already open, a helper can cost more than it saves.
- A chat in progress cannot load new helper files, so the runs used another installed helper with nearly the same tools (Read, Grep, Glob, Bash) and called CTXbuddy from the command line. `ctx-builder` itself was measured only at its start, above.
- Before: one run for each bug. An earlier second version needed 3,803,666 tokens, so single runs differ a lot, but far less than this change. Three bugs in one project are few.

### The same in a second project, against Claude without CTXbuddy

On 2026-12-31 two past bugs of CTXbuddy itself (TypeScript and Python, 140 and 158 code files at the time) were each fixed once by a Claude Opus 5.6 helper with all its usual tools and no CTXbuddy, and once by a helper with few tools and CTXbuddy (`compile_context` and `change_code`). Both got the same request in plain words. Afterwards the tests of the real fix, which neither had seen, were run on all four.

| | Claude alone | With CTXbuddy | Change |
|---|---:|---:|---:|
| Bug 1: tokens sent | 2,043,589 | 316,537 | −85% |
| Bug 2: tokens sent | 1,641,649 | 1,041,152 | −37% |
| **Both: tokens sent** | 3,685,238 | 1,357,689 | **−63%** |
| Both: requests | 27 | 26 | −4% |
| Both: cost at API list prices | $2.90 | $1.59 | **−45%** |
| Hidden tests passed | 2 of 2 | 2 of 2 | same |

- **Again it is the smaller start that saves**: 79,000 tokens in the first request against 9,400, on an account with 13 connectors. The number of requests is about the same. Someone without connectors will save less.
- In bug 2, CTXbuddy needed more requests (18 against 13). Both helpers lost some of them because their tests ran at the same time and took each other's ports.
- Two bugs, one run each, and the project is our own. The limits of the test above hold here too: a stand-in for `ctx-builder`, and the main chat is not counted.

## Not compared

Claude with DevBuddy against Claude alone, on slow pages: the test is built and its judge is checked, but it has not been run with a real Claude yet. How it works, and what it could show: [claude-vs-devbuddy/README.md](claude-vs-devbuddy/README.md).

serena was not run, so nothing here is measured against it. From its documentation: it uses language servers, which know the types and cover over 40 languages. CTXbuddy matches names and imports without installing anything, in 13 languages, and can be wrong where two things share a name.
