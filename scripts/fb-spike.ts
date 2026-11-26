// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 017.1 — spike Facebook cá nhân trên MỘT tài khoản phụ, máy thử.
//
//   npx tsx scripts/fb-spike.ts login    S7: email + mật khẩu (gõ ẩn) → duyệt điện thoại / mã → lưu phiên mã hoá
//   npx tsx scripts/fb-spike.ts listen   S1–S6: kết nối, nhận tin thường + E2EE, gửi thử, đo trùng tin và RAM
//
// Env: FB_LOGIN_BIN, FB_BRIDGE_BIN (mặc định ../bizcity-fb-bridge/dist-win|dist), FB_SPIKE_DIR (mặc định data/fb-spike),
//      FB_SPIKE_EMAIL (không có thì hỏi), FB_SPIKE_PLATFORM (facebook | messenger, mặc định facebook).
// Mật khẩu KHÔNG nhận qua argv / env. Bằng chứng: <dir>/events-<ngày>.jsonl, <dir>/rss.jsonl — đã che cookie / token.
import fs from "node:fs";
import path from "node:path";
import { FbLoginFlow, type FbLoginView } from "../src/facebook/fb-login-flow.js";
import { FbRpcProcess, type FbBridgeEvent } from "../src/facebook/fb-rpc-process.js";
import { cheGiaTri } from "../src/facebook/fb-redact.js";
import { docPhien, ghiPhien, hoi, ramMb, type SpikeSession } from "./fb-spike-session.js";

const WIN = process.platform === "win32";
const DIST = path.resolve(process.cwd(), "..", "bizcity-fb-bridge", WIN ? "dist-win" : "dist");
const LOGIN_BIN = process.env.FB_LOGIN_BIN ?? path.join(DIST, WIN ? "fbchat-login.exe" : "fbchat-login");
const BRIDGE_BIN = process.env.FB_BRIDGE_BIN ?? path.join(DIST, WIN ? "fbchat-bridge-e2ee.exe" : "fbchat-bridge-e2ee");
const DIR = path.resolve(process.env.FB_SPIKE_DIR ?? "data/fb-spike");
const PHIEN = path.join(DIR, "session.enc");
const ngay = () => new Date().toISOString().slice(0, 10);
const ghiDong = (file: string, v: unknown) => fs.appendFileSync(path.join(DIR, file), JSON.stringify({ at: new Date().toISOString(), ...(v as object) }) + "\n");

async function login(): Promise<void> {
  const email = process.env.FB_SPIKE_EMAIL || (await hoi("Email / SĐT Facebook phụ: "));
  const password = await hoi("Mật khẩu (không hiện): ", true);
  const flow = new FbLoginFlow(LOGIN_BIN, { onLog: (l) => console.error("  [login]", l) });
  const t0 = Date.now();
  let v: FbLoginView = await flow.start({ identifier: email, password });
  for (let vong = 0; vong < 8; vong++) {
    console.log(`→ ${v.status}${v.message ? ": " + v.message : ""}`);
    ghiDong("login.jsonl", { s: "S7", status: v.status, message: v.message, fields: v.fields?.map((f) => `${f.type}:${f.id}`) });
    if (v.status === "success" || v.status === "checkpoint" || v.status === "error") break;
    if (v.status === "waiting_approval") {
      await hoi("Duyệt trên điện thoại xong thì bấm Enter… ");
      v = await flow.wait();
      continue;
    }
    const input: Record<string, string> = {};
    for (const f of v.fields ?? []) {
      const goiY = f.options?.length ? "\n" + f.options.map((o, k) => `  ${k + 1}. ${o}`).join("\n") + "\nGõ số thứ tự" : "";
      input[f.id] = await hoi(`${f.name || f.id} (${f.type})${goiY}: `, f.type === "password");
    }
    v = await flow.submit(input);
  }
  if (v.status !== "success" || !flow.result) { await flow.cancel(); process.exitCode = 1; return; }
  const pass = await hoi("Đặt cụm mật mã để khoá file phiên (không hiện): ", true);
  const s: SpikeSession = { uid: flow.result.uid, cookies: flow.result.cookies, nativeSession: flow.result.nativeSession, savedAt: new Date().toISOString() };
  ghiPhien(PHIEN, s, pass);
  ghiDong("login.jsonl", { s: "S7", status: "saved", uid: s.uid, cookieNames: Object.keys(s.cookies), ms: Date.now() - t0 });
  console.log(`Đã lưu phiên mã hoá: ${PHIEN} (uid ${s.uid}, cookie: ${Object.keys(s.cookies).join(", ")})`);
}

async function listen(): Promise<void> {
  const pass = await hoi("Cụm mật mã file phiên (không hiện): ", true);
  const s = docPhien(PHIEN, pass);
  const seenFile = path.join(DIR, "seen.json");
  const seen = new Set<string>(fs.existsSync(seenFile) ? (JSON.parse(fs.readFileSync(seenFile, "utf8")) as string[]) : []);
  const dem: Record<string, number> = {};
  let trung = 0;
  const onEvent = (e: FbBridgeEvent) => {
    dem[e.type] = (dem[e.type] ?? 0) + 1;
    if (e.type === "deviceDataChanged") {
      s.deviceData = (e.data as { deviceData?: string })?.deviceData; // S4: trạng thái thiết bị đi qua RPC, Cell tự mã hoá
      ghiPhien(PHIEN, s, pass);
      ghiDong(`events-${ngay()}.jsonl`, { type: e.type, bytes: s.deviceData?.length ?? 0 });
      return;
    }
    const d = (e.data ?? {}) as { id?: string; threadId?: string | number; chatJid?: string; senderId?: string | number; text?: string };
    const dup = d.id ? seen.has(d.id) : false;
    if (d.id) { if (dup) trung++; seen.add(d.id); }
    ghiDong(`events-${ngay()}.jsonl`, { type: e.type, id: d.id, threadId: d.threadId, chatJid: d.chatJid, senderId: d.senderId, dup, data: cheGiaTri(e.data) });
    if (e.type === "message" || e.type === "e2eeMessage") {
      console.log(`📩 ${e.type}${dup ? " (TRÙNG)" : ""} thread=${d.threadId ?? d.chatJid} từ=${d.senderId}: ${d.text ?? ""}`);
    } else if (e.type !== "raw" && e.type !== "presence" && e.type !== "typing") {
      console.log(`· ${e.type}`);
    }
  };
  const p = new FbRpcProcess({ bin: BRIDGE_BIN, requireCapabilities: ["newClient", "connect", "connectE2EE", "events"], defaultTimeoutMs: 60_000, onEvent, onLog: (l) => console.error("  [bridge]", l), onExit: (c) => console.log(`bridge thoát (${c})`) });
  const hello = await p.start();
  console.log(`bridge ${hello.bridgeVersion}, pid ${p.pid}`);
  await p.call("newClient", { cookies: s.cookies, platform: process.env.FB_SPIKE_PLATFORM ?? "facebook", deviceData: s.deviceData ?? "new", logLevel: "error" });
  let t = Date.now();
  const u = await p.call<{ user?: { id?: string | number; name?: string } }>("connect", undefined, 120_000);
  console.log(`S1 connect: ${Date.now() - t} ms, user ${u.user?.id} ${u.user?.name ?? ""}`);
  ghiDong("rss.jsonl", { s: "S1", connectMs: Date.now() - t });
  t = Date.now();
  try {
    await p.call("connectE2EE", undefined, 120_000);
    console.log(`S2/S3 connectE2EE: ${Date.now() - t} ms (${s.deviceData ? "dùng trạng thái thiết bị đã lưu" : "thiết bị mới"})`);
  } catch (e) {
    console.log(`connectE2EE lỗi: ${(e as Error).message}`);
  }
  const doRam = setInterval(() => { if (p.pid) ghiDong("rss.jsonl", { s: "S6", mb: ramMb(p.pid), events: { ...dem } }); }, 30_000);
  console.log("Lệnh: send <threadId> <chữ> | e2ee <chatJid> <chữ> | status | quit");
  for (;;) {
    const dong = (await hoi("> ")).trim();
    const [lenh, dich, ...chu] = dong.split(" ");
    try {
      if (lenh === "quit") break;
      if (lenh === "status") console.log(await p.call("isConnected"), `RAM ${p.pid ? ramMb(p.pid) : "?"} MB`, dem, `trùng ${trung}`);
      else if (lenh === "send" && dich) console.log(await p.call("sendMessage", { threadId: BigInt(dich), text: chu.join(" ") }));
      else if (lenh === "e2ee" && dich) console.log(await p.call("sendE2EEMessage", { chatJid: dich, text: chu.join(" ") }));
    } catch (e) { console.log(`lỗi: ${(e as Error).message}`); }
  }
  clearInterval(doRam);
  fs.writeFileSync(seenFile, JSON.stringify([...seen]));
  ghiDong("rss.jsonl", { s: "S5", trung, events: dem });
  console.log(`Tổng: ${JSON.stringify(dem)}, tin trùng sau khi nối lại: ${trung}`);
  await p.call("disconnect").catch(() => undefined);
  await p.stop();
}

fs.mkdirSync(DIR, { recursive: true });
const lenh = process.argv[2];
(lenh === "login" ? login() : lenh === "listen" ? listen() : Promise.reject(new Error("dùng: login | listen")))
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((e) => { console.error((e as Error).message); process.exit(1); });
