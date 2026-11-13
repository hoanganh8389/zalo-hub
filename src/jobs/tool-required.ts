/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-24 02:37 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 DP-5 (owner "làm ngay", after the 02:29 job: create_excel_file planned ⚡ without fileName / sheets ⇒ input_invalid twice) — new file.
//
// The REQUIRED parameters of a tool, read from its own input schema (zod object or JSON schema), so Q1 "đủ input?" of R-DISPATCH is checked against the tool's real contract,
// not only against the addresses the planner happened to write. A parameter is required when the schema does not accept `undefined` for it (a default or `.optional()` makes it optional).
export function requiredOfSchema(schema: unknown): string[] {
  if (!schema || typeof schema !== "object") return [];
  const s = schema as { shape?: unknown; jsonSchema?: unknown; _zod?: { def?: { shape?: unknown } } };
  const shape = (typeof s.shape === "object" && s.shape ? s.shape : s._zod?.def?.shape) as Record<string, { safeParse?: (v: unknown) => { success: boolean } }> | undefined;
  if (shape && typeof shape === "object") {
    return Object.entries(shape)
      .filter(([, f]) => {
        try {
          return f?.safeParse ? !f.safeParse(undefined).success : false;
        } catch {
          return false;
        }
      })
      .map(([k]) => k);
  }
  const js = s.jsonSchema as { required?: unknown } | undefined;
  return Array.isArray(js?.required) ? js!.required.filter((x): x is string => typeof x === "string") : [];
}

/** tool key ⇒ required parameter names, for every tool that declares any */
export function requiredOfTools(tools: Readonly<Record<string, unknown>>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [k, t] of Object.entries(tools)) {
    const r = requiredOfSchema((t as { inputSchema?: unknown } | undefined)?.inputSchema);
    if (r.length) out[k] = r;
  }
  return out;
}
