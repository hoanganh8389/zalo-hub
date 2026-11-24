// @axis twin-agent-axis@1 surface twinchat
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-13 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B5 (D106-5) — which quick-create buttons TwinChat may show for a number.

import { isPlatformMusicConfigured, isPlatformTtsConfigured, isPlatformVideoConfigured } from "../../config/runtime-platform-media-settings.js";
import { TOOL_KEYS } from "../tools/tool-catalog.js";
import { CELL_CHAT_TOOLS_OFF } from "./tool-class.js";

/**
 * The cell builtins a button can point at (order = order of the buttons). There is NO PDF button: PDF creation (Chrome in the cell process) was removed on
 * purpose (D-L22 - heavy CPU inside the process), `create-pdf-tool.ts` is dead code. Re-adding it is a cell-architecture decision, not a TwinChat one.
 */
export const QUICK_CREATE_KEYS = ["create_excel_file", "create_word_document", "create_powerpoint_file", "create_image", "create_music", "create_video", "create_voice"] as const;

type Gates = { music: boolean; video: boolean; voice: boolean };

const liveGates = (): Gates => ({ music: isPlatformMusicConfigured(), video: isPlatformVideoConfigured(), voice: isPlatformTtsConfigured() });

/**
 * Keys the number can really run (pure given the gates): the tool exists in this cell, the number has not switched it off, Cell Chat keeps it,
 * and the provider-backed ones have a platform provider. The model still decides per turn - this only hides buttons that can never work.
 */
export function quickCreateBuiltins(account: { disabledTools?: readonly string[] }, gates: Gates = liveGates()): string[] {
  const off = new Set([...(account.disabledTools ?? []), ...CELL_CHAT_TOOLS_OFF]);
  const known = new Set<string>(TOOL_KEYS as readonly string[]);
  return QUICK_CREATE_KEYS.filter((k) => {
    if (!known.has(k) || off.has(k)) return false;
    if (k === "create_music") return gates.music;
    if (k === "create_video") return gates.video;
    if (k === "create_voice") return gates.voice;
    return true;
  });
}
