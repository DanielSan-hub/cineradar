import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

import { alignOpportunityPayload } from "../lib/ingest-payload.mjs";
import { fetchWithTimeout } from "../scripts/cineradar/http.mjs";
import { supabase } from "../scripts/cineradar/supabase.mjs";

function record(runtime) {
  return {
    slug: "short-film-call", title: "Short Film Call", organizer: "Film Organizer",
    category: "Traditional festival", source_url: "https://festival.example/submit",
    canonical_key: "fixture-key", max_runtime_minutes: runtime,
    raw_payload: { field_evidence: { max_runtime: "Maximum runtime: 4.5 minutes" } },
  };
}

test("a fractional runtime cannot reject a mixed SQL batch or be rounded into a false limit", () => {
  const original = record(4.5);
  for (const integrity of [false, true]) {
    const [fractional, whole] = alignOpportunityPayload([original, record(15)], { integrity });
    assert.equal(fractional.max_runtime_minutes, null);
    assert.equal(fractional.raw_payload.storage_compatibility.max_runtime_minutes, 4.5);
    assert.equal(fractional.raw_payload.field_evidence.max_runtime, "Maximum runtime: 4.5 minutes");
    assert.equal(whole.max_runtime_minutes, 15);
    assert.deepEqual(Object.keys(fractional), Object.keys(whole));
  }
  assert.equal(original.max_runtime_minutes, 4.5);
  assert.equal(original.raw_payload.storage_compatibility, undefined);
});

test("runtime payloads fit the SQL integer range; exact numeric strings remain usable", () => {
  for (const value of ["4.5", -1, 2_147_483_648, "unknown", true]) {
    const [payload] = alignOpportunityPayload([record(value)], { integrity: true });
    assert.equal(payload.max_runtime_minutes, null);
    assert.equal(payload.raw_payload.storage_compatibility.max_runtime_minutes, value);
  }
  const [payload] = alignOpportunityPayload([record("15")], { integrity: true });
  assert.equal(payload.max_runtime_minutes, 15);
});

test("Supabase retries connection and body failures, including truncated JSON, with bounded backoff", async () => {
  let attempts = 0;
  const waits = [];
  const result = await supabase("unused", {}, {
    request: async () => {
      attempts += 1;
      if (attempts === 1) throw new TypeError("fetch failed");
      if (attempts === 2) return { ok: true, status: 200, text: async () => { throw new TypeError("terminated"); } };
      if (attempts === 3) return new Response('[{"id":');
      return new Response('[{"id":"ok"}]');
    },
    wait: async (ms) => { waits.push(ms); },
  });
  assert.deepEqual(result, [{ id: "ok" }]);
  assert.equal(attempts, 4);
  assert.deepEqual(waits, [1000, 2000, 4000]);
});

test("persistent network failures stop after four attempts", async () => {
  let attempts = 0;
  const waits = [];
  await assert.rejects(supabase("unused", {}, {
    request: async () => { attempts += 1; throw new TypeError("fetch failed"); },
    wait: async (ms) => { waits.push(ms); },
  }), /fetch failed/);
  assert.equal(attempts, 4);
  assert.deepEqual(waits, [1000, 2000, 4000]);
});

for (const status of [429, 500, 502, 503, 504]) {
  test(`Supabase recovers from HTTP ${status}`, async () => {
    let attempts = 0;
    assert.deepEqual(await supabase("unused", {}, {
      request: async () => ++attempts === 1 ? new Response("temporary", { status }) : new Response("[]"),
      wait: async () => {},
    }), []);
    assert.equal(attempts, 2);
  });
}

test("Supabase does not retry permanent validation errors", async () => {
  let attempts = 0;
  await assert.rejects(supabase("unused", {}, {
    request: async () => { attempts += 1; return new Response('{"code":"22P02"}', { status: 400 }); },
    wait: async () => { assert.fail("A permanent error must not be retried"); },
  }), /Supabase 400:.*22P02/);
  assert.equal(attempts, 1);
});

test("the database response body remains subject to its request timeout", async (t) => {
  t.mock.method(globalThis, "fetch", async (_url, { signal }) => new Response(new ReadableStream({
    start(controller) {
      signal.addEventListener("abort", () => controller.error(new DOMException("Timed out", "AbortError")), { once: true });
    },
  })));
  await assert.rejects(fetchWithTimeout("https://db.example", {}, 10, (response) => response.text()), { name: "AbortError" });
});

test("a bookkeeping failure for a robots-blocked source does not abort the monitor", () => {
  const monitorUrl = new URL("../scripts/cineradar/monitor.mjs", import.meta.url).href;
  const script = `
    import assert from 'node:assert/strict';
    const attempts = [];
    const finishes = [];
    const sources = ['a', 'b'].map(id => ({
      id, name: 'Festival ' + id, url: 'https://festival-' + id + '.example/',
      enabled: true, priority: 3, tier: 3, source_family: 'official-site',
      source_type: 'official', adapter: 'link-window', adapter_config: {},
      next_check_at: null, last_checked_at: null,
    }));
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(input);
      if (url.pathname === '/robots.txt') return new Response('User-agent: *\\nDisallow: /');
      assert.equal(url.origin, 'https://db.example');
      const table = url.pathname.split('/').at(-1);
      if (table === 'sources' && init.method === 'PATCH' && url.searchParams.get('id') === 'eq.a') {
        return new Response('bookkeeping unavailable', { status: 400 });
      }
      if (table === 'sources' && url.searchParams.get('select') === '*') return Response.json(sources);
      if (table === 'pipeline_runs' && init.method === 'POST') return Response.json([{ id: 'test-run' }]);
      if (table === 'pipeline_runs' && init.method === 'PATCH') finishes.push(JSON.parse(init.body));
      if (table === 'discovery_attempts' && init.method === 'POST') attempts.push(...JSON.parse(init.body));
      return Response.json([]);
    };
    await import(${JSON.stringify(monitorUrl)});
    assert.equal(process.exitCode ?? 0, 0);
    assert(attempts.some(row => row.source_id === 'b' && row.status === 'blocked'));
    assert(attempts.some(row => row.source_id === 'a' && row.status === 'failed'));
    assert.equal(finishes.at(-1).status, 'succeeded');
  `;
  const output = execFileSync(process.execPath, ["--input-type=module"], {
    input: script, encoding: "utf8", timeout: 15_000,
    env: {
      ...process.env, NEXT_PUBLIC_SUPABASE_URL: "https://db.example",
      SUPABASE_SERVICE_ROLE_KEY: "test-only", BROWSER_RENDER_ENABLED: "false",
      SOURCE_REFRESH_LIMIT: "2", MONITOR_CONCURRENCY: "1",
    },
  });
  const summary = JSON.parse(output.trim().split("\n").at(-1));
  assert.equal(summary.status, "succeeded");
  assert.equal(summary.sources_checked, 2);
  assert.equal(summary.call_signal.robotsBlocked, 2);
});
