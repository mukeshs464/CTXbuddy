# SafeBuddy

SafeBuddy attacks a project's own app on this computer, hands each proven hole to Claude, and repeats the same attack to prove the fix.

It never says that an app is 100% safe. It says what it attacked, what happened, and what it did **not** check.

## What it checks today

| Check | Attack | ASVS 5.0 |
|---|---|---|
| Login | Every protected page as nobody, with an edited and an unsigned token, and with headers that claim to be a user | 8.2.1 |
| Owner | User B opens, changes and deletes user A's things, and the other way round | 8.2.2 |
| Admin | A normal user opens and uses admin pages | 8.2.1 |
| Own role | A user adds `role: admin` and similar fields to their own requests | 8.2.3 |

Not built yet: SQL injection, scripts in pages (XSS), forged requests (CSRF), rate limits, secrets, libraries, headers, payments and webhooks. Every report lists them as not covered.

It works with Node and Python apps. It finds the pages of Express, FastAPI, Flask and Django.

## Use it

1. The project needs a `devbuddy.yml` (`ctx-compile setup` writes one) and a `safebuddy.yml` (below).
2. Commit your work: SafeBuddy tests a copy made by Git.
3. Allow it, in your own terminal. Claude cannot do this for you:

   ```bash
   node packages/mcp-server/dist/cli.js safebuddy approve <project folder>
   ```

4. In Claude: *"Use SafeBuddy on this project."* Without Claude: `cli.js safebuddy <project folder>`.

`cli.js safebuddy map <project folder>` only shows the pages and who may use them; it starts no app. For Django it loads the project's code to ask for its pages.

## Results

| Result | Meaning |
|---|---|
| HOLE PROVEN | The attack worked. The request and the answer are in the report |
| POSSIBLE | It worked, but only a person can say whether that is wrong |
| SAFE | The attack was refused, and the same request still worked for the right user |
| NOT CHECKED | It could not be tested, with the reason |
| DOESN'T APPLY | Nothing private there |

| Verdict on a fix | Meaning |
|---|---|
| CLOSED | The attack and its variations fail now, the tests pass, and normal users get the same answers |
| STILL OPEN | The attack or a variation still works |
| BROKE SOMETHING | The hole is closed, but tests fail or somebody lost something they may use |
| NOT PROVEN | The two versions could not be compared, with the reason |

Code decides all of these from recorded answers, never the AI. After three failed tries on one cause, a person should look.

## safebuddy.yml

```yaml
app: devbuddy.yml            # how the app starts

database:                    # one of these three; without it SafeBuddy refuses to attack
  file: shop.db              #   a SQLite file, made new in the copy
  # inMemory: true           #   the app keeps its data in memory
  # variable: DATABASE_URL   #   a test database on this computer, with "test" in its name
  # url: postgres://localhost:5432/shop_test

setup: npm run seed          # fills the test database, before every start
env: { MODE: test }          # {copy} is the app's folder in the copy; ${env:NAME} reads a variable

users:                       # test users that `setup` creates, never real ones
  a: { name: asha, password: asha-test-pass }
  b: { name: bilal, password: bilal-test-pass }
  admin: { name: root, password: root-test-pass }

login:
  request: POST /api/login
  body: { name: "{name}", password: "{password}" }
  # send: form               # for HTML forms
  # page: /login             # opened first, for the form's hidden fields
  # token: auth_token        # the field of the answer that holds a token

make:                        # gives each user something of their own; {marker} is a secret word
  - request: POST /api/orders
    body: { note: "{marker}" }

access:                      # who may use a page, where the code does not say: anyone, user, owner, admin
  "GET /api/reports/:id": owner
  "* /admin/*": admin

bodies:                      # a valid request for a page, when SafeBuddy cannot work one out
  POST /api/admin/products: { name: "{marker}", priceCents: 500 }
```

Only `database` is required, but without two users most checks end as NOT CHECKED.

## Safety rules

- Attacks go to `127.0.0.1` only. Redirects are never followed.
- The app runs in a temporary copy. Your folder and your database are not touched.
- The app cannot reach other computers while it runs, so no real email, payment or webhook goes out. It also cannot reach other databases on this computer. If this block does not load, no attack is sent.
- The app sees only the settings in `safebuddy.yml`, not yours. A key that looks live stops the run.
- A person must allow it. The approval ends after 8 hours (72 at most), and at once when the start command, the setup or the database changes.
- Reports stay in `.perf/security/`. Emails, passwords and tokens in answers are hidden.

The block has limits:
- It covers the network functions of Node and Python. Drivers written in C, such as `psycopg2`, and other programs that the app starts do not go through it. For those, only the hidden settings protect you, so an address or key written in the code itself still works. Take it out of the code first.
- It is there for mistakes, not for hostile code. Use SafeBuddy on your own projects only.

## Accepting a hole

```bash
node packages/mcp-server/dist/cli.js safebuddy accept <hole id> --because "only used inside the office" <project folder>
```

Only a person can do this. Later reports still show the hole, with the reason.

## How we test SafeBuddy

| App | Command |
|---|---|
| `examples/leaky-shop`: a small shop with holes that we planted | `node examples/leaky-shop/score.mjs` |
| `examples/oscar-practice`: a local copy of django-oscar, a real shop. The holes are ours; django-oscar does not have them | `node examples/oscar-practice/score.mjs <clone> <its Python>` |

Both print the holes found and missed, false alarms, and the verdict on every good and wrong fix.

## Where the ideas come from

We read these projects for ideas and wrote our own code; nothing is copied from them.

| Source | Idea we use |
|---|---|
| Autorize (Burp add-on) | Send the same request as nobody, as another user and as an admin |
| Strix, Shannon | Report only what an attack proved. For a fix: is the hole closed, and does normal use still work? |
| OWASP ASVS 5.0 | The numbers on each check |
| OWASP Web Security Testing Guide | Variations of an attack on somebody else's items |
