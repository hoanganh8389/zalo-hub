/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-16 04:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB0 (phần nhỏ nhất của S116-B2) — `executor-registry@1`: MỘT chỗ khai báo executor ở cell
//
// Executor = đơn vị thực thi có tên `<miền>.<đối tượng>.<động từ>`; tool cell, MCP, slug Composio, block Automation, bước skill chỉ là CÁCH GỌI cùng một id (R-EXEC-1).
// LB0 mới phủ executor Composio đang có + Gmail (doc Lane B §12): file `contracts/executors/<id>.json`. Chưa nối vào đường chạy — `READ_OPS` / `bizcityWriteKinds` vẫn là
// nguồn của input / args; registry đứng cạnh và MỘT BÀI TEST bắt lệch (slug, bậc), để lần sau đảo chiều (catalog đọc binding từ registry) không phải đoán.
//
// Luật kiểm (R-EXEC-2/3/8):
//   bậc ↔ tác động:  R0 read · R1 draft · R2 external_send · R3 money
//   R2 / R3 không có `confirm: never`; R3 không `schedulable`, không chạy theo lịch (R-EXEC-3)
//   khách (`audience: customer`): R0; R1 / R2 chỉ khi `scope: thread` (R2 còn cần standing `in_thread_reply`); hoặc R3 hai bước (`two_step`, như `order.place`) — `customerMayUse`
//   `status: verified` phải có `evidence` (không gán tay, R-CONNECTOR-5)
//   `external_send` / `money` nên có `reconcile` (timeout ⇒ không gửi lại; đối soát bằng executor đọc)
//   transport composio phải có `slug` + `op` (khoá của catalog)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { DOMAINS } from "../agent/tools/tool-scope-rules.js"; // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-C1

export const EXECUTOR_REGISTRY_CONTRACT = "executor-registry@1";

export const EXECUTOR_RISKS = ["R0", "R1", "R2", "R3"] as const;
/** [2026-10-19 03:06 PM Johnny Chu - Chu Hoàng Anh] doc 122 §4.2 — danh mục nhóm việc (một dòng mỗi nhóm cho lớp ý định; thêm nhóm = sửa ở đây + GROUP_LABELS) */
export const EXECUTOR_GROUPS = [
  "notebook", "ledger", "document", "research", "schedule", "meeting", "contacts", "contract", "commerce",
  "social", "website", "apps", "media", "zalo_chat", "zalo_group", "settings", "astro",
] as const;
export type ExecutorGroup = (typeof EXECUTOR_GROUPS)[number];
/** điều kiện tiên quyết mã kiểm được trước khi tool thành ứng viên */
export const EXECUTOR_REQUIRES = ["file_in_turn"] as const;
export type ExecutorRequire = (typeof EXECUTOR_REQUIRES)[number];
export const GROUP_LABELS: Record<ExecutorGroup, string> = {
  // [2026-10-25 03:59 PM Johnny Chu - Chu Hoàng Anh] R-JOURNAL v1.6 R-JN-30 — the fast router reads THIS line: the ledger (Journal Index) is named first so "có gì / đã lưu gì / tháng này" lands here
  notebook: "sổ cái (chỉ mục): tìm / liệt kê những gì đã lưu theo ngày, loại, chủ đề; ghi chú, sổ tay, ghi nhớ, bộ não thứ hai",
  ledger: "sổ thu chi, ghi sổ, huỷ bút toán",
  document: "tạo / đọc / gửi file (Excel, Word, PowerPoint, PDF)",
  research: "tìm trên web, nghiên cứu, bài báo khoa học, đọc trang, phân tích sâu",
  schedule: "nhắc việc, lịch hẹn, việc định kỳ, giờ hiện tại",
  meeting: "phiên họp, biên bản, chép lời ghi âm",
  contacts: "tra danh bạ, đọc hội thoại, nhắn thay chủ cho người khác",
  contract: "soạn hợp đồng, mẫu hợp đồng",
  commerce: "sản phẩm, đơn hàng, thanh toán, doanh số, tồn kho",
  social: "Facebook, fanpage, bài đăng",
  website: "website WordPress, form liên hệ",
  apps: "Gmail, Google Sheets, Google Drive, báo cáo ứng dụng kết nối",
  media: "tạo ảnh, video, nhạc, giọng đọc; đọc ảnh",
  zalo_chat: "thả cảm xúc, sticker, bình chọn, gửi file / thẻ trong chat Zalo",
  zalo_group: "quản trị nhóm Zalo",
  settings: "hồ sơ, quyền, liên kết bảng điều khiển",
  astro: "chiêm tinh cá nhân",
};
export type ExecutorRisk = (typeof EXECUTOR_RISKS)[number];
export const SIDE_EFFECTS = ["read", "draft", "external_send", "publish", "money", "account_access"] as const;
export type SideEffect = (typeof SIDE_EFFECTS)[number];
/** side_effect CHÍNH của mỗi bậc (mô tả mặc định) */
export const SIDE_EFFECT_OF: Record<ExecutorRisk, SideEffect> = { R0: "read", R1: "draft", R2: "external_send", R3: "money" };
// [2026-10-16 11:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B4 (Q118-9, chung với 0.117 S117-R7): chủ đồng ý sửa registry MỘT lần. "Đăng lên website" (publish, R2) không phải gửi tin; "tạo / đổi quyền tài khoản" (account_access, R3) không phải tiền. Mỗi bậc nhận một TẬP hiệu ứng, bậc vẫn là trần rủi ro.
export const ALLOWED_SIDE_EFFECTS: Record<ExecutorRisk, readonly SideEffect[]> = { R0: ["read"], R1: ["draft"], R2: ["external_send", "publish"], R3: ["money", "account_access"] };

export const EXECUTOR_ID_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,2}$/;

export const executorSchema = z
  .object({
    contract: z.literal(EXECUTOR_REGISTRY_CONTRACT),
    id: z.string().regex(EXECUTOR_ID_RE),
    connector: z.string().regex(/^[a-z][a-z0-9_]*$/),
    label: z.string().min(1).max(80),
    // [2026-10-19 03:06 PM Johnny Chu - Chu Hoàng Anh] doc 122 R-REGISTRY-V2 — nhóm việc (lớp ý định chọn NHÓM trước, rồi mới chọn tool trong nhóm) + điều kiện tiên quyết
    // do MÃ kiểm (tool có `requires` chưa thoả không bao giờ là ứng viên: ca 12810 "lưu ghi chú" bị gán nhầm cho journal_note — chỉ gắn thẻ TỆP vừa gửi)
    group: z.enum(EXECUTOR_GROUPS).optional(),
    // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-C1 (D141-4) — lĩnh vực của tool-scope@1 (16 giá trị); một nguồn với cổng scope (scripts/migrate-executor-domain.ts). Tên `domain` vì `scope` đã là thread/account/site
    domain: z.enum(DOMAINS).optional(),
    requires: z.array(z.enum(EXECUTOR_REQUIRES)).max(4).optional(),
    risk: z.enum(EXECUTOR_RISKS),
    /** `never` = chạy ngay · `always` = qua xem trước / người duyệt (R2 chỉ hạ được bằng `standing`; R3 không bao giờ) */
    confirm: z.enum(["never", "always"]),
    /** cơ chế "đã đồng ý trước" của chủ (vd page ở chế độ tự gửi); chỉ có nghĩa với R2 */
    standing: z.string().max(40).optional(),
    audience: z.array(z.enum(["owner", "staff", "customer"])).min(1),
    schedulable: z.boolean(),
    /** [2026-10-16 04:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B2 — phạm vi tác động: `thread` = chỉ trong cuộc trò chuyện đang diễn ra (khách dùng được); `account` = tài khoản kênh; `site` = website. Khách chỉ dùng executor `thread` hoặc R0 hoặc R3 hai bước */
    scope: z.enum(["thread", "account", "site"]).optional(),
    /** mode của agent-mode-access@1 mà tool cell bắt buộc (notebook, sales, orders, customers, stock, astro_self, deep_analysis, channel…) */
    mode: z.string().max(24).optional(),
    /** khoá tool của catalog cell gọi tới executor này (`TOOL_KEYS`); tool bọc (`connected_apps_*`) được nhiều executor nhận */
    cell_tools: z.array(z.string().regex(/^[a-z][a-z0-9_]*$/)).default([]),
    /** R3 cho KHÁCH chỉ qua hai bước: xem trước → khách đồng ý (R-COM; Q116-3). Chỉ có nghĩa với R3 + confirm=always */
    two_step: z.boolean().optional(),
    side_effect: z.enum(SIDE_EFFECTS),
    /**
     * [2026-10-18 01:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A2-1 (S121-K3, I-9) — does a finished run leave a row in the person's book (bizcity_journal_entries, R-JOURNAL)?
     * `on_done` + `kind` (a journal-kinds@1 kind) = yes, written when the run is done; `never` + `reason` = no, and why (machine logs, chat
     * history, site config history are their own books — R-JN-19). Required for every executor that is not `read`.
     * [2026-10-21 11:23 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 R103-01 / R116-03 (BS-3) — `by_site` + `kind` = the row exists, but the SITE writes it
     * (MCP descriptor `journal` → BizCity_Journal_Tool_Axis, or a WordPress hook such as save_post_twin_sheet); the cell must not record it again.
     */
    journal: z
      .object({
        when: z.enum(["on_done", "by_site", "never"]),
        kind: z.string().regex(/^[a-z]+(\.[a-z_]+){1,2}$/).max(60).optional(),
        title_from: z.string().regex(/^[a-z_]{1,40}$/).optional(),
        reason: z.string().min(3).max(160).optional(),
      })
      .strict()
      .optional(),
    reconcile: z.object({ via: z.string().regex(EXECUTOR_ID_RE), match: z.array(z.string().max(30)).min(1), window_s: z.number().int().min(30).max(86_400) }).optional(),
    /**
     * [2026-10-21 12:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 F-6) — the model-facing keys (site `llm_alias`, e.g. `journal_find`) of the SITE MCP
     * tools this executor runs as. Lets the tool router put them in their group (notebook / ledger…) instead of the pseudo-group "other", which the model only
     * reached through `more_tools("other")`. `cell_tools` stays for the cell's own tools.
     */
    site_tools: z.array(z.string().regex(/^[a-z][a-z0-9_]{2,60}$/)).max(8).optional(),
    binding: z.object({
      transport: z.enum(["composio", "site_mcp", "cell", "automation"]),
      /** slug Composio (transport composio) */
      slug: z.string().regex(/^[A-Z0-9_]{6,80}$/).optional(),
      /** khoá của catalog cell (`READ_OPS` hoặc `bizcityWriteKinds`) */
      op: z.string().max(60).optional(),
    }),
    /**
     * [2026-10-18 09:50 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1 — chủ nói thế nào thì là việc này: câu mẫu (đúng giọng người dùng Việt) + từ khoá (cụm ngắn).
     * Bộ chọn tool của cell (src/agent/tool-router/) xếp hạng ứng viên bằng chúng khi model chính không gọi được tool. Thiếu ⇒ tự rút từ nhãn + mô tả tool.
     * Mỗi câu mẫu cũng là một ca kiểm: câu đó phải xếp tool này trong top ứng viên (tool-router.registry.test.ts).
     */
    intents: z
      .object({
        examples: z.array(z.string().min(4).max(160)).max(12).default([]),
        keywords: z.array(z.string().min(2).max(40)).max(24).default([]),
      })
      .strict()
      .optional(),
    /** nhãn trong bảng điểm `job-points@1` (không tự đặt điểm) */
    meter: z.object({ label: z.string().max(40) }).optional(),
    /**
     * [2026-10-22 01:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B14 (D128-3) — "loại việc" of this executor when the code rule (src/ops/ops-registry.ts
     * workKindOf: group · id · product) guesses wrong. Absent = the code decides. executor = direct tool · subagent = one checked link · hermes = background job
     */
    work_kind: z.enum(["executor", "subagent", "hermes"]).optional(),
    /** planned = chưa có mã · coded = có mã + unit, chưa ca thật · verified = có bằng chứng chạy thật · degraded = từng chạy, nay lỗi */
    status: z.enum(["planned", "adapter_required", "coded", "verified", "degraded"]),
    evidence: z.string().max(200).optional(),
    note: z.string().max(300).optional(),
  })
  .strict();

export type Executor = z.infer<typeof executorSchema>;

export function executorRegistryDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "contracts", "executors");
}

export type RegistryLoad = { executors: Executor[]; errors: string[] };

/** Nạp mọi `<id>.json` của thư mục; tên file phải đúng `<id>.json`. Không ném: lỗi gom vào `errors`. */
export function loadExecutorRegistry(dir: string = executorRegistryDir()): RegistryLoad {
  const executors: Executor[] = [];
  const errors: string[] = [];
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".json")).sort();
  } catch {
    return { executors, errors: [`không đọc được thư mục ${dir}`] };
  }
  for (const n of names) {
    try {
      const parsed = executorSchema.safeParse(JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")));
      if (!parsed.success) {
        errors.push(`${n}: ${parsed.error.issues.map((i) => `${i.path.join(".") || "(gốc)"}: ${i.message}`).join("; ").slice(0, 300)}`);
        continue;
      }
      if (`${parsed.data.id}.json` !== n) errors.push(`${n}: tên file phải là ${parsed.data.id}.json`);
      executors.push(parsed.data);
    } catch (err) {
      errors.push(`${n}: ${String((err as Error).message).slice(0, 200)}`);
    }
  }
  return { executors, errors };
}

/** Khách dùng được executor nào (R-EXEC-10): chỉ đọc, hoặc tác động gói trong cuộc trò chuyện của chính họ, hoặc đặt đơn hai bước */
export function customerMayUse(e: Executor): boolean {
  if (e.risk === "R0") return true;
  if (e.risk === "R1") return e.scope === "thread";
  if (e.risk === "R2") return e.scope === "thread" && e.standing === "in_thread_reply";
  return e.risk === "R3" && e.confirm === "always" && e.two_step === true;
}

/** Luật liên trường (không biểu diễn được trong zod từng khoá). Trả danh sách lỗi; rỗng = đạt. */
export function registryRuleErrors(list: readonly Executor[]): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  for (const e of list) {
    if (ids.has(e.id)) out.push(`${e.id}: id trùng`);
    ids.add(e.id);
    if (!ALLOWED_SIDE_EFFECTS[e.risk].includes(e.side_effect)) out.push(`${e.id}: side_effect ${e.side_effect} không khớp bậc ${e.risk} (mong ${ALLOWED_SIDE_EFFECTS[e.risk].join(" | ")})`);
    if ((e.risk === "R2" || e.risk === "R3") && e.confirm === "never" && !e.standing) out.push(`${e.id}: ${e.risk} không được confirm=never khi chưa khai standing`);
    if (e.risk === "R3" && (e.confirm === "never" || e.standing)) out.push(`${e.id}: R3 không bao giờ hạ confirm / standing`);
    if (e.risk === "R3" && e.schedulable) out.push(`${e.id}: R3 không bao giờ schedulable (R-EXEC-3)`);
    if (e.risk === "R2" && e.schedulable && !e.standing) out.push(`${e.id}: R2 chỉ schedulable khi khai standing (sự đồng ý trước của chủ)`);
    if (e.audience.includes("customer") && !customerMayUse(e)) out.push(`${e.id}: customer chỉ được dùng executor R0, R1 / R2 trong cuộc trò chuyện của chính họ (scope thread; R2 cần standing in_thread_reply), hoặc R3 hai bước (two_step + confirm=always)`);
    if (e.two_step && !(e.risk === "R3" && e.confirm === "always")) out.push(`${e.id}: two_step chỉ có nghĩa với R3 + confirm=always`);
    if (e.standing && e.risk !== "R2") out.push(`${e.id}: standing chỉ có nghĩa với R2`);
    if (e.status === "verified" && !e.evidence) out.push(`${e.id}: verified phải có evidence`);
    if (e.binding.transport === "composio" && (!e.binding.slug || !e.binding.op)) out.push(`${e.id}: transport composio cần binding.slug + binding.op`);
    if (e.reconcile && e.reconcile.via === e.id) out.push(`${e.id}: reconcile.via không được là chính nó`);
    // [2026-10-18 01:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A2-1 (S121-K3, I-9)
    if (e.side_effect !== "read" && !e.journal) out.push(`${e.id}: có tác động (${e.side_effect}) nên phải khai journal (on_done + kind, hoặc never + reason)`);
    if (e.journal?.when === "on_done" && !e.journal.kind) out.push(`${e.id}: journal on_done cần kind`);
    if (e.journal?.when === "by_site" && !e.journal.kind) out.push(`${e.id}: journal by_site cần kind (dòng site ghi)`);
    if (e.journal?.when === "never" && !e.journal.reason) out.push(`${e.id}: journal never cần reason`);
  }
  for (const e of list) {
    if (e.reconcile && !ids.has(e.reconcile.via)) out.push(`${e.id}: reconcile.via ${e.reconcile.via} không có trong registry`);
  }
  return out;
}

/** Cảnh báo (không chặn): gửi ra ngoài / tiền qua bên thứ ba (Composio, site) mà chưa có đối soát; tác động trong chat Zalo của cell không đối soát được */
export function registryWarnings(list: readonly Executor[]): string[] {
  return list.filter((e) => (e.side_effect === "external_send" || e.side_effect === "money") && (e.binding.transport === "composio" || e.binding.transport === "site_mcp") && !e.reconcile).map((e) => `${e.id}: ${e.side_effect} chưa có reconcile`);
}
