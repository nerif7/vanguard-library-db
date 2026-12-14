const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { clean, canHaveTrigger, makeApiGet } = require("../tools/common");

test("clean: tanda hubung dan string kosong jadi null, ー tidak", () => {
  for (const v of [null, undefined, "", "  ", "-", "－", "—", "‐", " − "]) assert.equal(clean(v), null, JSON.stringify(v));
  assert.equal(clean("ー"), "ー");
  assert.equal(clean("  Dragon Empire "), "Dragon Empire");
  assert.equal(clean(0), "0");
});

test("canHaveTrigger: grade 0 / null boleh", () => {
  assert.equal(canHaveTrigger(0, null, "Draw"), true);
  assert.equal(canHaveTrigger("0", null, "Draw"), true);
  assert.equal(canHaveTrigger(null, null, "Heal"), true);
  assert.equal(canHaveTrigger(undefined, "Normal Unit", "Heal"), true);
});

test("canHaveTrigger: grade 1+ hanya untuk Trigger Unit eksplisit (Bug A / Bug C)", () => {
  assert.equal(canHaveTrigger(2, "Normal Unit", "Over"), false);
  assert.equal(canHaveTrigger(1, null, "Critical"), false);
  assert.equal(canHaveTrigger(3, "Trigger Unit", "Heal"), true);
  assert.equal(canHaveTrigger(3, "トリガーユニット", "ヒールトリガー"), true);
});

test("canHaveTrigger: Sentinel boleh di grade berapa pun", () => {
  assert.equal(canHaveTrigger(1, "Normal Unit", "Sentinel"), true);
});

async function withServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  try { return await fn(base); } finally { server.close(); }
}

test("makeApiGet: JSON, 404 → null, 4xx tanpa retry, 5xx dengan retry", async () => {
  const hits = {};
  await withServer((req, res) => {
    const p = req.url.slice(1);
    hits[p] = (hits[p] || 0) + 1;
    if (p === "ok") { res.end('{"a":1}'); return; }
    if (p === "missing") { res.statusCode = 404; res.end(); return; }
    if (p === "forbidden") { res.statusCode = 403; res.end(); return; }
    if (p === "flaky") { res.statusCode = hits[p] < 3 ? 503 : 200; res.end('{"b":2}'); return; }
    if (p === "html") { res.end("<html>"); return; }
    res.statusCode = 500; res.end();
  }, async (base) => {
    const get = makeApiGet(base, { backoffMs: 1 });
    assert.deepEqual(await get("ok"), { a: 1 });
    assert.equal(await get("missing"), null);
    await assert.rejects(get("forbidden"), /HTTP 403/);
    assert.equal(hits.forbidden, 1);
    assert.deepEqual(await get("flaky"), { b: 2 });
    assert.equal(hits.flaky, 3);
    await assert.rejects(get("html", 1), /bukan JSON/);
    await assert.rejects(get("down", 2), /HTTP 500/);
    assert.equal(hits.down, 3);
  });
});
