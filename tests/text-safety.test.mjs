import assert from "node:assert/strict";
import test from "node:test";

import { htmlCodePoint, postgresSafeBody, postgresSafeJson } from "../lib/text-safety.mjs";
import { postIsolatingRejectedRows, supabase } from "../scripts/cineradar/supabase.mjs";
import { plainText } from "../scripts/cineradar/web-validation.mjs";

const NUL = "\u0000";

function pgError(code, status = 400) {
  const error = new Error(`Supabase ${status}: {"code":"${code}"}`);
  error.status = status;
  error.pgCode = code;
  return error;
}

test("numeric HTML references the database refuses become U+FFFD", () => {
  assert.equal(htmlCodePoint(0), "�");
  assert.equal(htmlCodePoint(0xd83d), "�");
  assert.equal(htmlCodePoint(0x110000), "�");
  assert.equal(htmlCodePoint(Number.NaN), "�");
  assert.equal(htmlCodePoint(0x1f3ac), "🎬");
  assert.equal(htmlCodePoint(233), "é");
});

test("page text never carries NUL or unpaired surrogates, and odd references do not throw", () => {
  const text = plainText(`<p>Call&#0; for &#x0;films${NUL} &#55357; deadline &#99999999; 1 May &#233;</p>`);
  assert.equal(text.includes(NUL), false);
  assert.equal(text.isWellFormed(), true);
  assert.match(text, /Call� for �films � deadline � 1 May é/);
});

test("a JSON body loses NUL and unpaired surrogates but keeps everything else", () => {
  const value = {
    title: `Short${NUL} Film \ud83d Call 🎬`,
    raw_payload: { evidence: [`a${NUL}b`, "literal \\u0000 text"], [`k${NUL}ey`]: 1 },
    count: 3,
    flag: null,
  };
  const body = postgresSafeBody(JSON.stringify(value));
  assert.equal(body.includes("\\u0000"), true, "the literal backslash text survives");
  const parsed = JSON.parse(body);
  assert.deepEqual(parsed, {
    title: "Short Film � Call 🎬",
    raw_payload: { evidence: ["ab", "literal \\u0000 text"], key: 1 },
    count: 3,
    flag: null,
  });
  assert.deepEqual(postgresSafeJson(parsed), parsed);
  const clean = JSON.stringify([{ title: "Festival 🎬", n: 1 }]);
  assert.equal(postgresSafeBody(clean), clean, "clean bodies are sent unchanged");
  assert.equal(postgresSafeBody("not json \\u0000"), "not json \\u0000");
});

test("every Supabase write is sent without characters PostgreSQL refuses", async () => {
  let sent;
  await supabase("opportunities", {
    method: "POST",
    body: JSON.stringify([{ title: `Bad${NUL}Title` }]),
  }, {
    request: async (_path, init) => {
      sent = init.body;
      return new Response("[]");
    },
  });
  assert.deepEqual(JSON.parse(sent), [{ title: "BadTitle" }]);
});

test("a Supabase failure carries its HTTP status and PostgreSQL code", async () => {
  await assert.rejects(
    supabase("opportunities", { method: "POST", body: "[]" }, {
      request: async () => new Response('{"code":"22P05","message":"unsupported Unicode escape sequence"}', { status: 400 }),
    }),
    (error) => error.status === 400 && error.pgCode === "22P05",
  );
});

test("one refused row is set aside and every other row is stored", async () => {
  const rows = Array.from({ length: 450 }, (_, index) => ({ id: index, bad: index === 317 }));
  let requests = 0;
  const { stored, rejected } = await postIsolatingRejectedRows(rows, async (batch) => {
    requests += 1;
    if (batch.some((row) => row.bad)) throw pgError("22P05");
    return batch;
  });
  assert.equal(stored.length, 449);
  assert.deepEqual(rejected.map(({ row }) => row.id), [317]);
  assert.ok(requests < 30, `bisection stays cheap (${requests} requests)`);
});

test("request-level failures are not mistaken for bad rows", async () => {
  const rows = [{ id: 1 }, { id: 2 }];
  await assert.rejects(
    postIsolatingRejectedRows(rows, async () => { throw pgError("PGRST204"); }),
    /PGRST204/,
  );
  await assert.rejects(
    postIsolatingRejectedRows(rows, async () => { throw new TypeError("fetch failed"); }),
    /fetch failed/,
  );
});

test("a batch where most rows are refused fails loudly instead of storing nothing", async () => {
  const rows = Array.from({ length: 20 }, (_, index) => ({ id: index }));
  await assert.rejects(
    postIsolatingRejectedRows(rows, async () => { throw pgError("23514"); }),
    /Most rows were refused \(20\/20\)/,
  );
});
