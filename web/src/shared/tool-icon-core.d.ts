// [2026-10-23 11:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 BB-A1 — types of the byte-copied tool-icon-core.js (source: packages/tool-icon)
export type Rect = { x: number; y: number; w: number; h: number; fill: string };
export const BRAND: Record<"acc" | "bad" | "acc100" | "acc50" | "ink" | "mute" | "line" | "bg" | "white", string>;
export const DOMAIN_LOOKS: Record<string, { name: string; main: string; dark: string; glyph: string }>;
export const EFFECT_MARKS: Record<string, { name: string; rects: Rect[] } | null>;
export const BOT_BRAND: Record<string, { shell: string; dark: string }>;
export const BOT_ACCENT_MAP: Record<string, string>;
export function glyphRects(domain: string): Rect[];
export function toolRects(domain: string, sideEffect?: string | null): Rect[];
export function toolSvg(domain: string, sideEffect?: string | null, size?: number): string;
export function brandBotSvg(worker: string, svg: string, looks: Record<string, { shell: string; dark: string }>): string;
