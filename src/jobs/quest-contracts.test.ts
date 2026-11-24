import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { s125Dir } from "../../contracts/checksum.js";
import { STEP_STATUSES, jobContractSchema } from "./job-contracts.js";
import {
  evidenceKindOf,
  identityProblems,
  identitySchema,
  jobContractV11Schema,
  jobMatchesPlan,
  planProblems,
  planSchema,
  progressState,
  questViewProblems,
  questViewSchema,
  reviewProblems,
  reviewSchema,
  stepOutputProblems,
  stepOutputSchema,
  type JobContractV11,
  type Plan,
  type RegistryLookup,
} from "./quest-contracts.js";

// [2026-10-19 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q0 — fixture s125/: hai small win (sw1 research → Word → gửi; sw2 bài → ảnh → FB → link) + ca sai của từng hợp đồng
type Invalid = { why: string; base: number; patch: Record<string, unknown>; code: string; registry?: boolean; job?: number };
type Fixture<T> = { contract: string; valid: T[]; invalid: Invalid[] };
const load = <T,>(f: string): Fixture<T> => JSON.parse(fs.readFileSync(path.join(s125Dir(), f), "utf8")) as Fixture<T>;

function applyPatch<T>(base: T, patch: Record<string, unknown>): T {
  const out = structuredClone(base) as Record<string, unknown>;
  for (const [p, v] of Object.entries(patch)) {
    const keys = p.split(".");
    let cur = out as Record<string, unknown>;
    for (const k of keys.slice(0, -1)) cur = cur[k] as Record<string, unknown>;
    const last = keys[keys.length - 1]!;
    if (v && typeof v === "object" && (v as { $delete?: boolean }).$delete) delete cur[last];
    else cur[last] = v;
  }
  return out as T;
}

const EXEC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../contracts/executors");
const REG = new Map(
  fs
    .readdirSync(EXEC_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(EXEC_DIR, f), "utf8")) as { id: string; group: string; risk: "R0" | "R1" | "R2" | "R3" })
    .map((e) => [e.id, { group: e.group, risk: e.risk }]),
);
const lookup: RegistryLookup = (id) => REG.get(id);

/** chạy một ca sai: `schema` ⇒ lược đồ phải từ chối; còn lại ⇒ lược đồ nhận NHƯNG hàm kiểm trả đúng mã */
function expectInvalid<T>(c: Invalid, base: T, parse: (x: unknown) => { success: boolean; data?: T }, problems: (x: T) => string[]): void {
  const r = parse(applyPatch(base, c.patch));
  if (c.code === "schema") return assert.equal(r.success, false, c.why);
  assert.equal(r.success, true, `${c.why}: lược đồ phải nhận để hàm kiểm bắt`);
  assert.ok(problems(r.data!).includes(c.code), `${c.why}: muốn ${c.code}, được ${problems(r.data!).join(",")}`);
}

const plans = load<Plan>("plan.v1.json");
const jobs = load<JobContractV11>("job-contract.v1.1.json");

describe("PHASE-0.125 Q0 — plan@1 (mã kiểm trước khi chạy, D125-2)", () => {
  it("Q0-P1 hai kế hoạch small win hợp lệ, executor có thật trong registry, đúng nhóm, đúng rủi ro", () => {
    for (const p of plans.valid) assert.deepEqual(planProblems(planSchema.parse(p), lookup), [], p.plan_id);
  });
  it("Q0-P2 mọi ca sai bị bắt đúng mã (duyệt R2, phụ thuộc, soát chỉ bước có sản phẩm, journal, không song song, không agent registry)", () => {
    for (const c of plans.invalid) expectInvalid(c, plans.valid[c.base]!, (x) => planSchema.safeParse(x), (p) => planProblems(p, c.registry ? lookup : undefined));
  });
});

describe("PHASE-0.125 Q0 — job-contract@1.1.0", () => {
  it("Q0-J1 job khớp đúng kế hoạch đã kiểm (băm, bước, duyệt, nghiệm thu + soát trước khi ghép)", () => {
    jobs.valid.forEach((j, i) => assert.deepEqual(jobMatchesPlan(jobContractV11Schema.parse(j), planSchema.parse(plans.valid[i])), [], j.job_id));
  });
  it("Q0-J2 ca sai bị bắt", () => {
    for (const c of jobs.invalid) expectInvalid(c, jobs.valid[c.base]!, (x) => jobContractV11Schema.safeParse(x), (j) => jobMatchesPlan(j, planSchema.parse(plans.valid[c.base])));
  });
  it("Q0-J3 chỉ thêm: 1.1.0 không lọt vào lược đồ 1.0.0 và ngược lại (hai bản cùng sống)", () => {
    assert.equal(jobContractSchema.safeParse(jobs.valid[0]).success, false);
    assert.equal(jobContractV11Schema.safeParse({ ...jobs.valid[0], contract: "job-contract@1.0.0" }).success, false);
  });
});

describe("PHASE-0.125 Q0 — step-output@1 (checkpoint + hợp đồng đầu ra của trợ lý con)", () => {
  const f = load<unknown>("step-output.v1.json");
  it("Q0-O1 đầu ra hợp lệ; bằng chứng quy ra đúng loại nghiệm thu", () => {
    for (const o of f.valid) assert.deepEqual(stepOutputProblems(stepOutputSchema.parse(o)), []);
    assert.equal(evidenceKindOf("journal:9123"), "journal_row");
    assert.equal(evidenceKindOf("fv:anh-thuc-don:v2"), "file_version");
    assert.equal(evidenceKindOf("fb_post:1_2"), "post_link");
    assert.equal(evidenceKindOf("apv:apv_01"), "approval");
    assert.equal(evidenceKindOf("note:x"), null);
  });
  it("Q0-O2 ca sai bị bắt", () => {
    for (const c of f.invalid) expectInvalid(c, f.valid[c.base]!, (x) => stepOutputSchema.safeParse(x), (o) => stepOutputProblems(o as never));
  });
});

describe("PHASE-0.125 Q0 — review@1", () => {
  const f = load<unknown>("review.v1.json");
  const jobOf = (id: string) => jobs.valid.find((j) => j.job_id === id)!;
  it("Q0-R1 soát hợp lệ (sw2: ảnh v1 sửa → v2 đạt ở vòng 2)", () => {
    for (const r of f.valid) {
      const v = reviewSchema.parse(r);
      assert.deepEqual(reviewProblems(v, jobOf(v.job_id)), [], v.review_id);
    }
  });
  it("Q0-R2 ca sai bị bắt", () => {
    for (const c of f.invalid) expectInvalid(c, f.valid[c.base]!, (x) => reviewSchema.safeParse(x), (r) => reviewProblems(r as never, c.job !== undefined ? jobs.valid[c.job] : undefined));
  });
});

describe("PHASE-0.125 Q0 — tiến độ thật + quest-view@1", () => {
  const f = load<unknown>("quest-view.v1.json");
  it("Q0-V1 mọi trạng thái bước quy về đúng 6 trạng thái; 'xong' chỉ khi đủ bằng chứng và soát đạt", () => {
    for (const st of STEP_STATUSES) assert.ok(["pending", "running", "reviewing", "done", "blocked", "failed"].includes(progressState({ status: st, review: false, review_verdict: null, unmet: 0 }).state));
    assert.deepEqual(progressState({ status: "completed_verified", review: true, review_verdict: null, unmet: 0 }), { state: "reviewing", reason: "review" });
    assert.deepEqual(progressState({ status: "completed_verified", review: false, review_verdict: null, unmet: 1 }), { state: "reviewing", reason: "evidence" });
    // [2026-10-24 05:23 PM Johnny Chu - Chu Hoàng Anh] D128-16 (R-ONE-ASK): a review that "needs the owner" no longer blocks — the version is kept, done openly without the review proof
    assert.deepEqual(progressState({ status: "completed_verified", review: true, review_verdict: "ask_owner", unmet: 0 }), { state: "done", reason: "unverified" });
    assert.deepEqual(progressState({ status: "waiting_approval", review: false, review_verdict: null, unmet: 0 }), { state: "blocked", reason: "approval" });
    assert.deepEqual(progressState({ status: "unknown", review: false, review_verdict: null, unmet: 0 }), { state: "running", reason: "reconcile" });
    assert.deepEqual(progressState({ status: "completed_verified", review: true, review_verdict: "pass", unmet: 0 }), { state: "done", reason: "" });
  });
  it("Q0-V2 bốn ảnh chụp hợp lệ (sw1 giữa chừng / xong; sw2 chờ duyệt FB / xong có link)", () => {
    for (const v of f.valid) assert.deepEqual(questViewProblems(questViewSchema.parse(v)), []);
  });
  it("Q0-V3 ca sai bị bắt", () => {
    for (const c of f.invalid) expectInvalid(c, f.valid[c.base]!, (x) => questViewSchema.safeParse(x), (v) => questViewProblems(v as never));
  });
});

// [2026-10-20 10:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 B4 — quest-view@1.1.0 chỉ thêm khối skill (tên + bản ghim + version_ref)
describe("PHASE-0.125 B4 — quest-view@1.1 (việc làm theo skill)", () => {
  const f = load<unknown>("quest-view.v1.1.json");
  it("B4-V1 ảnh chụp sw1 làm theo skill v3 hợp lệ", () => {
    for (const v of f.valid) assert.deepEqual(questViewProblems(questViewSchema.parse(v)), []);
  });
  it("B4-V2 ca sai bị bắt (nhãn lệch skill, version_ref lệch, tên lạ)", () => {
    for (const c of f.invalid) expectInvalid(c, f.valid[c.base]!, (x) => questViewSchema.safeParse(x), (v) => questViewProblems(v as never));
  });
});

// [2026-10-21 11:04 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 — quest-view@1.2.0 chỉ thêm khối gate (câu hỏi chủ đang mở)
describe("PHASE-0.125 Q1.7 — quest-view@1.2 (việc chờ chủ trả lời)", () => {
  const f = load<unknown>("quest-view.v1.2.json");
  it("Q17-V1 ảnh chụp có câu hỏi đang mở hợp lệ", () => {
    for (const v of f.valid) assert.deepEqual(questViewProblems(questViewSchema.parse(v)), []);
  });
  it("Q17-V2 ca sai bị bắt (nhãn lệch gate, bước lạ, default không phải lựa chọn, quá 4 lựa chọn)", () => {
    for (const c of f.invalid) expectInvalid(c, f.valid[c.base]!, (x) => questViewSchema.safeParse(x), (v) => questViewProblems(v as never));
  });
});

describe("PHASE-0.125 Q0 — identity@1", () => {
  const f = load<unknown>("identity.v1.json");
  it("Q0-I1 chủ (Zalo + Messenger + web) và nhân sự hợp lệ; identity_ref của chủ = identity_ref của job", () => {
    for (const i of f.valid) assert.deepEqual(identityProblems(identitySchema.parse(i)), []);
    assert.equal(identitySchema.parse(f.valid[0]).identity_ref, jobs.valid[0]!.identity_ref);
  });
  it("Q0-I2 ca sai bị bắt", () => {
    for (const c of f.invalid) expectInvalid(c, f.valid[c.base]!, (x) => identitySchema.safeParse(x), (i) => identityProblems(i as never));
  });
});
