/**
 * Bizcity Central Brain - tên tool có thật cho bước ③ của việc dịch skill (PHASE-0.101 S102-B9, doc 102 §6.9).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md / LICENSE.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B9 — new file. Một nguồn cho route /wp/skills/* và lượt chat (skill-turn.ts).

import { getAgentForAccount } from "../config/agent-store.js";
import type { AccountConfig } from "../config/account-store.js";
import { listAvailableTools } from "../agent/tools/tool-registry.js";
import { peekSiteTools } from "../brain-core/mcp/site-tools.js";

/** builtin của cell (catalog đầy đủ) + tool site trong cache tools/list của chủ số. Không gọi mạng. */
export async function skillToolCatalog(keyId: number, acc: AccountConfig): Promise<string[]> {
  const agent = await getAgentForAccount(acc.agentId);
  const builtin = listAvailableTools({ agent, account: acc }, { catalog: true }).map((d) => d.key);
  const listed = peekSiteTools(keyId, acc.id, acc.ownerAgent?.principal?.userHash ?? "");
  const site = listed?.ok ? listed.tools.map((d) => d.name) : [];
  return [...new Set([...builtin, ...site])];
}
