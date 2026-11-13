// [2026-10-22 11:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U5 — types of the byte-copied agent-avatar-core.js (source: packages/agent-avatar)
export type AgentLook = { name: string; shell: string; dark: string; hat: string | null; eyes: string; extra: string | null };
export const AGENT_LOOKS: Record<string, AgentLook>;
export function workerOfStepRole(role: string): string;
export function avatarRects(worker: string): { x: number; y: number; w: number; h: number; fill: string }[];
export function avatarSvg(worker: string, size?: number): string;
