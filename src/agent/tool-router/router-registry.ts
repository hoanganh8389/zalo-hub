/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 09:53 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1 — registry cho bộ chọn: nạp executor MỘT lần, và các tool do luồng riêng của cell sở hữu.
import { loadExecutorRegistry, type Executor } from "../../executors/executor-registry.js";

let cache: Executor[] | null = null;
export function executorsForRouter(): Executor[] {
  if (!cache) cache = loadExecutorRegistry().executors;
  return cache;
}

/**
 * Luồng riêng đã chạy TRƯỚC bộ chọn và sở hữu các việc này (gửi thay, soạn hợp đồng, vẽ ảnh, tra danh bạ): bộ chọn không chọn lại chúng,
 * tránh một yêu cầu bị làm hai lần. Thêm tool mới thì KHÔNG cần sửa ở đây.
 */
export const ROUTER_EXCLUDE: ReadonlySet<string> = new Set(["send_to_contact", "find_recipient", "compose_contract", "save_contract_template", "create_image"]);
