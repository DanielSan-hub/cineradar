// A page the LLM has read is not sent to it again for a few days (owner
// decision 2026-12-08). Measured over 30 days: 2,567 of 4,811 LLM calls
// re-read a page already read, 2,269 of them within 7 days, because the page
// text differs on every visit (view counters, rotating blocks), while 1,730
// pages waited for a first reading. The cost: a real change on a page only
// the LLM can read is seen up to that many days late. Pages read with rules
// (series sites, deterministic extraction) are not affected.

import { supabase } from "./supabase.mjs";
import { canonicalizeUrl } from "./web-validation.mjs";

export const LLM_RECENTLY_READ = "LLM_RECENTLY_READ";
const HOUR = 3_600_000;

/**
 * When the LLM last read each page, from the cost ledger (every LLM call is
 * recorded there with its page URL): no extra table or column.
 *
 * @returns {Promise<Map<string, number>>} canonical URL -> time of last reading (ms)
 */
export async function loadRecentLlmReads({ days, now = Date.now(), client = supabase } = {}) {
  const reads = new Map();
  if (!(days > 0)) return reads;
  const since = new Date(now - days * 24 * HOUR).toISOString();
  for (let offset = 0; ; offset += 1000) {
    const rows = await client(
      "provider_usage_events?select=occurred_at,source_url:metadata->>source_url"
      + "&operation=eq.discovery_extract&status=eq.succeeded&provider=in.(cloudflare,groq)"
      + `&occurred_at=gte.${encodeURIComponent(since)}&order=occurred_at.asc,id.asc&limit=1000&offset=${offset}`,
    );
    for (const row of rows) {
      const url = canonicalizeUrl(row.source_url);
      const at = Date.parse(row.occurred_at);
      if (url && Number.isFinite(at)) reads.set(url, Math.max(at, reads.get(url) ?? 0));
    }
    if (rows.length < 1000) return reads;
  }
}

/**
 * Hours until the LLM may read this page again; null when it may read it now.
 *
 * @param {Map<string, number>} reads
 * @param {{ inputUrl?: string, finalUrl?: string }} page
 */
export function hoursUntilReread(reads, page, { days, now = Date.now() } = {}) {
  if (!(days > 0) || !reads?.size) return null;
  const last = [page?.finalUrl, page?.inputUrl]
    .map((value) => reads.get(canonicalizeUrl(value)))
    .filter(Number.isFinite)
    .reduce((latest, at) => Math.max(latest, at), 0);
  if (!last) return null;
  const remaining = last + days * 24 * HOUR - now;
  return remaining > 0 ? Math.ceil(remaining / HOUR) : null;
}
