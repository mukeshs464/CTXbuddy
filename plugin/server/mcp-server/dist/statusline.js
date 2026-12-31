// packages/mcp-server/dist/statusline.js
import { readSavings } from "./store.js";
import { openWindow, recentUsage, spentSince, startOfToday, WINDOW_MS } from "./usage.js";
var LOG_TIME_MS = 300, SEPARATOR = " | ", MARGIN = 4, SAVINGS_BYTES = 128 * 1024, CODES = { green: 32, yellow: 33, red: 31 }, paint = (text, colour) => `\x1B[${CODES[colour]}m${text}\x1B[0m`, plain = (text) => text.replace(/\u001b\[\d+m/g, ""), percent = (used) => paint(`${Math.round(used)}%`, used >= 80 ? "red" : used >= 50 ? "yellow" : "green"), tokens = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : `${Math.round(n)}`, dollars = ({ cost, exact }) => `$${cost.toFixed(cost >= 100 ? 0 : 2)}${exact ? "" : "+"}`, clock = (at) => new Date(at).toTimeString().slice(0, 5), day = (at) => new Date(at).toLocaleDateString("en-US", { weekday: "short" }), current = (limit, now) => limit?.resets_at && limit.resets_at * 1e3 > now ? limit : void 0;
function fullAt(used, start, now) {
  if (used < 10 || now - start < 20 * 6e4)
    return null;
  let at = start + (now - start) * 100 / used;
  return at < start + WINDOW_MS ? Math.max(at, now) : null;
}
var spent = (label, sum) => sum.requests > 0 ? `${label} ${dollars(sum)}` : null, PARTS = {
  model: ({ model, effort, fast_mode }) => [model?.display_name ?? model?.id, effort?.level, fast_mode && "fast"].filter(Boolean).join(" "),
  context: ({ context_window: c }) => {
    let u = c?.current_usage, n = u ? (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) : 0, used = c?.used_percentage ?? (n && c?.context_window_size ? n / c.context_window_size * 100 : null);
    return used === null ? null : n ? [`context ${tokens(n)} (${percent(used)})`, `context ${percent(used)}`] : `context ${percent(used)}`;
  },
  chat: ({ cost }) => cost?.total_cost_usd ? `chat ${dollars({ cost: cost.total_cost_usd, exact: !0 })}` : null,
  window: ({ rate_limits }, { now, usage }) => {
    let limit = current(rate_limits?.five_hour, now), start = limit?.resets_at ? limit.resets_at * 1e3 - WINDOW_MS : usage && openWindow(usage.requests, now);
    if (start === null)
      return null;
    let sum = usage && spentSince(usage.requests, start), used = limit?.used_percentage, full = used === void 0 ? null : fullAt(used, start, now), cost = sum?.requests ? dollars(sum) : "", warning = full === null ? "" : paint(full > now ? `full about ${clock(full)}` : "full", "red"), resets = `resets ${clock(start + WINDOW_MS)}`, line = (...facts) => `5h ${facts.filter(Boolean).join(", ")}`;
    return used === void 0 ? line(cost, resets) : [line(cost, `${percent(used)} used`, warning, resets), line(percent(used), warning || resets)];
  },
  week: ({ rate_limits }, { now }) => {
    let limit = current(rate_limits?.seven_day, now);
    if (limit?.used_percentage === void 0 || !limit.resets_at)
      return null;
    let short = `week ${percent(limit.used_percentage)}`, resets = limit.resets_at * 1e3;
    return limit.used_percentage >= 80 ? [`${short}, resets ${day(resets)} ${clock(resets)}`, short] : short;
  },
  today: (_, { now, usage }) => usage && spent("today", spentSince(usage.requests, startOfToday(now))),
  hour: (_, { now, usage }) => usage && spent("last hour", spentSince(usage.requests, now - 36e5)),
  saved: (_, { savedToday }) => savedToday >= 1e3 ? `saved ${tokens(savedToday)}` : null
}, STATUS_PARTS = Object.keys(PARTS);
async function statusLine(input, options = {}) {
  let show = options.show ?? STATUS_PARTS, unknown = show.find((p) => !Object.hasOwn(PARTS, p));
  if (unknown !== void 0)
    return `ctx-compile statusline: no part "${unknown}"; there are ${STATUS_PARTS.join(", ")}`;
  let now = options.now ?? Date.now(), today = startOfToday(now), [usage, savings] = await Promise.all([
    recentUsage({ now, home: options.home, timeLimit: LOG_TIME_MS }).catch(() => null),
    show.includes("saved") ? readSavings(SAVINGS_BYTES).catch(() => []) : []
  ]), known = {
    now,
    usage: usage?.complete ? usage : null,
    savedToday: savings.reduce((n, s) => Date.parse(s.at) >= today ? n + s.before - s.after : n, 0)
  }, parts = [], left = (options.columns || 1 / 0) - MARGIN;
  for (let name of show) {
    let forms;
    try {
      forms = PARTS[name](input, known);
    } catch {
      continue;
    }
    let width = (form) => plain(form).length + (parts.length > 0 ? SEPARATOR.length : 0), all = [forms ?? ""].flat().filter(Boolean), part = all.find((form) => width(form) <= left) ?? (parts.length === 0 ? all.at(-1) : void 0);
    part && (left -= width(part), parts.push(options.colour === !1 ? plain(part) : part));
  }
  return parts.join(SEPARATOR);
}
async function runStatusLine(argv) {
  if (process.stdin.isTTY) {
    console.log(`Claude Code calls this and sends its status in; \`setup\` adds it to a project. Parts, for --show: ${STATUS_PARTS.join(",")}`);
    return;
  }
  setTimeout(() => process.exit(0), 5e3).unref();
  let chunks = [];
  for await (let chunk of process.stdin)
    chunks.push(chunk);
  let input = {};
  try {
    input = JSON.parse(Buffer.concat(chunks).toString("utf-8").replace(/^\ufeff/, "")) ?? {};
  } catch {
  }
  let [flag, parts] = argv;
  if (flag !== void 0 && (flag !== "--show" || !parts)) {
    console.log(`ctx-compile statusline: only "--show" with parts is known; there are ${STATUS_PARTS.join(",")}`);
    return;
  }
  let show = parts?.split(",").map((p) => p.trim());
  console.log(await statusLine(input, { show, columns: Number(process.env.COLUMNS) || void 0, colour: !process.env.NO_COLOR }));
}
export {
  STATUS_PARTS,
  runStatusLine,
  statusLine
};
