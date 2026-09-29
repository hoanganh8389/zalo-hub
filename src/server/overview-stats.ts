import { getEffectiveLlmSettings } from "../config/runtime-llm-settings.js";
import { getDb } from "../db/index.js";

/** Số liệu thật cho trang Overview - không có gì là mock */

export type AccountStats = {
  threads: number;
  contacts: number;
  memories: number;
  messagesTotal: number;
  messagesToday: number;
};

async function dem(table: string, accountId: string): Promise<number> {
  const row = await getDb().get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE account_id = ?`, [accountId]);
  return Number(row?.n ?? 0);
}

/** `startOfTodayUtc`: mốc UTC ISO của đầu ngày hôm nay theo BOT_TIMEZONE - tính sẵn ở caller (route) rồi truyền xuống. */
export async function getAccountStats(accountId: string, startOfTodayUtc: string): Promise<AccountStats> {
  const today = await getDb().get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM messages WHERE account_id = ? AND created_at >= ?",
    [accountId, startOfTodayUtc],
  );
  return {
    threads: await dem("threads", accountId),
    contacts: await dem("contacts", accountId),
    memories: await dem("memories", accountId),
    messagesTotal: await dem("messages", accountId),
    messagesToday: Number(today?.n ?? 0),
  };
}

export type SystemInfo = {
  uptimeSeconds: number;
  nodeVersion: string;
  llm: {
    provider: string;
    model: string;
    hasOverride: boolean;
    /** Đủ để GỌI ĐƯỢC model chưa (có key + model, và có base URL nếu cần). */
    daCauHinh: boolean;
  };
};

export function getSystemInfo(): SystemInfo {
  const llm = getEffectiveLlmSettings();
  return {
    uptimeSeconds: Math.floor(process.uptime()),
    nodeVersion: process.version,
    llm: {
      provider: llm.provider,
      model: llm.model,
      hasOverride: llm.hasOverride,
      daCauHinh: Boolean(
        llm.apiKey && llm.model && (llm.provider !== "openai-compatible" || llm.baseUrl),
      ),
    },
  };
}
