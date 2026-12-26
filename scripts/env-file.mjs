// Shared by setup-env and doctor. Reads .env files without ever printing values.

import { randomBytes } from "node:crypto";

export const REQUIRED = ["AUTH_SPOTIFY_ID", "AUTH_SPOTIFY_SECRET", "AUTH_SECRET", "AUTH_URL", "LASTFM_API_KEY"];
export const LOCAL_URL = "http://127.0.0.1:3000";

// KEY=VALUE lines; comments and blank lines ignored, surrounding quotes removed
/** @param {string} text @returns {Record<string, string>} */
export function parseEnv(text) {
  /** @type {Record<string, string>} */
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "");
    env[m[1]] = value;
  }
  return env;
}

export const missing = (env) => REQUIRED.filter((k) => !env[k]?.trim());

export const newSecret = () => randomBytes(32).toString("base64url");

// Replaces (or appends) KEY=value, keeping every other line as it is. Every assignment of KEY
// is replaced (dotenv keeps the last one), with its `export` prefix and trailing " # comment";
// commented-out lines (# KEY=...) are left alone. Appended lines follow the file's line ending.
/** @param {string} text @param {string} key @param {string} value @returns {string} */
export function setVar(text, key, value) {
  const re = new RegExp(`^([ \\t]*(?:export[ \\t]+)?${key}[ \\t]*=)(?:"[^"\\r\\n]*"|'[^'\\r\\n]*'|[^\\r\\n]*?)((?:[ \\t]+#[^\\r\\n]*)?)[ \\t]*$`, "gm");
  if (re.test(text)) {
    re.lastIndex = 0;
    // a function, so "$" in the value is never read as a replacement pattern
    return text.replace(re, (_, head, comment) => `${head}${value}${comment}`);
  }
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  return `${text}${text.endsWith("\n") || text === "" ? "" : eol}${key}=${value}${eol}`;
}
