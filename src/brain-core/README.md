# brain-core (data plane, PHASE-0.81)

Phạm vi: mọi lời gọi provider do cell khởi tạo cho tenant (chọn model, trần token, gọi OpenRouter bằng khoá nền tảng), snapshot quyền thương mại (C-1), platform config (C-2), usage có chi phí (C-3), notebook lưu tại cell + truy xuất (C-4), persona mặc định (C-9), trace lượt (C-7).
Luật R-BC-1: provider call của tenant CHỈ nằm ở đây; `src/agent/*` chỉ gọi qua `index.ts`. Không đọc/ghi config hay raw ngược về site; site là owner (R-GURU-SOURCE).
Không lưu văn bản prompt/instruction/chunk vào trace hay log (R-BC-10). Log prefix `brain-core`.
Hợp đồng: `docs/PHASE-0.81-BRAIN-CORE-SMALL-WIN/01-CONTRACTS.md`; fixture `contracts/fixtures/s81/`.
