/** A small router: a page gets { params, query, body, headers } and returns what is sent as JSON. */
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function createRouter() {
  const routes = [];
  const before = [];
  const add = (method) => (path, page) => routes.push({ method, parts: path.split("/"), page });

  function find(method, pathname) {
    const parts = pathname.split("/");
    for (const r of routes) {
      if (r.method !== method || r.parts.length !== parts.length) continue;
      const params = {};
      if (r.parts.every((p, i) => (p.startsWith(":") ? ((params[p.slice(1)] = decodeURIComponent(parts[i])), true) : p === parts[i]))) return { page: r.page, params };
    }
    return null;
  }

  async function readBody(req) {
    let text = "";
    for await (const chunk of req) {
      text += chunk;
      if (text.length > 10_000) throw new HttpError(413, "Too long");
    }
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      throw new HttpError(400, "Not JSON");
    }
  }

  async function handle(req, res) {
    const url = new URL(req.url, "http://shop");
    let status = 200;
    let answer;
    try {
      const found = find(req.method, url.pathname);
      if (!found) throw new HttpError(404, "No such page");
      for (const step of before) await step(req, res);
      const body = req.method === "POST" ? await readBody(req) : undefined;
      answer = await found.page({ params: found.params, query: Object.fromEntries(url.searchParams), body, headers: req.headers });
    } catch (e) {
      status = e.status ?? 500;
      answer = { error: e.status ? e.message : "Something went wrong" };
      if (!e.status) console.error(e.message);
    }
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(answer));
  }

  return { get: add("GET"), post: add("POST"), use: (step) => before.push(step), handle };
}

module.exports = { createRouter, HttpError };
