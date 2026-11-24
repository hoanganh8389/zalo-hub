/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-19 04:40 PM Johnny Chu - Chu Hoàng Anh] Ca thật 19/10 16:45 (lượt 13004): MỌI tin của chủ đều "trục trặc kỹ thuật" vì
//   Azure/OpenAI 400 "Invalid JSON schema: regex lookaround is not supported. Found at $.properties.form.properties.recipient_email.pattern".
// Gốc: `create_landing_page` dùng `z.string().email()` — zod 4 sinh `pattern` có lookahead `(?!…)`; OpenAI/Azure kiểm schema của TOÀN BỘ tool trong request,
// một tool xấu là chết cả lượt (không riêng lượt dùng tool đó).

/**
 * Hai lớp phòng thủ, KHÔNG đổi cách kiểm đầu vào (zod vẫn kiểm đúng như cũ ở cell; chỉ JSON schema GỬI cho model bị làm sạch):
 *   ① mặc định: bỏ `pattern` có lookaround (`(?=`, `(?!`, `(?<=`, `(?<!`) — loại regex OpenAI / Azure không hỗ trợ;
 *   ② chế độ nghiêm (sau khi provider vẫn báo invalid_json_schema): bỏ MỌI `pattern` và `format` — phần còn lại của schema (kiểu, enum, mô tả) giữ nguyên.
 * Áp cho mọi tool gửi model, kể cả tool MCP của site (schema từ PHP, không kiểm được từ cell).
 */
import { asSchema, jsonSchema } from "ai";

const LOOKAROUND = /\(\?(?:=|!|<=|<!)/;

export type StripResult = { node: unknown; removed: number };

/** Bỏ `pattern` (và `format` khi `strict`) khỏi một JSON schema, đệ quy; không sửa đối tượng đầu vào */
export function stripUnsupportedKeywords(node: unknown, strict = false): StripResult {
  let removed = 0;
  const walk = (n: unknown): unknown => {
    if (Array.isArray(n)) return n.map(walk);
    if (!n || typeof n !== "object") return n;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(n as Record<string, unknown>)) {
      if (k === "pattern" && typeof v === "string" && (strict || LOOKAROUND.test(v))) {
        removed++;
        continue;
      }
      if (strict && k === "format" && typeof v === "string") {
        removed++;
        continue;
      }
      out[k] = k === "properties" || k === "$defs" || k === "definitions" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([pk, pv]) => [pk, walk(pv)])) : walk(v);
    }
    return out;
  };
  const clean = walk(node);
  return { node: clean, removed };
}

type ToolLike = { description?: string; inputSchema?: unknown };
const cache = new Map<string, { node: unknown; removed: number } | null>();

/**
 * Trả bộ tool dùng để GỬI model: tool nào có schema cần làm sạch thì được bọc lại bằng JSON schema đã sạch + validate gốc của nó. Tool không cần ⇒ trả nguyên đối tượng.
 * Không ném: tool nào không dựng được schema thì giữ nguyên.
 */
export async function sanitizeToolSchemas<T extends Record<string, unknown>>(tools: T, opts: { strict?: boolean; onSanitized?: (tool: string, removed: number) => void } = {}): Promise<T> {
  const out: Record<string, unknown> = { ...tools };
  for (const [k, raw] of Object.entries(tools)) {
    const t = raw as ToolLike | undefined;
    if (!t || !t.inputSchema) continue;
    try {
      const ck = `${opts.strict ? "S" : "L"}:${k}:${(t.description ?? "").length}`;
      let hit = cache.get(ck);
      if (hit === undefined) {
        const base = asSchema(t.inputSchema as never);
        const r = stripUnsupportedKeywords(await base.jsonSchema, opts.strict);
        hit = r.removed > 0 ? r : null;
        cache.set(ck, hit);
      }
      if (!hit) continue;
      const base = asSchema(t.inputSchema as never);
      out[k] = { ...(t as object), inputSchema: jsonSchema(hit.node as never, base.validate ? { validate: base.validate as never } : undefined) };
      opts.onSanitized?.(k, hit.removed);
    } catch {
      /* giữ nguyên tool */
    }
  }
  return out as T;
}

export function resetSchemaSanitizeCacheForTest(): void {
  cache.clear();
}
