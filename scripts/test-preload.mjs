// Preload cho `pnpm test`: vài test import env.ts trước khi gọi setupTestEnv().
// Không có khóa này thì clone sạch (chưa có .env) đỏ nhiều file test dù code đúng.
process.env.CREDENTIALS_ENCRYPTION_KEY ??= "0".repeat(64);
// [2026-10-18 11:10 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER: bộ chọn tool gọi thêm một lượt model nhỏ. Test kịch bản dùng model giả có sẵn câu trả lời từng bước ⇒ một lời gọi thừa làm lệch kịch bản.
// Test của CHÍNH bộ chọn (src/agent/tool-router) gọi thẳng hàm, và tự đặt / khôi phục TOOL_ROUTER khi cần.
process.env.TOOL_ROUTER ??= "off";
// [2026-10-19 03:19 PM Johnny Chu - Chu Hoàng Anh] doc 122 W2: lớp ý định gọi thêm một lượt model nhỏ + thu hẹp bộ tool ⇒ test kịch bản mặc định tắt; test của lớp này tự đặt `on` khi cần.
process.env.TOOLSET ??= "off";
process.env.MODEL_CATALOG ??= "off"; // doc 122 W6: không gọi OpenRouter /models trong test
process.env.QUEST ??= "off"; // PHASE-0.125 Q1: việc nền — test của lớp này tự đặt `on`
process.env.CLARIFY ??= "off"; // doc 122 W3: thẻ làm rõ — test của lớp này tự đặt `on`
