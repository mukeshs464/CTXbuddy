// packages/mcp-server/dist/safebuddy/forms.js
var decode = (s) => s.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
function attribute(tag, name) {
  let m = new RegExp(`\\s${name}=(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return m ? decode(m[1] ?? m[2] ?? m[3]) : void 0;
}
var formsIn = (html) => html.match(/<form\b[\s\S]*?<\/form>/gi) ?? [];
function hiddenFields(html, names) {
  let forms = formsIn(html), form = forms.find((f) => names.some((n) => f.includes(`name="${n}"`))) ?? forms[0] ?? "", out = {};
  for (let [input] of form.matchAll(/<input\b[^>]*>/gi)) {
    let name = attribute(input, "name");
    name && attribute(input, "type")?.toLowerCase() === "hidden" && (out[name] = attribute(input, "value") ?? "");
  }
  return out;
}
var KEEPS = /mail|phone|post_?code|zip|country|url|slug|date|price|number|quantity|username/i;
function fillForm(html, address, own, marker) {
  let form = formsIn(html).find((f) => {
    let open = /^<form\b[^>]*>/i.exec(f)?.[0] ?? "", action = attribute(open, "action");
    return attribute(open, "method")?.toLowerCase() !== "post" ? !1 : action === address || own && (!action || action === "." || action.startsWith("?"));
  });
  if (!form)
    return;
  let out = {};
  for (let [tag] of form.matchAll(/<(?:input|button)\b[^>]*>/gi)) {
    let name = attribute(tag, "name"), type = (attribute(tag, "type") ?? "text").toLowerCase(), value = attribute(tag, "value") ?? "";
    if (!name || /csrf/i.test(name) || type === "file" || type === "reset" || (type === "checkbox" || type === "radio") && !/\schecked/i.test(tag))
      continue;
    let text = type === "text" || type === "search";
    type === "email" && !value ? out[name] = `${marker}@safebuddy.test` : type === "password" ? out[name] = "" : out[name] ??= text && !KEEPS.test(name) ? marker : value;
  }
  for (let [area, open, value] of form.matchAll(/(<textarea\b[^>]*>)([\s\S]*?)<\/textarea>/gi)) {
    let name = attribute(open, "name");
    name && area && (out[name] = KEEPS.test(name) ? decode(value.trim()) : marker);
  }
  for (let [, open, options] of form.matchAll(/(<select\b[^>]*>)([\s\S]*?)<\/select>/gi)) {
    let name = attribute(open, "name"), all = options.match(/<option\b[^>]*>/gi) ?? [], chosen = all.find((o) => /\sselected/i.test(o)) ?? all.find((o) => attribute(o, "value"));
    name && chosen && (out[name] = attribute(chosen, "value") ?? "");
  }
  return out;
}
export {
  fillForm,
  hiddenFields
};
