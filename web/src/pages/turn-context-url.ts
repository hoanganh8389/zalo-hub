/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 12:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 (R-ROUTE) — PURE read / write of the /tuning/context query, moved out of turn-context-shared.tsx so it can be
// unit-tested without React. Adds tab `scope` ("Tra phạm vi") and its keys date (YYYY-MM-DD) · lech ("1" = only turns that read a code outside the picks) · step (1..6, the open step).

export type TcTab = "config" | "inspector" | "tests" | "support" | "scope";
export type TcPeriod = "all" | "24h" | "7d";
export type TcStep = "" | "1" | "2" | "3" | "4" | "5" | "6";
export type TcUrl = {
  tab: TcTab;
  tenant: string;
  account: string;
  thread: string;
  turn: string;
  period: TcPeriod;
  page: number;
  scope: "default" | "number";
  q: string;
  from: string;
  to: string;
  fail: boolean;
  view: "" | "adherence";
  days: number;
  date: string;
  lech: boolean;
  step: TcStep;
  // [2026-10-25 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C8 — turn_hash: the 12-hex code the customer's website prints; resolved once into turn=<id>
  turn_hash: string;
};

export const TC_TABS: TcTab[] = ["config", "inspector", "tests", "support", "scope"];
const STEPS: TcStep[] = ["1", "2", "3", "4", "5", "6"];

/** the page's location from the query — unknown values fall back to the defaults */
export function parseTcUrl(sp: URLSearchParams): TcUrl {
  const tabRaw = sp.get("tab") as TcTab | null;
  const date = sp.get("date") ?? "";
  const step = (sp.get("step") ?? "") as TcStep;
  return {
    tab: tabRaw && TC_TABS.includes(tabRaw) ? tabRaw : "config",
    tenant: sp.get("tenant") ?? "",
    account: sp.get("account") ?? "",
    thread: sp.get("thread") ?? "",
    turn: sp.get("turn") ?? "",
    period: (["all", "24h", "7d"] as const).find((p) => p === sp.get("period")) ?? "all",
    page: Math.max(0, Number(sp.get("page") ?? 0) || 0),
    scope: sp.get("scope") === "number" ? "number" : "default",
    q: sp.get("q") ?? "",
    from: sp.get("from") ?? "",
    to: sp.get("to") ?? "",
    fail: sp.get("fail") === "1",
    view: sp.get("view") === "adherence" ? "adherence" : "",
    days: [7, 30].includes(Number(sp.get("days"))) ? Number(sp.get("days")) : 7,
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "",
    lech: sp.get("lech") === "1",
    step: STEPS.includes(step) ? step : "",
    // [2026-10-25 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C8 — an invalid turn_hash parses to ""
    turn_hash: /^[0-9a-f]{12}$/.test((sp.get("turn_hash") ?? "").toLowerCase()) ? (sp.get("turn_hash") ?? "").toLowerCase() : "",
  };
}

/** a new query = the previous one + a patch; defaults and empty values are removed so a shared link stays short */
export function patchTcSearch(prev: URLSearchParams, patch: Partial<TcUrl>): URLSearchParams {
  const next = new URLSearchParams(prev);
  for (const [k, v] of Object.entries(patch)) {
    // fail / lech are "1" or absent, days 7 is the default
    const s = k === "fail" || k === "lech" ? (v ? "1" : "") : String(v ?? "");
    const dflt = (k === "tab" && s === "config") || (k === "period" && s === "all") || (k === "page" && s === "0") || (k === "scope" && s === "default") || (k === "days" && s === "7");
    if (!s || dflt) next.delete(k);
    else next.set(k, s);
  }
  // keep ?tab= explicit once the person has chosen one (the selfcheck and a shared link read it)
  if (patch.tab) next.set("tab", patch.tab);
  return next;
}
