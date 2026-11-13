// @axis twin-agent-axis@1 seam SEAM-1..7
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { computeChecksums, diffChecksums, listFixtureFiles, readChecksumManifest, taaDir, TAA_MANIFEST_CONTRACT } from "../../contracts/checksum.js";
import { ownerAgentBundleSchema, ownerAgentFromBundle } from "../config/owner-agent-block.js";
import { parsePackList, parsePackPage } from "../brain-core/packs/hub-pack-client.js";
import { cleanPackItems } from "../brain-core/packs/pack-items.js";
import { isBaseAudiencePackKind, OWNER_PACK_KINDS, PACK_KIND_MODE, type PackKind } from "../brain-core/packs/store.js";

/**
 * PHASE-0.87 BC-0 - the Twin Agent Axis fixtures (shared with the Hub/site PHPUnit tests of lane CL): manifest matches,
 * every file parses, and the shapes the cell CONSUMES/PRODUCES keep the fields the code relies on. Pure (no DB/env).
 */

type Json = Record<string, unknown>;
const load = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;
const at = (obj: unknown, dotted: string): unknown =>
  dotted.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Json)[k] : undefined), obj);
const hasAll = (obj: unknown, keys: string[], where: string) => {
  for (const k of keys) assert.ok(at(obj, k) !== undefined, `${where}: thiếu "${k}"`);
};

const EXPECTED = [
  "bundle.owner_agent", "deep-analysis-job", "owner-capture.card", "owner-capture.file", "owner-capture.remember", "packs.business.pages", "packs.invalidate", "packs.list",
  "packs.notebook_meta.page", "packs.owner_knowledge.page", "turn-complete", "turn.gpt", "turn.twinchat", "turn.zalo",
  // PHASE-0.87 wave 2 W2-11 (staff principals, doc 50)
  "bundle.owner_agent.staff", "owner-capture.staff", "packs.principal", "turn-complete.staff", "turn.zalo.staff",
  // PHASE-0.87 quyết định 2026-10-01: D-TAA-7 (BC-15 / CL-15), D-TAA-6 (BC-11 / CL-14)
  "packs.customers.person", "uid-verify.send", "turn.twinchat.staff", "turn.twinchat.effort",
  // PHASE-0.90 S90-Z3 (R-CONTACT-ID): owner-agent-block@1.4.0 person_id + bindings
  "bundle.owner_agent.person", "turn.twinchat.contact",
  // [2026-10-12 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B10: cell-chat@1 (Cell Chat mirrors the owner Zalo 1-1 turn)
  "turn.twinchat.cellchat",
  // PHASE-0.89 S89-S1: twin-stream@1 (live twin_event + keepalive)
  "turn.twinchat.stream",
  // PHASE-0.89 S89-Q2 (doc 44): final_done.suggestions ("tra sâu" buttons)
  "turn.suggestions",
  // [2026-10-07 01:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-23 — owner-uid-claim@1 (mã BIZ ###### ⇒ UID chủ/nhân sự)
  "owner-uid-claim",
  // [2026-10-14 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B1: cell-output-ready@1 (tệp cell làm ngoài lượt chat → site media library → R2)
  "cell-output-ready",
];

describe("taa fixtures (BC-0)", () => {
  it("đủ file theo danh sách, mỗi file có contract/name/notes, checksum khớp CHECKSUMS.json", () => {
    const files = listFixtureFiles(taaDir()).map((f) => f.replace(/\.json$/, ""));
    assert.deepEqual([...files].sort(), [...EXPECTED].sort());
    for (const f of files) {
      const j = load(f);
      assert.equal(j.name, f, `${f}: name`);
      assert.match(String(j.contract), /^(twin-agent-turn@1\.[2345]\.0|twin-stream@1\.0\.0|twin-agent-turn-complete@1\.[012]\.0|projection-pack@1\.[12]\.0|owner-agent-block@1\.[234]\.0|owner-capture@1.[012].0|deep-analysis-job@1\.1\.0|uid-verify@1\.0\.0|owner-uid-claim@1\.[01]\.0|cell-output-ready@1\.0\.0)$/, `${f}: contract`); // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-B5 — owner-uid-claim 1.1.0 (greeting)
      assert.ok(String(j.notes ?? "").length > 40, `${f}: notes`);
    }
    const manifest = readChecksumManifest(taaDir());
    assert.equal(manifest?.contract, TAA_MANIFEST_CONTRACT);
    assert.deepEqual(diffChecksums(computeChecksums(taaDir()), manifest), [], "taa lệch CHECKSUMS.json - chạy corepack pnpm contracts:checksum");
  });

  it("bundle.owner_agent: cell nhận đúng khối (principal + modes + capture), số không chủ ⇒ không principal", () => {
    const b = load("bundle.owner_agent");
    const withOwner = ownerAgentFromBundle(ownerAgentBundleSchema.parse(at(b, "account.owner_agent")));
    assert.equal(withOwner.block.enabled, true);
    assert.deepEqual(withOwner.block.principal?.modes, ["notebook", "astro_self"]);
    assert.equal(withOwner.block.capture.files, true);
    assert.equal(at(b, "account.policy.owner_uid"), "1234567890123456789");
    const none = ownerAgentFromBundle(ownerAgentBundleSchema.parse(at(b, "account_without_owner.owner_agent")));
    assert.equal(none.block.enabled, false);
    assert.equal(none.block.principal, null);
  });

  it("turn.zalo: 6 ca của resolveTurnRole, chủ 1-1 là ca DUY NHẤT ra owner", () => {
    const t = load("turn.zalo") as { cases: { name: string; expect: { turn: boolean; role?: string } }[] };
    assert.equal(t.cases.length, 6);
    assert.deepEqual(t.cases.filter((c) => c.expect.role === "owner").map((c) => c.name), ["owner 1-1"]);
    assert.equal(t.cases.filter((c) => c.expect.turn === false).length, 1);
  });

  it("packs.list + 2 trang: parser của cell đọc được, 304 không có thân, kind đợt sau enabled:false", () => {
    const list = parsePackList(at(load("packs.list"), "response.body"));
    assert.ok(list);
    assert.deepEqual(list.packs.filter((p) => p.enabled).map((p) => p.kind), ["owner_knowledge", "notebook_meta"]);
    assert.equal(list.packs.find((p) => p.kind === "sales")?.enabled, false);
    assert.equal(at(load("packs.list"), "response_not_modified.status"), 304);
    for (const name of ["packs.owner_knowledge.page", "packs.notebook_meta.page"]) {
      const page = parsePackPage(at(load(name), "response.body"));
      assert.ok(page, name);
      assert.equal(page.full, true);
      assert.equal(page.next_cursor, null);
      assert.ok(page.items.length > 0);
    }
    hasAll(at(load("packs.owner_knowledge.page"), "response.body.items.0"), ["chunk_id", "notebook_id", "source_title", "text", "hash", "updated_at"], "owner_knowledge item");
    hasAll(at(load("packs.invalidate"), "cell_request.body"), ["account_id", "kinds", "reason"], "invalidate cell body");
  });

  it("owner-capture file/remember + turn-complete: đủ trường, khoá idempotency đúng mẫu", () => {
    const capKeys = ["contract", "idempotency_key", "account_id", "user_hash", "trace_id", "sent_at", "kind", "items"];
    const file = at(load("owner-capture.file"), "request.body") as Json;
    const rem = at(load("owner-capture.remember"), "request.body") as Json;
    hasAll(file, [...capKeys, "items.0.url", "items.0.file_name", "items.0.msg_id"], "file");
    hasAll(rem, [...capKeys, "items.0.text", "items.0.title_hint"], "remember");
    assert.match(String(file.idempotency_key), /^oc:\d+:[^:]+:[^:]+:\d+$/);
    assert.equal(at(load("owner-capture.file"), "request.path"), "/wp-json/bizcity/v1/zalo-hub/owner-capture");
    const tc = at(load("turn-complete"), "request.body") as Json;
    hasAll(tc, ["event", "contract", "idempotency_key", "trace_id", "surface", "account_id", "role", "modes", "blocks", "answer_md", "finish_reason", "model", "tokens.prompt", "tokens.completion", "tools", "packs_read", "captured", "spans", "events.0.event_uuid"], "turn-complete");
    assert.equal(tc.idempotency_key, `taa:7:zalo_personal:${String(tc.trace_id)}`);
    assert.equal(at(load("turn-complete"), "request.path"), "/wp-json/bizcity/v1/zalo-hub/turn-complete");
  });
});

describe("taa fixtures · wave 2 business packs (BC-0/BC-4)", () => {
  it("packs.business.pages: mỗi kind nghiệp vụ một trang, parser đọc được, cleaner của cell giữ nguyên từng dòng", () => {
    const pages = at(load("packs.business.pages"), "pages") as Record<string, unknown>;
    // PHASE-0.88 L2-6: `catalog` (audience base) is not a wave-2 business pack - it has its own page shape
    // [2026-10-06 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-5 — `automation` cũng không phải gói nghiệp vụ wave 2: fixture riêng
    // contracts/fixtures/automation/scenario.pack.json, kiểm ở brain-core/packs/pack-items.test.ts
    const business = OWNER_PACK_KINDS.filter((k) => PACK_KIND_MODE[k] !== "notebook" && !isBaseAudiencePackKind(k) && k !== "automation");
    assert.deepEqual(Object.keys(pages).sort(), [...business].sort());
    for (const kind of business) {
      const page = parsePackPage(pages[kind]);
      assert.ok(page, kind);
      assert.equal(page.kind, kind);
      assert.ok(page.items.length > 0, kind);
      assert.deepEqual(cleanPackItems(kind as PackKind, page.items), page.items, `${kind}: hình dạng fixture phải đúng hình dạng cell lưu`);
    }
  });
});

describe("taa fixtures · wave 2 staff principals (W2-11)", () => {
  it("bundle staff: <= 20 entries, each with uid/user_hash/modes/capture; cell parses it without ignoring anything", () => {
    const oa = at(load("bundle.owner_agent.staff"), "account.owner_agent") as Json;
    const staff = oa.staff as Json[];
    assert.ok(staff.length > 0 && staff.length <= 20);
    for (const s of staff) hasAll(s, ["uid", "user_hash", "modes", "capture.files", "capture.remember"], "staff entry");
    const r = ownerAgentFromBundle(ownerAgentBundleSchema.parse(oa));
    assert.equal(r.block.staff?.length, staff.length);
    assert.deepEqual([...r.ignoredModes, ...r.ignoredStaff], []);
  });

  it("packs.principal: list parser reads it (hash = the principal), every request path carries principal=, 403 code not_own_notebook", () => {
    const f = load("packs.principal");
    const list = parsePackList(at(f, "response_list.body"));
    assert.ok(list);
    assert.match(String(at(f, "request_list.path")), /[?&]principal=[a-f0-9]{64}(&|$)/);
    assert.match(String(at(f, "request_page.path")), /[?&]principal=[a-f0-9]{64}(&|$)/);
    assert.equal(list.owner_user_id_hash, /principal=([a-f0-9]{64})/.exec(String(at(f, "request_list.path")))?.[1]);
    assert.equal(at(f, "response_unknown_principal.body.code"), "not_own_notebook");
  });

  it("owner-capture.staff + turn-complete.staff: role staff + user_hash, idempotency keys keep their wave-1 shape", () => {
    const cap = at(load("owner-capture.staff"), "request.body") as Json;
    hasAll(cap, ["contract", "idempotency_key", "account_id", "user_hash", "role", "trace_id", "sent_at", "kind", "items.0.url"], "owner-capture.staff");
    assert.equal(cap.role, "staff");
    assert.match(String(cap.idempotency_key), /^oc:\d+:[^:]+:[^:]+:\d+$/);
    const tc = at(load("turn-complete.staff"), "request.body") as Json;
    assert.equal(tc.role, "staff");
    assert.match(String(tc.user_hash), /^[a-f0-9]{64}$/);
    assert.equal(tc.idempotency_key, `taa:7:zalo_personal:${String(tc.trace_id)}`);
  });
});
