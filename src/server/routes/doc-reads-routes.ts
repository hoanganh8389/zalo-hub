/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C1 — `/api/doc-reads/*` cho màn "📄 Đọc tài liệu" (doc 35 §2–§3), hình dạng theo tools/PHASE-0.140-doc-reads-selfcheck.js:
//   GET  daily?day=&tenant=&account=                                   DocReadsDaily (khối ①–⑤, ⑦) — day = YYYY-MM-DD giờ VN, mặc định hôm nay
//   GET  /?day=&tenant=&account=&status=&doc_type=&book_state=&cursor=&limit=   {items, next_cursor} — KHÔNG có chữ đã đọc; số Zalo che •••1234; client = nhãn domain · k-<id>
// [2026-10-25 09:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C3 — POST :id/reread: nút "Đọc lại trang lỗi" ⇒ xếp lại đúng dòng TL- qua cửa đọc lại của entry-meta
//   (bizcityQueueSweepItem, cùng hàng đợi / trần / chống trùng; rereadAt = bây giờ ⇒ khoá riêng cho lần bấm này). Trả {queued: queued|duplicate|capped|off}.
// Sau cookie dashboard như mọi /api/* (middleware ở dashboard-server). Không gọi model, không gọi site.
import { Hono } from "hono";
import type { SiteToolScope } from "../../brain-core/mcp/site-tools.js";
import { bizcityQueueSweepItem } from "../../brain-api/entry-meta-receipt.js";
import type { PushOutcome } from "../../brain-api/entry-meta-queue.js";
import type { AccountConfig } from "../../config/account-store.js";
import { khoPrincipalsOf, listKhoAccounts, type KhoAccount } from "../../brain-api/kho-principals.js";
import { bizcityDocReadsDaily, bizcityGetDocRead, bizcityListDocReads, docReadsToday } from "../../documents/doc-read-log.js";
import { clientRefs } from "../client-ref.js";
import { bizcityDayTokens, bizcityDocReadTenants, bizcitySubjectTokens, tokensOf } from "../../documents/doc-read-tokens.js"; // [2026-10-26 12:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ACCOUNT_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TL_RE = /^TL-\d{1,12}$/;

const tenantOf = (t: string | undefined): number | undefined => (t !== undefined && /^\d{1,12}$/.test(t) ? Number(t) : undefined);
const accountOf = (a: string | undefined): string | undefined => (a && ACCOUNT_RE.test(a) ? a : undefined);
const codeOf = (v: string | undefined, max = 40): string | undefined => (v && /^[a-z_]{1,40}$/.test(v) ? v.slice(0, max) : undefined);

export type DocReadsRouteDeps = {
  /** [2026-10-26 12:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — tests: tokens of the files / of the day, tenants of the log */
  subjectTokens?: typeof bizcitySubjectTokens;
  dayTokens?: typeof bizcityDayTokens;
  tenants?: typeof bizcityDocReadTenants;
  accounts?: () => Promise<readonly (Pick<AccountConfig, "id" | "tenantId" | "ownerUserId" | "ownerAgent"> & { enabled?: boolean })[]>;
  queue?: (scope: SiteToolScope, it: { ref: string; title: string; kind: "image" | "document" }, who: { accountId: string; threadId: string }, rereadAt: string) => PushOutcome;
  now?: () => Date;
};

export function bizcityDocReadsRoutes(deps: DocReadsRouteDeps = {}) {
  return new Hono()
    .get("/daily", async (c) => {
      const d = c.req.query("day");
      if (d && !DAY_RE.test(d)) return c.json({ error: "day phải là YYYY-MM-DD" }, 400);
      const tenantId = tenantOf(c.req.query("tenant"));
      const accountId = accountOf(c.req.query("account"));
      const day = d || docReadsToday();
      const daily = await bizcityDocReadsDaily({ day, ...(tenantId !== undefined ? { tenantId } : {}), ...(accountId ? { accountId } : {}) });
      // [2026-10-26 12:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — tokens of the day's reads (cell ledger rows with a subject_ref): real for the operator, billed = what the client pays
      const tokens = await (deps.dayTokens ?? bizcityDayTokens)({ day, ...(tenantId !== undefined ? { tenantId } : {}), ...(accountId ? { accountId } : {}) });
      return c.json({ ...daily, tokens });
    })
    // [2026-10-26 12:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — the tenant filter shows the domain: [{tenant_id, label: "domain · k-4560"}]
    .get("/tenants", async (c) => {
      const ids = await (deps.tenants ?? bizcityDocReadTenants)();
      const refs = await clientRefs(new Set(ids));
      return c.json({ tenants: ids.map((id) => ({ tenant_id: id, label: refs.get(id)?.label ?? `k-${id}` })) });
    })
    .get("/", async (c) => {
      const d = c.req.query("day");
      if (d && !DAY_RE.test(d)) return c.json({ error: "day phải là YYYY-MM-DD" }, 400);
      const tenantId = tenantOf(c.req.query("tenant"));
      const accountId = accountOf(c.req.query("account"));
      const cursor = Number(c.req.query("cursor"));
      const status = codeOf(c.req.query("status"));
      const docType = codeOf(c.req.query("doc_type"));
      const bookState = codeOf(c.req.query("book_state"));
      const out = await bizcityListDocReads({
        ...(d ? { day: d } : {}),
        ...(tenantId !== undefined ? { tenantId } : {}),
        ...(accountId ? { accountId } : {}),
        ...(status ? { status } : {}),
        ...(docType ? { docType } : {}),
        ...(bookState ? { bookState } : {}),
        ...(Number.isInteger(cursor) && cursor > 0 ? { cursor } : {}),
        limit: Number(c.req.query("limit") ?? 50) || 50,
      });
      const refs = await clientRefs(new Set(out.items.map((i) => i.tenant_id)));
      const tok = await (deps.subjectTokens ?? bizcitySubjectTokens)(out.items.map((i) => ({ tenantId: i.tenant_id, subjectRef: i.subject_ref })));
      return c.json({ items: out.items.map((i) => ({ ...i, client: refs.get(i.tenant_id)?.label ?? `k-${i.tenant_id}`, tokens: tokensOf(tok, i.tenant_id, i.subject_ref) })), next_cursor: out.next_cursor });
    })
    .post("/:id/reread", async (c) => {
      const id = Number(c.req.param("id"));
      if (!Number.isInteger(id) || id <= 0) return c.json({ error: "id không hợp lệ" }, 400);
      const row = await bizcityGetDocRead(id);
      if (!row) return c.json({ error: "Không có lần đọc này" }, 404);
      const ref = String(row.journalRef ?? "").toUpperCase();
      if (!TL_RE.test(ref)) return c.json({ error: "Tệp này chưa có mã TL- trong sổ — chưa đọc lại được", code: "no_journal_ref" }, 409);
      // giống sweep: số owner-agent của tenant (có principal hash + chủ); ưu tiên chính số đã đọc tệp
      // [2026-12-07 10:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q2 — same choice as the sweeps: a number of the owner, else the web home of a site without one
      const accounts = (await (deps.accounts ?? listKhoAccounts)().catch(() => [])) as readonly KhoAccount[];
      const ok = khoPrincipalsOf(accounts.filter((a) => a.tenantId === row.tenantId));
      const p = ok.find((a) => a.accountId === row.accountId) ?? ok[0];
      if (!p) return c.json({ error: "Tenant này chưa có số trợ lý của chủ, cũng chưa có web home — chưa đọc lại được", code: "no_owner_agent" }, 409);
      const acc = { id: p.accountId, tenantId: p.tenantId };
      const now = (deps.now ?? (() => new Date()))();
      const scope: SiteToolScope = { keyId: acc.tenantId, accountId: acc.id, principalHash: p.principalHash, turnId: `emr-${acc.tenantId}-${now.getTime()}` };
      const who = { accountId: acc.id, threadId: row.threadId || "doc-reads-reread" };
      const queued = (deps.queue ?? bizcityQueueSweepItem)(scope, { ref, title: "", kind: row.media === "image" ? "image" : "document" }, who, now.toISOString());
      return c.json({ queued });
    });
}

export const docReadsRoutes = bizcityDocReadsRoutes();
