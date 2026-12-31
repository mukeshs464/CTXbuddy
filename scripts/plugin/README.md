# CTXbuddy for Claude Code

Claude sends the whole chat again with every request. CTXbuddy makes that smaller:

- **Small helpers.** `ctx-builder` and the others get only the tools they need, not the text of all your connectors and plugins.
- **The right code.** Claude gets the functions that matter and their tests, not whole files.
- **Edit and test in one step.** All edits of a step or none; of the tests, only what failed.
- **Short output.** Passing tests, progress lines and repeated text are left out. The full text is saved on your computer.

What was measured, and the limits of it: [COMPARISON.md](https://github.com/mukeshs464/CTXbuddy/blob/main/benchmarks/COMPARISON.md).

## Install

```
/plugin marketplace add mukeshs464/CTXbuddy
/plugin install ctxbuddy@ctxbuddy
```

It needs Node.js 20 or newer. Open a new chat afterwards. If a project was set up before with `ctx-compile setup`, its own settings stay in charge there.

## Use

Just work as always. Three commands for you:

- `/ctxbuddy:savings` shows where this project's tokens went.
- `/ctxbuddy:slim` finds connectors and plugins this project never uses, and switches them off only after your yes.
- `/ctxbuddy:team` makes a file with your sums by week for your team, without chats, code or project names; with a folder, it adds everyone's files up.

## Privacy

Everything runs on your computer. CTXbuddy sends your code, chats and numbers nowhere. Only its security check asks public lists about known problems in your libraries; for that it sends their names and versions. It keeps its index and saved output in `~/.ctx-compile`.

This folder is made by `npm run build:plugin`; change the sources in the repository instead.
