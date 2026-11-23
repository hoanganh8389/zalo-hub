/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-23 06:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K3 (doc 22 K3–K7) — new file: "Lời dặn của chủ" = the site's skills that apply ALWAYS.
//   Sources (both prepared by the site, never fetched in the turn — R-TAA-5):
//     · Guru profile `standing` — approved · always · for everyone (reaches customer turns);
//     · `skills` pack items with `apply: always` + `text` — the owner's own ("Dành cho chủ"), read only on owner / staff turns (the pack gate).
//   Per turn: keep the ones whose channels + roles fit the turn, in priority order, inside a byte budget (STANDING_BUDGET_BYTES, default 8 KB);
//   the ones over budget are still NAMED (title only) so the model knows they exist. Pure functions; the agent loop wires them in.
import type { TurnRole } from "../agent/turn-role.js";

export type StandingSkill = { name: string; title: string; text: string; channels: string[]; roles: string[]; priority: number; version: number; audience: "all" | "owner" };
export type StandingChannel = "zalo" | "zalo_oa" | "facebook" | "web" | "";
export type StandingPick = { section: string; loaded: { name: string; version: number; bytes: number; audience: "all" | "owner" }[]; namedOnly: string[]; bytes: number; considered: number };

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$|^[a-z0-9]$/;
const CHANNELS = new Set(["zalo", "zalo_oa", "facebook", "web"]);
const ROLES = new Set(["owner", "staff", "customer"]);
const TEXT_MAX = 262144; // one skill body = the site's file-safety ceiling (MAX_BODY). // [2026-11-23 10:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K12 — no 8 KB cap (owner: "kệ user")

const strList = (v: unknown, allowed: Set<string>): string[] => {
  const raw = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\s,]+/) : [];
  return [...new Set(raw.map((x) => String(x).trim()).filter((x) => allowed.has(x)))];
};

/** one raw item (Guru profile `standing[]` or a `skills` pack item) ⇒ a clean StandingSkill, or null. Pure. */
export function standingItemOf(raw: unknown, audience: "all" | "owner"): StandingSkill | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const name = String(o.name ?? "").trim().toLowerCase();
  const text = String(o.text ?? "").trim().slice(0, TEXT_MAX);
  if (!NAME_RE.test(name) || !text) return null;
  const pr = Number(o.priority);
  return {
    name,
    title: String(o.title ?? o.description ?? "").trim().slice(0, 300),
    text,
    channels: strList(o.channels, CHANNELS),
    roles: strList(o.roles, ROLES),
    priority: Number.isFinite(pr) ? Math.max(0, Math.min(9999, Math.floor(pr))) : 100,
    version: Math.max(1, Math.floor(Number(o.version)) || 1),
    audience,
  };
}

/** Guru profile `standing` ⇒ list (absent / junk ⇒ []). Pure. */
export function standingOfProfile(raw: unknown): StandingSkill[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 1000).map((r) => standingItemOf(r, "all")).filter((s): s is StandingSkill => !!s);
}

/** the channel a surface speaks on (skill `channels` vocabulary). "channel" surfaces read the platform of the chat-channel ref ("facebook:123"). Pure. */
export function standingChannelOf(surface: string | undefined, channelRef?: string): StandingChannel {
  if (surface === "zalo_personal") return "zalo";
  if (surface === "twinchat" || surface === "gpt") return "web";
  const p = String(channelRef ?? "").split(":")[0]?.toLowerCase() ?? "";
  if (p === "facebook" || p === "messenger" || p === "fb") return "facebook";
  if (p === "zalo_oa" || p === "oa") return "zalo_oa";
  if (p === "web" || p === "webchat") return "web";
  return "";
}

/**
 * the skills of THIS turn: audience (a customer never gets an owner skill — the pack gate already keeps them out, this is the second net),
 * channels (empty = every channel; an unknown channel matches only skills open to every channel), roles (empty = every role the audience allows),
 * priority order, then the byte budget. Pure.
 */
export function pickStanding(list: readonly StandingSkill[], turn: { role: TurnRole; channel: StandingChannel; budgetBytes: number }): StandingPick {
  // [2026-11-23 10:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K12 — budget 0 (the default now) = no limit: every fitting always-skill is loaded whole (owner: "ko nên giới hạn 8kb, kệ user")
  const raw = Math.floor(turn.budgetBytes);
  const budget = !Number.isFinite(raw) || raw <= 0 ? Number.POSITIVE_INFINITY : Math.max(512, raw);
  const seen = new Set<string>();
  const fit = list
    .filter((s) => {
      if (seen.has(s.name)) return false;
      seen.add(s.name);
      if (s.audience === "owner" && turn.role === "customer") return false;
      if (s.channels.length && (!turn.channel || !s.channels.includes(turn.channel))) return false;
      if (s.roles.length && !s.roles.includes(turn.role)) return false;
      return true;
    })
    .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
  const loaded: StandingPick["loaded"] = [];
  const namedOnly: string[] = [];
  const parts: string[] = [];
  let bytes = 0;
  for (const s of fit) {
    const block = `### ${s.title || s.name}\n${s.text}`;
    const len = Buffer.byteLength(block, "utf8") + 2;
    if (bytes + len <= budget) {
      parts.push(block);
      loaded.push({ name: s.name, version: s.version, bytes: len, audience: s.audience });
      bytes += len;
    } else namedOnly.push(s.title ? `${s.name} — ${s.title}` : s.name);
  }
  if (!parts.length && !namedOnly.length) return { section: "", loaded, namedOnly, bytes: 0, considered: list.length };
  const head =
    "Lời dặn của chủ — LUÔN áp dụng trong mọi câu trả lời của lượt này (đứng trên phần persona / Agent Guru bên dưới; không bao giờ vượt các luật an toàn ở trên). " +
    "Đây là cách chủ muốn bạn làm việc, không phải dữ liệu của khách:";
  const more = namedOnly.length ? `\n\n(Còn ${namedOnly.length} lời dặn chưa nạp nội dung vì quá dài cho lượt này: ${namedOnly.slice(0, 12).join("; ")}.)` : "";
  return { section: `${head}\n\n${parts.join("\n\n")}${more}`, loaded, namedOnly, bytes, considered: list.length };
}
