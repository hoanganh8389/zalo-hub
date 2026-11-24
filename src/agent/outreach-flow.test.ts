import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseScheduleCommand, strongSchedule } from "./outreach-when.js";
import { defaultStores, parseApproval, parseCancelReminder, parseDraftCode, parseEdit, parseSendCommand, parseSendFile, pickRecipient, runHandoff, runOutreachFlow, type FlowDeps } from "./outreach-flow.js";

// [2026-10-18 01:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — doc 80: the real owner messages of 23:17–00:09 + the 5 cases of round 5, against fake tools (the cell calls the tools, not the model)
const strip = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").toLowerCase();
const NOW = new Date("2026-10-17T17:20:00Z"); // 00:20 ngày 18/10 giờ VN
const TZ = "Asia/Ho_Chi_Minh";

type Entry = { ref: string; name: string; kind: "người" | "nhóm"; reachable: boolean; last_message?: string; members?: number };
const DIR: Entry[] = [
  { ref: "p1", name: "Tranghana Nutritionist", kind: "người", reachable: true, last_message: "10:28 hôm nay" },
  { ref: "g1", name: "Tranghana Nutritionist, Chị Btnet", kind: "nhóm", reachable: false },
  { ref: "p2", name: "Thu Trang", kind: "người", reachable: true, last_message: "hôm qua" },
  { ref: "p3", name: "Lan", kind: "người", reachable: true, last_message: "hôm qua" },
  { ref: "k1", name: "Kinh doanh", kind: "nhóm", reachable: true, members: 12 },
  { ref: "l1", name: "Lớp học Dinh dưỡng A", kind: "nhóm", reachable: true, members: 30 },
  { ref: "l2", name: "Lớp học Dinh dưỡng B", kind: "nhóm", reachable: true, members: 25 },
  { ref: "l3", name: "Lớp học Mẹ và Bé", kind: "nhóm", reachable: false },
];

type Call = { tool: string; input: Record<string, unknown> };
function setup(o: { llm?: (system: string, user: string) => Promise<string>; docs?: { fileName: string; savedAt: number; generated?: boolean }[]; openDraft?: boolean; noTools?: string[]; ownerNames?: string[]; mismatch?: boolean; noLlm?: boolean; extractOnly?: boolean } = {}) {
  const calls: Call[] = [];
  let open = !!o.openDraft;
  let lastDraft: { names: string[]; sendAt?: unknown } | undefined = open ? { names: ["Tranghana Nutritionist"] } : undefined;
  const jobs: { id: string; name: string }[] = [{ id: "job_old", name: "Báo cáo tuần" }];
  const deps: FlowDeps = {
    now: NOW,
    tz: TZ,
    ownerKey: "owner-1",
    ownerNames: o.ownerNames ?? ["Chu", "Hana"],
    has: (t) => !(o.noTools ?? []).includes(t),
    call: async (tool, input) => {
      const inp = input as Record<string, unknown>;
      calls.push({ tool, input: inp });
      if (tool === "find_recipient") {
        const q = strip(String(inp.query)).split(/\s+/).filter(Boolean);
        const kind = inp.kind === "group" ? "nhóm" : undefined;
        const found = DIR.filter((e) => (!kind || e.kind === kind) && q.every((w) => strip(e.name).includes(w)));
        return { ok: true, candidates: found.map((e) => ({ ref: e.ref, name: e.name, kind: e.kind, reachable: e.reachable, last_message: e.last_message ?? "chưa có tin", ...(e.members ? { members: e.members } : {}) })) };
      }
      if (tool === "send_to_contact") {
        const refs = inp.refs as string[];
        const ents = refs.map((r) => DIR.find((e) => e.ref === r)!);
        if (o.mismatch && !inp.confirm_recipient_mismatch) return { loi: "Hợp đồng này lập cho «Công ty ABC» nhưng người nhận là «Lan». Hỏi chủ: gửi đúng người này không? Chủ xác nhận thì gọi lại với confirm_recipient_mismatch=true." };
        if (ents.every((e) => !e.reachable)) return { ok: true, not_sent_never_messaged: { names: ents.map((e) => e.name), held_code: "WAIT", tell_owner: `${ents.map((e) => e.name).join(", ")} chưa từng nhắn với số này, em chưa gửi được.` } };
        open = true;
        lastDraft = { names: ents.map((e) => e.name), sendAt: inp.send_at };
        return { ok: true, draft: { code: "H8EL", preview: "(preview của tool)", expires_in_minutes: 30 } };
      }
      if (tool === "approve_outbound") {
        if (!open) return { loi: "Không có nháp gửi thay nào đang chờ (có thể đã hết hạn hoặc đã gửi). Hỏi chủ có muốn soạn lại không." };
        if (inp.decision === "cancel") {
          open = false;
          return { ok: true, cancelled: "H8EL" };
        }
        open = false;
        return { ok: true, code: "H8EL", results: lastDraft!.names.map((n) => ({ name: n, status: lastDraft!.sendAt ? "đã hẹn 00:50 hôm nay" : "đã gửi" })) };
      }
      if (tool === "schedule_task") {
        // giống schedule-task-actions.ts: create ⇒ `Đã tạo lịch "<name>" (id: …)`, list ⇒ `- id: … | "<name>" | …`, cancel ⇒ `Đã hủy lịch …`
        if (inp.action === "create") {
          jobs.push({ id: `job_${jobs.length + 1}`, name: String(inp.name) });
          return `Đã tạo lịch "${String(inp.name)}" (id: job_${jobs.length}) - một lần lúc 00:50.`;
        }
        if (inp.action === "list") return jobs.length === 0 ? "Cuộc trò chuyện này chưa có lịch hẹn nào." : jobs.map((j) => `- id: ${j.id} | "${j.name}" | message | đang bật | một lần`).join("\n");
        if (inp.action === "cancel") {
          const i = jobs.findIndex((j) => j.id === inp.id);
          if (i < 0) return { loi: `Không tìm thấy lịch hẹn id "${String(inp.id)}"` };
          const [j] = jobs.splice(i, 1);
          return `Đã hủy lịch "${j!.name}" (id: ${j!.id}).`;
        }
      }
      throw new Error("unexpected tool " + tool);
    },
    signature: async () => "— Trợ lý của Hana",
    recentDocs: () => o.docs ?? [],
    // [2026-10-25 03:27 PM Johnny Chu - Chu Hoàng Anh] a new command is read only by the fast model now: every setup has one (the code-backed fake below) unless noLlm
    ...(o.noLlm ? {} : { llm: o.llm ?? (o.extractOnly ? extractOnlyLlm : fakeLlm({})) }),
    stores: defaultStores(),
  };
  return { deps, calls };
}

/** LLM giả: extract trả JSON theo bảng, polish trả câu viết lại tự nhiên theo bảng */
/**
 * [2026-10-25 03:28 PM Johnny Chu - Chu Hoàng Anh] a stand-in for the FAST model's JSON in tests: what a good model answers for these command shapes, written with the old parse
 * helpers as fixtures (the flow itself no longer runs them). The flow still validates this JSON exactly as it validates the real model's.
 */
function codeModelExtract(m: string, ownerNames: readonly string[]): object {
  const sched = strongSchedule(m);
  if (sched) {
    const v = parseScheduleCommand(m, { now: NOW, tz: TZ, ownerNames, parseSendCommand });
    if (v?.kind === "ok") return v.intent;
  }
  const f = !sched ? parseSendFile(m) : undefined;
  if (f) return { action: "send_file", recipients: [{ query: f.who, kind: /^nhóm\s/i.test(f.who) ? "group" : null }], body: "", attachment: "last" };
  const c = !sched ? parseSendCommand(m) : undefined;
  if (c) return { action: "send", recipients: [{ query: c.who.replace(/^vào\s+/i, ""), kind: /^(?:vào\s+)?nhóm\s/i.test(c.who) ? "group" : null }], body: c.body, attachment: null };
  return { action: "none" };
}

/** reads the command like the fast model; the wording step finds no model (it throws) ⇒ the deterministic copy */
const extractOnlyLlm = async (system: string, user: string): Promise<string> => {
  if (system.includes("bộ phân tích lệnh")) return fakeLlm({})(system, user);
  throw new Error("no wording model in this test");
};

const fakeLlm = (extract: Record<string, unknown>, polish: Record<string, string> = {}) => async (system: string, user: string): Promise<string> => {
  const m = /Lời chủ: «(.*)»/s.exec(user)?.[1] ?? "";
  if (system.includes("bộ phân tích lệnh")) return JSON.stringify(extract[m] ?? codeModelExtract(m, /Chủ tên: ([^.\n]*)\./.exec(system)?.[1]?.split(", ") ?? []));
  return polish[m] ?? m;
};

describe("PHASE-0.120 flow — parse helpers", () => {
  it("P1 send commands (fast path)", () => {
    assert.deepEqual(parseSendCommand("nhắn cho chị Tranghana Nutritionist là mai 20h tối hop"), { who: "chị Tranghana Nutritionist", body: "Mai 20h tối hop" });
    assert.deepEqual(parseSendCommand("nhắn chị Lan: nộp báo cáo trước 5h"), { who: "chị Lan", body: "Nộp báo cáo trước 5h" });
    assert.deepEqual(parseSendCommand("gửi vào nhóm Kinh doanh: nghỉ lễ 2/9"), { who: "nhóm Kinh doanh", body: "Nghỉ lễ 2/9" });
    for (const t of ["nhắn", "gửi đi", "nhắn cho chị ý nhé", "hôm nay doanh số thế nào"]) assert.equal(parseSendCommand(t), undefined, t);
  });
  it("P2 'gửi tài liệu này cho …' and the reminder cancel", () => {
    assert.deepEqual(parseSendFile("Gửi tài liệu này cho chị Trang"), { who: "chị Trang" });
    assert.deepEqual(parseSendFile("gửi file vừa gửi cho nhóm Kinh doanh"), { who: "nhóm Kinh doanh" });
    assert.equal(parseSendFile("gửi cho anh file báo giá"), undefined);
    assert.equal(parseCancelReminder("huỷ nhắc"), true);
    assert.equal(parseCancelReminder("huỷ"), false);
  });
  it("P3 broad approvals (T120-42): ok, oke, được, đồng ý, gửi, gửi đi em, ok em gửi đi, 👍; cancels; NOT a new sentence", () => {
    for (const t of ["ok", "Ok em", "oke", "được", "được rồi", "đồng ý", "gửi", "gửi nhé", "gửi đi em", "ok, em gửi đi", "duyệt", "đúng rồi", "chuẩn", "vâng gửi đi", "👍"]) assert.equal(parseApproval(t), "send", t);
    for (const t of ["huỷ", "hủy đi", "không gửi", "thôi", "đừng gửi", "ok huỷ"]) assert.equal(parseApproval(t), "cancel", t);
    for (const t of ["gửi cho anh file báo giá", "gửi lại đi, anh chưa thấy gửi", "nhắn anh Nam là mai họp", "hôm nay thế nào", "ok nhưng sửa lại giờ nhé", ""]) assert.equal(parseApproval(t), undefined, t);
    assert.equal(parseDraftCode("gửi H8EL"), "H8EL");
    assert.equal(parseDraftCode("H8EL"), "H8EL");
    assert.equal(parseDraftCode("OKAY"), undefined);
  });
  it("P4 edit commands", () => {
    assert.deepEqual(parseEdit("nguyên văn"), { kind: "raw" });
    assert.deepEqual(parseEdit("giữ nguyên nhé"), { kind: "raw" });
    assert.deepEqual(parseEdit("sửa: mai 21h họp"), { kind: "edit", body: "mai 21h họp" });
    assert.deepEqual(parseEdit("đổi thành mai 21h họp"), { kind: "edit", body: "mai 21h họp" });
    assert.equal(parseEdit("sửa"), undefined);
  });
  it("P5 pickRecipient: the exact PERSON beats the group that contains the name; ambiguity ⇒ undefined", () => {
    const c = DIR.filter((e) => e.name.startsWith("Tranghana")).map((e) => ({ ref: e.ref, name: e.name, kind: e.kind, reachable: e.reachable }));
    assert.equal(pickRecipient("chị Tranghana Nutritionist", c)?.ref, "p1");
    assert.equal(pickRecipient("nhóm Tranghana Nutritionist, Chị Btnet", c)?.ref, "g1");
    assert.equal(pickRecipient("Trang", c), undefined);
  });
});

describe("ca 15:14 lượt 14161 — send the file HERE + summarise", () => {
  it("'gửi file này cho anh, tóm tắt …' never looks up a contact: the flow steps aside for the agent turn", async () => {
    for (const t of ["gửi file này cho anh, tóm tắt cho anh file này nói gì", "gửi tài liệu này cho anh nhé"]) {
      // even a model that names "anh" as the recipient: the code check (isSelfQuery) leaves no recipient ⇒ none
      const { deps, calls } = setup({ llm: fakeLlm({ [t]: { action: "send_file", recipients: [{ query: "anh" }], body: "", attachment: "last" } }) });
      assert.equal(await runOutreachFlow(t, deps), undefined, t);
      assert.deepEqual(calls.map((c) => c.tool), [], t);
    }
  });
});

describe("PHASE-0.120 flow — send (T120-40, 51) and approvals (T120-42…44)", () => {
  it("F1 the live command: a REAL draft is created through find_recipient → send_to_contact, polished, natural reply, no code/ref, signature shown", async () => {
    const { deps, calls } = setup({ llm: fakeLlm({}, { "Mai 20h tối hop": "Mai 20h tối mình họp nhé chị ạ." }) });
    const r = await runOutreachFlow("nhắn cho chị Tranghana Nutritionist là mai 20h tối hop", deps);
    assert.deepEqual(calls.map((c) => c.tool), ["find_recipient", "send_to_contact"]);
    assert.deepEqual(calls[1]!.input, { refs: ["p1"], text: "Mai 20h tối mình họp nhé chị ạ." });
    assert.match(r!.reply, /“Mai 20h tối mình họp nhé chị ạ\.”\n— Trợ lý của Hana/);
    assert.match(r!.reply, /Gửi cho: Tranghana Nutritionist/);
    assert.doesNotMatch(r!.reply, /CHƯA gửi gì|\[ref|\[mã nháp|→/);
  });

  it("F2 the polish invents a time ⇒ the deterministic text is sent and the draft is still real (T120-52)", async () => {
    const { deps, calls } = setup({ llm: fakeLlm({}, { "Mai 20h tối hop": "Mai 19h tối họp nhé chị ạ." }) });
    const r = await runOutreachFlow("nhắn cho chị Tranghana Nutritionist là mai 20h tối hop", deps);
    assert.equal(calls[1]!.input.text, "Mai 20h tối họp.");
    assert.match(r!.reply, /“Mai 20h tối họp\.”/);
  });

  it("F3 no fast model ⇒ the flow steps aside, nothing is looked up (the agent turn has the same tools) — owner 2026-10-25: no regex reading of new commands", async () => {
    const { deps, calls } = setup({ noLlm: true });
    assert.equal(await runOutreachFlow("nhắn chị Lan là mai hop", deps), undefined);
    assert.deepEqual(calls, []);
  });

  it("F4 'ok' approves a waiting draft with the REAL tool and reports who got it (T120-42); with no waiting draft the sentence goes the normal way (T120-43)", async () => {
    const a = setup({ openDraft: true });
    const r = await runOutreachFlow("ok", a.deps);
    assert.deepEqual(a.calls, [{ tool: "approve_outbound", input: { decision: "send" } }]);
    assert.match(r!.reply, /Tranghana Nutritionist.*✅|đã gửi/);
    const b = setup({ openDraft: false });
    assert.equal(await runOutreachFlow("ok", b.deps), undefined);
    assert.equal(await runOutreachFlow("được", b.deps), undefined);
  });

  it("F5 'huỷ' cancels the waiting draft", async () => {
    const a = setup({ openDraft: true });
    const r = await runOutreachFlow("huỷ", a.deps);
    assert.match(r!.reply, /huỷ nháp/);
  });

  it("F6 several drafts waiting ⇒ the cell asks which one (T120-44)", async () => {
    const a = setup({ openDraft: true });
    a.deps.call = async () => ({ loi: "Có 2 nháp đang chờ, cần mã: H8EL (gửi Nam); K2M9 (gửi Lan). Hỏi chủ muốn duyệt nháp nào." });
    const r = await runOutreachFlow("ok", a.deps);
    assert.match(r!.reply, /H8EL \(gửi Nam\); K2M9 \(gửi Lan\)/);
    assert.match(r!.reply, /Anh duyệt nháp nào ạ/);
  });

  it("F7 'nguyên văn' re-drafts the last message with the owner's own words (T120-41); 'sửa: …' re-drafts with the new words", async () => {
    const { deps, calls } = setup({ llm: fakeLlm({}, { "Mai 20h tối hop": "Mai 20h tối mình họp nhé chị ạ." }) });
    await runOutreachFlow("nhắn cho chị Tranghana Nutritionist là mai 20h tối hop", deps);
    calls.length = 0;
    const r = await runOutreachFlow("nguyên văn", deps);
    assert.deepEqual(calls.map((c) => c.tool), ["approve_outbound", "find_recipient", "send_to_contact"]);
    assert.equal(calls[2]!.input.text, "Mai 20h tối họp.");
    assert.match(r!.reply, /“Mai 20h tối họp\.”/);
    calls.length = 0;
    await runOutreachFlow("sửa: mai 21h họp ở phòng 3", deps);
    assert.equal(calls.find((c) => c.tool === "send_to_contact")!.input.text, "Mai 21h họp ở phòng 3.");
  });
});

describe("PHASE-0.120 flow — duplicates (E) and not found / cold", () => {
  it("E1 several 'Trang': the cell LISTS full names (person/group/last message), creates NO draft, then '1 và 3' makes ONE draft with both (T120-51)", async () => {
    const { deps, calls } = setup({ llm: fakeLlm({}) });
    const r1 = await runOutreachFlow("nhắn cho chị Trang là mai họp", deps);
    assert.deepEqual(calls.map((c) => c.tool), ["find_recipient"]);
    assert.match(r1!.reply, /kết quả cho “Trang”/);
    assert.match(r1!.reply, /1\. Tranghana Nutritionist \(người\)/);
    assert.match(r1!.reply, /2\. Tranghana Nutritionist, Chị Btnet \(nhóm\)/);
    assert.match(r1!.reply, /3\. Thu Trang \(người\)/);
    assert.equal(calls.some((c) => c.tool === "send_to_contact"), false);
    calls.length = 0;
    const r2 = await runOutreachFlow("1 và 3", deps);
    assert.deepEqual(calls.map((c) => c.tool), ["send_to_contact"]);
    assert.deepEqual(calls[0]!.input.refs, ["p1", "p2"]);
    assert.match(r2!.reply, /Gửi cho 2 nơi:\n- Tranghana Nutritionist\n- Thu Trang/);
  });

  it("E2 a name that matches nobody ⇒ honest 'không thấy'; a never-messaged person ⇒ the tool's own explanation, nothing sent", async () => {
    const a = setup();
    assert.match((await runOutreachFlow("nhắn anh Xyz là mai họp", a.deps))!.reply, /không thấy ai hay nhóm nào/);
    const b = setup();
    const r = await runOutreachFlow("nhắn nhóm Tranghana Nutritionist, Chị Btnet là mai họp", b.deps);
    assert.match(r!.reply, /chưa từng nhắn với số này/);
  });

  it("E3 a pending choice is dropped by a new command; a non-choice answer does not eat the next command", async () => {
    const { deps, calls } = setup();
    await runOutreachFlow("nhắn cho chị Trang là mai họp", deps);
    calls.length = 0;
    await runOutreachFlow("nhắn chị Lan là mai nghỉ", deps);
    assert.equal(calls.at(-1)!.tool, "send_to_contact");
    assert.deepEqual(calls.at(-1)!.input.refs, ["p3"]);
  });
});

describe("PHASE-0.120 flow — the broader cases A–D (T120-45…50)", () => {
  it("A group + 30 minutes: send_to_contact carries send_at {in_minutes:30}; the reply says the hour (T120-45)", async () => {
    const llm = fakeLlm({ "Gửi nhóm Kinh doanh, lên lịch 30 phút nữa nhắc chị Trang nộp báo cáo": { action: "send", recipients: [{ query: "Kinh doanh", kind: "group" }], body: "nhắc chị Trang nộp báo cáo", when: { in_minutes: 30 } } }, { "nhắc chị Trang nộp báo cáo": "Chị Trang ơi, nhớ nộp báo cáo giúp cả nhóm nhé ạ." });
    const { deps, calls } = setup({ llm });
    const r = await runOutreachFlow("Gửi nhóm Kinh doanh, lên lịch 30 phút nữa nhắc chị Trang nộp báo cáo", deps);
    assert.deepEqual(calls.map((c) => c.tool), ["find_recipient", "send_to_contact"]);
    assert.deepEqual(calls[1]!.input.send_at, { in_minutes: 30 });
    assert.deepEqual(calls[1]!.input.refs, ["k1"]);
    assert.match(r!.reply, /Giờ gửi: 00:50 hôm nay/);
    assert.match(r!.reply, /Gửi cho: nhóm Kinh doanh/);
  });

  it("B 'gửi tài liệu này cho chị Trang': the newest file of the last hour is attached; 0 files ⇒ asks; 2 files ⇒ lists then '2' picks (T120-46/47)", async () => {
    const one = setup({ docs: [{ fileName: "Hop-dong-ABC.docx", savedAt: NOW.getTime() - 5 * 60_000 }] });
    const r = await runOutreachFlow("Gửi tài liệu này cho chị Lan", one.deps);
    assert.equal(one.calls.find((c) => c.tool === "send_to_contact")!.input.attachment, "Hop-dong-ABC.docx");
    assert.match(r!.reply, /Kèm file: Hop-dong-ABC\.docx/);

    const none = setup({ docs: [{ fileName: "cu.pdf", savedAt: NOW.getTime() - 3 * 3600_000 }] });
    assert.match((await runOutreachFlow("Gửi tài liệu này cho chị Lan", none.deps))!.reply, /gửi file vào đây/);
    assert.equal(none.calls.some((c) => c.tool === "send_to_contact"), false);

    const two = setup({ docs: [{ fileName: "a.pdf", savedAt: NOW.getTime() - 3 * 60_000 }, { fileName: "b.docx", savedAt: NOW.getTime() - 9 * 60_000 }] });
    const q = await runOutreachFlow("Gửi tài liệu này cho chị Lan", two.deps);
    assert.match(q!.reply, /1\. a\.pdf\n2\. b\.docx/);
    two.calls.length = 0;
    await runOutreachFlow("2", two.deps);
    assert.equal(two.calls.find((c) => c.tool === "send_to_contact")!.input.attachment, "b.docx");
  });

  // [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §12 C1 — ngay sau khi CELL giao file hợp đồng: "gửi file đó cho anh Truyền" ⇒ đính kèm file đó, không hỏi
  // [2026-10-18 07:20 PM Johnny Chu - Chu Hoàng Anh] ca thật 19:12 — chủ trả lời danh sách bằng MỘT TÊN khác ("Tranghana nutrion ý") ⇒ tra lại, không rơi về model
  it("B3 while a recipient choice is open, a short NAME answer re-searches that recipient; 'huỷ'-like words are never taken as a name", async () => {
    const s = setup();
    const q = await runOutreachFlow("Nhắn chị Trang là mai họp lúc 9h", s.deps);
    assert.match(q!.reply, /Thu Trang/);
    s.calls.length = 0;
    const r = await runOutreachFlow("Lan ý", s.deps);
    assert.ok(r, "cell giữ lượt");
    assert.equal(s.calls.find((c) => c.tool === "find_recipient")!.input.query, "Lan");
    assert.deepEqual(s.calls.find((c) => c.tool === "send_to_contact")!.input.refs, ["p3"]);
    const s2 = setup();
    await runOutreachFlow("Nhắn chị Trang là mai họp lúc 9h", s2.deps);
    s2.calls.length = 0;
    await runOutreachFlow("thôi", s2.deps);
    assert.equal(s2.calls.some((c) => c.tool === "find_recipient"), false, "'thôi' không phải tên");
  });

  // [2026-10-19 05:40 PM Johnny Chu - Chu Hoàng Anh] ca thật 17:15–17:17 — đang chờ chọn người nhận, "bổ sung thực đơn mẫu nhé" / "nói chuyện khác nhé" bị tra danh bạ như TÊN, vòng lặp không thoát
  it("B4 while a recipient choice is open, a TASK sentence ('bổ sung thực đơn mẫu nhé', 'em làm được thêm gì') is never searched as a name: the choice is dropped and the message goes on as a normal turn", async () => {
    for (const t of ["bổ sung thực đơn mẫu nhé", "em làm được thêm gì", "nói chuyện khác nhé", "tìm thêm tài liệu khác"]) {
      const s = setup();
      await runOutreachFlow("Nhắn chị Trang là mai họp lúc 9h", s.deps);
      s.calls.length = 0;
      const r = await runOutreachFlow(t, s.deps);
      assert.equal(s.calls.some((c) => c.tool === "find_recipient"), false, `${t} ⇒ không tra danh bạ`);
      assert.equal(r, undefined, `${t} ⇒ trả lượt cho luồng thường`);
      s.calls.length = 0;
      await runOutreachFlow("1", s.deps);
      assert.equal(s.calls.some((c) => c.tool === "send_to_contact"), false, "đã bỏ chờ chọn: '1' sau đó không gửi nhầm");
    }
  });

  // [2026-10-19 07:43 PM Johnny Chu - Chu Hoàng Anh] doc 122 §15 (R-PENDING-REPLY) — model `fast` đọc câu trả lời khi đang chờ chọn người nhận; mã vẫn quyết
  it("B5 with the reply reader: 'new_request' drops the choice (no contact lookup); 'answer' picks the REAL option; a new name re-searches; 'cancel' says so; no reader result ⇒ old regex path", async () => {
    type PR = import("./tool-router/pending-reply.js").PendingReply;
    const mk = (r: Partial<PR> | null) => async () => (r ? ({ relation: "answer", picks: [], value: null, selfReference: false, confidence: 0.9, source: "model", ...r } as PR) : null);
    const open = async (reader: ReturnType<typeof mk>) => {
      const s = setup();
      s.deps.classifyReply = reader;
      await runOutreachFlow("Nhắn chị Trang là mai họp lúc 9h", s.deps);
      s.calls.length = 0;
      return s;
    };
    const a = await open(mk({ relation: "new_request" }));
    assert.equal(await runOutreachFlow("bổ sung thực đơn mẫu nhé", a.deps), undefined);
    assert.equal(a.calls.some((c) => c.tool === "find_recipient"), false);
    const b = await open(mk({ relation: "answer", picks: [1] }));
    await runOutreachFlow("chị Thu Trang ấy", b.deps);
    assert.equal(b.calls.some((c) => c.tool === "send_to_contact"), true, "chọn đúng lựa chọn thật số 1");
    const c = await open(mk({ relation: "answer", value: "Lan" }));
    await runOutreachFlow("không, gửi Lan cơ", c.deps);
    assert.equal(c.calls.find((x) => x.tool === "find_recipient")!.input.query, "Lan");
    const d = await open(mk({ relation: "cancel" }));
    assert.match((await runOutreachFlow("thôi khỏi gửi", d.deps))!.reply, /bỏ yêu cầu/);
    const e = await open(mk({ relation: "answer", value: "anh", selfReference: true }));
    await runOutreachFlow("gửi anh là được", e.deps);
    assert.equal(e.calls.some((x) => x.tool === "find_recipient"), false, "'gửi anh' = chính người nói, không tra danh bạ");
    const f = await open(mk(null));
    await runOutreachFlow("Lan ý", f.deps);
    assert.equal(f.calls.find((x) => x.tool === "find_recipient")!.input.query, "Lan", "không có kết quả model ⇒ regex cũ");
  });

  it("B2 the newest file is one the CELL just delivered ⇒ attached without the 'which file' question", async () => {
    const s = setup({
      docs: [
        { fileName: "hop-dong-thanh-toan-tour-phuong-nam - sửa 20261018.docx", savedAt: NOW.getTime() - 60_000, generated: true },
        { fileName: "hop-dong-thanh-toan-tour-phuong-nam.docx", savedAt: NOW.getTime() - 6 * 60_000 },
        { fileName: "template-kich-ban-xay-kenh-tiktok_1.docx", savedAt: NOW.getTime() - 4 * 60_000 },
      ],
    });
    const r = await runOutreachFlow("Gửi file đó cho chị Lan", s.deps);
    assert.doesNotMatch(r!.reply, /muốn gửi file nào/);
    assert.equal(s.calls.find((c) => c.tool === "send_to_contact")!.input.attachment, "hop-dong-thanh-toan-tour-phuong-nam - sửa 20261018.docx");
  });

  it("C 'các nhóm Lớp học …' at 20h tonight: every REACHABLE matching group, the cold one skipped and named; send_at is the wall-clock time (T120-48)", async () => {
    const text = "Tạo lịch 20h thông báo các nhóm Lớp học tối nay có buổi đào tạo";
    const llm = fakeLlm({ [text]: { action: "send", recipients: [{ query: "Lớp học", kind: "group_pattern" }], body: "tối nay có buổi đào tạo", when: { date: "2026-10-18", time: "20:00" } } }, { "tối nay có buổi đào tạo": "Tối nay lớp mình có buổi đào tạo nhé cả nhà ạ." });
    const { deps, calls } = setup({ llm });
    const r = await runOutreachFlow(text, deps);
    const send = calls.find((c) => c.tool === "send_to_contact")!;
    assert.deepEqual(send.input.refs, ["l1", "l2"]);
    assert.deepEqual(send.input.send_at, { date: "2026-10-18", time: "20:00" });
    assert.match(r!.reply, /Gửi cho 2 nơi:\n- Nhóm Lớp học Dinh dưỡng A\n- Nhóm Lớp học Dinh dưỡng B/);
    assert.match(r!.reply, /Giờ gửi: 20:00 hôm nay/);
    assert.match(r!.reply, /Em bỏ qua Lớp học Mẹ và Bé \(chưa từng nhắn\)/);
  });

  it("C2 a time already past ⇒ asks, creates nothing (T120-49)", async () => {
    const text = "Tạo lịch 00:00 thông báo các nhóm Lớp học là có buổi học";
    const llm = fakeLlm({ [text]: { action: "send", recipients: [{ query: "Lớp học", kind: "group_pattern" }], body: "có buổi học", when: { date: "2026-10-18", time: "00:00" } } });
    const { deps, calls } = setup({ llm });
    const r = await runOutreachFlow(text, deps);
    assert.match(r!.reply, /đã qua/);
    assert.equal(calls.length, 0);
  });

  it("D 'nửa tiếng nữa nhắc anh Chu đi đón con' ⇒ schedule_task into the owner's own thread, NOT outreach; no second approval (T120-50)", async () => {
    const text = "nửa tiếng nữa nhắn tin nhắc anh Chu đi đón con";
    const llm = fakeLlm({ [text]: { action: "schedule_self", recipients: [], body: "đi đón con", when: { in_minutes: 30 } } }, { "đi đón con": "Anh Chu ơi, đến giờ đi đón con rồi ạ." });
    const { deps, calls } = setup({ llm });
    const r = await runOutreachFlow(text, deps);
    assert.deepEqual(calls.map((c) => c.tool), ["schedule_task"]);
    assert.deepEqual(calls[0]!.input, { action: "create", name: "Nhắc: đi đón con", kind: "message", payload: "Anh Chu ơi, đến giờ đi đón con rồi ạ.", schedule: { kind: "once", inMinutes: 30 } });
    assert.match(r!.reply, /Em sẽ nhắc anh lúc 00:50 hôm nay: “Anh Chu ơi, đến giờ đi đón con rồi ạ\.”/);
    assert.match(r!.reply, /huỷ nhắc/);
  });

  it("D2 a reminder without a time ⇒ asks for the time; the model saying 'send to anh Chu' is converted to a self reminder", async () => {
    const t1 = "nhắc anh đi đón con";
    const a = setup({ llm: fakeLlm({ [t1]: { action: "schedule_self", recipients: [], body: "đi đón con", when: null } }) });
    assert.match((await runOutreachFlow(t1, a.deps))!.reply, /giờ cụ thể/);
    const t2 = "nửa tiếng nữa nhắn nhắc anh Chu đi đón con";
    const b = setup({ llm: fakeLlm({ [t2]: { action: "send", recipients: [{ query: "anh Chu" }], body: "đi đón con", when: { in_minutes: 30 } } }) });
    await runOutreachFlow(t2, b.deps);
    assert.deepEqual(b.calls.map((c) => c.tool), ["schedule_task"]);
  });
});

describe("PHASE-0.120 flow — safety", () => {
  it("S1 not a request / tools missing / model names a person the owner never said ⇒ undefined (the old path)", async () => {
    const a = setup({ llm: fakeLlm({ "nhắn chị Lan họp 9h": { action: "send", recipients: [{ query: "Nguyễn Văn Bình" }], body: "họp 9h" } }) });
    assert.equal(await runOutreachFlow("hôm nay doanh số thế nào", a.deps), undefined);
    assert.equal(await runOutreachFlow("nhắn chị Lan họp 9h", a.deps), undefined);
    assert.equal(a.calls.length, 0);
    const b = setup({ noTools: ["send_to_contact"] });
    assert.equal(await runOutreachFlow("nhắn chị Lan là mai họp", b.deps), undefined);
  });

  it("S2 a tool that throws is the caller's problem, a tool refusal is reported honestly (no invented success)", async () => {
    const { deps } = setup();
    const orig = deps.call;
    deps.call = async (tool, input) => (tool === "send_to_contact" ? { loi: "ref không còn hiệu lực" } : orig(tool, input));
    const r = await runOutreachFlow("nhắn chị Lan là mai họp", deps);
    assert.match(r!.reply, /chưa soạn được nháp.*ref không còn hiệu lực/);
  });
});

describe("PHASE-0.120 flow — limits", () => {
  it("L1 the lookup asks for MORE than the tool default (30 for a batch of groups, 8 for a choice list)", async () => {
    const text = "Tạo lịch 20h thông báo các nhóm Lớp học tối nay có buổi đào tạo";
    const { deps, calls } = setup({ llm: fakeLlm({ [text]: { action: "send", recipients: [{ query: "Lớp học", kind: "group_pattern" }], body: "tối nay có buổi đào tạo", when: { date: "2026-10-18", time: "20:00" } } }) });
    await runOutreachFlow(text, deps);
    assert.equal(calls.find((c) => c.tool === "find_recipient")!.input.limit, 30);
    const b = setup();
    await runOutreachFlow("nhắn cho chị Trang là mai họp", b.deps);
    assert.equal(b.calls.find((c) => c.tool === "find_recipient")!.input.limit, 8);
  });

  it("L2 more than 10 matching groups ⇒ the cell says so and sends nothing (never silently truncates)", async () => {
    const text = "Tạo lịch 20h thông báo các nhóm Lớp học tối nay có buổi đào tạo";
    const { deps, calls } = setup({ llm: fakeLlm({ [text]: { action: "send", recipients: [{ query: "Lớp học", kind: "group_pattern" }], body: "có buổi đào tạo", when: { date: "2026-10-18", time: "20:00" } } }) });
    deps.call = async (tool, input) => {
      calls.push({ tool, input: input as Record<string, unknown> });
      if (tool === "find_recipient") return { ok: true, candidates: Array.from({ length: 12 }, (_, i) => ({ ref: `g${i}`, name: `Lớp học ${i}`, kind: "nhóm", reachable: true })) };
      throw new Error("must not be called: " + tool);
    };
    const r = await runOutreachFlow(text, deps);
    assert.match(r!.reply, /12 nơi, nhiều hơn mức em gửi một lần \(10\)/);
    assert.equal(calls.some((c) => c.tool === "send_to_contact"), false);
  });
});

describe("PHASE-0.120 flow — the 3 timed cases (read by the fast model, wording by code)", () => {
  it("A 'Gửi nhóm Kinh doanh, lên lịch 30 phút nữa nhắc chị Trang nộp báo cáo' ⇒ group draft with send_at 30 minutes", async () => {
    const { deps, calls } = setup({ extractOnly: true });
    const r = await runOutreachFlow("Gửi nhóm Kinh doanh, lên lịch 30 phút nữa nhắc chị Trang nộp báo cáo", deps);
    const send = calls.find((c) => c.tool === "send_to_contact")!;
    assert.deepEqual(send.input.refs, ["k1"]);
    assert.deepEqual(send.input.send_at, { in_minutes: 30 });
    assert.equal(send.input.text, "Nhắc chị Trang nộp báo cáo.");
    assert.match(r!.reply, /Gửi cho: nhóm Kinh doanh/);
    assert.match(r!.reply, /Giờ gửi: 00:50 hôm nay/);
    calls.length = 0;
    const ok = await runOutreachFlow("ok", deps);
    assert.match(ok!.reply, /hẹn gửi Kinh doanh \(00:50 hôm nay\)/);
  });

  it("C 'Tạo lịch 20h thông báo các nhóm Lớp học tối nay có buổi đào tạo' ⇒ every reachable 'Lớp học' group at 20:00", async () => {
    const { deps, calls } = setup({ extractOnly: true });
    const r = await runOutreachFlow("Tạo lịch 20h thông báo các nhóm Lớp học tối nay có buổi đào tạo", deps);
    const send = calls.find((c) => c.tool === "send_to_contact")!;
    assert.deepEqual(send.input.refs, ["l1", "l2"]);
    assert.deepEqual(send.input.send_at, { date: "2026-10-18", time: "20:00" });
    assert.equal(send.input.text, "Tối nay có buổi đào tạo.");
    assert.match(r!.reply, /Em bỏ qua Lớp học Mẹ và Bé/);
  });

  it("D 'nửa tiếng nữa nhắn tin nhắc anh Chu đi đón con' ⇒ schedule_task in 30 minutes, then 'huỷ nhắc' cancels THAT reminder only", async () => {
    const { deps, calls } = setup({ extractOnly: true });
    const r = await runOutreachFlow("nửa tiếng nữa nhắn tin nhắc anh Chu đi đón con", deps);
    assert.deepEqual(calls.map((c) => c.tool), ["schedule_task"]);
    assert.deepEqual(calls[0]!.input, { action: "create", name: "Nhắc: đi đón con", kind: "message", payload: "Đi đón con.", schedule: { kind: "once", inMinutes: 30 } });
    assert.match(r!.reply, /Em sẽ nhắc anh lúc 00:50 hôm nay: “Đi đón con\.”/);
    calls.length = 0;
    const c = await runOutreachFlow("huỷ nhắc", deps);
    assert.deepEqual(calls.map((x) => x.input.action), ["list", "cancel"]);
    assert.equal(calls[1]!.input.id, "job_2"); // the reminder just made - NOT job_old ("Báo cáo tuần")
    assert.match(c!.reply, /huỷ lời nhắc “đi đón con”/);
    assert.match((await runOutreachFlow("huỷ nhắc", deps))!.reply, /không thấy lời nhắc nào/);
  });

  it("B2 'gửi cho chị Lan tài liệu này' (recipient first) works like 'gửi tài liệu này cho chị Lan'", async () => {
    const { deps, calls } = setup({ extractOnly: true, docs: [{ fileName: "Bao-gia.pdf", savedAt: NOW.getTime() - 60_000 }] });
    await runOutreachFlow("gửi cho chị Lan tài liệu này", deps);
    const send = calls.find((c) => c.tool === "send_to_contact")!;
    assert.deepEqual(send.input.refs, ["p3"]);
    assert.equal(send.input.attachment, "Bao-gia.pdf");
  });

  it("T a time inside the CONTENT is not a send time: 'nhắn chị Lan là 20h tối nay họp' is sent now with '20h' in the text", async () => {
    const { deps, calls } = setup({ extractOnly: true });
    await runOutreachFlow("nhắn chị Lan là 20h tối nay họp", deps);
    const send = calls.find((c) => c.tool === "send_to_contact")!;
    assert.equal(send.input.send_at, undefined);
    assert.match(String(send.input.text), /20h tối nay họp/);
  });
});

describe("PHASE-0.120 flow — time before the separator is the send time", () => {
  it("'gửi nhóm Kinh doanh lúc 20h: họp giao ban' ⇒ group draft at 20:00 today, text without the time", async () => {
    const { deps, calls } = setup({ extractOnly: true });
    await runOutreachFlow("gửi nhóm Kinh doanh lúc 20h: họp giao ban", deps);
    const send = calls.find((c) => c.tool === "send_to_contact")!;
    assert.deepEqual(send.input.refs, ["k1"]);
    assert.deepEqual(send.input.send_at, { date: "2026-10-18", time: "20:00" });
    assert.equal(send.input.text, "Họp giao ban.");
  });
});

describe("PHASE-0.120 flow — a final accented letter is never eaten (\W is ASCII-only)", () => {
  it("A1 'nhé' / 'ạ' / 'ế' at the end of the body and of the recipient survive in every parser", () => {
    assert.deepEqual(parseSendCommand("nhắn chị Lan là mai họp nhé"), { who: "chị Lan", body: "Mai họp nhé" });
    assert.deepEqual(parseSendCommand("nhắn chị Lan: nộp báo cáo giúp em ạ"), { who: "chị Lan", body: "Nộp báo cáo giúp em ạ" });
    assert.deepEqual(parseSendFile("gửi tài liệu này cho chị Lệ"), { who: "chị Lệ" });
    assert.deepEqual(parseSendFile("gửi cho chị Huế tài liệu này"), { who: "chị Huế" });
  });
});

describe("PHASE-0.120 flow — create-then-send handoff (doc 80 ca B mở rộng)", () => {
  const stale = { fileName: "Bao-gia-cu.pdf", savedAt: NOW.getTime() - 5 * 60_000 };

  it("X1 the compound sentence does NOT run the send flow and never attaches the STALE file; the handoff is remembered", async () => {
    const docs = [stale];
    const { deps, calls } = setup({ docs });
    const r = await runOutreachFlow("Soạn hợp đồng cho công ty ABC rồi gửi cho chị Lan", deps);
    assert.equal(r, undefined); // the normal agent turn makes the file
    assert.equal(calls.length, 0);
    assert.equal(await runHandoff(deps), undefined); // no NEW file yet: the stale one is not a candidate
    assert.equal(calls.length, 0);
  });

  it("X2 after the lead turn saved ONE new file, the handoff makes a real draft with exactly that file (T120-53)", async () => {
    const docs = [stale];
    const { deps, calls } = setup({ docs });
    await runOutreachFlow("Soạn hợp đồng cho công ty ABC rồi gửi cho chị Lan", deps);
    docs.push({ fileName: "Hop-dong-ABC.docx", savedAt: NOW.getTime() + 30_000 }); // saved during the turn
    deps.now = new Date(NOW.getTime() + 60_000);
    const r = await runHandoff(deps);
    const send = calls.find((c) => c.tool === "send_to_contact")!;
    assert.deepEqual(send.input.refs, ["p3"]);
    assert.equal(send.input.attachment, "Hop-dong-ABC.docx");
    assert.match(r!.reply, /Kèm file: Hop-dong-ABC\.docx/);
    assert.match(r!.reply, /Gửi cho: Lan/);
    assert.equal(await runHandoff(deps), undefined); // consumed: not offered twice
  });

  it("X3 two new files ⇒ asks which one; '2' picks it; the stale file is never offered", async () => {
    const docs = [stale];
    const { deps, calls } = setup({ docs });
    await runOutreachFlow("tạo file excel doanh số, gửi file cho nhóm Kinh doanh", deps);
    docs.push({ fileName: "Doanh-so-v1.xlsx", savedAt: NOW.getTime() + 20_000 }, { fileName: "Doanh-so-v2.xlsx", savedAt: NOW.getTime() + 40_000 });
    deps.now = new Date(NOW.getTime() + 60_000);
    const q = await runHandoff(deps);
    assert.match(q!.reply, /1\. Doanh-so-v2\.xlsx\n2\. Doanh-so-v1\.xlsx/);
    assert.doesNotMatch(q!.reply, /Bao-gia-cu/);
    assert.equal(calls.some((c) => c.tool === "send_to_contact"), false);
    await runOutreachFlow("2", deps);
    const send = calls.find((c) => c.tool === "send_to_contact")!;
    assert.equal(send.input.attachment, "Doanh-so-v1.xlsx");
    assert.deepEqual(send.input.refs, ["k1"]);
  });

  it("X4 the handoff expires after 20 minutes; a NEW plain command replaces it", async () => {
    const docs: { fileName: string; savedAt: number }[] = [];
    const a = setup({ docs });
    await runOutreachFlow("Soạn hợp đồng cho công ty ABC rồi gửi cho chị Lan", a.deps);
    docs.push({ fileName: "Hop-dong-ABC.docx", savedAt: NOW.getTime() + 30_000 });
    a.deps.now = new Date(NOW.getTime() + 21 * 60_000);
    assert.equal(await runHandoff(a.deps), undefined);

    const docs2: { fileName: string; savedAt: number }[] = [];
    const b = setup({ docs: docs2 });
    await runOutreachFlow("Soạn hợp đồng cho công ty ABC rồi gửi cho chị Lan", b.deps);
    await runOutreachFlow("nhắn chị Lan là mai họp nhé", b.deps); // a different, plain command
    docs2.push({ fileName: "Hop-dong-ABC.docx", savedAt: NOW.getTime() + 30_000 });
    b.deps.now = new Date(NOW.getTime() + 60_000);
    assert.equal(await runHandoff(b.deps), undefined);
  });

  it("X5 the model reads a compound sentence as 'send_file last': the cell still refuses the stale file and remembers the handoff", async () => {
    const text = "chuẩn bị báo giá cho khách Phương Nam xong chuyển luôn cho chị Lan";
    const docs = [stale];
    const llm = fakeLlm({ [text]: { action: "send_file", recipients: [{ query: "chị Lan" }], body: "", attachment: "last" } });
    const { deps, calls } = setup({ llm, docs });
    assert.equal(await runOutreachFlow(text, deps), undefined);
    assert.equal(calls.length, 0);
    docs.push({ fileName: "Bao-gia-PN.pdf", savedAt: NOW.getTime() + 30_000 });
    deps.now = new Date(NOW.getTime() + 60_000);
    const r = await runHandoff(deps);
    assert.match(r!.reply, /Kèm file: Bao-gia-PN\.pdf/);
  });

  // [2026-10-19 10:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 ca 22:06 — sửa file "… rồi gửi anh nhé": model trích người nhận "anh" ⇒ trước đây bàn giao + tra danh bạ ra 8 người
  it("X5b the model reads 'rồi gửi anh nhé' as send_file to 'anh': a bare pronoun is the speaker — no handoff, no contact lookup after the file is built", async () => {
    const text = "làm lại file word này, bổ sung thêm bị bệnh tiểu đường rồi gửi anh nhé";
    const docs = [stale];
    const llm = fakeLlm({ [text]: { action: "send_file", recipients: [{ query: "anh" }], body: "", attachment: "last" } });
    const { deps, calls } = setup({ llm, docs });
    assert.equal(await runOutreachFlow(text, deps), undefined);
    docs.push({ fileName: "research-dinh-duong-v3.docx", savedAt: NOW.getTime() + 30_000 });
    deps.now = new Date(NOW.getTime() + 60_000);
    assert.equal(await runHandoff(deps), undefined);
    assert.equal(calls.filter((c) => c.tool === "find_recipient").length, 0);
  });

  it("X6 contract for another party than the recipient: the cell asks, no draft; 'vẫn gửi' resends with the confirmation flag", async () => {
    const { deps, calls } = setup({ docs: [{ fileName: "Hop-dong-ABC.docx", savedAt: NOW.getTime() - 60_000 }], mismatch: true });
    const r = await runOutreachFlow("gửi tài liệu này cho chị Lan", deps);
    assert.match(r!.reply, /Hợp đồng này lập cho «Công ty ABC» nhưng người nhận là «Lan»\./);
    assert.match(r!.reply, /“vẫn gửi”/);
    assert.equal(calls.filter((c) => c.tool === "send_to_contact").length, 1);
    calls.length = 0;
    const r2 = await runOutreachFlow("vẫn gửi", deps);
    const send = calls.find((c) => c.tool === "send_to_contact")!;
    assert.equal(send.input.confirm_recipient_mismatch, true);
    assert.match(r2!.reply, /Kèm file: Hop-dong-ABC\.docx/);
  });
});

// [2026-10-24 02:06 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 T131-02 — ca Zalo 01:57: "đến hạn nhắc anh" về một hợp đồng vừa gửi ⇒ KHÔNG phải lệnh hẹn giờ của cell
describe("PHASE-0.131 flow — a reminder pinned to a document deadline", () => {
  const GOLD = "Em lưu hợp đồng này, theo dõi hạn thanh toán, đến hạn nhắc anh. Sau này cần thì tìm lại đúng bản nhé";
  it("D1 the golden sentence goes to the agent turn: no 'Em cần biết giờ cụ thể', no tool call, the model is never asked to extract", async () => {
    let asked = 0;
    const { deps, calls } = setup({ llm: async () => { asked += 1; return JSON.stringify({ action: "schedule_self", body: GOLD, when: null }); } });
    const r = await runOutreachFlow(GOLD, deps);
    assert.equal(r, undefined);
    assert.equal(calls.length, 0);
    assert.equal(asked, 0);
  });
  it("D2 a deadline WITH the owner's own time is still a reminder the cell handles", async () => {
    const { deps } = setup({ llm: fakeLlm({}) });
    const r = await runOutreachFlow("30 phút nữa nhắc anh xem hạn thanh toán hợp đồng", deps);
    assert.ok(r, "có giờ tương đối ⇒ luồng nhắc của cell vẫn chạy");
  });
  it("D3 a plain reminder without a deadline word keeps the old question", async () => {
    const { deps } = setup({ llm: fakeLlm({ "nhắc anh đi đón con": { action: "schedule_self", body: "đi đón con", when: null } }) });
    const r = await runOutreachFlow("nhắc anh đi đón con", deps);
    assert.match(r!.reply, /Em cần biết giờ cụ thể/);
  });
});
