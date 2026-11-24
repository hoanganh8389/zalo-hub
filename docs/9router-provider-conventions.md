# Quy ước 9router cho cấu hình nhà cung cấp (TTS/STT/nhạc/video/ảnh)

> Rút ra từ sự cố thật 2026-10-02 khi chủ chương trình cấu hình "Tạo giọng nói AI" ở
> Tools → Settings qua 9router và dính lỗi 2 tiếng mới tìm ra nguyên nhân. Ghi lại
> để không phải dò lại, và để sau này build UI tránh được lỗi này ngay từ đầu.

## Quy ước cốt lõi: 9router gộp provider + model + giọng vào MỘT chuỗi trong trường `model`

9router không theo đúng 100% khuôn OpenAI chuẩn. Với một số route (đặc biệt
Text-to-Speech), nó đòi `model` là một chuỗi gộp `"<provider>/<model>/<voice>"`,
**không có trường `voice` riêng trong body**. Ví dụ đúng theo tài liệu 9router
(chủ chương trình dán nguyên văn 2026-10-02):

```bash
curl -X POST http://localhost:20128/v1/audio/speech \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer sk-..." \
  -d '{"model":"openai/tts-1/alloy","input":"Hello, this is a text to speech test."}' \
  --output speech.mp3
```

So với OpenAI gốc (`model` + `voice` là hai trường tách biệt), đây là khác biệt
của **9router**, không phải của OpenAI.

**Vẽ ảnh AI (`create_image`) đã đúng ngay từ đầu** vì ô Model cấu hình sẵn dạng gộp
`cx/gpt-5.5-image` (nhà cung cấp `cx` + model `gpt-5.5-image` trong một chuỗi) —
cùng quy ước, không phải trùng hợp.

## Cách cấu hình đúng trên dashboard cell (Tools → Settings)

| Tool | Model (gộp chuỗi) | Giọng/Voice |
|---|---|---|
| Vẽ ảnh AI (`create_image`) | `cx/gpt-5.5-image` | (không có ô giọng) |
| Tạo giọng nói AI (`create_voice`, TTS) | `openai/tts-1/alloy` | **để trống** |
| Tạo nhạc AI (`create_music`) | xem ghi chú dưới | — |

Dòng gợi ý có sẵn trên form **"Bỏ trống nếu giọng đã nằm trong model"** đã đúng —
vấn đề là người thao tác (kể cả người quen dùng OpenAI chuẩn) dễ bỏ qua, điền
`alloy` riêng vào ô Giọng theo thói quen, dẫn tới gửi thừa trường `voice` trong
body. 9router nhận trường thừa đó và hiểu nhầm giá trị `model` (ví dụ `tts-1`
đứng một mình) phải khớp danh sách giọng hợp lệ → báo lỗi
`Invalid value: 'tts-1'. Supported values are: 'alloy', ...`.

**Code cell đã viết đúng cho ca này từ trước** (`src/voice/tts-client.ts`,
`generateOpenAiCompatible`): chỉ gửi `voice` trong body khi ô Giọng có giá trị.
Lỗi nằm ở phía người cấu hình, không phải ở code — nhưng cách UI trình bày hai ô
tách biệt (Model / Giọng) khiến người cấu hình lần đầu dễ hiểu nhầm là OpenAI
chuẩn hai trường tách biệt.

## Triệu chứng khi cấu hình sai (để nhận ra nhanh hơn lần sau)

- Thử trực tiếp trên Playground của 9router: báo lỗi nhanh, rõ ràng
  (`Invalid value: '<model>'. Supported values are: '<voice1>', ...`).
- Thử qua nút "Đọc thử 1 câu" / "Tạo thử..." trên dashboard cell
  (`zalo.bizcity.vn/tools`): có thể biểu hiện thành **502 Bad Gateway do chính
  Cloudflare trả về** (trang lỗi thương hiệu Cloudflare, không phải JSON lỗi của
  cell) — vì 9router có thể thử lần lượt nhiều kết nối (Round Robin) trước khi
  báo lỗi, cộng dồn thời gian chờ vượt quá giới hạn của Apache ở giữa
  `zalo.bizcity.vn` → Cloudflare báo 502 thay vì chuyển tiếp lỗi JSON thật.
  **Đừng vội kết luận "sai endpoint" hay "server treo"** khi thấy 502 kiểu này —
  luôn mở tab Network, xem Response body trước; nếu đó là trang HTML thương hiệu
  Cloudflare ("bizcity.vn | 502: Bad gateway") thì đang nhìn lỗi của tầng mạng
  giữa đường, cần tìm nguyên nhân khiến request treo (ví dụ đúng lỗi cấu hình
  model/voice này), không phải lỗi hạ tầng cell.

## Hai đường gọi KHÁC NHAU, đừng lấy đường này chứng minh đường kia

- **Lượt chat Zalo thật** (ví dụ agent tự gọi `create_image`/`create_voice` khi
  trả lời khách): cell gọi thẳng 9router từ bên trong tiến trình Node, **không
  đi qua `zalo.bizcity.vn`/Apache/Cloudflare**. Không bị giới hạn thời gian chờ
  của các tầng đó.
- **Nút "Test" trên dashboard Tools** (bấm trong trình duyệt): đi qua chuỗi đầy
  đủ trình duyệt → Cloudflare → Apache → Node dashboard → 9router → nhà cung
  cấp, rồi chờ phản hồi quay lại đúng chuỗi đó. Có thể dính giới hạn thời gian
  chờ của Apache/Cloudflare mà lượt chat thật không gặp.

"Vẽ ảnh chạy được qua lượt chat thật" **không chứng minh** nút Test của một tool
khác trên dashboard cũng chạy được — phải so đúng cùng loại đường gọi.

## Việc cần làm cho UI (chưa code, ghi lại để làm sau — D85-10 mở rộng)

1. **Gợi ý mẫu theo đúng nhà cung cấp đang chọn.** Khi chọn "OpenAI-compatible
   (vd 9router / OpenRouter)", hiện ví dụ mẫu ngay dưới ô Model, có thể đổi theo
   provider đã biết (`openai/tts-1/alloy`, `cx/gpt-5.5-image`...) thay vì chỉ một
   câu gợi ý chữ.
2. **Cảnh báo khi điền cả hai ô Model (dạng không có `/`) VÀ ô Giọng cùng lúc**
   cho nhà cung cấp `openai-compatible` — đây gần như luôn là dấu hiệu người
   dùng đang nhầm sang khuôn OpenAI chuẩn trong khi đang trỏ vào 9router. Không
   chặn (một số proxy khác thật sự cần `voice` tách riêng), chỉ hiện gợi ý vàng
   "Nếu dùng 9router, hãy gộp giọng vào Model, để trống ô Giọng".
3. **"Tạo thử" nên phân biệt được lỗi mạng giữa đường với lỗi cấu hình thật.**
   Khi route `/api/platform-media/*/test` của cell không kịp trả lời (bị
   Apache/Cloudflare cắt), người thao tác chỉ thấy trang lỗi Cloudflare, không
   thấy gì từ cell. Cân nhắc: cell tự đặt timeout ngắn hơn giới hạn của
   Apache/Cloudflare cho riêng route test, để LUÔN trả về JSON lỗi đọc được
   thay vì để tầng ngoài cắt ngang.
4. **Ghi chú chỗ dùng** (như bảng trên) ngay trong UI, không chỉ trong tài liệu
   này — ví dụ dòng nhỏ dưới mỗi ô Model "Ví dụ 9router: openai/tts-1/alloy".

## Bằng chứng runtime (2026-10-02)

Sau khi sửa Model = `openai/tts-1/alloy`, Giọng = trống: nút "Đọc thử 1 câu" ở
Tools → Tạo giọng nói AI → Settings trả về **"Giọng nói OK - nhận về audio 23 KB
(.mp3)"**. Đây là bằng chứng runtime đầu tiên cho D85-10 phần TTS qua 9router.
