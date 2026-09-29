import fs from "node:fs";
import path from "node:path";
import { fixturesDir } from "../checksum.js";

/**
 * Đọc fixture `contracts/fixtures/<name>.json`. Mock và test hợp đồng cùng
 * dùng - fixture là DỮ LIỆU (P-1), không phải code, nên không import JSON
 * tĩnh (import attributes khác nhau giữa tsx/tsc/vitest), đọc file cho chắc.
 */

export const CONTRACT = "zalo-hub-bridge/1.0";

export const FIXTURE_NAMES = [
  "capability",
  "accounts.create",
  "inbound_forward",
  "bot_reply",
  "thread_state",
  "usage",
  "supersede_notify",
  "memory_upsert",
  "tenant_deleted",
  "config_bundle",
  "openai.chat.stream",
  "on_behalf.denied",
  "brain.threads",
  "brain.traces",
  "outbound",
  "qr_status",
] as const;

export type FixtureName = (typeof FIXTURE_NAMES)[number];

export type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
export type JsonObject = { [k: string]: Json };

export type Fixture = {
  contract: string;
  name: string;
  notes?: string;
  request?: JsonObject;
  response?: JsonObject;
  event?: JsonObject;
  [extra: string]: Json | undefined;
};

const cache = new Map<string, Fixture>();

export function loadFixture(name: FixtureName): Fixture {
  const hit = cache.get(name);
  if (hit) return hit;
  const file = path.join(fixturesDir(), `${name}.json`);
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Fixture;
  cache.set(name, parsed);
  return parsed;
}

/** Bản sao sâu để mock/test sửa thoải mái mà không làm bẩn cache */
export function cloneFixture<T extends Json | undefined>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}
