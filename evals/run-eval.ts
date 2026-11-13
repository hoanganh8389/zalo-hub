import { canTraCuuWeb, kiemTraTienDeTraCuu } from "./preflight-web-search.js";
import { dungEvalEnv } from "./eval-env.js";
import { EVAL_CASES } from "./eval-cases.js";
import { taoFakeZaloApi } from "./fake-zalo-api.js";
import { inBang, type KetQuaCase } from "./eval-report.js";
import { humanRowsOf, levelOfCase, maturityLines, scoreMaturity } from "./knowledge-maturity.js"; // [2026-10-22 05:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 W3 (B10)
import { dungGocNhinDinhDang } from "./eval-formatting-view.js";
import { chamCase, phatHienLuotHong } from "./eval-assert.js";

/**
 * `pnpm eval` - chạy bộ case với MODEL THẬT.
 *
 * Khác `pnpm test` ở mục đích, không phải ở mức độ: test chạy model giả nên đo
 * được chuyện tất định (dây nối, nhánh lỗi, thứ tự). Model giả trả về đúng thứ
 * mình lập trình cho nó trả, nên nó KHÔNG nói được gì về việc model thật có tra
 * cứu thay vì đoán không, hay có tệ đi sau khi mình sửa persona không.
 *
 * Ba ràng buộc sống còn, mỗi cái vá một cách bộ eval có thể tự phản bội mình:
 *
 *   1. KHÔNG BAO GIỜ chạm zca-js thật. `runAgentTurn` nhận `api: API` và các
 *      tool nhóm action gọi thẳng `enqueueSend` - chạy với API thật là bot nhắn
 *      thật cho người thật. Runner TỰ dựng API giả, không nhận từ ngoài.
 *   2. DB TẠM. `setupTestEnv()` chạy TRƯỚC mọi `await import()` động - bẫy đã
 *      ghi trong CLAUDE.md: `database.ts` mở SQLite ở module scope.
 *   3. Khẳng định trên HÀNH VI (gọi tool nào) và TÍNH CHẤT CẤU TRÚC, không trên
 *      câu chữ. Câu chữ dao động giữa các lần chạy, mà một bộ eval đỏ ngẫu
 *      nhiên thì người ta ngừng đọc nó - tức là mất luôn những lần đỏ thật.
 *
 * Đi qua ĐÚNG đường production (`processBatch`) chứ không gọi thẳng
 * `runAgentTurn`: như vậy lớp làm sạch đầu ra (phase 06) và đường gửi cũng nằm
 * trong phép đo, và `fakeApi.tinDaGui` chính là chữ người dùng THẬT SỰ nhận.
 */

const ACC = "eval-acc";
const AGENT = "eval-agent";
// [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G10 — tenant thử cho ca tư vấn (0 = bỏ qua các ca đó)
const TENANT_THU = Number(process.env.EVAL_TENANT_ID ?? 0);

async function main(): Promise<void> {
  const env = dungEvalEnv();
  if (!env.ok) {
    console.error(`\n${env.loi}\n`);
    process.exit(1);
  }

  // Lọc tập con: `EVAL_ONLY=ngay-gio,tra-cuu pnpm eval`. Mỗi lượt là token
  // thật, nên lúc sửa một case hay thử một giả thuyết thì chạy cả bộ là phí.
  const chiChay = (process.env.EVAL_ONLY ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const danhSach = chiChay.length > 0 ? EVAL_CASES.filter((c) => chiChay.includes(c.ten)) : EVAL_CASES;

  if (danhSach.length === 0) {
    console.error(`\nEVAL_ONLY="${chiChay.join(",")}" không khớp case nào.`);
    console.error(`Có: ${EVAL_CASES.map((c) => c.ten).join(", ")}\n`);
    process.exit(1);
  }

  // In rõ NGUỒN cấu hình: đọc nhầm nguồn là đo nhầm hệ thống, mà nhìn tên model
  // thôi thì không biết nó đến từ dashboard hay từ .env
  const nguon = env.llm.tuDb.length > 0 ? `dashboard: ${env.llm.tuDb.join(", ")}` : "chỉ .env";
  console.log(`Model: ${env.llm.model} (${env.llm.provider}) - nguồn ${nguon}`);
  console.log(`DB tạm: ${env.dataDir}`);
  console.log(`Số case: ${danhSach.length}${chiChay.length > 0 ? ` (lọc từ ${EVAL_CASES.length})` : ""}\n`);

  // Import ĐỘNG, sau setupTestEnv
  const toolSettings = await import("../src/config/runtime-tool-settings.js");

  // Chép cấu hình TRA CỨU từ DB thật sang DB tạm. Không chép thì eval rơi về
  // DuckDuckGo trong khi bot thật chạy Brave - đo một stack khác hẳn, và ngày
  // DuckDuckGo bị chặn thì mọi case nghiên cứu đỏ vì lý do sai.
  // Xem `read-real-search-settings.ts`.
  const traCuu = env.traCuu;
  if (traCuu.braveApiKey) await toolSettings.updateSearchSettings({ braveApiKey: traCuu.braveApiKey });
  if (traCuu.provider === "brave" || traCuu.provider === "duckduckgo") {
    await toolSettings.updateSearchSettings({ provider: traCuu.provider });
  }
  const nhaTraCuu = toolSettings.getSearchSettings().provider;
  console.log(
    `Tra cứu: ${nhaTraCuu}${traCuu.tuDb.length > 0 ? ` - nguồn dashboard: ${traCuu.tuDb.join(", ")}` : " - mặc định"}`,
  );

  // Tiền đề: tra cứu phải còn sống, nếu không thì bảng kết quả nói dối
  if (danhSach.some(canTraCuuWeb)) {
    const { searchWeb } = await import("../src/shared/web-search-providers.js");
    const braveKey = nhaTraCuu === "brave" ? toolSettings.getBraveApiKey() : undefined;
    const tienDe = await kiemTraTienDeTraCuu(
      async (query) => (await searchWeb(query, { maxResults: 5, braveApiKey: braveKey })).length,
      nhaTraCuu,
    );
    if (!tienDe.ok) {
      console.error(`\n${tienDe.loi}\n`);
      process.exit(1);
    }
  }

  const accountStore = await import("../src/config/account-store.js");
  const agentStore = await import("../src/config/agent-store.js");
  const threadStore = await import("../src/conversation/thread-store.js");
  const traceStore = await import("../src/agent/agent-trace-store.js");
  const processor = await import("../src/zalo/message-turn-processor.js");
  const database = await import("../src/conversation/database.js");
  const memoryStore = await import("../src/conversation/memory-store.js");
  const historyStore = await import("../src/conversation/history-store.js");
  const { cleanupTestEnv } = await import("../src/shared/test-env-setup.js");
  const { ThreadType } = await import("zca-js");
  // Chính hằng số production dùng để nhắn báo lỗi - so bằng nguồn thật, không
  // dò chữ tự chế
  const { TECHNICAL_ERROR_REPLY, LOI_THEO_LOAI } = await import(
    "../src/zalo/send-reply-in-parts.js"
  );
  const { STEP_LIMIT_REPLY } = await import("../src/agent/agent-loop.js");
  // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G10 — cửa test MCP (ca tư vấn)
  const hubMcp = await import("../src/brain-core/mcp/hub-mcp-client.js");
  const siteTools = await import("../src/brain-core/mcp/site-tools.js");

  await accountStore.createAccount({ id: ACC, label: "Eval" });
  await agentStore.createAgent({ id: AGENT, name: "Agent eval" });

  const ketQua: KetQuaCase[] = [];
  /** Tổng số lời gọi API - CHỨNG MINH mọi thứ đi qua API giả, không ra Zalo thật */
  let tongLoiGoiApi = 0;

  try {
    // TUẦN TỰ, không song song: chạy song song vừa đụng rate limit của router
    // vừa làm bảng kết quả khó đọc khi có case đỏ
    for (const c of danhSach) {
      // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G10 — ca tư vấn cần tenant thử (model mặc định của tenant); thiếu ⇒ bỏ qua có báo, không chạy nửa vời
      if (c.mcpGia && !(TENANT_THU > 0)) {
        console.log(`Bỏ qua ${c.ten}: cần EVAL_TENANT_ID=<key tenant thử> (ca tư vấn chạy như chủ của tenant, MCP giả).`);
        continue;
      }
      const threadId = `t-${c.ten}`;
      process.stdout.write(`Đang chạy ${c.ten}... `);

      await agentStore.updateAgent(AGENT, {
        persona: c.persona ?? "",
        disabledTools: c.disabledTools ?? [],
      });
      await threadStore.recordThreadActivity({
        accountId: ACC,
        threadId,
        threadType: c.laNhom ? 1 : 0,
        displayName: "Eval",
        lastSenderName: "Người dùng eval",
      });

      // Gieo điều bot "đã nhớ" từ trước. Xóa sạch trước mỗi case để case này
      // không thấy fact case kia vừa ghi - DB tạm dùng chung cả lượt chạy.
      await database.getDb().exec("DELETE FROM memories");
      for (const noiDung of c.factCoSan ?? []) {
        await memoryStore.saveMemoryFact({
          accountId: ACC,
          subjectId: "eval-user",
          content: noiDung,
          learnedInThreadId: threadId,
          learnedInGroup: Boolean(c.laNhom),
        });
      }

      // Gieo LỊCH SỬ có sẵn. Thread trắng là bối cảnh KHÔNG giống bot thật:
      // model bắt chước rất mạnh cách trình bày của chính nó ở lượt trước, nên
      // ca nào muốn đo sức bền của luật trước lịch sử cũ phải dựng lịch sử đó.
      for (const tin of c.lichSuTruoc ?? []) {
        await historyStore.appendMessage(ACC, threadId, { role: tin.role, content: tin.content });
      }

      const fake = taoFakeZaloApi();
      const goc = { ...(await accountStore.getAccount(ACC))!, agentId: AGENT };
      // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G10 — ca tư vấn: chủ của tenant thử (owner agent bật) + site MCP giả qua cửa test của hub-mcp-client
      const config = c.mcpGia
        ? {
            ...goc,
            tenantId: TENANT_THU,
            ownerUserId: "eval-user",
            ownerAgent: { enabled: true, principal: { userHash: "e7a1".repeat(16), modes: ["stock", "automation", "sales", "orders", "customers", ...(c.soTaiLieu ? ["notebook"] : [])], uidVerifiedAt: null }, capture: { files: false, remember: false }, ownerKnowledgeRef: "", staff: [] },
          } as typeof goc
        : goc;
      if (c.mcpGia) {
        const gia = c.mcpGia;
        siteTools.resetSiteToolsCacheForTest();
        // [2026-10-18 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-6 — sổ tài liệu của chủ (gói doc_index theo user_hash), qua đúng bộ làm sạch của cell
        if (c.soTaiLieu) {
          const packs = await import("../src/brain-core/packs/store.js");
          const items = await import("../src/brain-core/packs/pack-items.js");
          await packs.replacePack(TENANT_THU, ACC, { kind: "doc_index", userHash: "e7a1".repeat(16), version: "eval", asOf: new Date().toISOString(), items: items.cleanPackItems("doc_index", c.soTaiLieu) });
        }
        hubMcp.setHubMcpFetchForTest((async (_u: string | URL | Request, init?: RequestInit) => {
          const body = JSON.parse(String(init?.body)) as { method?: string; params?: { name?: string; arguments?: Record<string, unknown> } };
          const result = body.method === "tools/list" ? { tools: gia.tools } : { structuredContent: { success: true, data: gia.call(body.params?.name ?? "", body.params?.arguments ?? {}) } };
          return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200, headers: { "content-type": "application/json" } });
        }) as typeof fetch);
      }
      const batch = [
        {
          accountId: ACC,
          threadId,
          threadType: (c.laNhom ? ThreadType.Group : ThreadType.User) as number,
          isGroup: Boolean(c.laNhom),
          senderId: "eval-user",
          senderName: "Người dùng eval",
          text: c.tinNhan,
          images: [],
          msgId: `m-${c.ten}`,
          cliMsgId: `c-${c.ten}`,
          isSelf: false,
          mentionsMe: true,
          rawData: {},
        },
      ];

      const batDau = Date.now();
      let loiChay: string | null = null;
      // [2026-10-22 11:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B21 — env riêng của ca (vd QUEST=on), trả lại như cũ sau lượt
      const envCu = Object.fromEntries(Object.keys(c.env ?? {}).map((k) => [k, process.env[k]]));
      for (const [k, v] of Object.entries(c.env ?? {})) process.env[k] = v;
      try {
        // KHÔNG truyền `resolveModel` -> dùng model THẬT
        await processor.processBatch(config, fake.api, batch as never);
      } catch (err) {
        loiChay = err instanceof Error ? err.message : String(err);
      } finally {
        for (const [k, v] of Object.entries(envCu)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      }
      const giay = (Date.now() - batDau) / 1000;

      const luot = (await traceStore.getRecentTurns(ACC, threadId, 1))[0];
      const steps = luot ? await traceStore.getTurnTrace(luot.id) : [];
      const toolDaGoiKemArgs = steps.flatMap((s) => s.toolCalls);
      const toolDaGoi = toolDaGoiKemArgs.map((t) => t.name);
      const traLoi = fake.tinDaGui.join("\n");

      // `processBatch` BẮT lỗi rồi nhắn câu báo lỗi thay vì ném, nên `loiChay`
      // gần như luôn null - phải tự dò lượt hỏng, nếu không thì case xanh đúng
      // lúc hệ thống chết (xem `phatHienLuotHong`)
      const hong =
        loiChay ??
        phatHienLuotHong({
          tokens: luot?.totalTokens ?? 0,
          traLoi,
          // STEP_LIMIT_REPLY là câu bot trả khi vòng lặp cụt VÀ lượt chốt
          // cũng chết - thiếu nó thì case chỉ kiểm định dạng sẽ ĐẠT trong khi
          // lượt vừa thất bại hoàn toàn và tiêu tiền thật (token > 0 nên vế
          // thứ hai của `phatHienLuotHong` cũng không bắt được)
          cauLoiHeThong: [TECHNICAL_ERROR_REPLY, STEP_LIMIT_REPLY, ...Object.values(LOI_THEO_LOAI)],
        });

      // S127-B21: what the turn recorded about the Orchestrator's door (agent_turns.meta)
      let meta: Record<string, unknown> | null = null;
      if (luot) {
        const r = await database.getDb().get<{ meta: string | null }>("SELECT meta FROM agent_turns WHERE id = ?", [luot.id]).catch(() => undefined);
        try {
          meta = r?.meta ? (JSON.parse(r.meta) as Record<string, unknown>) : null;
        } catch {
          meta = null;
        }
      }
      const cham = chamCase(c, {
        meta,
        toolDaGoi,
        toolDaGoiKemArgs,
        traLoi,
        // Định dạng THẬT SỰ tới Zalo. `traLoi` là chữ trần sau khi dịch nên
        // không đo được in đậm - xem `eval-formatting-view.ts`.
        dinhDang: dungGocNhinDinhDang(fake.tinKemDinhDang),
        loiChay: hong,
      });
      ketQua.push({
        ten: c.ten,
        dat: cham.dat,
        lyDoHong: cham.lyDoHong,
        toolDaGoi,
        tokens: luot?.totalTokens ?? 0,
        giay,
        traLoi,
      });
      tongLoiGoiApi += fake.loiGoi.length;
      if (c.mcpGia) hubMcp.setHubMcpFetchForTest(null); // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G10 — trả cửa MCP về như cũ
      console.log(cham.dat ? "ĐẠT" : "HỎNG");
    }
  } finally {
    await database.closeDatabase();
    cleanupTestEnv(env.dataDir);
  }

  inBang(ketQua);
  // [2026-10-22 05:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 W3 (B10) — knowledge cases ran ⇒ the L0–L4 report (machine + the human sheet of KNOWLEDGE_SHEET, if any)
  if (ketQua.some((r) => levelOfCase(r.ten) !== null)) {
    const { readFileSync, writeFileSync, mkdirSync } = await import("node:fs");
    let human: ReturnType<typeof humanRowsOf> = [];
    if (process.env.KNOWLEDGE_SHEET) {
      try {
        human = humanRowsOf(JSON.parse(readFileSync(process.env.KNOWLEDGE_SHEET, "utf8")));
      } catch (err) {
        console.log(`KNOWLEDGE_SHEET không đọc được (${err instanceof Error ? err.message : String(err)}) - chỉ chấm lớp máy`);
      }
    }
    const km = scoreMaturity(ketQua.map((r) => ({ ten: r.ten, dat: r.dat })), human, new Date().toISOString(), process.env.EVAL_TENANT_ID ? `tenant:${process.env.EVAL_TENANT_ID}` : undefined);
    console.log(`\n${maturityLines(km).join("\n")}`);
    mkdirSync("evals/out", { recursive: true });
    const file = `evals/out/knowledge-maturity-${km.run_at.slice(0, 19).replace(/[:T]/g, "-")}.json`;
    writeFileSync(file, JSON.stringify(km, null, 2));
    console.log(`  báo cáo: ${file} (nhập vào TwinChat › Journal › Bản đồ › Trợ lý biết tới đâu)`);
  }
  // Bằng chứng cho ràng buộc số 1. Con số này đến từ API GIẢ, nên nó vừa nói
  // "có bấy nhiêu lời gọi Zalo" vừa nói "tất cả đều bị chặn tại đây"
  console.log(`\n${tongLoiGoiApi} lời gọi Zalo, tất cả vào API giả - không tin nào ra Zalo thật.`);
  process.exit(ketQua.some((r) => !r.dat) ? 1 : 0);
}

void main();
