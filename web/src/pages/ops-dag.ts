/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 01:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U2 (mockup ③④) — pure helpers of the job detail page: the DAG drawn by dependency
// level (a step sits one level below the deepest step it waits for; a loop or an unknown dependency never hangs the page) and the gate ladder of a step.

export type GateLayer = { g: "G1" | "G2" | "G3" | "G4" | "G5"; r: "pass" | "warn" | "fail" | "refuse" | "wait" | "skip"; code?: string; field?: string };

/** steps by dependency level, plan order kept inside a level; a dependency outside the plan is ignored, a cycle lands on the last level */
export function dagLevels(steps: readonly { id: string; depends_on: readonly string[] }[]): string[][] {
  const ids = new Set(steps.map((s) => s.id));
  const level = new Map<string, number>();
  const visiting = new Set<string>();
  const byId = new Map(steps.map((s) => [s.id, s] as const));
  const depth = (id: string): number => {
    const known = level.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return steps.length; // cycle: never recurse forever
    visiting.add(id);
    const deps = (byId.get(id)?.depends_on ?? []).filter((d) => ids.has(d) && d !== id);
    const v = deps.length ? Math.min(steps.length, 1 + Math.max(...deps.map(depth))) : 0;
    visiting.delete(id);
    level.set(id, v);
    return v;
  };
  const out: string[][] = [];
  for (const s of steps) {
    const d = depth(s.id);
    (out[d] ??= []).push(s.id);
  }
  return out.filter((row) => row && row.length);
}

/** the gate ladder of a step: the newest attempt that has all five layers (older traces / wave steps / assemble have none) */
export function ladderOf(attempts: readonly { attempt: number; trace: { gate: { layers?: readonly GateLayer[] } } | null }[]): GateLayer[] | null {
  const a = [...attempts].sort((x, y) => y.attempt - x.attempt).find((t) => t.trace?.gate.layers?.length === 5);
  return a ? [...a.trace!.gate.layers!] : null;
}

export const LAYER_NAME: Record<GateLayer["g"], string> = { G1: "schema", G2: "quyền", G3: "bằng chứng", G4: "nghiệp vụ", G5: "duyệt" };
/** chip tone of a layer result */
export const layerTone = (r: GateLayer["r"]): "green" | "amber" | "red" | "gray" => (r === "pass" ? "green" : r === "warn" || r === "wait" ? "amber" : r === "fail" || r === "refuse" ? "red" : "gray");
