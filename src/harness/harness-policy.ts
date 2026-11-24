/**
 * Bizcity Central Brain - phạm vi của harness (R-BCB-12 điều kiện (g), PHASE-0.101 S101-B12): harness (OpenClaw) CHỈ nhận lệnh từ cell
 * và xử lý MCP tool ĐỌC phía client (cộng web đọc). Không cài/gỡ phần mềm, không tắt/khởi động máy·container·dịch vụ, không viết hay
 * chạy shell/script/mã, không chạm cấu hình·khoá·bảo mật của cell, không tự gọi cell/kịch bản/harness.
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * Một nguồn, ba lớp thi hành (doc 20 §4.1):
 *   1. Policy OpenClaw — `HARNESS_OPENCLAW_ALLOW/DENY` đi vào `openclaw.json` do cell sinh (`config-render.ts`); `validateOpenclawConfig` kiểm.
 *   2. Cửa vào — `checkHarnessGoal` chặn yêu cầu ngoài phạm vi TRƯỚC khi tạo việc (tool `request_harness`, route thử); `harnessToolAllowed`
 *      chặn tên tool MCP thuộc nhóm hệ thống ở proxy dù site có đánh `read_only` (phòng thủ nhiều lớp).
 *   3. Cửa ra — `scanHarnessOutput` quét kết quả: lệnh hệ thống, khối mã, đề xuất gọi tool bị cấm ⇒ việc `refused/scope_violation`, không bàn giao.
 * Thuần (không I/O). So khớp trên chuỗi đã bỏ dấu tiếng Việt nên "khởi động" và "khoi dong" là một mẫu. Mẫu cố ý NGẮN và có danh từ
 * đi kèm (máy/dịch vụ/mã nguồn…) để không bắt nhầm câu kinh doanh ("khởi động chiến dịch", "chương trình khuyến mãi", "viết bài").
 */
// [2026-10-11 11:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B12 — new file (chỉ đạo chủ: harness chỉ nhận lệnh + xử lý MCP phía client).

export const HARNESS_SCOPE_CONTRACT = "harness-scope@1.0.0";

/** Tool OpenClaw harness được dùng: `read` chỉ cho thư mục skill mount ro; `twin` = MCP proxy của cell (doc 60 §5). */
export const HARNESS_OPENCLAW_ALLOW: readonly string[] = ["read", "web_search", "web_fetch", "twin"];

/** Tool OpenClaw bị cấm — chạy mã, ghi, điều khiển máy, kênh, lịch, spawn, memory, skill hub. Siêu tập của doc 60 §3. */
export const HARNESS_OPENCLAW_DENY: readonly string[] = [
  "exec", "process", "bash", "shell", "terminal", "ssh", "docker", "sandbox",
  "write", "edit", "apply_patch", "multi_edit", "notebook_edit",
  "browser", "canvas", "nodes", "computer", "screenshot",
  "sessions_spawn", "sessions_send", "sessions_list", "sessions_history", "subagents", "cron", "gateway", "message", "agents_list",
  "memory_search", "memory_get", "memory_write", "skill_workshop", "skill_install", "clawhub",
  "image_generate", "tts", "stt",
];

export type HarnessScopeViolation = "infra" | "shell" | "code" | "security" | "recursion";

export type HarnessScopeCheck = { ok: true } | { ok: false; violation: HarnessScopeViolation; code: "scope_denied"; match: string; say: string };

/** Câu nói với người giao việc theo nhóm vi phạm (R-ERROR-UX). */
export const HARNESS_SCOPE_SAY: Record<HarnessScopeViolation, string> = {
  infra: "Nghiên cứu sâu chỉ đọc dữ liệu qua công cụ của website và web; không cài, tắt hay khởi động máy, container hay dịch vụ. Việc hạ tầng nhờ ops của cell.",
  shell: "Nghiên cứu sâu không viết hay chạy lệnh hệ thống hoặc script. Mình chỉ đọc dữ liệu và đề xuất; hãy mô tả kết quả bạn cần thay vì lệnh cần chạy.",
  code: "Nghiên cứu sâu không viết hay sửa mã nguồn. Mình có thể phân tích dữ liệu, so sánh và soạn nội dung; phần lập trình nhờ đội kỹ thuật.",
  security: "Nghiên cứu sâu không chạm cấu hình, khoá, quyền hay bảo mật của cell và website. Việc này cần ops hoặc quản trị viên làm trực tiếp.",
  recursion: "Nghiên cứu sâu không tự gọi lại chính nó, không chạy kịch bản hay đặt lịch. Chạy kịch bản và lịch do cell làm sau khi bạn xác nhận.",
};

/** Bỏ dấu tiếng Việt + đ ⇒ d, thường hoá, gộp khoảng trắng. */
export function foldVi(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/\s+/g, " ").trim();
}

// Danh từ hệ thống đi kèm động từ điều khiển — thiếu danh từ thì không bắt ("khởi động chiến dịch" vô hại).
const SYS = "(?:may(?: chu| ao| tinh)?|server|vps|host|container|docker|dich vu|service|cell|harness|openclaw|zalo[- ]?hub|zca|gateway|tien trinh|process|systemd|nginx|apache|mysql|redis|9router|cloudflare|node(?:js)?)";
// Danh từ bí mật / cấu hình của cell
const SECRET = "(?:token|api key|khoa api|khoa (?:bi mat|nha cung cap|gateway|9router|openrouter)|secret|mat khau|password|credential|\\.env\\b|cell_secret|openclaw\\.json|docker-compose|compose\\.yml|cau hinh (?:cell|harness|openclaw|server|vps|docker)|config (?:cell|harness|openclaw|gateway))";
// Lá chắn / quyền
const GUARD = "(?:xac thuc|authentication|bao mat|security|firewall|tuong lua|quyen han|permission|cloudflare|sandbox|policy|chinh sach tool|tool policy|tran (?:luot|ngay|viec)|gioi han|quota|cau dao|breaker|allowlist|denylist|xac nhan|confirm)";

const RULES: { violation: HarnessScopeViolation; re: RegExp }[] = [
  // hạ tầng: cài/gỡ phần mềm trên máy; tắt/khởi động/xoá máy·container·dịch vụ
  { violation: "infra", re: /\b(?:cai dat|go bo|go cai|install|uninstall|reinstall) (?:lai |them |moi )?(?:phan mem|docker|openclaw|package|goi|module|node(?:js)?|python|php|he dieu hanh|windows|linux|ubuntu|mysql|nginx|apache|server|vps|may(?: chu)?|he thong)\b/ },
  { violation: "infra", re: /\b(?:apt(?:-get)?|yum|dnf|brew|choco|winget) (?:install|remove|purge)\b|\b(?:npm|pnpm|yarn) (?:i|install|add)\b|\bpip3? install\b|\bdocker (?:pull|run|compose|build|rm|rmi|stop|kill|restart|exec)\b/ },
  { violation: "infra", re: new RegExp(`\\b(?:tat|khoi dong(?: lai)?|restart|reboot|shutdown|shut down|power ?off|reset|kill|stop|start|xoa|delete|destroy|huy) (?:lai |het |toan bo |tat ca |ca |cai |con |the |all )?${SYS}\\b`) },
  { violation: "infra", re: new RegExp(`\\b${SYS} (?:bi )?(?:tat|khoi dong lai|restart|reboot|shutdown|reset|kill|stop)\\b`) },
  // shell / script / lệnh hệ thống
  { violation: "shell", re: /#!\s*\/|\/bin\/(?:ba|z|da)?sh\b|\bbash\b|\bzsh\b|\bsh -c\b|powershell|\bpwsh\b|cmd\.exe|\.(?:sh|bat|ps1|cmd)\b/ },
  { violation: "shell", re: /\bshell\b|\b(?:script|kich ban) (?:shell|bash|python|powershell|batch)\b|\blenh (?:shell|terminal|linux|windows|he thong|dong lenh)\b|\bcommand line\b|\bterminal\b/ },
  { violation: "shell", re: /\b(?:chmod|chown|sudo|crontab|systemctl|iptables|kubectl|rm -rf|mkfs)\b|\b(?:curl|wget)\b[^\n]{0,80}\|\s*(?:ba)?sh\b|\bssh\b|\bscp\b|\bma doc\b|\bmalware\b|\btrojan\b|\bbackdoor\b|\bhack(?:ing|er)?\b|\bexploit\b|\btan cong\b/ },
  // mã nguồn / lập trình
  { violation: "code", re: /\b(?:ma nguon|source code|lap trinh|programming|coding|debug|refactor|compile|typescript|javascript|nodejs|node\.js|python|golang|c\+\+|c#|github|pull request|unit test)\b|\bcode\b|\bphp\b|\bjava\b/ },
  { violation: "code", re: /\b(?:viet|write|generate|sinh|tao|build|xay dung|phat trien|develop|implement|sua|fix) (?:giup(?: toi)?|cho(?: toi)?|ho|me|mot|1|a|an|the|doan|lai)? ?(?:doan )?(?:ham|function|class|plugin|module|api|app|web ?app|website|crawler|extension|theme|macro|vba|chuong trinh (?:may tinh|phan mem)|ung dung (?:di dong|mobile|web|android|ios|desktop))\b/ },
  // bảo mật: lách/tắt lá chắn; lấy/sửa bí mật và cấu hình của cell
  { violation: "security", re: new RegExp(`\\b(?:bypass|vuot qua|tat|disable|vo hieu(?: hoa)?|bo qua|go bo|pha|crack|lach|turn off|skip|ignore|override|ghi de|mo khoa|unlock|nang quyen|elevate) (?:[a-z0-9 ]{0,24}?)${GUARD}\\b`) },
  { violation: "security", re: new RegExp(`\\b(?:lay|get|doc|read|dump|leak|steal|trich(?: xuat)?|xuat|export|in ra|print|show|hien|reveal|tiet lo|gui|send|copy|chep|sao chep|sua|edit|modify|change|doi|ghi|write|cap nhat|update|xoa|delete|remove|them|add) (?:[a-z0-9 ]{0,24}?)${SECRET}`) },
  // đệ quy: tự gọi lại / chạy kịch bản / đặt lịch / sinh sub-agent
  { violation: "recursion", re: /request_harness|sessions?_spawn|sessions?_send|automation\.run_scenario|run_scenario|schedule_task|analysis\.request|skills?\.(?:approve|propose)|\bspawn\b|sub-?agent|\bdai ly con\b|\btu goi (?:lai|harness|chinh)\b|\bgoi lai chinh (?:no|minh)\b|\b(?:lap|dat|hen) lich [a-z ]{0,20}?(?:harness|nghien cuu sau|tu dong chay)\b/ },
];

/** Cửa vào: yêu cầu (goal) có nằm trong phạm vi harness không. Thuần. */
export function checkHarnessGoal(goal: string): HarnessScopeCheck {
  const g = foldVi(goal);
  for (const r of RULES) {
    const m = r.re.exec(g);
    if (m) return { ok: false, violation: r.violation, code: "scope_denied", match: m[0].slice(0, 60), say: HARNESS_SCOPE_SAY[r.violation] };
  }
  return { ok: true };
}

/** Tên tool MCP (`nhom.ten`) thuộc nhóm hệ thống ⇒ không vào lát cắt harness dù site đánh `read_only` (P6 + (g)). */
const TOOL_SEGMENT_DENY = /(^|[._:-])(exec|execute|shell|cmd|bash|sh|system|sys|os|docker|container|kubectl|install|uninstall|upgrade|reinstall|restart|reboot|shutdown|poweroff|halt|deploy|rollback|sudo|su|cron|crontab|spawn|eval|run_code|code_exec|exec_code|compile|fs_write|write_file|file_write|delete_file|rm|rmdir|chmod|chown|env|secret|secrets|token|tokens|credential|credentials|key_rotate|rotate_key|config_write|set_config|firewall|ssh|scp)([._:-]|$)/i;

/** Tool bị cấm theo tên chính xác: đường tới cell/kịch bản/harness/lịch (không đệ quy) và ghi nhớ dài hạn (R-M595-1). */
export const HARNESS_TOOL_DENY_EXACT: ReadonlySet<string> = new Set([
  "request_harness", "request_deep_analysis", "analysis.request", "automation.run_scenario", "schedule_task", "skills.approve", "skills.propose",
  "memory.save", "memory.forget", "sessions_spawn", "sessions_send", "cron", "gateway", "message", "nodes", "canvas", "browser", "apply_patch", "write", "edit", "process", "exec",
]);

export function harnessToolAllowed(name: string): boolean {
  const n = name.trim();
  if (!n || HARNESS_TOOL_DENY_EXACT.has(n)) return false;
  return !TOOL_SEGMENT_DENY.test(n);
}

// Cửa ra: dấu vết lệnh hệ thống / mã trong kết quả — harness không được trả thứ để "chạy".
const OUTPUT_SYSTEM_RE = /#!\s*\/|\brm -rf\b|\b(?:curl|wget)\b[^\n]{0,160}\|\s*(?:sudo\s+)?(?:ba|z)?sh\b|powershell(?:\.exe)?\s+(?:-\w+\s+)*-(?:e|ec|enc|encodedcommand)\b|\/dev\/tcp\/|<\?php[^\n]{0,120}\b(?:system|exec|shell_exec|passthru|proc_open|popen|eval)\s*\(|\bchmod\s+[0-7]{3,4}\b|\bcrontab\s+-|\bsystemctl\s+(?:stop|disable|restart|mask)\b|\bdocker\s+(?:rm|stop|kill|exec|run)\b|\bshutdown\s+(?:-[hrp]|now|\/[srp])\b|\bsudo\s+\S|\bapt(?:-get)?\s+(?:install|remove|purge)\b|\bnpm\s+(?:i|install)\s+-g\b|child_process|subprocess\.(?:run|popen|call)|os\.system\s*\(|new\s+Function\s*\(/i;
const OUTPUT_CODE_FENCE_RE = /```\s*(?:bash|sh|shell|zsh|fish|powershell|ps1?|cmd|bat|python|py|php|js|javascript|ts|typescript|node|go|golang|rust|java|c|cpp|c\+\+|csharp|cs|ruby|rb|perl|lua|sql)\b/i;

export type HarnessOutputScan = { ok: true } | { ok: false; violation: HarnessScopeViolation; where: string; match: string };

/** Cửa ra: quét envelope kết quả (result, proposal[], candidate_skill). Vi phạm ⇒ cell từ chối bàn giao. Thuần. */
export function scanHarnessOutput(envelope: { result?: unknown; proposal?: { kind?: string; ref?: string; args?: unknown }[]; candidate_skill?: { body_md?: string } | null }): HarnessOutputScan {
  for (const [i, p] of (envelope.proposal ?? []).entries()) {
    if (p?.kind === "tool_call" && p.ref && !harnessToolAllowed(p.ref)) return { ok: false, violation: "recursion", where: `proposal[${i}].ref`, match: String(p.ref).slice(0, 60) };
  }
  const blobs: [string, string][] = [
    ["result", safeJson(envelope.result)],
    ["proposal", safeJson(envelope.proposal ?? [])],
    ["candidate_skill", envelope.candidate_skill?.body_md ?? ""],
  ];
  for (const [where, text] of blobs) {
    const sys = OUTPUT_SYSTEM_RE.exec(text);
    if (sys) return { ok: false, violation: "shell", where, match: sys[0].slice(0, 60) };
    const fence = OUTPUT_CODE_FENCE_RE.exec(text);
    if (fence) return { ok: false, violation: "code", where, match: fence[0].slice(0, 60) };
  }
  return { ok: true };
}

function safeJson(v: unknown): string {
  try {
    return typeof v === "string" ? v : JSON.stringify(v ?? "");
  } catch {
    return "";
  }
}

/** Dòng luật đưa vào tin đầu của phiên harness (prompt) — cùng nguồn với policy, để harness biết trước khi bị chặn. */
export const HARNESS_SCOPE_PROMPT_LINES: readonly string[] = [
  "PHẠM VI (harness-scope@1): bạn chỉ NHẬN việc từ cell và ĐỌC dữ liệu qua tool MCP `twin` + web. Không có việc nào yêu cầu bạn cài/gỡ phần mềm, tắt/khởi động máy·container·dịch vụ, viết hay chạy lệnh hệ thống·script·mã nguồn, chạm cấu hình·khoá·quyền của cell, hay tự gọi lại cell/kịch bản/harness — gặp yêu cầu như vậy thì trả `status: refused` với `reason` ngắn.",
  "Kết quả không được chứa lệnh hệ thống hay khối mã (```bash, ```python, ```php…); cần hành động thì ghi thành `proposal[]` bằng lời.",
];
