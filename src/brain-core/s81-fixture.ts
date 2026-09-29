import fs from "node:fs";
import path from "node:path";
import { s81Dir } from "../../contracts/checksum.js";

/** Đọc một fixture hợp đồng PHASE-0.81 (`contracts/fixtures/s81/<name>.json`) - chỉ cho test. Bản sao sâu, sửa thoải mái. */
export function s81Fixture<T = Record<string, unknown>>(name: string): T {
  return JSON.parse(fs.readFileSync(path.join(s81Dir(), `${name}.json`), "utf8")) as T;
}

type Req = { request: { body: Record<string, unknown> } };

/** Thân `request.body` của fixture */
export function s81Body<T extends object = Record<string, unknown>>(name: string): T {
  return (s81Fixture<Req>(name).request.body as unknown) as T;
}
