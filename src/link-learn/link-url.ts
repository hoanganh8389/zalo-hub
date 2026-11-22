/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-22 03:22 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L2 (link-import@1, doc 20 §3.3) — new file: the URL facts of "học từ link", all PURE.
// The site keeps the same normalising rule (BizCity_Vault_Link::normalize_url): the same page is the same note on both sides.

const TRACKING = new Set(["fbclid", "gclid", "zarsrc", "mc_cid", "mc_eid", "igshid", "ref_src"]);
/** second-level labels that make a 3-label registrable domain (example.gov.vn, example.co.uk) */
const SECOND_LEVEL = new Set(["com", "net", "org", "gov", "edu", "ac", "co", "info", "biz", "name", "pro", "int", "health", "mil"]);

/** an IP literal in a private / loopback / link-local / reserved range */
function privateIp(host: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  return host.includes(":"); // any IPv6 literal: refused (no public IPv6 page is worth the risk here)
}

/** a host a person may hand in: a dotted name, not localhost / *.local / *.internal…, not a private IP. Pure. */
export function isPublicHost(raw: string): boolean {
  const host = raw.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || /\.(local|localhost|internal|lan|home|corp|intranet)$/.test(host)) return false;
  if (/^[\d.]+$/.test(host) || host.includes(":")) return !privateIp(host) && /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  return /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/.test(host);
}

/** "HTTPS://Example.com/a?utm_source=x&b=1#top" ⇒ "https://example.com/a?b=1"; "" when not a public http(s) URL. Pure. */
export function normalizeUrl(raw: string): string {
  const s = raw.trim();
  if (!s || s.length > 2048 || !/^https?:\/\//i.test(s) || /\s/.test(s)) return "";
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return "";
  }
  if (u.username || u.password) return "";
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!isPublicHost(host)) return "";
  const keep: string[] = [];
  for (const pair of u.search.replace(/^\?/, "").split("&")) {
    if (!pair) continue;
    const k = (pair.split("=")[0] ?? "").toLowerCase();
    if (!k || k.startsWith("utm_") || TRACKING.has(k)) continue;
    keep.push(pair);
  }
  const port = u.port && u.port !== "80" && u.port !== "443" ? `:${u.port}` : "";
  return `${u.protocol.toLowerCase()}//${host}${port}${u.pathname || "/"}${keep.length ? `?${keep.join("&")}` : ""}`;
}

/** "https://www.Example.gov.vn/x" ⇒ "example.gov.vn". Pure. */
export function hostOf(url: string): string {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h.startsWith("www.") ? h.slice(4) : h;
  } catch {
    return "";
  }
}

/** [2026-11-22 04:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L2 — the name of a note before its page is read: the whole link without https:// (same rule as BizCity_Vault_Link::display_url). Pure. */
export function displayUrl(url: string): string {
  const s = url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "");
  return s.length <= 160 ? s : `${s.slice(0, 110)}…${s.slice(-49)}`;
}

/** "docs.example.gov.vn" ⇒ "example.gov.vn"; "a.example.com" ⇒ "example.com". Pure. */
export function registrableDomain(host: string): string {
  const parts = host.toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  const tld = parts[parts.length - 1]!;
  const sld = parts[parts.length - 2]!;
  return tld.length === 2 && SECOND_LEVEL.has(sld) ? parts.slice(-3).join(".") : parts.slice(-2).join(".");
}

/** same registrable domain as the root page = an internal link. Pure. */
export function isInternal(url: string, rootUrl: string): boolean {
  const a = registrableDomain(hostOf(url));
  return a !== "" && a === registrableDomain(hostOf(rootUrl));
}

/** Why a link is junk (never worth reading), null when it is not. Pure. */
export function junkReason(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "không hợp lệ";
  }
  const p = `${u.pathname}${u.search}`.toLowerCase();
  const host = u.hostname.toLowerCase();
  if (/\.(jpe?g|png|gif|webp|svg|ico|css|js|zip|rar|7z|exe|dmg|apk|mp3|mp4|avi|mov|woff2?|ttf|xml|rss)(\?|$)/.test(p)) return "tệp không phải trang";
  if (/(^|\/)(wp-)?(login|logout|signin|sign-in|signup|sign-up|register|dang-nhap|dang-ky|account|my-account|tai-khoan|cart|gio-hang|checkout|thanh-toan|wishlist)(\/|$|\?|\.)/.test(p)) return "đăng nhập / giỏ hàng";
  if (/(^|\/)(tag|tags|the|category|danh-muc|author|tac-gia|feed|search|tim-kiem)(\/|$)|[?&](s|q|search|replytocom|share|print)=|(^|\/)page\/\d+|[?&]page=\d+/.test(p)) return "trang danh mục / tìm kiếm";
  if (/(^|\.)(facebook|fb|twitter|x|instagram|tiktok|pinterest|linkedin|zalo|t|telegram|youtube|youtu)\.(com|me|be|org|vn)$/.test(host) && !/youtube\.com\/watch/.test(url)) return "mạng xã hội / chia sẻ";
  if (/(^|\.)(bit\.ly|tinyurl\.com|goo\.gl|ow\.ly|t\.co|shorturl\.at|rebrand\.ly|cutt\.ly)$/.test(host)) return "link rút gọn";
  if (/(doubleclick|googlesyndication|adservice|affiliate|aff_id|utm_campaign=ads)/.test(`${host}${p}`)) return "quảng cáo";
  if (u.protocol !== "http:" && u.protocol !== "https:") return "không phải trang web";
  return null;
}

/** The whole message is ONE link (with or without <> / trailing punctuation) ⇒ that link; else null. Pure. */
export function linkOnlyText(text: string): string | null {
  const s = text.trim().replace(/^<|>$/g, "").replace(/[.,;!?)\]]+$/, "");
  if (!s || /\s/.test(s) || !/^https?:\/\/\S+$/i.test(s)) return null;
  return normalizeUrl(s) || null;
}

/** links in a page body: markdown [text](url), html href="…", bare https://… — resolved against the page, normalised, unique, ≤ 300. Pure. */
export function extractLinks(body: string, baseUrl: string): { url: string; text: string }[] {
  const out = new Map<string, string>();
  const add = (raw: string, text: string): void => {
    if (out.size >= 300) return;
    let abs = "";
    try {
      abs = new URL(raw.trim().replace(/^<|>$/g, ""), baseUrl).toString();
    } catch {
      return;
    }
    const n = normalizeUrl(abs.split("#")[0] ?? "");
    if (!n || n === normalizeUrl(baseUrl)) return;
    if (!out.has(n) || (!out.get(n) && text)) out.set(n, text.replace(/\s+/g, " ").trim().slice(0, 120));
  };
  for (const m of body.matchAll(/\[([^\]\n]{0,200})\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g)) add(m[2]!, m[1]!);
  for (const m of body.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"'#][^"']*)["'][^>]*>([\s\S]{0,300}?)<\/a>/gi)) add(m[1]!, m[2]!.replace(/<[^>]+>/g, " "));
  for (const m of body.matchAll(/(?<![("'=])\bhttps?:\/\/[^\s<>"')\]]+/g)) add(m[0], "");
  return [...out.entries()].map(([url, text]) => ({ url, text }));
}
