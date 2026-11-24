import { Hono } from "hono";
import { deleteMemoryFact, listMemories } from "../../conversation/memory-store.js";
import { anCuaAccount, redactMemory, tenantRedactOn } from "../tenant-redact.js";
import { bizcityLadderCounts, bizcityListSummaries, MEMORY_SCOPE_MAX_CHARS, MEMORY_SCOPES, type MemoryScope } from "../../conversation/memory-ladder-store.js";
import { ALLOCATION_GUIDE_PERCENT, allocationOf, cellKnowledgeBytes } from "../../brain-core/memory/allocation.js";
// [2026-10-08 11:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-10 — cây client › kênh › tầng cho trang Memory (doc 90 §3, doc 20 §3)
import { getAccount, listAccounts } from "../../config/account-store.js";
// [2026-10-08 02:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H4 — trạng thái ghi nhớ dài hạn ở website của một số (tool memory.*, owner agent, UID chủ đã xác minh, số điều chờ đẩy)
import { bizcityOwnerSiteScope } from "../../conversation/memory-push.js";
import { listSiteTools } from "../../brain-core/mcp/site-tools.js";
import { getDb } from "../../db/index.js";
import { clientRefs, platformGroup, platformOfAccount, PLATFORM_GROUP_LABEL, type PlatformGroup } from "../client-ref.js";

/** [2026-10-08 11:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-10 — nhãn khoá tầng KHÔNG lộ UID/person id: tầng client/kênh giữ nguyên (không phải người), còn lại chỉ 4 ký tự cuối */
export function bizcityScopeKeyLabel(scope: string, key: string): string {
  if (scope === "client" || !key) return "";
  if (scope === "channel") return key.length > 24 ? `…${key.slice(-8)}` : key;
  const tail = key.replace(/[^0-9A-Za-z]/g, "").slice(-4);
  const who = scope === "group" ? "Nhóm" : scope === "thread" ? "Chat" : "Người";
  return tail ? `${who} · …${tail}` : who;
}

const MOT_NGAY_MS = 86_400_000;
const TENANTS_PER_PAGE = 25;

/** /api/memories - xem/xóa fact bot đã ghi nhớ (xóa là quyền của user) */
export const memoryRoutes = new Hono()

  .get("/", async (c) => {
    // accountId bỏ trống = mọi account
    const accountId = c.req.query("accountId") ?? "";
    const page = Math.max(0, Number(c.req.query("page") ?? 0));
    const pageSize = Math.min(100, Math.max(1, Number(c.req.query("pageSize") ?? 50)));

    const rows = await listMemories({
      accountId,
      query: c.req.query("q") ?? "",
      limit: pageSize + 1,
      offset: page * pageSize,
    });
    return c.json({ items: rows.slice(0, pageSize).map(redactMemory), hasMore: rows.length > pageSize });
  })

  // [2026-10-08 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-9 — thang tóm tắt theo tầng của một số (trang Memory theo cây; nội dung che theo tenant-redact)
  .get("/ladder", async (c) => {
    const accountId = c.req.query("accountId") ?? "";
    if (!accountId) return c.json({ error: "Thiếu accountId" }, 400);
    const scope = c.req.query("scope") ?? "";
    const rows = await bizcityListSummaries(accountId, (MEMORY_SCOPES as readonly string[]).includes(scope) ? (scope as MemoryScope) : undefined);
    const hide = tenantRedactOn() && anCuaAccount(accountId);
    return c.json({
      // [2026-10-08 11:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-10 — không trả scopeKey thô (UID/person id); chỉ nhãn đã che
      items: rows.map((r) => ({ scope: r.scope, scopeLabel: bizcityScopeKeyLabel(r.scope, r.scopeKey), chars: [...r.summary].length, cap: MEMORY_SCOPE_MAX_CHARS[r.scope], asOf: r.asOf, updatedAt: r.updatedAt, summary: hide ? "" : r.summary, redacted: hide })),
    });
  })

  // ước lượng 5/95 của một tenant (R-M595-8) - đã có từ M-8b, nay có caller
  .get("/allocation", async (c) => {
    const tenantId = Number(c.req.query("tenantId") ?? 0);
    if (!Number.isInteger(tenantId) || tenantId <= 0) return c.json({ error: "Thiếu tenantId" }, 400);
    const counts = await bizcityLadderCounts(tenantId);
    // [2026-10-08 11:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-10 — ?site=1 ⇒ hỏi knowledge.stats của site (cache 1 giờ) để có tỷ lệ 5/95 ƯỚC LƯỢNG; mặc định không gọi site
    if (c.req.query("site") === "1") {
      const a = await allocationOf(tenantId);
      return c.json({ tenantId, cell: a.cell, ladder: counts, siteBytes: a.siteBytes, percent: a.percent, overGuide: a.overGuide, guidePercent: ALLOCATION_GUIDE_PERCENT });
    }
    const cell = await cellKnowledgeBytes(tenantId);
    return c.json({ tenantId, cell, ladder: counts, guidePercent: ALLOCATION_GUIDE_PERCENT });
  })

  // [2026-10-08 11:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-10 — ô tổng của trang Memory (doc 90 §3.1): không gọi site, chỉ số đếm của cell
  .get("/summary", async (c) => {
    const db = getDb();
    const one = async (sql: string, p: (string | number)[] = []) => Number((await db.get<{ n: number | null }>(sql, p))?.n ?? 0);
    const tenants = await one("SELECT COUNT(DISTINCT tenant_id) AS n FROM accounts WHERE tenant_id > 0");
    const since = new Date(Date.now() - MOT_NGAY_MS).toISOString();
    const groundedTotal = await one("SELECT COUNT(*) AS n FROM agent_turns WHERE created_at >= ? AND meta LIKE ?", [since, "%\"grounded\":%"]);
    const grounded = await one("SELECT COUNT(*) AS n FROM agent_turns WHERE created_at >= ? AND meta LIKE ?", [since, "%\"grounded\":true%"]);
    return c.json({
      tenants,
      ladder: { rows: await one("SELECT COUNT(*) AS n FROM memory_summaries"), bytes: await one("SELECT COALESCE(SUM(bytes), 0) AS n FROM memory_summaries") },
      facts: await one("SELECT COUNT(*) AS n FROM memories"),
      packBytes: await one("SELECT COALESCE(SUM(bytes), 0) AS n FROM projection_packs"),
      grounded24h: { grounded, total: groundedTotal, percent: groundedTotal > 0 ? Math.round((grounded / groundedTotal) * 1000) / 10 : null },
      guidePercent: ALLOCATION_GUIDE_PERCENT,
      maxChars: MEMORY_SCOPE_MAX_CHARS,
    });
  })

  // [2026-10-08 11:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-10 — tầng CLIENT: 25 client/trang, dung lượng cell + đếm thang (không gọi site; tỷ lệ 5/95 hỏi riêng qua /allocation?site=1)
  .get("/tenants", async (c) => {
    const page = Math.max(0, Number(c.req.query("page") ?? 0) || 0);
    const accounts = (await listAccounts()).filter((a) => a.tenantId > 0);
    const ids = [...new Set(accounts.map((a) => a.tenantId))].sort((a, b) => a - b);
    const slice = ids.slice(page * TENANTS_PER_PAGE, (page + 1) * TENANTS_PER_PAGE);
    const refs = await clientRefs(slice);
    const items = [];
    for (const tenantId of slice) {
      const cell = await cellKnowledgeBytes(tenantId);
      const ladder = await bizcityLadderCounts(tenantId);
      items.push({ tenantId, client: refs.get(tenantId), channels: accounts.filter((a) => a.tenantId === tenantId).length, cell, ladder });
    }
    return c.json({ items, hasMore: ids.length > (page + 1) * TENANTS_PER_PAGE, total: ids.length });
  })

  // [2026-10-08 11:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-10 — tầng KÊNH của một client, gom theo nhóm nền tảng (R-CLIENT-TREE): đếm thang theo tầng, fact, thread có tóm tắt
  .get("/channels", async (c) => {
    const tenantId = Number(c.req.query("tenantId") ?? 0);
    if (!Number.isInteger(tenantId) || tenantId <= 0) return c.json({ error: "Thiếu tenantId" }, 400);
    const db = getDb();
    const accounts = (await listAccounts()).filter((a) => a.tenantId === tenantId);
    const ladder = await db.all<{ account_id: string; scope: string; rows: number; bytes: number | null }>(
      "SELECT account_id, scope, COUNT(*) AS rows, COALESCE(SUM(bytes), 0) AS bytes FROM memory_summaries WHERE tenant_id = ? GROUP BY account_id, scope",
      [tenantId],
    );
    const facts = await db.all<{ account_id: string; n: number }>("SELECT account_id, COUNT(*) AS n FROM memories WHERE tenant_id = ? GROUP BY account_id", [tenantId]);
    const threads = await db.all<{ account_id: string; n: number; s: number | null; b: number | null }>(
      "SELECT account_id, COUNT(*) AS n, SUM(CASE WHEN summary <> '' THEN 1 ELSE 0 END) AS s, COALESCE(SUM(LENGTH(summary)), 0) AS b FROM threads WHERE tenant_id = ? GROUP BY account_id",
      [tenantId],
    );
    const groups = new Map<PlatformGroup, { group: PlatformGroup; label: string; channels: unknown[] }>();
    for (const a of accounts) {
      const group = platformGroup(platformOfAccount(a.id));
      const levels = Object.fromEntries(MEMORY_SCOPES.map((s) => {
        const r = ladder.find((x) => x.account_id === a.id && x.scope === s);
        return [s, { rows: Number(r?.rows ?? 0), bytes: Number(r?.bytes ?? 0) }];
      }));
      const t = threads.find((x) => x.account_id === a.id);
      const g = groups.get(group) ?? { group, label: PLATFORM_GROUP_LABEL[group], channels: [] };
      g.channels.push({
        accountId: a.id,
        label: a.label,
        platform: platformOfAccount(a.id),
        levels,
        facts: Number(facts.find((x) => x.account_id === a.id)?.n ?? 0),
        threads: { total: Number(t?.n ?? 0), summarized: Number(t?.s ?? 0), bytes: Number(t?.b ?? 0) },
      });
      groups.set(group, g);
    }
    const client = (await clientRefs([tenantId])).get(tenantId);
    return c.json({ client, groups: [...groups.values()] });
  })

  // [2026-10-08 02:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H4 — thẻ "Ghi nhớ dài hạn ở website" của một số (doc 81 §4 G81-3, MEM-H4). Không lộ UID / hash.
  .get("/site-status", async (c) => {
    const accountId = c.req.query("accountId") ?? "";
    if (!accountId) return c.json({ error: "Thiếu accountId" }, 400);
    const acc = await getAccount(accountId);
    if (!acc) return c.json({ error: "Không có số này" }, 404);
    const pendingRow = await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM memories WHERE account_id = ? AND pending_push = 1", [accountId]);
    const cellRow = await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM memories WHERE account_id = ?", [accountId]);
    const ownerAgent = !!acc.ownerAgent?.enabled && !!acc.ownerAgent.principal;
    const uidVerified = !!acc.ownerAgent?.principal?.uidVerifiedAt;
    const scope = bizcityOwnerSiteScope(acc);
    let listing: "ok" | "failed" | "no_owner" = "no_owner";
    const tools = { save: false, recall: false, forget: false };
    if (scope) {
      const r = await listSiteTools(scope).catch(() => null);
      listing = r?.ok ? "ok" : "failed";
      const names = new Set((r?.tools ?? []).map((d) => d.name));
      tools.save = names.has("memory.save");
      tools.recall = names.has("memory.recall");
      tools.forget = names.has("memory.forget");
    }
    return c.json({ ownerAgent, uidVerified, listing, tools, pending: Number(pendingRow?.n ?? 0), onCell: Number(cellRow?.n ?? 0) });
  })

  .delete("/:id", async (c) => {
    const accountId = c.req.query("accountId") ?? "";
    if (!accountId) return c.json({ error: "Thiếu accountId" }, 400);

    const ok = await deleteMemoryFact(accountId, Number(c.req.param("id")));
    if (!ok) return c.json({ error: "Fact không tồn tại" }, 404);
    return c.json({ ok: true });
  });
