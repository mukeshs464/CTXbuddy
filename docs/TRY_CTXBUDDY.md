# Try CTXbuddy for a week

For the first people who test CTXbuddy with Claude Code. It takes ten minutes to set up, and then you work as always.

## Day 1

1. Check that Node.js 20 or newer is there: `node --version`.
2. In Claude Code, install the plugin and open a new chat:
   ```
   /plugin marketplace add mukeshs464/CTXbuddy
   /plugin install ctxbuddy@ctxbuddy
   ```
3. In a project you use every day, type `/ctxbuddy:savings`. It shows where your tokens went before CTXbuddy.
4. Type `/ctxbuddy:slim`. It names connectors and plugins this project never uses. Nothing is switched off without your yes, and `--undo` takes it back.

5. Only if you want the speed tests: type `/ctxbuddy:devbuddy`. It fetches DevBuddy once (119 MB, needs Java 21 or newer) after your yes, and prepares this project.
6. `/ctxbuddy:dashboard` shows everything on one page: saved tokens, speed and security.

## During the week

Work as always. Write down when something was wrong or annoying: Claude got the wrong code, a test result was cut too much, a helper did worse than Claude itself. One line each is enough.

## Day 7

1. Type `/ctxbuddy:savings` again.
2. Type `/ctxbuddy:team`. It makes a file with sums by week and nothing else: no project names, no chats, no code. Look at it before you send it.
3. Answer three questions: Would you keep it? What would you miss most? What annoyed you?

## For a team

Put everyone's files in one folder and type `/ctxbuddy:team <folder>`. It shows, week by week, how many people used Claude Code, the tokens for each request, and the cost at list prices. No server is needed.

## What to expect

What we measured, and how, is in [COMPARISON.md](../benchmarks/COMPARISON.md). People with many connectors, or with long chats, save the most. Someone with neither may save little, and a very small task can cost slightly more than without CTXbuddy.

## Take it out

`/plugin uninstall ctxbuddy@ctxbuddy`. If you used `/ctxbuddy:slim`, take that back first. The saved index and output are in `~/.ctx-compile`, which you can delete.
