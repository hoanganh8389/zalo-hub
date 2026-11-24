# Phiên bản file của cell — tài liệu kỹ thuật v1 (R-FILE-VERSION)

<!-- [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 — tiêu chuẩn + hướng dẫn + hợp đồng cho mọi luồng tạo file của cell. -->

> Luật: [R-FILE-VERSION](../../../docs/rules/PHASE-0-RULE-FILE-VERSION.md) (FV-1…FV-11). Phương án + checklist: [doc 82 §13](../../../core/channel-gateway/docs/PHASE-0.120-CELL-OUTREACH-CONTACTS/82-CONTRACT-FROM-SAMPLE-FILE.md). Hợp đồng: `file-version@1.0.0`, `cell-output@1.1.0` — fixture [`contracts/fixtures/fv/`](../../contracts/fixtures/fv/).

## 1. Bản đồ mã

| Phần | Tệp | Làm gì |
|---|---|---|
| Tên | `src/file-versions/version-name.ts` | `rootOf`, `versionedName(name, v, at, tz)`, `versionStamp`, `versionWhen` (FV-2) |
| Sổ | `src/file-versions/version-store.ts` | `createVersionStore(dir)`: `start` · `append` · `read` · `bySha` · `byName` · `latestInThread` · `markSent` (FV-3). Tệp JSON dưới `data/file-versions/<account>/`, không bảng DB |
| Ghi chung | `src/file-versions/version-record.ts` | `versionStoreFor(account)`, `recordDelivered()` — cổng giao file chung gọi (FV-1, FV-6) |
| Chữ | `src/file-versions/version-text.ts` | `historyBlock()` + `KEEP_PRIOR_EDITS_RULE` (FV-4/5), `versionNote()` (FV-7), `historyListCopy()`, `versionHeadline()`, `diffParagraphs()` |
| Lệnh | `src/file-versions/version-commands.ts` · `src/agent/file-version-flow.ts` | "lịch sử sửa" / "gửi bản vN" / "sửa từ bản vN …" (FV-8) |
| So Excel (v1.1) | `src/file-versions/version-xlsx-diff.ts` | `diffXlsx(prev, next)`: ô đổi `Sheet!B3` từ → sang (≤ 20 liệt kê + tổng), dòng / sheet thêm, bỏ; giá trị hiển thị qua `cellText`. `diffAgainst(ext, …)` chọn .docx đoạn / .xlsx ô |
| Bản chủ sửa tay (v1.1) | `src/file-versions/version-hand-edit.ts` | `detectHandEdit` (byte lạ + tên gốc trùng, `store.findRoot`) · `askHandEdit` (một câu, chờ 30 phút) · `answerHandEdit` ("đúng" ⇒ `owner_edit`, "không phải" ⇒ họ mới). Nối ở `agent-loop` (lời nhận file + trước các luồng) và `contract-flow` (soạn lại từ file sửa tay ⇒ tự nối) |
| Thư ký nhóm (luồng mẫu theo NHÓM, v1.2) | `src/agent/group-secretary/group-compile-run.ts` · `group-compile.ts` | <!-- [2026-10-19 11:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W4 --> FV-12: họ theo nhóm (thread `<acc>:grp:<gid>`, `FamilyRecord.group`) ⇒ chủ + người được giao cùng sửa một tài liệu; FV-13: `VersionEntry.workpack` {hash, coverage, requested_by{label,tier}, facts} + nguyên liệu `data/group-workpacks/<acc>/<họ>.json` ⇒ "cập nhật" chỉ đọc tin sau mốc; ghi đủ TRƯỚC khi `deliverFile` (cùng byte ⇒ cổng chung bỏ qua); lượt trong nhóm ⇒ MCP `group.product.record`, lượt chủ 1-1 ⇒ `cell-output.version.group` ⇒ tag `grp-<gid>` |
| Hợp đồng (luồng mẫu) | `src/agent/contract-flow.ts` | ghi đầy đủ trước khi giao; `valuesPrompt(…, history)` / `draftPrompt(…, history)` |
| Cổng giao file | `src/agent/tools/deliver-generated-file.ts` | `recordDelivered()` TRƯỚC khi gửi |
| Dòng sổ web | `src/agent/cell-chat/zalo-file-recorder.ts` → `cell-output@1.1.0.version` | site: `class-twin-agent-turn-complete-rest.php::file_version()`, `class-journal-output-listener.php` (summary/card/tags) |
| Kho riêng tư | site `class-twin-cell-output-store.php` (`PRIVATE_KINDS`, `store_private`) | tài liệu có phiên bản ⇒ `BizCity_KG_Private_File_Store`, mã `TL-…`, không hạn mức (FV-9) |
| Model chính | `agent-loop.ts` → `axis.fileHistoryNote` → `owner-agent-prompt.ts` | file đang làm ≤ 60 phút + câu nói tới sửa/file ⇒ khối lịch sử ≤ 2 500 ký tự (FV-4) |
| Đã gửi cho ai | `agent/tools/outreach-tools.ts` (`approve_outbound`) | `markSent(sha, tên)` khi gửi thật |
| Web | `modules/twinchat/ui/src/components/journal/JournalRegisterView.tsx` | "Nhóm theo phiên bản", nhãn `v3 · 3 bản`, mở xem từng bản (FV-10) |

## 2. Hợp đồng

### `file-version@1.0.0` (nội bộ cell)

```jsonc
// data/file-versions/<account>/<family>.json
{ "contract": "file-version@1.0.0", "family": "fv_<12 hex>", "root": "tên gốc không đuôi phiên bản", "ext": "docx",
  "thread": "<account>:<thread>", "created_at": "ISO", "updated_at": "ISO",
  "versions": [ { "v": 1, "parent_v": null, "file_name": "…", "sha": "sha256 của byte", "at": "ISO",
                  "origin": "owner_upload|cell_flow|tool", "request": "≤500", "changed": [{"label","from","to"}],
                  "added": ["…"], "removed": ["…"], "kept": "≤300", "notes": ["…"], "sent_to": [{"name","at"}] } ] }
// data/file-versions/<account>/by-sha/<sha>.json  { "family", "v" }
```

Giới hạn: ≤ 50 bản/họ (giữ bản mới nhất), `changed` ≤ 20, `added`/`removed`/`notes` ≤ 10. Đọc hỏng ⇒ coi như chưa có (không throw).

### `cell-output@1.1.0` (cell → site, chỉ thêm)

`files[].version = { family, v, parent_v, at, note }` (note ≤ 600, một dòng). Site 1.0 bỏ qua. Site 1.1: dòng sổ `media.<kind>.output` có `summary = note`, `card.version_family / version / version_parent / version_at`, `tags = ["fv:<family>", "v<n>"]`; tài liệu có `version` được kéo vào kho riêng tư.

## 3. Luồng một lần sửa (hợp đồng)

```
chủ: "soạn lại hợp đồng … sang đặt cọc 30%"         (hoặc "sửa: …" sau khi đã giao, hoặc "sửa từ bản v2 …")
  ① chọn file gốc (pickSample) → bySha: đã là một bản trong sổ? ⇒ họ đó; chưa ⇒ ghi bản chủ gửi = v1 (owner_upload)
  ② model ②: NỘI DUNG HỢP ĐỒNG + LỊCH SỬ SỬA v1 → vn + LUẬT PHIÊN BẢN + lời chủ ⇒ { values, edits, extra_clauses }
  ③ mã áp vào .docx gốc (giữ định dạng), kiểm câu gốc có thật, kiểm số AI tính
  ④ tên "<gốc> - v<n+1> sửa <yyyymmdd-HHmm>.docx"; ghi bản v<n+1> (changed = chỗ đã áp, kept = trường không đổi, notes = cảnh báo)
  ⑤ deliverFile (cùng byte ⇒ không ghi lần hai) → recorder gắn version → site: dòng sổ có ghi chú, kéo vào kho riêng tư
  ⑥ trả lời: "Bản v3 (sửa từ v2) · 18/10 16:24" + Đã thay / Đã sửa điều khoản / Cần xem kỹ + "lịch sử sửa"
```

## 4. Hướng dẫn: thêm phiên bản cho một luồng tạo file mới

1. Luồng chỉ tạo file rồi giao ⇒ **không cần làm gì**: `deliverFile` đã ghi (bản 1, hoặc bản kế tiếp nếu cùng tên gốc trong cùng cuộc trò chuyện; .docx được so đoạn).
2. Luồng biết rõ đã đổi gì ⇒ trước `deliverFile`: `const s = versionStoreFor(accountId)`; `s.bySha(sha(file gốc))` để tìm họ; `s.append(family, { …FV-3 })` hoặc `s.start(...)`; đặt tên bằng `versionedName(...)`.
3. Luồng nhờ model sửa ⇒ truyền `historyBlock(family, tz)` vào prompt (đã có luật FV-5). Không viết luật riêng.
4. Test: tên v2/v3, đủ trường, prompt có "LỊCH SỬ SỬA" + "KHÔNG được làm mất".

## 5. Cổng trước khi giao

`corepack pnpm typecheck` · `corepack pnpm contracts:check` (gồm `fv/`) · test: `src/file-versions/*.test.ts`, `src/agent/file-version-flow.test.ts`, `src/agent/contract-flow.test.ts` (§13), site `tests/unit/CellOutputStoreS106Test.php`, `tests/unit/LaneBS2EverythingInTheJournalS121Test.php`.

## 6. v1.1 (2026-10-18 06:21 PM)

- `origin` thêm `owner_edit` (chủ sửa tay ngoài trợ lý); lịch sử ghi "chủ sửa tay".
- `recordDelivered` thành `async` (so Excel); `deliverFile` chờ nó trước khi gửi.
- `VersionStore.findRoot(thread, root, ext, now)`: họ cùng tên gốc trong cuộc trò chuyện ≤ 7 ngày — dùng cho bản kế tiếp và FV-11.
- Test: `src/file-versions/file-versions-v11.test.ts` (so ô, Excel tạo lại, hỏi / đúng / không phải, "ok" không bị nuốt), `contract-flow.test.ts` V3.
