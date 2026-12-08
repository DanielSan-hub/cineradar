// PostgreSQL text and jsonb cannot hold U+0000, and its JSON parser rejects
// unpaired surrogate escapes. One such character anywhere in a batch fails
// the whole request with 22P05 ("unsupported Unicode escape sequence"): from
// 2026-12-04 a single page carrying `&#0;` made every discovery run lose all
// of its records.

/**
 * The character an HTML numeric reference stands for. As in the HTML
 * standard, NUL, surrogates and values past U+10FFFF become U+FFFD instead of
 * a character the database refuses (or a RangeError from fromCodePoint).
 *
 * @param {number} code
 */
export function htmlCodePoint(code) {
  if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff) return "�";
  if (code >= 0xd800 && code <= 0xdfff) return "�";
  return String.fromCodePoint(code);
}

/** A string PostgreSQL text and jsonb accept: no NUL, no unpaired surrogate. */
export function postgresSafeText(value) {
  const text = String(value);
  const withoutNul = text.replaceAll("\u0000", "");
  return withoutNul.isWellFormed() ? withoutNul : withoutNul.toWellFormed();
}

/** A deep copy of a JSON value with every string (keys too) made safe. */
export function postgresSafeJson(value) {
  if (typeof value === "string") return postgresSafeText(value);
  if (Array.isArray(value)) return value.map(postgresSafeJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [postgresSafeText(key), postgresSafeJson(item)]),
    );
  }
  return value;
}

// JSON.stringify writes NUL as \u0000 and an unpaired surrogate as \udXXX;
// paired surrogates are written as characters. A match can also be the text
// "\\u0000" (an escaped backslash), which only costs a needless clean.
const UNSAFE_ESCAPE = /\\u(?:0000|d[89a-f][0-9a-f]{2})/i;

/**
 * A JSON request body without the escapes PostgreSQL rejects. Bodies that
 * are not JSON are returned unchanged.
 *
 * @param {string} body
 */
export function postgresSafeBody(body) {
  if (typeof body !== "string" || !UNSAFE_ESCAPE.test(body)) return body;
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return body;
  }
  return JSON.stringify(postgresSafeJson(parsed));
}
