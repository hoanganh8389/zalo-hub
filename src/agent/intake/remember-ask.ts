// [2026-11-14 10:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B7 — pure: is this message a "remember this" memo? (shared by the Vault door and the file-format intake)
const ASKED_TO_REMEMBER =
  /(?<!\p{L})(?:ghi\s+nhớ|hãy\s+nhớ|nhớ\s+(?:giúp|giùm|dùm|hộ|kỹ|cho\s+(?:anh|chị|em|tôi|mình))|lần\s+sau\s+nhớ|ghi\s+chú\s+lại|ghi\s+lại\s+(?:giúp|giùm|dùm|hộ)|note\s+(?:lại|giúp|giùm|dùm|hộ))(?!\p{L})/iu;
export function askedToRemember(text: string | undefined | null): boolean {
  return ASKED_TO_REMEMBER.test(String(text ?? "").normalize("NFC"));
}
/** the memo ALSO asks for a file now ("… rồi làm slide luôn", "và gửi file word") — then the file words are a request, not memo content */
const ALSO_MAKE = /(?<!\p{L})(?:và|rồi|xong|đồng thời|sau đó)\s+(?:\p{L}+\s+){0,2}?(?:tạo|làm|soạn|xuất|gửi|dựng)(?!\p{L})/iu;
export function memoOnly(text: string | undefined | null): boolean {
  const t = String(text ?? "").normalize("NFC");
  return askedToRemember(t) && !ALSO_MAKE.test(t);
}
