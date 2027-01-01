# CTXbuddy for Claude Code

Claude sends the whole chat again with every request. CTXbuddy makes that smaller:

- **Small helpers.** `ctx-builder` and the others get only the tools they need, not the text of all your connectors and plugins.
- **The right code.** Claude gets the functions that matter and their tests, not whole files.
- **Edit and test in one step.** All edits of a step or none; of the tests, only what failed.
- **Short output.** Passing tests, progress lines and repeated text are left out. The full text is saved on your computer.

It also holds the two other parts of the product:

- **DevBuddy: speed.** Finds why a page is slow under load, and proves a fix by running the old and the new version. For Flask and Django apps, "check my app" looks for wrong data when two people act at the same moment.
- **SafeBuddy: security.** Attacks a copy of your own app on your computer, and repeats the attack to prove the fix.

What was measured, and the limits of it: [COMPARISON.md](https://github.com/mukeshs464/CTXbuddy/blob/main/benchmarks/COMPARISON.md).

## Install

```
/plugin marketplace add mukeshs464/CTXbuddy
/plugin install ctxbuddy@ctxbuddy
```

It needs Node.js 20 or newer. Open a new chat afterwards. If a project was set up before with `ctx-compile setup`, its own settings stay in charge there.

## Use

Just work as always. Or ask for more:

| Say | What happens |
|---|---|
| "Find out why /orders is slow" | DevBuddy loads the page and names the slow function. You allow the load test first, with one command |
| "Prove this fix" | Both versions run side by side; code gives the verdict, not the AI |
| "Check my app" | A Flask or Django app is tested in a safe copy. You say yes on a page in your browser |
| "Use SafeBuddy on this project" | SafeBuddy checks the app on your computer and gives each proven hole to Claude |

DevBuddy's program is not in the plugin, because it is large and not everyone needs it. `/ctxbuddy:devbuddy` fetches it once (119 MB) after your yes, and checks that it is the right file. It needs Java 21 or newer.

Commands for you:

- `/ctxbuddy:devbuddy` gets DevBuddy ready for this project.
- `/ctxbuddy:dashboard` opens the dashboard with savings, speed and security results.
- `/ctxbuddy:savings` shows where this project's tokens went.
- `/ctxbuddy:slim` finds connectors and plugins this project never uses, and switches them off only after your yes.
- `/ctxbuddy:team` makes a file with your sums by week for your team, without chats, code or project names; with a folder, it adds everyone's files up.

## Privacy

Everything runs on your computer. CTXbuddy sends your code, chats and numbers nowhere. Fetching DevBuddy is a download from GitHub. Only the security check asks public lists about known problems in your libraries; for that it sends their names and versions. It keeps its index and saved output in `~/.ctx-compile`.

This folder is made by `npm run build:plugin`; change the sources in the repository instead.
