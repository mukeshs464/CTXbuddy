---
name: check-my-app
description: Checks a Flask or Django app for wrong data that appears only when people act at the same moment, on a safe local copy. Use when the person says "check my app", or asks for bugs with simultaneous users, double clicks or race conditions.
---
Before the first tool call, say exactly this: "Claude Code will ask if it may use DevBuddy's tools. Choose Yes. Then my page opens in your browser."

Then use DevBuddy's tools one after the other, and nothing else, to run anything:

1. `check_app_begin` with the folder. Tell the person what it says to tell them, before you read any code.
2. Read the code, and write the actions and rules as it describes. Never open `.env` files, keys or database files, and don't look for reports about this app elsewhere on the computer or the internet.
3. `check_app_try`. DevBuddy's page opens in the person's browser. After a no, stop.
4. `check_app_run` with the best stories. A page opens on which the person ticks the tests and says yes or no to exactly those.
5. `check_app_status` until it is done, then the result in simple words: one clear line for each story, then the line about the fields, and what was not tested, not watched or hidden.
6. Last, apart from the results and only if you have some: "Claude suspects this, DevBuddy didn't test it".

It works in every mode of Claude Code. When nothing was run, repeat DevBuddy's words, such as "Not run: you said no". That is not a failure.
Never answer for the person, never open or control the page with any tool, and never claim that only a person can say yes; the tools say what is blocked and what isn't.
Don't change the app's code unless the person asks for it.
