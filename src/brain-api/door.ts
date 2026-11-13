/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 12:35 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B1 — the door to the client's Journal (doc 20 §1 "Cửa", §6 flag). The site's own flag
// `_meta.bizcity.brain.journal` on tools/list wins; without it (older site) the door is inferred from the tool names exactly as the 2026-10-23 10:48 PM hotfix
// `bookNotReadyReason()` did (moved here). ONE fixed sentence per state for the model — the model never improvises "website chưa có sổ".
import { invalidateSiteTools, listSiteTools, peekSiteBrainMeta, peekSiteTools, type SiteBrainMeta, type SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { JOURNAL_TOOL, JOURNAL_TOOL_PREFIX, type BrainErrorCode, type Door, type DoorReason, type DoorState, type JournalToolName } from "./types.js";

type Named = readonly { name: string }[] | undefined;

/** Pure: the door for ONE tool, from the listed names and (when the site sent it) its flag. `tool` absent ⇒ the family as a whole (journal.find is the oldest door). */
export function doorOf(siteTools: Named, brain: SiteBrainMeta | null | undefined, tool: JournalToolName = JOURNAL_TOOL.find): Door {
  const asOf = brain?.as_of ?? null;
  if (brain) {
    if (brain.journal === "missing") return { state: "missing", reason: reasonOf(brain.reason) ?? "journal_not_loaded", as_of: asOf, from_site: true };
    // the site says ready; an old build may still lack this particular tool (journal.record only since PHASE-0.117)
    const names = (siteTools ?? []).map((d) => d.name);
    if (names.length > 0 && !names.includes(tool)) return { state: "old", reason: "journal_door_old", as_of: asOf, from_site: true };
    return { state: "ready", reason: null, as_of: asOf, from_site: true };
  }
  const names = (siteTools ?? []).map((d) => d.name);
  if (names.length === 0) return { state: "unread", reason: "site_tools_unread", as_of: null, from_site: false };
  if (!names.some((n) => n.startsWith(JOURNAL_TOOL_PREFIX))) return { state: "missing", reason: "journal_not_loaded", as_of: null, from_site: false };
  if (!names.includes(tool)) return { state: "old", reason: "journal_door_old", as_of: null, from_site: false };
  return { state: "ready", reason: null, as_of: null, from_site: false };
}

const SITE_REASONS: ReadonlySet<string> = new Set(["journal_index_absent", "kg_hub_not_loaded", "registry_absent"]);
const reasonOf = (r: string | undefined): DoorReason | null => (r && SITE_REASONS.has(r) ? (r as DoorReason) : null);

/** The door as the cell's cache knows it right now for this number — never a site call (that is `refreshDoor`) */
export function peekDoor(scope: Pick<SiteToolScope, "keyId" | "accountId" | "principalHash">, tool: JournalToolName = JOURNAL_TOOL.find): Door {
  const listed = peekSiteTools(scope.keyId, scope.accountId, scope.principalHash);
  const brain = peekSiteBrainMeta(scope.keyId, scope.accountId)?.brain ?? null;
  return doorOf(listed?.ok ? listed.tools : undefined, brain, tool);
}

/**
 * Trap (a) of LANE-BC: tools/list is cached 60 s and a slow site keeps the "last good list" — after the site is fixed the cell may still see the old door.
 * `refreshDoor` drops the cache of the number and lists again, then answers the door from the fresh listing.
 */
export async function refreshDoor(scope: SiteToolScope, tool: JournalToolName = JOURNAL_TOOL.find): Promise<Door> {
  invalidateSiteTools(scope.keyId, scope.accountId);
  const r = await listSiteTools(scope).catch(() => null);
  const brain = peekSiteBrainMeta(scope.keyId, scope.accountId)?.brain ?? null;
  return doorOf(r?.ok ? r.tools : undefined, brain, tool);
}

/** The reason an older flow wants as a code (the hotfix's `BookNotReady`); ready ⇒ null */
export function doorErrorCode(d: Door): Exclude<BrainErrorCode, "journal_not_found" | "access_denied" | "query_invalid" | "journal_refused" | "journal_unreachable"> | null {
  if (d.state === "ready") return null;
  if (d.state === "unread") return "site_tools_unread";
  if (d.state === "old") return "journal_door_old";
  return "journal_not_loaded";
}

const NO_FILE = "KHÔNG tạo file Excel / Google Sheet thay thế.";
const BASE = "Website chưa có sổ ghi chép mới (cần cập nhật website)";
/** One fixed sentence per state — what the model repeats to the person (nothing to improvise) */
export const DOOR_SAY: Record<Exclude<DoorState, "ready">, string> = {
  unread: `Chưa đọc được danh sách công cụ của website lúc này — CHƯA ghi được. Nói thật với người hỏi và nhờ thử lại sau ít phút; ${NO_FILE}`,
  missing: `${BASE}: sổ (Journal) chưa được nạp trên website — CHƯA ghi được. Nói thật với người hỏi và nhờ quản trị website kiểm tra plugin Zalo Brain; ${NO_FILE}`,
  old: `${BASE}: website đang chạy bản cũ, chưa có cửa ghi sổ — CHƯA ghi được. Nói thật với người hỏi và nhờ quản trị cập nhật plugin Zalo Brain; ${NO_FILE}`,
};

/** The fixed sentence of a door, with the reason code the site gave (so the owner can tell `journal_index_absent` from `kg_hub_not_loaded`) */
export function doorSay(d: Door): string {
  if (d.state === "ready") return "";
  const code = d.reason ?? doorErrorCode(d) ?? d.state;
  return `${DOOR_SAY[d.state]} (mã: ${code})`;
}

/** Messages / hints of a closed door as R-ERROR-UX fields (message ≤ 120 chars, hint starts with a verb) */
export function doorErrorFields(d: Door): { message: string; hint: string } {
  switch (d.state) {
    case "unread":
      return { message: "Chưa đọc được danh sách công cụ của website.", hint: "Thử lại sau ít phút hoặc bấm Đọc lại cửa site trên /tools." };
    case "old":
      return { message: "Website đang chạy bản cũ, chưa có cửa ghi sổ.", hint: "Cập nhật plugin Zalo Brain trên website." };
    default:
      return { message: "Sổ ghi chép (Journal) chưa được nạp trên website.", hint: "Kiểm tra plugin Zalo Brain / KG-Hub trên website (journal_tools_skipped trong log mcp)." };
  }
}
