/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2 — a spoken "đã tạo xong landing page, xem trước: https://…" is NEVER evidence. Live Zalo 11:51 (tranghana.vn): the assistant
 * said "Em đã tạo xong landing page! … Xem trước landing page (https://tranghana.vn/landing-tu-van-dinh-duong) (Link đã che giấu thông tin nhạy cảm)" - the tool's own answer carries a
 * page id, an edit link and a `?page_id=…&preview=true` link, none of which were in the reply; the link the owner got was a made-up slug and opened a 404. Same net as unbacked-ledger-claim:
 *   1. the text CLAIMS a page was built and `create_landing_page` did not really build one in this turn ⇒ replaced by a plain correction;
 *   2. a page WAS built, but the text carries a link on the SAME site that is not one of the links the tool returned ⇒ that link is swapped for the tool's real preview link.
 * Pure module. Links on other hosts are never touched.
 */

/** "đã tạo xong landing page", "đã dựng trang …", "em tạo xong trang", "xem trước … https://" */
const CLAIM = /(?:(?<!\p{L})(?:[đĐ]ã|[vV]ừa)\s+(?:tạo|dựng|làm)\s+(?:xong\s+)?(?:landing\s*page|trang|bản\s+nháp)|(?<!\p{L})(?:tạo|dựng)\s+xong\s+(?:landing\s*page|trang)|xem\s+trước[^.\n]{0,60}https?:\/\/)/iu;

export const UNBACKED_PAGE_NOTICE =
  "Em xin đính chính: em CHƯA dựng trang nào trên website cả — tin vừa rồi của em là sai và đường link trong đó không có thật, anh đừng dựa vào nó. Anh nhắn lại yêu cầu dựng trang (bán gì, cho ai); em dựng xong sẽ gửi đúng link xem trước do website trả về.";

const plain = (text: string): string => text.normalize("NFC").replace(/[*_`~]+/g, "");

type ToolStep = { toolResults?: { toolName?: string; output?: unknown }[] };

const textOf = (o: unknown): string => {
  const v = o && typeof o === "object" && "value" in (o as object) ? (o as { value: unknown }).value : o;
  return typeof v === "string" ? v : "";
};

/** the answers of `create_landing_page` that really built a page: the tool's success text begins "Đã dựng trang" (a failure is `{ok:false, loi}`, never a string) */
export function builtPageAnswers(steps: readonly ToolStep[] | undefined): string[] {
  const out: string[] = [];
  for (const s of steps ?? []) for (const r of s.toolResults ?? []) if (r.toolName === "create_landing_page") {
    const t = textOf(r.output).trim();
    if (/^Đã dựng trang/u.test(t)) out.push(t);
  }
  return out;
}

export function claimsBuiltPage(text: string): boolean {
  return CLAIM.test(plain(text));
}

const URL_RE = /https?:\/\/[^\s)\]>"'»”]+/giu;
const hostOf = (u: string): string => { try { return new URL(u).host.toLowerCase(); } catch { return ""; } };
const clean = (u: string): string => u.replace(/[.,;:!?]+$/u, "");

/** the real links the tool returned: "Xem trước: <url>" and "Chỉnh sửa: <url>" */
function realLinks(answers: readonly string[]): { preview: string; all: Set<string> } {
  const all = new Set<string>();
  let preview = "";
  for (const a of answers) {
    for (const m of a.matchAll(URL_RE)) all.add(clean(m[0]));
    const p = /Xem trước:\s*(https?:\/\/\S+)/u.exec(a);
    if (p && !preview) preview = clean(p[1]!);
  }
  return { preview, all };
}

/** the text to send: unchanged unless it claims a built page nothing backed, or shows a same-site link the tool never gave */
export function guardUnbackedPageClaim(text: string, steps: readonly ToolStep[] | undefined): { text: string; replaced: boolean; fixedLinks: number } {
  const answers = builtPageAnswers(steps);
  if (answers.length === 0) {
    return claimsBuiltPage(text) ? { text: UNBACKED_PAGE_NOTICE, replaced: true, fixedLinks: 0 } : { text, replaced: false, fixedLinks: 0 };
  }
  const { preview, all } = realLinks(answers);
  const siteHost = hostOf(preview);
  if (!preview || siteHost === "") return { text, replaced: false, fixedLinks: 0 };
  let fixed = 0;
  const next = text.replace(URL_RE, (u) => {
    const c = clean(u);
    if (all.has(c) || hostOf(c) !== siteHost) return u;
    fixed++;
    return preview + u.slice(c.length); // keep trailing punctuation
  });
  return { text: next, replaced: false, fixedLinks: fixed };
}
