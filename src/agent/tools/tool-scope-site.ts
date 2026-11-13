// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B10 (doc 20 §1.2) — lĩnh vực của tool MCP của SITE (khoá model-facing: llm_alias hoặc tên có "_").
// Thứ tự: executor có `site_tools` chứa khoá (một nguồn với hợp đồng) ⇒ tiền tố tên ⇒ null (không biết ⇒ không cắt, như trước 0.141).
// Chỉ dùng để cắt theo vai Guru ở luồng owner_chat và để hiển thị; luồng khách đã do site lọc (guru:public, roles) nên không gate thêm.
import { loadExecutorRegistry } from "../../executors/executor-registry.js";
import type { Domain } from "./tool-scope-rules.js";

const PREFIX: Readonly<Record<string, Domain>> = {
  journal: "brain", vault: "brain", knowledge: "brain", notebook: "brain", document: "brain", doc: "brain", astro: "brain", memory: "brain",
  twinsheet: "ledger", book: "ledger", ledger: "ledger",
  commerce: "commerce", sales: "commerce", order: "commerce", orders: "commerce", product: "commerce", products: "commerce", woo: "commerce", stock: "commerce",
  crm: "contacts", contact: "contacts", contacts: "contacts", customer: "contacts", customers: "contacts",
  calendar: "schedule", schedule: "schedule", booking: "schedule", reminder: "schedule",
  automation: "apps", gmail: "apps", drive: "apps", sheets: "apps", apps: "apps", composio: "apps",
  fb: "social", facebook: "social", social: "social", fanpage: "social",
  site: "website", wp: "website", page: "website", landing: "website", theme: "website", menu: "website", form: "website", post: "website",
  guru: "settings", profile: "settings", settings: "settings", panel: "settings",
  media: "media", image: "media", video: "media",
  meeting: "meeting", contract: "contract", zalo: "zalo",
};

let fromExecutors: Map<string, Domain> | null = null;
function executorMap(): Map<string, Domain> {
  if (fromExecutors) return fromExecutors;
  const m = new Map<string, Domain>();
  try {
    for (const e of loadExecutorRegistry().executors) {
      if (!e.domain) continue;
      for (const k of e.site_tools ?? []) if (!m.has(k)) m.set(k, e.domain as Domain);
    }
  } catch {
    /* no registry on disk ⇒ prefix rules only */
  }
  fromExecutors = m;
  return m;
}

/** PURE-ish (reads the executor registry once) — the domain of a site tool key, or null when unknown */
export function siteToolDomain(key: string): Domain | null {
  const k = String(key ?? "").toLowerCase();
  if (!k) return null;
  const e = executorMap().get(k);
  if (e) return e;
  const head = k.split(/[._]/)[0] ?? "";
  return PREFIX[head] ?? null;
}

/** test hook */
export function resetSiteToolDomainCache(): void {
  fromExecutors = null;
}
