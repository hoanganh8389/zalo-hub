import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, describe, it } from "node:test";

/**
 * ENV_FILE (docker-compose mount thư mục ./env → /config): đổi .env chỉ cần restart, không tạo lại container.
 * `env.ts` nạp file lúc import nên mỗi ca chạy trong MỘT TIẾN TRÌNH CON để có môi trường sạch.
 */
let dir: string;
const SRC = path.resolve(import.meta.dirname, "env.ts");

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "zalo-hub-envfile-"));
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

function chay(extraEnv: Record<string, string>) {
  // cwd = thư mục trống: không có ./.env nào để nạp nhầm
  const script = `import(${JSON.stringify(pathToFileURL(SRC).href)}).then((m)=>{console.log(JSON.stringify({cell:m.env.CELL_ID,store:m.env.STORE_DRIVER}))}).catch((e)=>{console.error("ERR:"+e.message);process.exit(3)})`;
  const cwd = fs.mkdtempSync(path.join(dir, "cwd-"));
  const clean: NodeJS.ProcessEnv = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: "test", DATA_DIR: path.join(dir, "data"), CREDENTIALS_ENCRYPTION_KEY: "ab".repeat(32) };
  return spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), "-e", script], { cwd, env: { ...clean, ...extraEnv }, encoding: "utf8" });
}

describe("ENV_FILE", () => {
  it("nạp .env từ đường dẫn ENV_FILE (thư mục mount), không cần env_file của Compose", () => {
    const f = path.join(dir, "ok.env");
    fs.writeFileSync(f, "CELL_ID=zh-tu-file\nSTORE_DRIVER=sqlite\n");
    const r = chay({ ENV_FILE: f });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout.trim().split("\n").pop()!), { cell: "zh-tu-file", store: "sqlite" });
  });

  it("ĐÃ đặt ENV_FILE mà không đọc được ⇒ ngã rõ ràng, không im lặng chạy bằng mặc định zh-local-1", () => {
    const r = chay({ ENV_FILE: path.join(dir, "khong-ton-tai.env") });
    assert.equal(r.status, 3);
    assert.match(r.stderr, /Không đọc được ENV_FILE=.*khong-ton-tai\.env/);
    assert.match(r.stderr, /uid 1000/);
  });

  it("không đặt ENV_FILE và không có .env ⇒ như cũ: dùng môi trường OS và mặc định", () => {
    const r = chay({});
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout.trim().split("\n").pop()!).cell, "zh-local-1");
  });

  it("biến đã có sẵn trong môi trường OS THẮNG file (loadEnvFile không ghi đè) - vì thế Compose không được dùng env_file cùng ENV_FILE", () => {
    const f = path.join(dir, "override.env");
    fs.writeFileSync(f, "CELL_ID=tu-file\n");
    const r = chay({ ENV_FILE: f, CELL_ID: "tu-os" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout.trim().split("\n").pop()!).cell, "tu-os");
  });
});
