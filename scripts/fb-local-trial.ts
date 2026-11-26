// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 017.8 — chạy thử Facebook cá nhân ĐẦU CUỐI trên máy dev: script này đóng vai site (Zalo Brain)
// gọi vào Cell thật (container, cổng 3911) qua đúng các route /wp/* mà Hub dùng; Hub giả (mock-hub, cổng 3990) ghi lại mọi sự kiện Cell đẩy lên.
//
//   docker compose -f d:\projects\fb017-local\docker-compose.yml up -d
//   npx tsx scripts/fb-local-trial.ts d:\projects\fb017-local\.env
//
// Làm: khai nhận Facebook (config_bundle 1.3) → tạo nick (nếu chưa có) → đăng nhập email + mật khẩu (gõ ẩn) → duyệt / mã → chờ "đã kết nối"
// → in tin vào (đọc từ Hub giả) → `send <uid người nhận> <chữ>` gửi ra · `status` · `quit`. Mật khẩu chỉ đi trong một request tới Cell cục bộ.
import fs from "node:fs";
import { hoi } from "./fb-spike-session.js";

const envFile = process.argv[2] ?? "../fb017-local/.env";
const kv = Object.fromEntries(fs.readFileSync(envFile, "utf8").split(/\r?\n/).filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const CELL = process.env.CELL_URL ?? "http://127.0.0.1:3911";
const HUB = process.env.MOCK_HUB_URL ?? "http://127.0.0.1:3990";
const KEY = Number(process.env.TRIAL_KEY_ID ?? 901);
const ACC = process.env.TRIAL_ACCOUNT_ID ?? "1711190000001";
const H = { authorization: `Bearer ${kv.CELL_SECRET}`, "x-bizcity-key-id": String(KEY), "x-bizcity-client-instance": `b2i_${KEY}`, "x-bizcity-request-id": "", "content-type": "application/json" };

async function cell<T = Record<string, unknown>>(method: string, path: string, body?: unknown, ms = 220_000): Promise<{ status: number; j: T }> {
  const r = await fetch(CELL + path, { method, headers: { ...H, "x-bizcity-request-id": `trial-${Date.now()}` }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  return { status: r.status, j: (await r.json().catch(() => ({}))) as T };
}

type Login = { status: string; message?: string; fields?: { id: string; type: string; name?: string; options?: string[] }[]; uid?: string };

async function dangNhap(): Promise<boolean> {
  const identifier = process.env.FB_TRIAL_EMAIL || (await hoi("Email / SĐT Facebook phụ: "));
  let pass = await hoi("Mật khẩu (không hiện): ", true);
  let r = await cell<{ login?: Login; code?: string; message?: string }>("POST", `/wp/accounts/${ACC}/fb-login`, { action: "start", identifier, password: pass });
  pass = "";
  for (let i = 0; i < 8; i++) {
    const l = r.j.login;
    if (!l) { console.log(`✖ ${r.status} ${r.j.code ?? ""} ${r.j.message ?? ""}`); return false; }
    console.log(`→ ${l.status}${l.message ? ": " + l.message : ""}`);
    if (l.status === "success") return true;
    if (l.status === "checkpoint" || l.status === "error") return false;
    if (l.status === "waiting_approval") {
      await hoi("Duyệt trên điện thoại xong thì bấm Enter… ");
      r = await cell("POST", `/wp/accounts/${ACC}/fb-login`, { action: "wait" });
      continue;
    }
    const input: Record<string, string> = {};
    for (const f of l.fields ?? []) {
      // Lựa chọn hiện có đánh số; gõ số hoặc chữ (Cell tự khớp đúng lựa chọn)
      const goiY = f.options?.length ? "\n" + f.options.map((o, k) => `  ${k + 1}. ${o}`).join("\n") + "\nGõ số thứ tự" : "";
      input[f.id] = await hoi(`${f.name || f.id} (${f.type})${goiY}: `);
    }
    r = await cell("POST", `/wp/accounts/${ACC}/fb-login`, { action: "submit", input });
  }
  return false;
}

async function main(): Promise<void> {
  const v = Math.floor(Date.now() / 1000);
  const cfg = await cell<{ ok?: boolean; ignored?: string[] }>("PUT", "/wp/config", { contract: "zalo-hub-bridge/1.3", version: v, key_id: KEY, accounts: [], accepts_platforms: ["facebook_personal"] });
  console.log(`config_bundle 1.3 accepts_platforms: ${cfg.status} ${cfg.j.ok ? "ok" : JSON.stringify(cfg.j)}`);

  const list = await cell<{ accounts: { id: string; status: string; platform?: string }[] }>("GET", "/wp/accounts");
  let acc = list.j.accounts?.find((a) => a.id === ACC);
  if (!acc) {
    const c = await cell<{ ok?: boolean; account?: { id: string; status: string }; code?: string }>("POST", "/wp/accounts", { label: "Facebook thử", account_id: ACC, platform: "facebook_personal", contract: "zalo-hub-bridge/1.3" });
    if (!c.j.ok) { console.log(`✖ tạo nick: ${c.status} ${JSON.stringify(c.j)}`); return; }
    acc = c.j.account!;
  }
  console.log(`nick ${ACC}: ${acc.status}`);
  if (acc.status !== "connected") {
    if (!(await dangNhap())) return;
    for (let i = 0; i < 30; i++) {
      const d = await cell<{ facebook?: { connected?: boolean; e2ee_ready?: boolean; last_error?: string | null } }>("GET", `/wp/diagnostics?accountId=${ACC}`, undefined, 10_000);
      if (d.j.facebook?.connected) { console.log(`✔ đã kết nối Messenger · E2EE ${d.j.facebook.e2ee_ready ? "sẵn sàng" : "chưa"}`); break; }
      if (i === 29) console.log(`… chưa kết nối: ${d.j.facebook?.last_error ?? "?"} (xem: docker compose logs -f cell)`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  let daIn = 0;
  const timer = setInterval(async () => {
    try {
      // Bản ghi của mock-hub: `event` = TÊN sự kiện, nội dung nằm ở `body` (chạy thật 2026-11-24: đọc nhầm `event` ⇒ không in gì)
      const e = (await (await fetch(`${HUB}/__mock/events`)).json()) as { events: { event: string; body: Record<string, unknown> }[] };
      for (const x of e.events.slice(daIn)) {
        const ev = x.body ?? {};
        if (x.event !== "inbound_forward") continue;
        const ai = ev.is_self === 1 ? (ev.origin === "crm" ? "nhân viên (CRM) gửi" : "nick này tự gửi") : "khách nhắn";
        console.log(`\n📩 ${ev.platform ?? "zalo"}${ev.e2ee ? " E2EE" : ""} · ${ai} · thread ${ev.thread_id} · uid người kia ${ev.from_user_id}: ${ev.message_text}`);
      }
      daIn = e.events.length;
    } catch { /* hub giả tắt */ }
  }, 2000);
  console.log("Lệnh: send <uid người nhận> <chữ> | status | quit   (uid lấy từ dòng 📩 'thread …')");
  for (;;) {
    const dong = (await hoi("> ")).trim();
    const [lenh, dich, ...chu] = dong.split(" ");
    if (lenh === "quit") break;
    if (lenh === "status") console.log(JSON.stringify((await cell("GET", `/wp/diagnostics?accountId=${ACC}`, undefined, 10_000)).j.facebook ?? {}));
    else if (lenh === "send" && dich) {
      const r = await cell("POST", "/wp/outbound", { account_id: ACC, recipient: dich, text: chu.join(" "), idempotency_key: `trial-${Date.now()}` }, 60_000);
      console.log(`${r.status} ${JSON.stringify(r.j)}`);
    }
  }
  clearInterval(timer);
}

main().then(() => process.exit(0)).catch((e) => { console.error((e as Error).message); process.exit(1); });
