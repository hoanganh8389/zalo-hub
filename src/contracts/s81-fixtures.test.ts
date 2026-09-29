import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { computeChecksums, diffChecksums, listFixtureFiles, readChecksumManifest, s81Dir } from "../../contracts/checksum.js";

/**
 * PHASE-0.81 packet X0.2 - the fixtures of 01-CONTRACTS C-1…C-10 carry every field the contract names.
 * Shape only (no business logic): business tests of each packet read the same files. A fixture that drops
 * a required field turns this red on the cell, and the Hub/site PHPUnit tests read the same bytes.
 */

type Json = Record<string, unknown>;

function load(name: string): Json {
  return JSON.parse(fs.readFileSync(path.join(s81Dir(), `${name}.json`), "utf8")) as Json;
}

function at(obj: unknown, dotted: string): unknown {
  return dotted.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Json)[k] : undefined), obj);
}

function hasAll(obj: unknown, keys: string[], where: string): void {
  for (const k of keys) assert.ok(at(obj, k) !== undefined, `${where}: thiếu "${k}"`);
}

const SNAPSHOT_KEYS = [
  "contract", "key_id", "allowed", "reason", "tier", "plan", "model_policy.mode", "max_tokens_cap",
  "budget.state", "budget.remaining_usd", "soft_caps", "knowledge_max_bytes", "key.hash", "key.domain", "updated_at", "expires_at",
];
const PURPOSE_KEYS = ["primary", "fallback", "no_fallback", "reasoning", "max_tokens"];
const USAGE_EVENT_KEYS = [
  "request_id", "key_id", "account_id", "service", "purpose", "provider", "model", "prompt_tokens", "completion_tokens",
  "cached_tokens", "reasoning_tokens", "cost_usd", "latency_ms", "is_error", "error_code", "finish_reason", "stream", "ts",
];
const ERROR_KEYS = ["ok", "code", "message", "hint", "help_code"];

const EXPECTED = [
  "brain-overview.v11", "cell-default-persona", "config-bundle.v11", "config-bundle.v11.hybrid", "guru-invalidate",
  "guru-profile.v12", "knowledge-chunks", "llm-models", "knowledge-chunks.not-bound", "knowledge-list", "platform-config.pull",
  "platform-config.put", "providers-health", "tenant-snapshot.delete", "tenant-snapshot.get", "tenant-snapshot.put",
  "tenant-snapshot.put.stale", "trace-turn.v11", "usage-batch", "usage-batch.partial-reject",
];

describe("s81 fixtures (X0.2)", () => {
  it("đủ 20 file (19 của C-1…C-10 + llm-models C-11 đề xuất), mỗi file có contract/name/notes, checksum khớp", () => {
    const files = listFixtureFiles(s81Dir()).map((f) => f.replace(/\.json$/, ""));
    assert.deepEqual([...files].sort(), [...EXPECTED].sort());
    for (const f of files) {
      const j = load(f);
      assert.equal(j.name, f, `${f}: name`);
      assert.match(String(j.contract), /^(bizcity-provider-plane\/1\.0|bizcity-guru-context\/1\.2|zalo-hub-bridge\/1\.1)$/, `${f}: contract`);
      assert.ok(String(j.notes ?? "").length > 40, `${f}: notes`);
    }
    assert.deepEqual(diffChecksums(computeChecksums(s81Dir()), readChecksumManifest(s81Dir())), [], "s81 lệch CHECKSUMS.json - chạy corepack pnpm contracts:checksum");
  });

  it("C-1 snapshot put/stale/get/delete", () => {
    const put = load("tenant-snapshot.put");
    hasAll(at(put, "request.body"), SNAPSHOT_KEYS, "put.body");
    assert.equal(at(put, "request.headers.X-BizCity-Key-Id"), String(at(put, "request.body.key_id")));
    assert.deepEqual(at(put, "response.body"), { ok: true, applied: true, updated_at: at(put, "request.body.updated_at") });
    for (const code of ["tenant_mismatch", "invalid_snapshot"]) hasAll(at(put, `errors.${code}.body`), ERROR_KEYS, code);
    const stale = load("tenant-snapshot.put.stale");
    hasAll(at(stale, "request.body"), SNAPSHOT_KEYS, "stale.body");
    assert.ok(String(at(stale, "request.body.updated_at")) < String(at(put, "request.body.updated_at")), "stale phải cũ hơn put");
    assert.deepEqual(at(stale, "response.body"), { ok: true, applied: false, reason: "stale" });
    const get = load("tenant-snapshot.get");
    hasAll(at(get, "response.body.snapshot"), SNAPSHOT_KEYS, "get.snapshot");
    hasAll(at(get, "response.body"), ["ok", "key_id", "applied_at"], "get.body");
    hasAll(at(get, "errors.snapshot_missing.body"), ERROR_KEYS, "snapshot_missing");
    assert.deepEqual(at(load("tenant-snapshot.delete"), "response.body"), { ok: true, deleted: true });
  });

  it("C-2 platform config push + pull cùng thân", () => {
    const put = load("platform-config.put");
    const pull = load("platform-config.pull");
    for (const [j, where] of [[at(put, "request.body"), "put"], [at(pull, "response.body"), "pull"]] as const) {
      hasAll(j, ["contract", "version", "updated_at", "purposes", "provider_prefs", "tenant_default_persona"], where);
      for (const p of ["chat", "bot_zalo", "summary", "vision"]) hasAll(at(j, `purposes.${p}`), PURPOSE_KEYS, `${where}.${p}`);
    }
    assert.deepEqual(at(put, "request.body"), at(pull, "response.body"));
    assert.equal(at(put, "response_stale.body.applied"), false);
  });

  it("C-3 usage batch + partial reject", () => {
    for (const name of ["usage-batch", "usage-batch.partial-reject"]) {
      const j = load(name);
      hasAll(at(j, "request.body"), ["contract", "cell_id", "events"], name);
      const events = at(j, "request.body.events") as Json[];
      assert.ok(events.length >= 1 && events.length <= 200);
      for (const e of events) {
        hasAll(e, USAGE_EVENT_KEYS, `${name}.event`);
        assert.match(String(e.request_id), /^zh-\d+-\d+-\d+-\d+$/);
        assert.ok(["bot_zalo", "summary", "vision", "test_turn", "scheduled", "embeddings"].includes(String(e.purpose)));
      }
      hasAll(at(j, "response.body"), ["ok", "accepted", "duplicate", "rejected"], `${name}.response`);
    }
    const rejected = at(load("usage-batch.partial-reject"), "response.body.rejected") as Json[];
    assert.equal(rejected.length, 1);
    hasAll(rejected[0], ["request_id", "reason"], "rejected[0]");
  });

  it("C-4 knowledge list/chunks/not-bound", () => {
    const list = load("knowledge-list");
    hasAll(at(list, "response.body"), ["contract", "guru_ref", "scope.knowledge", "scope.notebook_ids", "notebooks", "etag"], "list");
    hasAll((at(list, "response.body.notebooks") as Json[])[0], ["notebook_id", "title", "version", "chunk_count", "bytes", "updated_at"], "notebook");
    assert.equal(at(list, "response_not_modified.status"), 304);
    const chunks = load("knowledge-chunks");
    hasAll(at(chunks, "response.body"), ["contract", "notebook_id", "version", "chunks", "deleted_chunk_ids", "full", "next_cursor"], "chunks");
    for (const c of at(chunks, "response.body.chunks") as Json[]) {
      hasAll(c, ["chunk_id", "source_id", "source_title", "text", "hash", "updated_at"], "chunk");
      assert.ok(String(c.text).length <= 4000);
    }
    const nb = load("knowledge-chunks.not-bound");
    assert.equal(at(nb, "response.status"), 404);
    hasAll(at(nb, "response.body"), ERROR_KEYS, "not-bound");
    assert.equal(at(nb, "response.body.code"), "notebook_not_bound");
  });

  it("C-5 bundle 1.1 + hybrid", () => {
    const b = load("config-bundle.v11");
    assert.equal(at(b, "request.body.contract"), "zalo-hub-bridge/1.1");
    hasAll((at(b, "request.body.agents") as Json[])[0], ["ref", "knowledge.notebook_ids", "knowledge.versions"], "agent");
    const acc = (at(b, "request.body.accounts") as Json[])[0]!;
    hasAll(acc, ["account_id", "mode", "mode_source", "office_hours.enabled"], "account");
    assert.notEqual(acc.mode, "hybrid");
    hasAll(at(b, "request.body.tuning"), ["max_tool_steps", "turn_timeout_seconds", "daily_message_cap", "reasoning_effort"], "tuning");
    const h = load("config-bundle.v11.hybrid");
    assert.equal((at(h, "request.body.accounts") as Json[])[0]!.mode, "hybrid");
    assert.ok((at(h, "response.body.warnings") as string[]).includes("hybrid_mapped_manual"));
  });

  it("C-6 providers health không có khoá thật", () => {
    const j = load("providers-health");
    hasAll(at(j, "response.body"), ["ok", "cell_id", "version", "providers", "platform_config_version", "tenants_with_snapshot", "outbox_backlog"], "health");
    for (const p of at(j, "response.body.providers") as Json[]) {
      hasAll(p, ["id", "capabilities", "configured", "reachable", "latency_ms", "last_error", "masked_key"], `provider ${String(p.id)}`);
      assert.ok(!/^sk-or-v1-[a-f0-9]{20,}$/.test(String(p.masked_key)), "masked_key phải là mask");
    }
  });

  it("C-7 overview + trace", () => {
    const o = load("brain-overview.v11");
    hasAll(at(o, "response.body"), ["config_version", "agent_ref", "agent_id", "persona_chars", "snapshot.allowed", "snapshot.updated_at", "snapshot.expires_at", "platform_config_version"], "overview");
    hasAll((at(o, "response.body.accounts") as Json[])[0], ["agent_ref", "agent_id", "persona_chars", "persona_source"], "overview.account");
    const t = load("trace-turn.v11");
    hasAll(at(t, "response.body"), [
      "turn_id", "reply_kind", "guru.source", "guru.ref", "guru.etag", "guru.instruction_chars",
      "context.blocks", "context.contact", "context.fetched", "context.wait_ms",
      "knowledge.hits", "knowledge.notebooks", "knowledge.retrieve_ms",
      "llm.provider", "llm.model", "llm.purpose", "llm.cost_usd", "llm.http",
      "spans.t_recv", "spans.t_batch_close", "spans.t_ctx_ready", "spans.t_first_token", "spans.t_first_send", "spans.t_done",
    ], "trace");
    const spans = Object.values(at(t, "response.body.spans") as Record<string, number>);
    assert.deepEqual(spans, [...spans].sort((a, b) => a - b), "spans tăng dần");
  });

  it("C-8 profile 1.2, C-9 persona, C-10 invalidate", () => {
    const p = load("guru-profile.v12");
    hasAll(at(p, "response.body"), ["contract", "guru.ref", "guru.etag", "instruction.text", "compose.engine_rules_text", "compose.engine_rules_version", "scope.notebook_ids"], "profile");
    hasAll(at(load("cell-default-persona"), "value"), ["instruction", "greeting", "faq", "version"], "persona");
    const inv = load("guru-invalidate");
    hasAll(at(inv, "site_request.body"), ["contract", "refs", "notebooks", "reason"], "site_request");
    hasAll(at(inv, "request.body"), ["key_id", "refs", "notebooks", "reason"], "cell request");
    assert.equal(at(inv, "request.headers.X-BizCity-Key-Id"), String(at(inv, "request.body.key_id")));
    assert.equal(at(inv, "site_response.status"), 202);
  });
});
