import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedSchedule } from "./schedule-parser.js";
// import type bị xóa lúc chạy nên không kéo module lên trước setupTestEnv
import type { CreateScheduledJobInput } from "./scheduled-job-store.js";

let dataDir: string;
let store: typeof import("./scheduled-job-store.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  store = await import("./scheduled-job-store.js");
  database = await import("../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const ACC = "acc-1";
const ONCE: ParsedSchedule = { kind: "once", runAtUtc: "2026-08-01T08:00:00.000Z" };
const EVERY_30: ParsedSchedule = { kind: "every", minutes: 30 };

async function taoJob(overrides: Partial<CreateScheduledJobInput> = {}) {
  return await store.createJob({
    accountId: ACC,
    threadId: "t-1",
    threadType: 1,
    name: "nhắc test",
    kind: "message",
    payload: "nội dung nhắc",
    schedule: EVERY_30,
    createdBy: "user-1",
    now: new Date("2026-08-01T00:00:00Z"),
    ...overrides,
  });
}

describe("createJob", () => {
  it("once: next_run_at = runAtUtc, max_runs mặc định 1", async () => {
    const job = await taoJob({ threadId: "t-once", schedule: ONCE });
    assert.equal(job.nextRunAt, "2026-08-01T08:00:00.000Z");
    assert.equal(job.maxRuns, 1);
    assert.equal(job.scheduleKind, "once");
    assert.equal(job.runAt, "2026-08-01T08:00:00.000Z");
    assert.equal(job.everyMinutes, null);
    assert.equal(job.enabled, true);
    assert.equal(job.runCount, 0);
  });

  it("every: next_run_at = now + interval, max_runs mặc định vô hạn (NULL)", async () => {
    const job = await taoJob({ threadId: "t-every" });
    assert.equal(job.nextRunAt, "2026-08-01T00:30:00.000Z");
    assert.equal(job.maxRuns, null);
    assert.equal(job.everyMinutes, 30);
    assert.equal(job.cronExpr, null);
  });

  it("once: maxRuns tường minh > 1 bị ép về 1 - 'once' theo định nghĩa chỉ chạy đúng 1 lần", async () => {
    // Ca vỡ tìm thấy lúc review: computeNextRun('once') luôn trả nguyên
    // runAtUtc bất kể `now`, nên nếu maxRuns=5 lọt qua thì sau lần chạy đầu
    // (run_count=1 < 5, chưa hitMax) next_run_at vẫn đứng ở mốc đã qua ->
    // tick sau nhặt lại NGAY -> bắn lại mỗi tick tới khi đủ 5 lần.
    const job = await taoJob({ threadId: "t-once-maxruns-clamp", schedule: ONCE, maxRuns: 5 });
    assert.equal(job.maxRuns, 1, "phải ép về 1, bỏ qua giá trị 5 caller truyền vào");
  });

  it("id là hex 12 ký tự", async () => {
    const job = await taoJob({ threadId: "t-id" });
    assert.match(job.id, /^[0-9a-f]{12}$/);
  });
});

describe("getJob (có phạm vi) / getJobUnscoped / listJobsForThread", () => {
  it("getJob: id không tồn tại trả undefined", async () => {
    assert.equal(await store.getJob(ACC, "t-khong-ton-tai", "khong-ton-tai"), undefined);
  });

  it("getJob: đúng phạm vi thì đọc được, sai accountId hoặc threadId đều trả undefined dù id đúng - chặn IDOR", async () => {
    const job = await taoJob({ threadId: "t-scope-get" });
    assert.equal((await store.getJob(ACC, "t-scope-get", job.id))?.id, job.id, "đúng phạm vi phải đọc được");
    assert.equal(await store.getJob("acc-khac", "t-scope-get", job.id), undefined, "sai accountId phải bị từ chối");
    assert.equal(await store.getJob(ACC, "t-thread-khac", job.id), undefined, "sai threadId phải bị từ chối");
  });

  it("getJobUnscoped: đọc được bất kể phạm vi - chỉ dùng nội bộ (vòng tick/markRun), không phơi cho tool/API", async () => {
    const job = await taoJob({ threadId: "t-scope-unscoped" });
    assert.equal((await store.getJobUnscoped(job.id))?.id, job.id);
  });

  it("chỉ liệt kê job của đúng account+thread, không lẫn thread khác", async () => {
    await taoJob({ threadId: "t-list-a", name: "job A1" });
    await taoJob({ threadId: "t-list-a", name: "job A2" });
    await taoJob({ threadId: "t-list-b", name: "job B1" });

    const listA = await store.listJobsForThread(ACC, "t-list-a");
    assert.equal(listA.length, 2);
    assert.ok(listA.every((j) => j.threadId === "t-list-a"));
  });
});

describe("updateJob", () => {
  it("id không tồn tại trả false", async () => {
    assert.equal(await store.updateJob(ACC, "t-nope", "khong-ton-tai", { name: "x" }), false);
  });

  it("sai accountId hoặc threadId thì trả false và KHÔNG sửa gì - chặn IDOR", async () => {
    const job = await taoJob({ threadId: "t-scope-update" });
    assert.equal(await store.updateJob("acc-khac", "t-scope-update", job.id, { name: "bị đổi trái phép" }), false);
    assert.equal(await store.updateJob(ACC, "t-thread-khac", job.id, { name: "bị đổi trái phép" }), false);
    assert.equal((await store.getJobUnscoped(job.id))!.name, job.name, "tên gốc phải còn nguyên");
  });

  it("chỉ đổi name/payload thì next_run_at GIỮ NGUYÊN", async () => {
    const job = await taoJob({ threadId: "t-update-1" });
    const ok = await store.updateJob(ACC, "t-update-1", job.id, { name: "tên mới", payload: "nội dung mới" });
    assert.equal(ok, true);

    const sau = (await store.getJob(ACC, "t-update-1", job.id))!;
    assert.equal(sau.name, "tên mới");
    assert.equal(sau.payload, "nội dung mới");
    assert.equal(sau.nextRunAt, job.nextRunAt, "đổi tên/payload không được nhảy mốc lịch");
    assert.equal(sau.maxRuns, job.maxRuns, "không đổi schedule thì maxRuns cũng giữ nguyên");
  });

  it("đổi schedule (giữ nguyên kind every) thì next_run_at được TÍNH LẠI, maxRuns giữ null", async () => {
    const job = await taoJob({ threadId: "t-update-2" });
    await store.updateJob(ACC, "t-update-2", job.id, {
      schedule: { kind: "every", minutes: 45 },
      now: new Date("2026-08-01T00:00:00Z"),
    });

    const sau = (await store.getJob(ACC, "t-update-2", job.id))!;
    assert.equal(sau.everyMinutes, 45);
    assert.equal(sau.nextRunAt, "2026-08-01T00:45:00.000Z");
    assert.equal(sau.maxRuns, null);
  });

  it("đổi kind every -> once KHÔNG kèm maxRuns: tự tính lại maxRuns=1 theo kind mới, markRun tự tắt sau đúng 1 lần (chặn spam vô hạn)", async () => {
    // Ca vỡ tìm thấy lúc review: every có maxRuns=null (vô hạn), đổi sang once
    // mà giữ nguyên null thì markRun không bao giờ thấy hitMax -> job "chạy 1
    // lần" không tự tắt -> next_run_at đứng yên ở mốc đã qua -> tick sau nhặt
    // lại NGAY -> bắn lại mỗi tick vô hạn.
    const job = await taoJob({ threadId: "t-update-kind-change" });
    assert.equal(job.maxRuns, null);

    const ok = await store.updateJob(ACC, "t-update-kind-change", job.id, {
      schedule: ONCE,
      now: new Date("2026-08-01T00:00:00Z"),
    });
    assert.equal(ok, true);

    const sau = (await store.getJob(ACC, "t-update-kind-change", job.id))!;
    assert.equal(sau.scheduleKind, "once");
    assert.equal(sau.maxRuns, 1, "phải tính lại theo kind mới, không giữ null của kind cũ");

    // Chứng minh hết-vòng-vòng-lặp thật: markRun 1 lần phải chạm max_runs và tự tắt
    await store.markRun(job.id, "ok");
    const sauMark = (await store.getJob(ACC, "t-update-kind-change", job.id))!;
    assert.equal(sauMark.enabled, false, "phải tự tắt sau đúng 1 lần chạy, không lặp lại mỗi tick");
    assert.equal(sauMark.nextRunAt, null);
  });

  it("đổi kind every -> cron CÓ truyền maxRuns tường minh thì dùng đúng giá trị đó, không bị tính lại đè lên", async () => {
    const job = await taoJob({ threadId: "t-update-explicit-maxruns" });
    await store.updateJob(ACC, "t-update-explicit-maxruns", job.id, {
      schedule: { kind: "cron", expr: "0 8 * * *", timeZone: "Asia/Ho_Chi_Minh" },
      maxRuns: 5,
      now: new Date("2026-08-01T00:00:00Z"),
    });
    assert.equal((await store.getJob(ACC, "t-update-explicit-maxruns", job.id))!.maxRuns, 5);
  });

  it("đổi sang once CÓ truyền maxRuns tường minh > 1 vẫn bị ép về 1 - bất biến 'once' thắng cả override tường minh", async () => {
    const job = await taoJob({ threadId: "t-update-once-maxruns-clamp" });
    await store.updateJob(ACC, "t-update-once-maxruns-clamp", job.id, {
      schedule: ONCE,
      maxRuns: 5,
      now: new Date("2026-08-01T00:00:00Z"),
    });
    assert.equal((await store.getJob(ACC, "t-update-once-maxruns-clamp", job.id))!.maxRuns, 1);
  });

  it("cùng kind (every -> every, chỉ đổi tần suất), maxRuns đặt tường minh KHÁC NULL từ lúc tạo: KHÔNG bị trigger tính lại xoá mất", async () => {
    // Ca vỡ tìm thấy ở vòng review thứ 2: điều kiện tính lại maxRuns trước đó
    // chỉ dựa vào "patch.schedule có mặt", không kiểm kind có thật sự đổi.
    // Test cũ dùng job mặc định maxRuns=null nên "tính lại thành null" trông
    // y hệt "không đổi gì" - phải xuất phát từ giá trị KHÁC null mới lộ bug:
    // job every với trần "nhắc 5 lần rồi thôi", chỉ đổi tần suất (kind vẫn
    // every, không đổi ý định số lần) mà trần biến mất thành vô hạn.
    const job = await taoJob({ threadId: "t-update-keep-maxruns", maxRuns: 5 });
    assert.equal(job.maxRuns, 5);

    await store.updateJob(ACC, "t-update-keep-maxruns", job.id, {
      schedule: { kind: "every", minutes: 45 },
      now: new Date("2026-08-01T00:00:00Z"),
    });

    const sau = (await store.getJob(ACC, "t-update-keep-maxruns", job.id))!;
    assert.equal(sau.everyMinutes, 45, "tần suất vẫn phải đổi đúng yêu cầu");
    assert.equal(sau.maxRuns, 5, "maxRuns phải còn nguyên vì kind KHÔNG đổi");
  });
});

describe("setEnabled / deleteJob", () => {
  it("setEnabled đổi cờ, trả false khi id lạ", async () => {
    const job = await taoJob({ threadId: "t-enable" });
    assert.equal(await store.setEnabled(ACC, "t-enable", job.id, false), true);
    assert.equal((await store.getJob(ACC, "t-enable", job.id))!.enabled, false);
    assert.equal(await store.setEnabled(ACC, "t-enable", "khong-ton-tai", true), false);
  });

  it("setEnabled: sai phạm vi thì trả false và KHÔNG tắt job - chặn IDOR", async () => {
    const job = await taoJob({ threadId: "t-scope-setenabled" });
    assert.equal(await store.setEnabled(ACC, "t-thread-khac", job.id, false), false);
    assert.equal((await store.getJobUnscoped(job.id))!.enabled, true, "vẫn còn bật, không bị tắt trái phép");
  });

  it("deleteJob xoá hẳn row, gọi lần 2 trả false", async () => {
    const job = await taoJob({ threadId: "t-delete" });
    assert.equal(await store.deleteJob(ACC, "t-delete", job.id), true);
    assert.equal(await store.getJobUnscoped(job.id), undefined);
    assert.equal(await store.deleteJob(ACC, "t-delete", job.id), false);
  });

  it("deleteJob: sai phạm vi thì trả false và job vẫn còn nguyên - chặn IDOR", async () => {
    const job = await taoJob({ threadId: "t-scope-delete" });
    assert.equal(await store.deleteJob("acc-khac", "t-scope-delete", job.id), false);
    assert.notEqual(await store.getJobUnscoped(job.id), undefined, "job phải còn nguyên");
  });

  it("deleteJob xoá LUÔN scheduled_job_runs của job đó - không để lại lịch sử mồ côi (Mục M2)", async () => {
    const runLogStore = await import("./job-run-log-store.js");
    const job = await taoJob({ threadId: "t-delete-runs" });
    const runId = await runLogStore.openRun(job.id);
    await runLogStore.finishRun(runId, { status: "ok", detail: "gửi xong" });
    assert.equal((await runLogStore.listRuns(job.id)).length, 1, "phải có 1 dòng lịch sử trước khi xoá job");

    assert.equal(await store.deleteJob(ACC, "t-delete-runs", job.id), true);

    assert.equal((await runLogStore.listRuns(job.id)).length, 0, "lịch sử chạy phải bị xoá theo job, không mồ côi vĩnh viễn");
  });

  it("deleteJob sai phạm vi (bị chặn IDOR) thì KHÔNG được đụng vào scheduled_job_runs của job đó", async () => {
    const runLogStore = await import("./job-run-log-store.js");
    const job = await taoJob({ threadId: "t-delete-runs-idor" });
    const runId = await runLogStore.openRun(job.id);
    await runLogStore.finishRun(runId, { status: "ok" });

    assert.equal(await store.deleteJob("acc-khac", "t-delete-runs-idor", job.id), false, "sai accountId phải bị chặn");

    assert.equal((await runLogStore.listRuns(job.id)).length, 1, "job chưa xoá được thì lịch sử của nó cũng không được đụng");
  });
});

describe("listDueJobs", () => {
  it("chỉ trả job enabled=1 và next_run_at <= mốc truyền vào, sắp tăng dần", async () => {
    const som = await taoJob({
      threadId: "t-due",
      name: "due-som",
      schedule: ONCE,
      now: new Date("2026-08-01T00:00:00Z"),
    }); // next_run_at 08:00
    const muon = await taoJob({
      threadId: "t-due",
      name: "due-muon",
      schedule: { kind: "once", runAtUtc: "2026-08-01T09:00:00.000Z" },
      now: new Date("2026-08-01T00:00:00Z"),
    });
    const chuaToiHan = await taoJob({
      threadId: "t-due",
      name: "chua-toi-han",
      schedule: { kind: "once", runAtUtc: "2026-08-01T23:00:00.000Z" },
      now: new Date("2026-08-01T00:00:00Z"),
    });
    const daTat = await taoJob({ threadId: "t-due", name: "da-tat", schedule: ONCE, now: new Date("2026-08-01T00:00:00Z") });
    await store.setEnabled(ACC, "t-due", daTat.id, false);

    // listDueJobs KHÔNG lọc theo thread (đúng thiết kế - vòng tick quét toàn
    // cục), nên phải tự lọc về đúng thread của test này trước khi so thứ tự;
    // DB dùng chung cho cả file test, các describe khác cũng để lại job "every".
    const due = (await store.listDueJobs("2026-08-01T09:30:00.000Z")).filter((j) => j.threadId === "t-due");
    const ids = due.map((j) => j.id);
    assert.deepEqual(ids, [som.id, muon.id], "sắp theo next_run_at tăng dần, bỏ job chưa tới hạn và job đã tắt");
    assert.ok(!ids.includes(chuaToiHan.id));
    assert.ok(!ids.includes(daTat.id));
  });
});

describe("setNextRun", () => {
  it("ghi mốc mới, và ghi NULL được (job hết lượt)", async () => {
    const job = await taoJob({ threadId: "t-setnext" });
    await store.setNextRun(job.id, "2026-09-01T00:00:00.000Z");
    assert.equal((await store.getJobUnscoped(job.id))!.nextRunAt, "2026-09-01T00:00:00.000Z");

    await store.setNextRun(job.id, null);
    assert.equal((await store.getJobUnscoped(job.id))!.nextRunAt, null);
  });
});

describe("markRun", () => {
  it("job vô hạn (every): tăng run_count, ghi last_status/last_error, KHÔNG tự tắt", async () => {
    const job = await taoJob({ threadId: "t-mark-every" });
    await store.markRun(job.id, "ok");
    await store.markRun(job.id, "error", "router chết");

    const sau = (await store.getJobUnscoped(job.id))!;
    assert.equal(sau.runCount, 2);
    assert.equal(sau.lastStatus, "error");
    assert.equal(sau.lastError, "router chết");
    assert.equal(sau.enabled, true);
    assert.notEqual(sau.lastRunAt, null);
  });

  it("job once (max_runs=1): chạm trần thì tự tắt + next_run_at=NULL nhưng GIỮ NGUYÊN row", async () => {
    const job = await taoJob({ threadId: "t-mark-once", schedule: ONCE });
    await store.markRun(job.id, "ok");

    const sau = (await store.getJobUnscoped(job.id))!;
    assert.equal(sau.runCount, 1);
    assert.equal(sau.enabled, false, "chạm max_runs phải tự tắt");
    assert.equal(sau.nextRunAt, null, "không còn lượt kế tiếp");
    assert.equal(sau.lastStatus, "ok");
    // Row vẫn còn - khác Hermes/goclaw xoá hẳn, để dashboard còn hiện "đã nhắc xong"
    assert.notEqual(await store.getJobUnscoped(job.id), undefined);
  });

  it("id không tồn tại: no-op, không throw", async () => {
    await assert.doesNotReject(() => store.markRun("khong-ton-tai", "ok"));
  });
});

describe("scheduleOf", () => {
  it("dựng lại đúng ParsedSchedule cho từng kind", async () => {
    const onceJob = await taoJob({ threadId: "t-schedule-once", schedule: ONCE });
    assert.deepEqual(store.scheduleOf((await store.getJobUnscoped(onceJob.id))!, "UTC"), ONCE);

    const everyJob = await taoJob({ threadId: "t-schedule-every" });
    assert.deepEqual(store.scheduleOf((await store.getJobUnscoped(everyJob.id))!, "UTC"), EVERY_30);
  });

  it("cron: timezone rỗng trên row rơi về defaultTimeZone do caller truyền vào", async () => {
    const job = await taoJob({
      threadId: "t-schedule-cron",
      schedule: { kind: "cron", expr: "0 7 * * *", timeZone: "Asia/Ho_Chi_Minh" },
      timezone: "", // job "trôi" theo cấu hình hiện tại thay vì pin cứng
    });
    const schedule = store.scheduleOf((await store.getJobUnscoped(job.id))!, "Europe/Paris");
    assert.deepEqual(schedule, { kind: "cron", expr: "0 7 * * *", timeZone: "Europe/Paris" });
  });

  it("cron: timezone đã pin trên row thì giữ nguyên, không rơi về default", async () => {
    const job = await taoJob({
      threadId: "t-schedule-cron-pinned",
      schedule: { kind: "cron", expr: "0 7 * * *", timeZone: "Asia/Ho_Chi_Minh" },
      timezone: "Asia/Ho_Chi_Minh",
    });
    const schedule = store.scheduleOf((await store.getJobUnscoped(job.id))!, "Europe/Paris");
    assert.deepEqual(schedule, { kind: "cron", expr: "0 7 * * *", timeZone: "Asia/Ho_Chi_Minh" });
  });
});
