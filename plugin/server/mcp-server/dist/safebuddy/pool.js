// packages/mcp-server/dist/safebuddy/pool.js
async function atOnce(items, use) {
  let out = new Array(items.length), next = 0, work = async () => {
    for (let i = next++; i < items.length; i = next++)
      out[i] = await use(items[i]);
  };
  return await Promise.all(Array.from({ length: Math.min(6, items.length) }, work)), out;
}
export {
  atOnce
};
