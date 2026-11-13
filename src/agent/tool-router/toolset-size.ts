// [2026-11-12 11:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 T001-3 / S001-3 — đếm số tool THẬT gửi model mỗi lượt (một dòng log cố định `toolset.size`), mốc đo trước khi gom bộ tool lõi (W2)

/** Trần bộ tool lõi theo AF-12: lượt chủ / nhân sự ≤ 30, lượt khách ≤ 20. */
export const CORE_TOOLSET_CAP = { owner: 30, customer: 20 } as const;

export type ToolsetSize = {
  /** số khoá tool trong schema gửi provider */
  schema: number;
  /** số tool model được phép gọi (activeTools); bằng `schema` khi không lọc theo vòng */
  offered: number;
  /** "lean" = lượt gọn sau khi provider báo tràn · "ring" = bộ tool theo vòng · "full" = cả danh mục */
  mode: "lean" | "ring" | "full";
  cap: number;
  over: boolean;
};

export function toolsetSizeOf(i: {
  schemaKeys: readonly string[];
  lean: ReadonlySet<string> | null;
  active: ReadonlySet<string> | null;
  role: string | undefined;
}): ToolsetSize {
  const cap = i.role === "owner" || i.role === "staff" ? CORE_TOOLSET_CAP.owner : CORE_TOOLSET_CAP.customer;
  if (i.lean) {
    const n = i.schemaKeys.filter((k) => i.lean!.has(k)).length;
    return { schema: n, offered: n, mode: "lean", cap, over: n > cap };
  }
  const schema = i.schemaKeys.length;
  const offered = i.active ? i.schemaKeys.filter((k) => i.active!.has(k)).length : schema;
  return { schema, offered, mode: i.active ? "ring" : "full", cap, over: offered > cap };
}
