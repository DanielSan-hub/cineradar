import assert from "node:assert/strict";
import test from "node:test";

import { llmCapacityExhausted } from "../scripts/cineradar/llm.mjs";
import { BOOKKEEPING_CONCURRENCY, markPagesProcessed } from "../scripts/cineradar/operations.mjs";
import { processFetchedPage } from "../scripts/cineradar/process-page.mjs";
import { createRunMetrics } from "../scripts/cineradar/telemetry.mjs";

test("LLM capacity is exhausted only when every configured provider is used up", () => {
  const both = { cloudflareReady: true, groqReady: true };
  assert.equal(llmCapacityExhausted({ ...both, cloudflareUsed: false, groqUsed: false }), false);
  assert.equal(llmCapacityExhausted({ ...both, cloudflareUsed: true, groqUsed: false }), false);
  assert.equal(llmCapacityExhausted({ ...both, cloudflareUsed: false, groqUsed: true }), false);
  assert.equal(llmCapacityExhausted({ ...both, cloudflareUsed: true, groqUsed: true }), true);
  // A provider that is not configured cannot hold capacity back.
  assert.equal(llmCapacityExhausted({ cloudflareReady: true, groqReady: false, cloudflareUsed: true, groqUsed: false }), true);
  assert.equal(llmCapacityExhausted({ cloudflareReady: false, groqReady: true, cloudflareUsed: false, groqUsed: true }), true);
  // Nothing configured is a configuration matter, reported by the run limit.
  assert.equal(llmCapacityExhausted({ cloudflareReady: false, groqReady: false, cloudflareUsed: true, groqUsed: true }), false);
});

test("pages are marked processed a few at a time, each exactly once", async () => {
  const items = Array.from({ length: 40 }, (_, index) => ({
    page: { inputUrl: `https://festival.example/call-${index}` },
    contentHash: `hash-${index}`,
  }));
  items.push({ page: { inputUrl: "not a url" }, contentHash: "skipped" });
  let active = 0;
  let peak = 0;
  const written = new Map();
  await markPagesProcessed(items, {
    client: async (path, init) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      written.set(decodeURIComponent(path.split("canonical_url=eq.")[1]), JSON.parse(init.body).processed_hash);
      active -= 1;
      return null;
    },
  });
  assert.equal(written.size, 40);
  assert.equal(written.get("https://festival.example/call-7"), "hash-7");
  assert.ok(peak > 1 && peak <= BOOKKEEPING_CONCURRENCY, `peak concurrency ${peak}`);
});

test("a page that needs the LLM reports why it could not have it", async () => {
  // Too little structure for the rules: the page needs the LLM.
  const page = {
    inputUrl: "https://news.example/story",
    finalUrl: "https://news.example/story",
    status: "verified",
    httpStatus: 200,
    checkedAt: "2026-12-08T00:00:00.000Z",
    text: "Several festivals announced open calls for short films this season. Filmmakers can submit their work to competitions around the world; details vary by event and are listed on each organizer's website.",
    links: [],
    linkRecords: [],
  };
  for (const [claim, code] of [[false, "LLM_RUN_LIMIT"], ["LLM_PROVIDER_EXHAUSTED", "LLM_PROVIDER_EXHAUSTED"]]) {
    const metrics = createRunMetrics("discovery");
    await assert.rejects(
      processFetchedPage({ page, title: "Story", sourceType: "press", metrics, claimLlmCall: () => claim }),
      (error) => error.code === code && error.metricsRecorded === true,
    );
    assert.equal(metrics.llm_calls, 0, "a refused claim is not counted as an LLM call");
    assert.deepEqual(metrics.rejection_reasons, { [code]: 1 });
  }
});

test("history is written for several hosts at once, one host's records in order", async () => {
  const { persistTemporalObservations } = await import("../scripts/cineradar/temporal-observations.mjs");
  const hosts = ["aurora.example", "boreal.example", "cinema.example", "delta.example"];
  const records = hosts.flatMap((host) => [1, 2, 3].map((index) => ({
    canonical_key: `${host}-${index}`,
    title: `Call ${index}`,
    source_type: "press",
    source_url: `https://${host}/calls/${index}`,
    source_url_last_checked_at: "2026-12-08T12:00:00.000Z",
    deadline: null,
    deadline_status: "unknown",
    raw_payload: {},
    _provenance: [],
  })));
  const stored = records.map((record, index) => ({ id: `id-${index}`, canonical_key: record.canonical_key }));
  const order = [];
  let active = 0;
  let peak = 0;
  const counts = await persistTemporalObservations(records, stored, "run-1", {
    sourceRows: [],
    client: async (path, init) => {
      assert.equal(path, "rpc/record_opportunity_observation");
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 3));
      order.push(new URL(JSON.parse(init.body).p_source_url));
      active -= 1;
      return { inserted: true, conflict_count: 0 };
    },
  });
  assert.equal(counts.observationsInserted, 12);
  assert.ok(peak > 1, "different hosts are handled together");
  for (const host of hosts) {
    assert.deepEqual(order.filter((url) => url.host === host).map((url) => url.pathname), ["/calls/1", "/calls/2", "/calls/3"]);
  }
});

test("the last LLM reading of each page comes from the cost ledger, page by page", async () => {
  const { loadRecentLlmReads } = await import("../scripts/cineradar/llm-reread.mjs");
  const now = Date.parse("2026-12-08T12:00:00Z");
  const first = Array.from({ length: 1000 }, (_, index) => ({
    occurred_at: "2026-12-02T06:00:00Z",
    source_url: `https://list.example/call-${index}`,
  }));
  const second = [
    { occurred_at: "2026-12-06T06:00:00Z", source_url: "https://list.example/call-7" },
    { occurred_at: "2026-12-05T06:00:00Z", source_url: "https://WWW.Volatile.example/page#top" },
    { occurred_at: "2026-12-07T06:00:00Z", source_url: null },
  ];
  const paths = [];
  const reads = await loadRecentLlmReads({
    days: 7,
    now,
    client: async (path) => { paths.push(path); return paths.length === 1 ? first : second; },
  });
  assert.equal(paths.length, 2);
  assert.match(paths[0], /occurred_at=gte\.2026-12-01T12%3A00%3A00\.000Z/);
  assert.match(paths[1], /offset=1000$/);
  assert.equal(reads.size, 1001);
  assert.equal(reads.get("https://list.example/call-7"), Date.parse("2026-12-06T06:00:00Z"), "the latest reading wins");
  assert.ok(reads.has("https://www.volatile.example/page"), "URLs are compared in canonical form");
  assert.equal((await loadRecentLlmReads({ days: 0, client: async () => { throw new Error("not called"); } })).size, 0);
});

test("a page waits the configured days after its last LLM reading", async () => {
  const { hoursUntilReread } = await import("../scripts/cineradar/llm-reread.mjs");
  const now = Date.parse("2026-12-08T12:00:00Z");
  const reads = new Map([
    ["https://list.example/recent", Date.parse("2026-12-06T12:00:00Z")],
    ["https://list.example/old", Date.parse("2026-12-01T11:00:00Z")],
  ]);
  const options = { days: 7, now };
  assert.equal(hoursUntilReread(reads, { finalUrl: "https://list.example/recent" }, options), 5 * 24);
  assert.equal(hoursUntilReread(reads, { inputUrl: "https://list.example/recent#x", finalUrl: "https://list.example/moved" }, options), 5 * 24);
  assert.equal(hoursUntilReread(reads, { finalUrl: "https://list.example/old" }, options), null);
  assert.equal(hoursUntilReread(reads, { finalUrl: "https://list.example/never" }, options), null);
  assert.equal(hoursUntilReread(reads, { finalUrl: "https://list.example/recent" }, { days: 0, now }), null);
});

test("the LLM claim sees the page, and a recently read page is refused by name", async () => {
  const page = {
    inputUrl: "https://news.example/story", finalUrl: "https://news.example/story", status: "verified",
    httpStatus: 200, checkedAt: "2026-12-08T00:00:00.000Z", links: [], linkRecords: [],
    text: "Several festivals announced open calls for short films this season. Filmmakers can submit their work to competitions around the world; details vary by event and are listed on each organizer's website.",
  };
  const metrics = createRunMetrics("discovery");
  let seen = null;
  await assert.rejects(
    processFetchedPage({ page, title: "Story", sourceType: "press", metrics, claimLlmCall: (claimed) => { seen = claimed; return "LLM_RECENTLY_READ"; } }),
    (error) => error.code === "LLM_RECENTLY_READ" && /read this page a few days ago/.test(error.message),
  );
  assert.equal(seen, page);
  assert.deepEqual(metrics.rejection_reasons, { LLM_RECENTLY_READ: 1 });
});

test("a monitor fetch does not end a page's wait for the LLM", async () => {
  const { observeFetchedPage } = await import("../scripts/cineradar/operations.mjs");
  const page = { inputUrl: "https://volatile.example/", finalUrl: "https://volatile.example/", text: "views: 9270", checkedAt: new Date().toISOString() };
  const observe = async (existing) => {
    let body;
    await observeFetchedPage(page, { existing, client: async (_path, init) => { [body] = JSON.parse(init.body); return [body]; } });
    return body;
  };
  const future = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const waiting = await observe({ content_hash: "old", last_error: "LLM_RECENTLY_READ", next_retry_at: future });
  assert.equal(waiting.next_retry_at, future);
  assert.equal(waiting.last_error, "LLM_RECENTLY_READ");
  const over = await observe({ content_hash: "old", last_error: "LLM_RECENTLY_READ", next_retry_at: new Date(Date.now() - 1000).toISOString() });
  assert.equal(over.next_retry_at, null);
  assert.equal(over.last_error, null);
  const other = await observe({ content_hash: "old", last_error: "LLM_RUN_LIMIT", next_retry_at: future });
  assert.equal(other.next_retry_at, null, "other deferrals keep their current behaviour");
});
