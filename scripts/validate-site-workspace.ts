/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-17 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I5 — kiểm gói `user-workspace@1` do SITE dựng bằng chính schema của cell (không chép lại luật).
//   php core/channel-gateway/tests/harness/s116-user-workspace-builder-harness.php out.json
//   npx tsx scripts/validate-site-workspace.ts out.json
import fs from "node:fs";
import { findPersonalKey, userWorkspaceSchema } from "../src/brain-core/identity/user-workspace.js";

const file = process.argv[2];
if (!file) {
  console.error("usage: validate-site-workspace.ts <packet.json>");
  process.exit(2);
}
const raw = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
const leak = findPersonalKey(raw);
if (leak) {
  console.error(`FAIL personal key in packet: ${leak}`);
  process.exit(1);
}
const r = userWorkspaceSchema.safeParse(raw);
if (!r.success) {
  console.error("FAIL schema:", JSON.stringify(r.error.issues, null, 2));
  process.exit(1);
}
console.log(`OK user-workspace@1 accepted by the cell schema (${r.data.assistants.length} assistants, rev ${r.data.rev}, ${r.data.modes.length} modes)`);
