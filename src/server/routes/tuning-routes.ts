import { Hono } from "hono";
import { z } from "zod";
import { getAccount } from "../../config/account-store.js";
import {
  getTuningForAccount,
  listTuning,
  setAccountTuning,
  setTuning,
  validateTuning,
  type TuningValue,
} from "../../config/runtime-tuning-settings.js";
import { TUNING_DEFS, TUNING_GROUPS, type TuningKey } from "../../config/tuning-definitions.js";
import { isValidTimezone } from "../../shared/current-datetime.js";
import { createLogger } from "../../shared/logger.js";

const log = createLogger("tuning-routes");

/**
 * Kiểm khoảng cho phép của TỪNG tham số - dùng chung giữa PUT cell-wide
 * (`/`) và PUT theo account (`/account/:id`), tránh hai nơi lệch luật.
 */
// [2026-10-24 03:26 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-C2 — exported so /api/tuning/context/config uses the SAME range + readOnly rules (one law, not two)
export function kiemKhoangGiaTri(values: Record<string, TuningValue | null>): string[] {
  const loi: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (value === null) continue;
    const def = TUNING_DEFS[key]!;
    // [2026-10-24 02:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B8 — a read-only key (TURN_CONTEXT_DIAG_REDACT v1) is never written from the dashboard
    if (def.readOnly) {
      loi.push(`${def.label}: chỉ đọc, không đổi được ở bản này`);
      continue;
    }
    if (def.kind === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        loi.push(`${def.label}: phải là số`);
      } else if (value < def.min || value > def.max) {
        loi.push(`${def.label}: phải trong khoảng ${def.min} - ${def.max}`);
      }
    } else if (def.kind === "boolean" && typeof value !== "boolean") {
      loi.push(`${def.label}: phải là true hoặc false`);
    } else if (def.kind === "enum" && !def.options.includes(String(value))) {
      loi.push(`${def.label}: chỉ nhận ${def.options.join(", ")}`);
    } else if (def.kind === "timezone" && !isValidTimezone(String(value))) {
      loi.push(`${def.label}: "${String(value)}" không phải tên timezone IANA hợp lệ (vd Asia/Ho_Chi_Minh)`);
    }
  }
  return loi;
}

/** Khoá thuộc nhóm "documents" (Z8-7) - duy nhất nhóm cho đè theo account hiện nay */
const DOCUMENT_KEYS = Object.entries(TUNING_DEFS)
  .filter(([, def]) => def.group === "documents")
  .map(([key]) => key as TuningKey);

/**
 * /api/tuning - các tham số vốn chỉ sửa được trong `.env`.
 *
 * Trả cả ĐỊNH NGHĨA (nhãn, gợi ý, khoảng cho phép) lẫn giá trị, để giao diện
 * không phải chép lại danh mục. Thêm tham số mới ở `tuning-definitions.ts` là
 * tự hiện trên web, không cần đụng file này.
 */
export const tuningRoutes = new Hono()

  .get("/", (c) =>
    c.json({
      groups: TUNING_GROUPS,
      defs: TUNING_DEFS,
      values: listTuning(),
    }),
  )

  .put("/", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({ values: z.record(z.string(), z.union([z.number(), z.boolean(), z.string(), z.null()])) })
      .safeParse(body);
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ" }, 400);

    const { values } = parsed.data;

    // Chặn key lạ: `setTuning` ghi thẳng vào runtime_settings nên key bịa sẽ
    // thành rác vĩnh viễn trong bảng
    const la = Object.keys(values).filter((k) => !(k in TUNING_DEFS));
    if (la.length > 0) return c.json({ error: `Không có tham số: ${la.join(", ")}` }, 400);

    // Kiểm khoảng cho phép của TỪNG tham số trước, rồi mới kiểm ràng buộc chéo
    const loi = kiemKhoangGiaTri(values);
    if (loi.length > 0) return c.json({ error: loi.join("\n") }, 400);

    // Ràng buộc GIỮA các tham số: người dùng có thể chỉ sửa một ô, nên phải
    // kiểm trên bộ giá trị đã gộp chứ không chỉ phần vừa gửi lên
    const gop = Object.fromEntries(
      Object.entries(values).filter(([, v]) => v !== null),
    ) as Record<string, TuningValue>;
    const loiCheo = validateTuning(gop);
    if (loiCheo.length > 0) return c.json({ error: loiCheo.join("\n") }, 400);

    for (const [key, value] of Object.entries(values)) {
      await setTuning(key as TuningKey, value);
    }
    log.info({ keys: Object.keys(values) }, "Đã đổi cấu hình từ dashboard");
    return c.json({ values: listTuning() });
  })

  /**
   * Z8-7: đè nhóm "Tạo file tài liệu" riêng cho MỘT account, đứng trên cấu
   * hình cell-wide ở trên. Chỉ nhóm "documents" - các nhóm khác chưa có giao
   * diện đè theo account. `null` = gỡ đè, quay lại giá trị cell.
   *
   * Đặt sau `/` vì Hono so khớp theo thứ tự khai báo, nhưng `/account/:id`
   * không đụng path `/` nên không cần lo thứ tự ở đây.
   */
  .get("/account/:accountId", async (c) => {
    const accountId = c.req.param("accountId");
    const account = await getAccount(accountId);
    if (!account) return c.json({ error: "Account không tồn tại" }, 404);

    // Cell THUẦN (không tính đè của account này) - `listTuning()` đọc
    // `runtime_settings`, không đụng `account_settings`.
    const cell = listTuning().filter((v) => DOCUMENT_KEYS.includes(v.key as TuningKey));
    const cellByKey = Object.fromEntries(cell.map((v) => [v.key, v.value]));

    return c.json({
      accountId,
      group: "documents",
      defs: Object.fromEntries(DOCUMENT_KEYS.map((key) => [key, TUNING_DEFS[key]])),
      items: DOCUMENT_KEYS.map((key) => {
        const accountValue = getTuningForAccount(accountId, key) as TuningValue;
        return {
          key,
          cellValue: cellByKey[key] as TuningValue,
          value: accountValue,
          overridden: accountValue !== cellByKey[key],
        };
      }),
    });
  })

  .put("/account/:accountId", async (c) => {
    const accountId = c.req.param("accountId");
    const account = await getAccount(accountId);
    if (!account) return c.json({ error: "Account không tồn tại" }, 404);

    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({ values: z.record(z.string(), z.union([z.number(), z.boolean(), z.string(), z.null()])) })
      .safeParse(body);
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ" }, 400);

    const { values } = parsed.data;

    // Chặn key lạ VÀ key ngoài nhóm "documents" - đè theo account chỉ hỗ trợ
    // nhóm này, đè nhóm khác sẽ thành rác vĩnh viễn trong account_settings
    // mà không giao diện nào đọc lại.
    const la = Object.keys(values).filter((k) => !DOCUMENT_KEYS.includes(k as TuningKey));
    if (la.length > 0) return c.json({ error: `Không có tham số (hoặc không thuộc nhóm tài liệu): ${la.join(", ")}` }, 400);

    const loi = kiemKhoangGiaTri(values);
    if (loi.length > 0) return c.json({ error: loi.join("\n") }, 400);

    // Ràng buộc chéo (vd DOCUMENT_MAX_CHARS so với trần token viết ra) - dùng
    // lại luật chung, dựa trên giá trị cell hiện có cho các khoá không gửi lên
    const gop = Object.fromEntries(
      Object.entries(values).filter(([, v]) => v !== null),
    ) as Record<string, TuningValue>;
    const loiCheo = validateTuning(gop);
    if (loiCheo.length > 0) return c.json({ error: loiCheo.join("\n") }, 400);

    for (const [key, value] of Object.entries(values)) {
      await setAccountTuning(accountId, account.tenantId, key as TuningKey, value);
    }
    log.info({ accountId, keys: Object.keys(values) }, "Đã đổi đè tuning theo account từ dashboard");

    const cell = listTuning().filter((v) => DOCUMENT_KEYS.includes(v.key as TuningKey));
    const cellByKey = Object.fromEntries(cell.map((v) => [v.key, v.value]));
    return c.json({
      accountId,
      group: "documents",
      items: DOCUMENT_KEYS.map((key) => {
        const accountValue = getTuningForAccount(accountId, key) as TuningValue;
        return {
          key,
          cellValue: cellByKey[key] as TuningValue,
          value: accountValue,
          overridden: accountValue !== cellByKey[key],
        };
      }),
    });
  });
