import { z } from "zod";
import { MAX_BATCH_ITEMS } from "./schedule-batch.js"; // [2026-10-26 10:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B14

/**
 * Lịch chạy - union RỜI theo `kind`, KHÔNG dùng `z.discriminatedUnion`: 'once'
 * có 2 dạng ({date,time} và {inMinutes}) cùng chia sẻ discriminant "once", mà
 * `z.discriminatedUnion` ném "Duplicate discriminator value" ở MỌI LẦN PARSE
 * khi có 2 nhánh trùng giá trị phân biệt - đã dính đúng lỗi này ở
 * `document-content-schema.ts`'s `spreadsheetCellSchema` (làm create_excel_file
 * chết 100% trên Zalo thật trong khi test vẫn xanh). Hình dạng khớp 1-1 với
 * `ScheduleInput` của `schedule-parser.ts` để truyền thẳng, không chuyển đổi.
 */
export const scheduleInputSchema = z
  .union([
    z.object({
      kind: z.literal("once"),
      date: z.string().describe('Ngày dạng YYYY-MM-DD theo giờ Việt Nam, vd "2026-08-01"'),
      time: z.string().describe('Giờ dạng HH:mm (24h) theo giờ Việt Nam, vd "15:00"'),
    }),
    z.object({
      kind: z.literal("once"),
      // Trần 525600 (1 năm) - thiếu trần này thì `new Date(now + inMinutes *
      // 60000)` ở schedule-parser.ts ném RangeError khi vượt biên Date; tool
      // có try/catch nhưng route POST /api/schedule (dùng chung schema này)
      // thì không, lỗi lọt thành 500 thay vì 400 có lý do rõ ràng.
      inMinutes: z.number().int().positive().max(525600).describe("Số phút kể từ bây giờ, vd 30 = 30 phút nữa"),
    }),
    z.object({
      kind: z.literal("every"),
      // Cùng trần 525600 (1 năm) với `inMinutes` ở trên - cùng đường vỡ:
      // `computeNextRun`/`computeEveryNext` (next-run.ts) cộng `steps * intervalMs`
      // vào `new Date(...)`, vượt biên Date ném RangeError. Route POST /api/schedule
      // dùng chung schema này, không có try/catch quanh createJob nên lỗi lọt
      // thành 500 thay vì 400 có lý do rõ ràng.
      minutes: z.number().int().positive().max(525600).describe("Lặp lại mỗi bấy nhiêu phút"),
    }),
    z.object({
      kind: z.literal("cron"),
      expr: z
        .string()
        .min(1)
        .describe('Biểu thức cron 5 trường theo giờ Việt Nam, vd "0 7 * * *" = 7h sáng mỗi ngày'),
    }),
  ])
  .describe(
    "Đúng 1 trong 4 dạng: once theo mốc giờ tuyệt đối (date+time), once tương đối (inMinutes), " +
      "every lặp theo phút, hoặc cron theo biểu thức cron - cả 4 đều hiểu theo giờ Việt Nam.",
  );

/**
 * Nhãn hiển thị trên dashboard/action list - không phải nội dung gửi đi.
 * Export để `schedule-routes.ts` (API dashboard, phase 05) dùng lại đúng
 * ngưỡng này thay vì khai một con số thứ hai dễ lệch.
 */
export const MAX_NAME_CHARS = 100;
/**
 * Trần ký tự payload - CHÍNH SÁCH tự đặt (không phải giới hạn của Zalo), đủ
 * rộng cho nhắc hẹn dài lẫn prompt agent chi tiết. Cùng độ lớn với
 * `MAX_PROMPT_CHARS` của `create-image-tool.ts` cho nhất quán trong catalog.
 */
export const MAX_PAYLOAD_CHARS = 4000;

/**
 * Hình dạng THẬT của input sau khi Zod parse xong - 4 nhánh theo `action`,
 * agent-actions.ts/test đều dùng type này để narrow theo action.
 */
export type ScheduleTaskInput =
  | { action: "create"; name: string; kind: "message" | "agent"; payload: string; schedule: ScheduleInput; publish_scenario?: string; skill?: string; doc_code?: string }
  | { action: "create_many"; items: CreateScheduleTaskInput[]; invalid: { i: number; reason: string }[] } // [2026-10-26 10:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B14
  // [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B9/B10 (doc 20 §5 H9) — list scope · confirm_token (turn 2 of the card) · pause / resume
  | { action: "list"; scope?: "thread" | "mine" }
  | { action: "cancel"; id: string; confirm_token?: string }
  | {
      action: "update";
      id: string;
      name?: string;
      payload?: string;
      schedule?: ScheduleInput;
      confirm_token?: string;
    }
  | { action: "pause" | "resume"; id: string };
export type CreateScheduleTaskInput = Extract<ScheduleTaskInput, { action: "create" }>;
export type UpdateScheduleTaskInput = Extract<ScheduleTaskInput, { action: "update" }>;
type ScheduleInput = z.infer<typeof scheduleInputSchema>;

/**
 * KHÔNG được để `z.discriminatedUnion("action", [...])` làm SCHEMA GỐC của
 * tool - ca đã trả giá thật: 25/8/2026, agent `Trợ Lý Kế Toán Tài Chính` chạy
 * model Claude qua 9router (`cc/claude-sonnet-5`), Zalo thật gãy 100% mọi lượt
 * với lỗi `tools.24.custom.input_schema.type: Field required`, trong khi nút
 * "Test kết nối" trên dashboard vẫn xanh (route đó gọi `streamText` KHÔNG kèm
 * `tools`, nên không bao giờ đụng phải schema này). Tái hiện được tại chỗ:
 * `zodSchema(scheduleTaskInputSchema).jsonSchema` của discriminated union ra
 * `{"oneOf":[...]}` Ở GỐC, KHÔNG có field `type` - đúng ca Anthropic đòi hỏi.
 * Union RỜI (`z.union`, không discriminated) cũng dính y hệt, vì vấn đề nằm ở
 * CHỖ ĐẶT (làm schema gốc của tool) chứ không phải loại union nào.
 *
 * Sửa bằng cách PHẲNG HÓA: một `z.object` DUY NHẤT với mọi field khác `action`
 * đều optional, đúng luật bắt buộc-theo-action kiểm bằng `superRefine`, rồi
 * `transform` về lại đúng 4 nhánh discriminated union cho `execute()` narrow
 * như cũ - không đổi type ở phía dùng (`schedule-task-tool.ts`,
 * `schedule-task-actions.ts` không cần sửa). AI SDK bỏ qua `superRefine`/
 * `transform` khi tạo JSON Schema (chỉ đọc hình dạng object gốc), nên schema
 * gửi cho model vẫn đúng `type:"object"` - đã kiểm lại bằng chính lệnh tái
 * hiện lỗi ở trên.
 */
/**
 * [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-W5 — ca thật "nhắc lịch anh 10 phút nữa gọi cho Hưng Trịnh" ⇒ bot nói "lỗi ở phần
 * tham số bắt buộc" và không tạo lịch. Schema phẳng có nhiều trường tuỳ chọn; nhiều model điền các trường KHÔNG dùng bằng `null` hoặc "" (và số
 * phút dạng chữ "10") ⇒ Zod từ chối cả lượt dù mọi trường bắt buộc đã đủ. Chuẩn hoá TRƯỚC khi kiểm: `null`/"" = vắng; "10" ⇒ 10; `once` + `minutes`
 * hiểu là `inMinutes`; thiếu `kind` mà có `inMinutes` ⇒ `once`. Dùng `z.preprocess` ở TỪNG trường: JSON Schema gửi model giữ nguyên (type, mô tả,
 * chỉ `action` bắt buộc — đã kiểm bằng zodSchema) nên không đụng lỗi `input_schema.type` ở chú thích trên.
 */
const blankToUndefined = (v: unknown): unknown => (v === null || (typeof v === "string" && v.trim() === "") ? undefined : v);
const tolerant = <T extends z.ZodType>(inner: T) => z.preprocess(blankToUndefined, inner.optional());

export function normalizeScheduleInput(v: unknown): unknown {
  const x = blankToUndefined(v);
  if (!x || typeof x !== "object" || Array.isArray(x)) return x;
  const o: Record<string, unknown> = { ...(x as Record<string, unknown>) };
  for (const k of ["inMinutes", "minutes"]) {
    if (typeof o[k] === "string" && /^\d+$/.test((o[k] as string).trim())) o[k] = Number((o[k] as string).trim());
  }
  if (o.kind === "once" && o.inMinutes === undefined && o.date === undefined && typeof o.minutes === "number") {
    o.inMinutes = o.minutes;
    delete o.minutes;
  }
  if (o.kind === undefined && typeof o.inMinutes === "number") o.kind = "once";
  return o;
}

export const scheduleTaskInputSchema = z
  .object({
    action: z.enum(["create", "create_many", "list", "cancel", "update", "pause", "resume"]).describe("Thao tác cần làm. 'create_many' = đặt NHIỀU lịch khác nhau trong một lần (mảng items). 'pause' / 'resume' = tạm dừng / bật lại một lịch."),
    // [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B10 — list mọi lịch mình tạo ở số này (mọi cuộc trò chuyện)
    scope: tolerant(z.enum(["thread", "mine"])).describe("Chỉ action='list': 'thread' (mặc định) = lịch của cuộc trò chuyện này; 'mine' = mọi lịch người đang nhắn đã đặt ở số này (kể cả cuộc trò chuyện khác), có ghi nguồn và lịch nào chỉ xem."),
    // [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B9 (D145-10) — lượt 2 của thẻ xác nhận huỷ / sửa
    confirm_token: tolerant(z.string().trim().regex(/^sch-[0-9a-f]{6,20}$/)).describe("Chỉ khi người dùng vừa ĐỒNG Ý thẻ xác nhận huỷ / sửa lịch: mã confirm_token tool đã trả ở lượt trước. Không bao giờ tự bịa."),
    // [2026-10-26 10:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B14 (D141-16) — mỗi phần tử kiểm RIÊNG ở transform: một lịch hỏng không làm hỏng cả lô
    items: tolerant(z.array(z.record(z.string(), z.unknown())).max(MAX_BATCH_ITEMS))
      .describe("CHỈ action='create_many': 1–10 lịch, mỗi lịch là {name, kind:'message'|'agent', payload, schedule:{kind:'cron',expr:'0 8 * * *'} | {kind:'once',date,time} | {kind:'once',inMinutes} | {kind:'every',minutes}}. Cùng một việc nhiều giờ ⇒ để MỘT lịch cron 'M H1,H2 * * *' (hoặc để các phần tử riêng, tool tự gộp)."),
    name: tolerant(z.string().min(1).max(MAX_NAME_CHARS))
      .describe(
        "BẮT BUỘC khi action='create'. Nhãn ngắn để nhận ra lịch này trong action='list'. action='update': bỏ trống = giữ nguyên tên cũ.",
      ),
    kind: tolerant(z.enum(["message", "agent"]))
      .describe(
        "BẮT BUỘC khi action='create'. 'message' = gửi nguyên văn payload lúc tới giờ, không tốn lượt LLM. 'agent' = chạy 1 lượt agent có tool với payload là prompt.",
      ),
    payload: tolerant(z.string().min(1).max(MAX_PAYLOAD_CHARS))
      .describe(
        "BẮT BUỘC khi action='create'. Nội dung gửi (kind='message') hoặc prompt cho lượt agent (kind='agent') - phải TỰ CHỨA đủ ngữ cảnh. action='update': bỏ trống = giữ nguyên nội dung cũ.",
      ),
    schedule: z
      .preprocess(normalizeScheduleInput, scheduleInputSchema.optional())
      .describe("BẮT BUỘC khi action='create'. action='update': bỏ trống = giữ nguyên lịch cũ."),
    id: tolerant(z.string().min(1).max(100))
      .describe("BẮT BUỘC khi action='cancel' / 'update' / 'pause' / 'resume' - id lấy từ action='list' (đủ 12 ký tự, hoặc ≥ 6 ký tự đầu nếu không trùng), mã lô SB-xxxx, hoặc đúng tên lịch người dùng nói; TUYỆT ĐỐI không tự đoán id"),
    // [2026-10-09 10:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W14 — "mỗi sáng 8h đăng bài web về …" nói trên Zalo (doc 80 §8.3)
    publish_scenario: tolerant(z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/))
      .describe(
        "Chỉ khi action='create' + kind='agent' và việc theo lịch phải ĐĂNG kết quả (vd web_post, fb_post): mã kịch bản đăng trong danh sách kịch bản của website. Tới giờ trợ lý viết xong rồi chạy kịch bản này đúng một lần, không hỏi lại. Bỏ trống nếu chỉ cần báo/nhắc.",
      ),
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7 — "mỗi thứ Hai 8h gửi bảng nghiên cứu mới": lịch chạy đúng skill đã duyệt
    skill: tolerant(z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,62}$/))
      .describe("Chỉ khi action='create' + kind='agent' và việc theo lịch là làm theo MỘT skill của website (vd nghien-cuu-dinh-duong): tên skill trong mục 'Skill của website'. Tới giờ trợ lý làm đúng skill đó (nguồn, file) rồi gửi kết quả. Bỏ trống nếu không theo skill."),
    // [2026-10-18 02:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A3-2 (W3) — "nhắc anh trước khi hợp đồng thuê nhà hết hạn": lịch gắn với MỘT tài liệu của sổ
    doc_code: tolerant(z.string().trim().toUpperCase().regex(/^(TL|JE)-\d{1,12}$/))
      .describe("Chỉ khi action='create' và lịch nhắc về MỘT tài liệu trong \"Sổ tài liệu của Boss\" (vd hạn hợp đồng): mã TL-123 / JE-45 có trong sổ. Ngày hạn đọc từ sổ (key end_date), không đoán. Bỏ trống nếu không gắn tài liệu."),
  })
  .superRefine((data, ctx) => {
    if (data.action === "create") {
      if (!data.name) ctx.addIssue({ code: "custom", path: ["name"], message: "Bắt buộc khi action='create'" });
      if (!data.kind) ctx.addIssue({ code: "custom", path: ["kind"], message: "Bắt buộc khi action='create'" });
      if (!data.payload) ctx.addIssue({ code: "custom", path: ["payload"], message: "Bắt buộc khi action='create'" });
      if (!data.schedule) ctx.addIssue({ code: "custom", path: ["schedule"], message: "Bắt buộc khi action='create'" });
    } else if (data.action === "create_many") {
      if (!data.items?.length) ctx.addIssue({ code: "custom", path: ["items"], message: "Bắt buộc khi action='create_many' (1–10 lịch)" });
    } else if (data.action === "cancel" || data.action === "update") {
      if (!data.id && !data.confirm_token) ctx.addIssue({ code: "custom", path: ["id"], message: "Bắt buộc khi action='cancel'/'update'" });
    } else if (data.action === "pause" || data.action === "resume") {
      if (!data.id) ctx.addIssue({ code: "custom", path: ["id"], message: "Bắt buộc khi action='pause'/'resume'" });
    }
  })
  .transform((data): ScheduleTaskInput => {
    switch (data.action) {
      case "create": {
        // [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-W5 — ca thật turn 2823 (log VPS): model gửi kind='message' kèm publish_scenario:"skill" / "x" và
        // skill:"oops" / "xonsense" (điền rác cho trường tuỳ chọn) ⇒ doCreate từ chối "chỉ dùng với kind='agent'", model gửi lại y hệt 5 lần, guard chặn ⇒ nhắc
        // lịch đơn giản không tạo được. Với kind='message' hai trường này VÔ NGHĨA (message không chạy kịch bản/skill) nên bỏ đi thay vì từ chối.
        const keepExtras = data.kind === "agent";
        return { action: "create", name: data.name!, kind: data.kind!, payload: data.payload!, schedule: data.schedule!, ...(keepExtras && data.publish_scenario ? { publish_scenario: data.publish_scenario } : {}), ...(keepExtras && data.skill ? { skill: data.skill } : {}), ...(data.doc_code ? { doc_code: data.doc_code } : {}) };
      }
      case "create_many": {
        // [2026-10-26 10:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B14 — each item is normalised and checked on its own; the bad ones are reported by index
        const items: CreateScheduleTaskInput[] = [];
        const invalid: { i: number; reason: string }[] = [];
        (data.items ?? []).forEach((raw, i) => {
          const o = { ...raw } as Record<string, unknown>;
          const sched = scheduleInputSchema.safeParse(normalizeScheduleInput(o.schedule));
          const kind = o.kind === "agent" ? "agent" : "message";
          const name = typeof o.name === "string" ? o.name.trim().slice(0, MAX_NAME_CHARS) : "";
          const payload = typeof o.payload === "string" ? o.payload.trim().slice(0, MAX_PAYLOAD_CHARS) : "";
          if (!sched.success) invalid.push({ i, reason: "thiếu hoặc sai mốc giờ (schedule); hỏi lại người dùng giờ cụ thể rồi đặt lại" });
          else if (!name || !payload) invalid.push({ i, reason: "thiếu name hoặc payload" });
          else items.push({ action: "create", name, kind, payload, schedule: sched.data });
        });
        return { action: "create_many", items, invalid };
      }
      case "list":
        return { action: "list", ...(data.scope ? { scope: data.scope } : {}) };
      case "cancel":
        return { action: "cancel", id: data.id ?? "", ...(data.confirm_token ? { confirm_token: data.confirm_token } : {}) };
      case "update":
        return { action: "update", id: data.id ?? "", name: data.name, payload: data.payload, schedule: data.schedule, ...(data.confirm_token ? { confirm_token: data.confirm_token } : {}) };
      case "pause":
      case "resume":
        return { action: data.action, id: data.id! };
    }
  });
