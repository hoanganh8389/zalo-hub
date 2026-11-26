// [2026-11-14 10:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B7 — ONE door for "ghi nhớ / hãy nhớ / note lại" of the owner (or staff):
// whichever tool the model picks (notebook_remember or save_memory with nguon=nguoi_dung_yeu_cau / an explicit phrase in the message), the thing the
// person asked to keep becomes a .md note in 05 Ghi chú of their Kho tri thức, with its journal row — once per turn for the same text.
// The cell's own short facts (cách xưng hô, sở thích) and summaries stay in the cell (owner decision 2026-11-14).
import { captureOwnerRemember } from "../owner-capture.js";
import type { TurnAxis } from "../turn-axis.js";
import { isAgentRole } from "../turn-role.js";

export type VaultRemember = "queued" | "duplicate" | "unavailable" | "not_owner" | "off" | "already";

export { askedToRemember } from "../intake/remember-ask.js"; // [2026-11-14 10:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B7 — one pure copy of the phrase list

const keyOf = (text: string): string => text.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
const done = new WeakMap<object, Set<string>>();

/** writes the note through owner-capture (site ⇒ Vault 05 + journal row); the same text twice in one turn is written once. */
export async function rememberInVault(axis: TurnAxis | undefined, p: { text: string; title?: string }): Promise<VaultRemember> {
  if (!axis || !isAgentRole(axis.role) || !axis.userHash) return "not_owner";
  if (!axis.capture.remember) return "off";
  const seen = done.get(axis) ?? new Set<string>();
  const k = keyOf(p.text);
  if (seen.has(k)) return "already";
  seen.add(k);
  done.set(axis, seen);
  const index = axis.rememberCalls++;
  const r = await captureOwnerRemember(
    { tenantId: axis.tenantId, accountId: axis.accountId, userHash: axis.userHash, traceId: axis.traceId, role: axis.role },
    { msgId: axis.anchorMsgId, index, text: p.text, title: p.title },
  );
  if (r === "queued") axis.captured++;
  if (r === "unavailable") seen.delete(k);
  return r;
}
