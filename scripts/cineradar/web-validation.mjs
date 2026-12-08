import { isAiSource } from "./call-signal.mjs";
import { config } from "./config.mjs";
import { BLOCKED_HOSTS } from "./registry-seeds.mjs";
import { htmlCodePoint } from "../../lib/text-safety.mjs";

/**
 * Hosts that refuse automated access (FilmFreeway's bot challenge). They are
 * never requested, not even to validate a link or to follow a redirect; a
 * link to them found on an official page is kept as "unchecked".
 */
export function isAutomationBlockedUrl(url) {
  try {
    const host = new URL(String(url)).hostname.toLowerCase().replace(/^www\./, "");
    return BLOCKED_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`));
  } catch {
    return false;
  }
}

function blockedResult(inputUrl, current, checkedAt) {
  return {
    input_url: inputUrl ?? null,
    final_url: current,
    status: "unchecked",
    http_status: null,
    checked_at: checkedAt,
    redirect_chain: [],
    reason: "HOST_BLOCKS_AUTOMATION",
    ok: false,
  };
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "ref_src",
]);
const UNSAFE_HOSTS = new Set(["localhost", "localhost.localdomain"]);
const LINK_POSITIVE = [
  /\bapply\b/i,
  /\bapplication/i,
  /\bsubmit/i,
  /\bsubmission/i,
  /\bopen[- ]?call/i,
  /\bcall[- ]?for[- ]?entr/i,
  /\bcompetition/i,
  /\bchallenge/i,
  /\bfestival/i,
  /\bgrant/i,
  /\bresiden/i,
  /\bfellowship/i,
  /\blab\b/i,
  /\bcontest/i,
  /\bentries\b/i,
  /\bregulation/i,
  /\bdeadline/i,
  /\bbando\b/i,
  /\bconcorso\b/i,
  /\bconvocatoria\b/i,
  /\binscri(?:cao|ção|ções|coes)\b/i,
  /\binscripciones?\b/i,
  /\bedital\b/i,
  /\bfomento\b/i,
  /\bfondo\b/i,
  /\bbeca\b/i,
  /\blaboratorio\b/i,
  /\bresidência\b/i,
  /\bappel.{0,8}(?:projets|films|candidatures)/i,
  /\beinreichung/i,
  /\bwettbewerb/i,
  /공모|출품|신청/,
  /募集|応募|提出/,
  /征集|报名|提交/,
  /φεστιβάλ|υποβολ|πρόσκληση/iu,
  /دعوة|تقديم|مسابقة|منحة|إقامة/,
  // Broader European and Asian call vocabulary (registry-scale monitoring).
  /inscription|candidature|participer|iscrizion|partecipa|participa|postula/i,
  /convocat(?:ò|o)ria|inscripcions|candidatura/i,
  /nevez(?:é|e)s|p(?:á|a)ly(?:á|a)zat|jelentkez/i,
  /p(?:ř|r)ihl(?:á|a)(?:š|s)k|(?:î|i)nscrier|zg(?:ł|l)osz|nab(?:ó|o)r|ba(?:ş|s)vuru/i,
  /ans(?:ö|o)k|anm(?:ä|a)lan|ans(?:ø|o)g|s(?:ø|o)knad|tilmeld|p(?:å|a)melding|haku|inzend/i,
  /pendaftaran|enter|call[- ]for|entry/i,
  /รับสมัคร|ส่งผลงาน|הגשת|קול קורא|आवेदन|đăng ký|приём заявок|конкурс/iu,
];
const LINK_LENIENT = /\b(?:festival|contests?|competition|challenge|categor(?:y|ies)|prizes?|awards?|rules|guidelines|faq|enter|register|sign[- ]?up|join|season|20[23]\d)\b/i;
const LINK_STRONG = [
  /\bcontests?\b/i,
  /\bapply\b/i,
  /\bapplication/i,
  /\bsubmit/i,
  /\bsubmission/i,
  /\bopen[- ]?call/i,
  /\bcall[- ]?for[- ]?entr/i,
  /\bgrant/i,
  /\bresiden/i,
  /\bfellowship/i,
  /\bcompetition/i,
  /\bchallenge/i,
  /\bentries\b/i,
  /\bdeadline/i,
  /\bbando\b/i,
  /\bconcorso\b/i,
  /\bconvocatoria\b/i,
  /\binscripciones?\b/i,
  /\bedital\b/i,
  /\bfomento\b/i,
  /\bfondo\b/i,
  /\bbeca\b/i,
  /\beinreichung/i,
  /募集|応募|提出|征集|报名|제출|공모/,
  /υποβολ|πρόσκληση/iu,
  /دعوة|تقديم|مسابقة|منحة/,
  /inscription|candidature|iscrizion|convocat(?:ò|o)ria|inscripcions|candidatura|postula/i,
  /nevez(?:é|e)s|p(?:á|a)ly(?:á|a)zat|jelentkez|p(?:ř|r)ihl(?:á|a)(?:š|s)k|(?:î|i)nscrier|zg(?:ł|l)osz|ba(?:ş|s)vuru/i,
  /ans(?:ö|o)k|anm(?:ä|a)lan|ans(?:ø|o)g|s(?:ø|o)knad|tilmeld|p(?:å|a)melding|inzend|pendaftaran|call[- ]for/i,
  /รับสมัคร|ส่งผลงาน|הגשת|קול קורא|आवेदन|приём заявок/iu,
];
const LINK_NEGATIVE = [
  /(?:^|\/)archive(?:[_/-]|\/|$)/i,
  /(?:^|\/)(?:photos?|winners?|awards?|programme|program)(?:[_/-]|\/|$)/i,
  /(?:^|\/)fragments?(?:\/|$)/i,
  /(?:^|\/)privacy(?:\/|$)/i,
  /(?:^|\/)terms(?:\/|$)/i,
  /(?:^|\/)cookies?(?:\/|$)/i,
  /(?:^|\/)contact(?:\/|$)/i,
  /(?:^|\/)about(?:\/|$)/i,
  /(?:^|\/)login(?:\/|$)/i,
  /(?:^|\/)sign[-_]?in(?:\/|$)/i,
  /share=/i,
  /\.(?:jpg|jpeg|png|gif|webp|svg|ico|mp4|mov|mp3|zip)(?:\?|$)/i,
];

function decodeHtml(value) {
  return String(value ?? "")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, code) => htmlCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) =>
      htmlCodePoint(Number.parseInt(code, 16)),
    );
}

function isPrivateIpv4(hostname) {
  const parts = hostname.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) return false;
  return (
    parts[0] === 10 ||
    parts[0] === 127 ||
    (parts[0] === 169 && parts[1] === 254) ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168) ||
    parts[0] === 0
  );
}

export function canonicalizeUrl(value, baseUrl) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = baseUrl ? new URL(decodeHtml(value.trim()), baseUrl) : new URL(value.trim());
    if (!new Set(["http:", "https:"]).has(url.protocol)) return null;
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    const unbracketedHostname = hostname.replace(/^\[|\]$/g, "");
    if (
      !hostname ||
      UNSAFE_HOSTS.has(hostname) ||
      hostname.endsWith(".localhost") ||
      isPrivateIpv4(hostname) ||
      unbracketedHostname === "::1" ||
      unbracketedHostname.startsWith("fc") ||
      unbracketedHostname.startsWith("fd") ||
      unbracketedHostname.startsWith("fe80:")
    ) {
      return null;
    }
    url.hostname = hostname;
    url.hash = "";
    if ((url.protocol === "https:" && url.port === "443") || (url.protocol === "http:" && url.port === "80")) {
      url.port = "";
    }
    for (const name of [...url.searchParams.keys()]) {
      if (name.toLowerCase().startsWith("utm_") || TRACKING_PARAMS.has(name.toLowerCase())) {
        url.searchParams.delete(name);
      }
    }
    if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/{2,}/g, "/");
    url.searchParams.sort();
    return url.href;
  } catch {
    return null;
  }
}

export function plainText(html) {
  return decodeHtml(
    String(html ?? "")
      // NUL bytes (binary or UTF-16 bodies served as text) cannot be stored.
      .replaceAll("\u0000", "")
      .replace(/<!--([\s\S]*?)-->/g, " ")
      .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?\s*>/gi, "\n")
      .replace(/<\/(?:p|div|li|h[1-6]|section|article)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[\t\f\v ]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractLinkRecords(html, baseUrl) {
  const records = [];
  const seen = new Set();
  const anchorPattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchorPattern.exec(String(html ?? "")))) {
    const attributes = match[1];
    const hrefMatch = attributes.match(/\bhref\s*=\s*(?:(["'])(.*?)\1|([^\s>]+))/i);
    if (!hrefMatch) continue;
    const url = canonicalizeUrl(hrefMatch[2] ?? hrefMatch[3], baseUrl);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    records.push({ url, text: plainText(match[2]).slice(0, 240) });
  }
  return records;
}

export function extractLinks(html, baseUrl) {
  return extractLinkRecords(html, baseUrl).map((record) => record.url);
}

export function isUrlGrounded(candidate, { sourceUrl, finalUrl, links = [] } = {}) {
  const canonical = canonicalizeUrl(candidate, finalUrl ?? sourceUrl);
  if (!canonical) return false;
  const evidenceKey = (value) => {
    const normalized = canonicalizeUrl(value, finalUrl ?? sourceUrl);
    if (!normalized) return null;
    const parsed = new URL(normalized);
    if (parsed.pathname !== "/") parsed.pathname = parsed.pathname.replace(/\/$/, "");
    return parsed.href;
  };
  const evidence = new Set(
    [sourceUrl, finalUrl, ...links]
      .map(evidenceKey)
      .filter(Boolean),
  );
  return evidence.has(evidenceKey(canonical));
}

function urlFailure(inputUrl, checkedAt, reason, httpStatus = null, finalUrl = null) {
  return {
    input_url: inputUrl ?? null,
    final_url: finalUrl,
    status: reason === "INVALID_URL" || reason === "UNSAFE_URL" ? "invalid" : "unreachable",
    http_status: httpStatus,
    checked_at: checkedAt,
    redirect_chain: [],
    reason,
  };
}

async function requestFollowingRedirects(
  inputUrl,
  { fetchImpl = fetch, timeoutMs = config.timeoutMs, headers = {}, readBody = false } = {},
) {
  const checkedAt = new Date().toISOString();
  const initial = canonicalizeUrl(inputUrl);
  if (!initial) return { ...urlFailure(inputUrl, checkedAt, "INVALID_URL"), ok: false };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let current = initial;
  const redirectChain = [];
  try {
    for (let hop = 0; hop <= 6; hop += 1) {
      if (isAutomationBlockedUrl(current)) {
        return { ...blockedResult(initial, current, checkedAt), redirect_chain: redirectChain };
      }
      const response = await fetchImpl(current, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": "CineRadarBot/2.0 (+https://cineradar.danielmaker.chatgpt.site)",
          Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.2",
          "Accept-Language": "en,es;q=0.9,pt;q=0.85,fr;q=0.8,it;q=0.8,de;q=0.75,ar;q=0.7,ja;q=0.65,ko;q=0.65,zh;q=0.65,el;q=0.65",
          ...headers,
        },
      });
      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers?.get?.("location");
        const next = canonicalizeUrl(location, current);
        if (!next) {
          return {
            ...urlFailure(initial, checkedAt, "INVALID_REDIRECT", response.status, current),
            redirect_chain: redirectChain,
            ok: false,
          };
        }
        redirectChain.push({ status: response.status, from: current, to: next });
        current = next;
        continue;
      }
      const result = {
        ok: (response.status >= 200 && response.status < 300) || response.status === 304,
        response,
        input_url: initial,
        final_url: canonicalizeUrl(response.url || current) ?? current,
        http_status: response.status,
        checked_at: checkedAt,
        redirect_chain: redirectChain,
      };
      if (!readBody) {
        try {
          await response.body?.cancel?.();
        } catch {
          // Some fetch implementations do not expose a cancellable body.
        }
      }
      return result;
    }
    return {
      ...urlFailure(initial, checkedAt, "TOO_MANY_REDIRECTS", null, current),
      redirect_chain: redirectChain,
      ok: false,
    };
  } catch (error) {
    const reason = error?.name === "AbortError" ? "FETCH_TIMEOUT" : "FETCH_FAILED";
    return {
      ...urlFailure(initial, checkedAt, reason, null, current),
      redirect_chain: redirectChain,
      error: String(error?.message ?? error).slice(0, 300),
      error_code: String(error?.cause?.code ?? error?.code ?? ""),
      ok: false,
    };
  } finally {
    clearTimeout(timer);
  }
}

// Broken HTTPS set-ups (expired or mismatched certificates, missing
// intermediates) on small festival sites: the public page is read over HTTP.
const TLS_ERROR = /CERT|TLS|SSL|UNABLE_TO_VERIFY|SELF_SIGNED|DEPTH_ZERO/i;

export function httpFallbackUrl(url, result) {
  if (!/^https:/i.test(String(url)) || result?.reason !== "FETCH_FAILED") return null;
  if (!TLS_ERROR.test(`${result.error_code ?? ""} ${result.error ?? ""}`)) return null;
  return String(url).replace(/^https:/i, "http:");
}

async function requestWithRetries(inputUrl, options = {}) {
  const attempts = Math.max(1, Math.min(3, Number(options.attempts ?? 2)));
  let result;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    result = await requestFollowingRedirects(inputUrl, options);
    if (result.ok) return result;
    const fallback = httpFallbackUrl(inputUrl, result);
    if (fallback) {
      const plain = await requestFollowingRedirects(fallback, options);
      return plain.ok ? { ...plain, tls_fallback: true } : result;
    }
    const transientHttp = Number(result.http_status) >= 500;
    const transientNetwork = ["FETCH_FAILED", "FETCH_TIMEOUT"].includes(result.reason);
    if (attempt === attempts || (!transientHttp && !transientNetwork)) return result;
  }
  return result;
}

export async function fetchPage(
  url,
  {
    fetchImpl = fetch,
    timeoutMs = config.timeoutMs,
    maxCharacters = 120_000,
    etag = null,
    lastModified = null,
  } = {},
) {
  const result = await requestWithRetries(url, {
    fetchImpl,
    timeoutMs,
    readBody: true,
    headers: {
      ...(etag ? { "If-None-Match": etag } : {}),
      ...(!etag && lastModified ? { "If-Modified-Since": lastModified } : {}),
    },
  });
  if (!result.ok) {
    const status = result.http_status;
    const reason = status === 404 ? "HTTP_404" : status === 410 ? "HTTP_410" : status >= 500 ? "HTTP_5XX" : result.reason ?? `HTTP_${status}`;
    const error = new Error(reason);
    error.code = reason;
    error.validation = result;
    throw error;
  }
  if (result.http_status === 304) {
    try {
      await result.response.body?.cancel?.();
    } catch {
      // A 304 response normally has no body.
    }
    return {
      inputUrl: result.input_url,
      finalUrl: result.final_url,
      status: "verified",
      httpStatus: 304,
      checkedAt: result.checked_at,
      redirectChain: result.redirect_chain,
      notModified: true,
      etag: result.response.headers?.get?.("etag") ?? etag,
      lastModified: result.response.headers?.get?.("last-modified") ?? lastModified,
      html: "",
      text: "",
      links: [],
      linkRecords: [],
    };
  }
  const contentType = result.response.headers?.get?.("content-type") ?? "";
  if (contentType && !/(?:text\/html|application\/xhtml\+xml|text\/plain)/i.test(contentType)) {
    try {
      await result.response.body?.cancel?.();
    } catch {
      // Ignore cancellation failures.
    }
    const error = new Error(`UNSUPPORTED_CONTENT_TYPE:${contentType}`);
    error.code = "UNSUPPORTED_CONTENT_TYPE";
    throw error;
  }
  const html = (await result.response.text()).slice(0, maxCharacters * 4);
  const text = plainText(html).slice(0, maxCharacters);
  if (text.length < 80) {
    const error = new Error("EMPTY_PAGE");
    error.code = "EMPTY_PAGE";
    throw error;
  }
  return {
    inputUrl: result.input_url,
    finalUrl: result.final_url,
    status: result.redirect_chain.length ? "redirected" : "verified",
    httpStatus: result.http_status,
    checkedAt: result.checked_at,
    redirectChain: result.redirect_chain,
    contentType,
    etag: result.response.headers?.get?.("etag") ?? null,
    lastModified: result.response.headers?.get?.("last-modified") ?? null,
    html,
    text,
    links: extractLinks(html, result.final_url),
    linkRecords: extractLinkRecords(html, result.final_url),
    notModified: false,
  };
}

export async function validateUrl(
  url,
  {
    fetchImpl = fetch,
    timeoutMs = config.timeoutMs,
    evidence,
  } = {},
) {
  const checkedAt = new Date().toISOString();
  const canonical = canonicalizeUrl(url, evidence?.finalUrl ?? evidence?.sourceUrl);
  if (!canonical) return urlFailure(url, checkedAt, "INVALID_URL");
  if (evidence && !isUrlGrounded(canonical, evidence)) {
    return urlFailure(canonical, checkedAt, "UNGROUNDED_URL");
  }
  if (isAutomationBlockedUrl(canonical)) {
    const blocked = blockedResult(canonical, canonical, checkedAt);
    delete blocked.ok;
    return blocked;
  }
  const result = await requestWithRetries(canonical, { fetchImpl, timeoutMs });
  if (!result.ok) {
    if (result.reason === "HOST_BLOCKS_AUTOMATION") {
      const blocked = { ...result };
      delete blocked.ok;
      delete blocked.response;
      return blocked;
    }
    const status = result.http_status;
    const reason = status === 404 ? "HTTP_404" : status === 410 ? "HTTP_410" : status >= 500 ? "HTTP_5XX" : result.reason ?? `HTTP_${status}`;
    return { ...result, status: "unreachable", reason };
  }
  return {
    input_url: result.input_url,
    final_url: result.final_url,
    status: result.redirect_chain.length ? "redirected" : "verified",
    http_status: result.http_status,
    checked_at: result.checked_at,
    redirect_chain: result.redirect_chain,
    reason: null,
  };
}

// The host is left out: a domain such as metamorph-award.com would make
// every link on the site look like an award page.
function linkPathAndText(record) {
  try {
    return `${new URL(record.url).pathname} ${record.text ?? ""}`;
  } catch {
    return String(record.text ?? "");
  }
}

export function selectOpportunityLinks(
  linkRecords,
  {
    sourceUrl,
    limit = 8,
    year = new Date().getUTCFullYear(),
    offset = 0,
    lenient = false,
  } = {},
) {
  const sourceHost = canonicalizeUrl(sourceUrl) ? new URL(canonicalizeUrl(sourceUrl)).hostname : null;
  const ranked = [...linkRecords]
    .map((record) => {
      const haystack = `${record.url} ${record.text}`;
      let score = LINK_POSITIVE.reduce((total, pattern) => total + Number(pattern.test(haystack)), 0);
      if (haystack.includes(String(year)) || haystack.includes(String(year + 1))) score += 2;
      if (sourceHost && new URL(record.url).hostname === sourceHost) score += 1;
      if (LINK_NEGATIVE.some((pattern) => pattern.test(haystack))) score -= 10;
      const strong = LINK_STRONG.some((pattern) => pattern.test(haystack));
      return { ...record, score, strong };
    })
    // AI contest sites label calls loosely ("See the festival", "Categories
    // 2027", "Prizes"): any positive, non-negative link qualifies there.
    .filter((record) => record.score > 0 && (record.strong || (lenient && LINK_LENIENT.test(linkPathAndText(record)))))
    .sort((a, b) => b.score - a.score || a.url.localeCompare(b.url));
  if (!ranked.length || limit <= 0) return [];
  const start = Math.max(0, Math.trunc(offset));
  return ranked.slice(start, start + Math.max(0, Math.trunc(limit)));
}

/** Public structured listings sometimes expose detail URLs with generic link text. */
export function selectSourceOpportunityLinks(source, linkRecords, options = {}) {
  const sourceUrl = options.sourceUrl ?? source?.url;
  const canonical = canonicalizeUrl(sourceUrl);
  const host = canonical ? new URL(canonical).hostname.replace(/^www\./i, "") : "";
  if (source?.source_family === "structured-festival" && host === "festhome.com") {
    const seen = new Set();
    const details = (linkRecords ?? []).filter((record) => {
      const url = canonicalizeUrl(record.url);
      if (!url) return false;
      const parsed = new URL(url);
      const valid = parsed.hostname.replace(/^www\./i, "") === host
        && /^\/festival\/\d+(?:\/|$)/.test(parsed.pathname);
      if (!valid || seen.has(url)) return false;
      seen.add(url);
      return true;
    });
    const offset = Math.max(0, Math.trunc(options.offset ?? 0));
    const limit = Math.max(0, Math.trunc(options.limit ?? 8));
    return details.slice(offset, offset + limit);
  }
  return selectOpportunityLinks(linkRecords ?? [], { lenient: isAiSource(source), ...options, sourceUrl });
}
