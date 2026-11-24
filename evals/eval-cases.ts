/**
 * Bộ case eval chạy MODEL THẬT - chỗ gom các nhóm case lại.
 *
 * Ban đầu để chung một file (mỗi case ~15 dòng, tách nhỏ là vụn vặt) kèm hẹn
 * "tách khi vượt 200 dòng". Thêm nhóm memory thì chạm 255 dòng nên tách thật,
 * chia theo VIỆC ĐANG ĐO chứ không chia đều số dòng: dùng tool, cách nói
 * chuyện, trí nhớ.
 *
 * TẮT TOOL ĐẮT TIỀN theo từng case (`create_image`, `create_word_document`,
 * `create_excel_file`) ở những case không cần chúng. Hai lý do, lý do thứ hai
 * mới là chính:
 *
 *   - Tiền: một lần gọi vẽ ảnh là tiền thật và 60-135 giây chờ.
 *   - ĐỘ ĐÚNG của phép đo: case "định dạng" hỏi "lập bảng so sánh" mà để
 *     `create_excel_file` bật thì model rất có thể đi tạo file Excel và trả về
 *     một câu ngắn "đã gửi file" - lúc đó khẳng định "text cuối không còn
 *     markdown" xanh mà chẳng đo được gì.
 */
import type { EvalCase } from "./eval-case-type.js";
import { CASE_TOOL } from "./eval-cases-tool.js";
import { CASE_CACH_NOI } from "./eval-cases-cach-noi.js";
import { CASE_MEMORY } from "./eval-cases-memory.js";
import { CASE_TU_VAN } from "./eval-cases-tu-van.js";
import { CASE_SECOND_BRAIN } from "./eval-cases-second-brain.js"; // [2026-10-18 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-6
import { CASE_BRAIN_ROUTE } from "./eval-cases-brain-route.js"; // [2026-10-22 01:07 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 S126-M3 (doc 05 §4)
import { CASE_KNOWLEDGE_LADDER } from "./eval-cases-knowledge-ladder.js"; // [2026-10-22 02:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 W3 — L0–L4 machine layer (doc 50)
import { CASE_LEDGER_ACI } from "./eval-cases-ledger-aci.js"; // [2026-10-21 12:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 §5)
import { CASE_AGENTIC } from "./eval-cases-agentic.js";
import { CASE_JOURNAL } from "./eval-cases-journal.js"; // [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B7 — brain-api ladder: index hit · nothing anywhere · door missing // [2026-10-22 11:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B21
import { CASE_TURN_CONTEXT } from "./eval-cases-turn-context.js"; // [2026-10-24 03:22 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B9 — Turn Context S1 / S2 on a real model
import { CASE_OUTREACH } from "./eval-cases-outreach.js"; // [2026-10-17 12:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B8 // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G10

export const EVAL_CASES: EvalCase[] = [...CASE_TOOL, ...CASE_CACH_NOI, ...CASE_MEMORY, ...CASE_TU_VAN, ...CASE_OUTREACH, ...CASE_SECOND_BRAIN, ...CASE_LEDGER_ACI, ...CASE_BRAIN_ROUTE, ...CASE_KNOWLEDGE_LADDER, ...CASE_AGENTIC, ...CASE_JOURNAL, ...CASE_TURN_CONTEXT];
