import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type {
  AccountTuningItem,
  FetchSettings,
  PlatformMediaSection,
  ImageGenSettings,
  ManagedAccount,
  ManagedAgent,
  PlatformMediaView,
  SearchSettings,
  ToolCatalogItem,
  VisionSettings,
} from "../dashboard-api-client";
import { api, type JournalDoorView } from "../dashboard-api-client";
import { PageHeader } from "../layout/page-header";
import {
  IconBolt,
  IconSliders,
} from "../shared/dashboard-icons";
import { SelectMenu } from "../shared/select-menu";
import { Badge, ToggleKnob } from "../shared/ui-bits";
import { DocumentTuningModal } from "./document-tuning-modal";
import { ImageSettingsModal } from "./image-settings-modal";
import { GatewayStatusPanel } from "./gateway-status-panel"; // S107-C11
import { PlatformMediaSettingsModal } from "./platform-media-settings-modal";
import { HarnessCard } from "./harness-card";
import { JournalToolSheet } from "./journal-tool-sheet"; // [2026-10-24 01:37 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C3
import { ToolsCapabilityView } from "./tools-capability-view"; // PHASE-0.130 W2-4
import { FLOW_CHIPS, filterByFlow, flowCapNote, groupByDomain, normalizeFlow, skillChips, surfaceNote, type ScopeFrame } from "./tools-scope-model"; // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U1
import {
  platformApifyLabel,
  PlatformApifySettingsModal,
  platformMusicModelLabel,
  PlatformMusicSettingsModal,
  PlatformSttSettingsModal,
  platformTtsLabel,
  PlatformTtsSettingsModal,
  PlatformVideoSettingsModal,
} from "./platform-tool-settings-modal";
import { ToolChainSettingsModal } from "./tool-chain-settings-modal";
import { VisionSettingsModal } from "./vision-settings-modal";
import { webSearchBadgeLabel } from "./web-search-badge"; // [2026-10-13 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13

/**
 * Trang Tools theo mẫu Built-in Tools của GoClaw: tool nhóm theo mức rủi ro,
 * mỗi dòng 1 toggle. Trạng thái bật/tắt lưu per account (cột disabled_tools) -
 * chọn account ở góc phải rồi gạt.
 */

/**
 * D85-10: tool có cấu hình NỀN TẢNG cho tenant (Settings trên dòng) -> trạng
 * thái hiện trên dòng: chip model/nhà cung cấp, hoặc nói thẳng là chưa có.
 */
function platformRowStatus(key: string, pm: PlatformMediaView): { configured: boolean; label: string } | null {
  if (key === "create_music") return { configured: pm.music.configured, label: platformMusicModelLabel(pm.music) };
  if (key === "create_video") return { configured: pm.video.configured, label: pm.video.model };
  if (key === "create_voice") return { configured: pm.tts.configured, label: platformTtsLabel(pm.tts) };
  if (key === "scrape_social_data") return { configured: pm.apify.configured, label: platformApifyLabel(pm.apify) };
  if (key === "stt") return { configured: pm.stt.configured, label: pm.stt.model };
  return null;
}

function PlatformRowBadge({ toolKey, pm }: { toolKey: string; pm: PlatformMediaView | null }) {
  const st = pm ? platformRowStatus(toolKey, pm) : null;
  if (!st) return null;
  return st.configured ? (
    <Badge tone="blue" dot={false}>
      {st.label || "Đã cấu hình"}
    </Badge>
  ) : (
    <Badge tone="amber">Chưa cấu hình — tenant sẽ không thấy tool này</Badge>
  );
}


/** Chế độ ảnh đang hiệu lực - hiện ngay trên dòng read_image cho khỏi phải đoán */
const IMAGE_MODE_BADGE: Record<
  VisionSettings["imageMode"],
  { tone: "green" | "blue" | "amber"; text: string }
> = {
  native: { tone: "green", text: "Model tự đọc ảnh" },
  describe: { tone: "blue", text: "Sidecar mô tả ảnh" },
  hybrid: { tone: "blue", text: "Ảnh + mô tả từ sidecar" },
  blind: { tone: "amber", text: "Bot không đọc được ảnh" },
};

// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U1 — chips under a tool row: journal role · surface limit ("Chỉ Zalo") · built-in skills (≤ 3 + "+n")
const JOURNAL_ROLE_CHIP: Record<string, string> = { find: "Sổ: Tìm", get: "Sổ: Đọc", record: "Sổ: Ghi", link: "Sổ: Nối" };
function ScopeChips({ tool }: { tool: ToolCatalogItem }) {
  const sc = tool.scope;
  const surface = surfaceNote(sc?.surfaces);
  const { shown, more } = skillChips(sc?.skills);
  const role = tool.group === "journal" ? JOURNAL_ROLE_CHIP[tool.journalRole ?? "record"] : null;
  if (!role && !surface && shown.length === 0) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5" data-testid={`scope-chips-${tool.key}`}>
      {role && (
        <Badge tone="gray" dot={false}>
          {role}
        </Badge>
      )}
      {surface && (
        <Badge tone="amber" dot={false}>
          {surface}
        </Badge>
      )}
      {shown.map((k) => (
        <Badge key={k} tone="blue" dot={false}>
          skill: {k}
        </Badge>
      ))}
      {more > 0 && (
        <Badge tone="gray" dot={false}>
          +{more}
        </Badge>
      )}
    </div>
  );
}

export function ToolsPage() {
  const [tools, setTools] = useState<ToolCatalogItem[]>([]);
  const [search, setSearch] = useState<SearchSettings | null>(null);
  const [fetchSettings, setFetchSettings] = useState<FetchSettings | null>(null);
  const [vision, setVision] = useState<VisionSettings | null>(null);
  const [imageGen, setImageGen] = useState<ImageGenSettings | null>(null);
  const [platformMedia, setPlatformMedia] = useState<PlatformMediaView | null>(null);
  const [platformMediaOpen, setPlatformMediaOpen] = useState(false);
  const [platformMediaTab, setPlatformMediaTab] = useState<PlatformMediaSection>("tts");
  /** D85-10 Z8-1: trang Agents dẫn tới đây bằng ?settings=<tool key> để mở thẳng Settings của tool đó */
  const [searchParams, setSearchParams] = useSearchParams();
  // PHASE-0.130 W2-4: ?view=domains|skills — the two capability views (default = the switch list)
  const toolsView: "list" | "domains" | "skills" = searchParams.get("view") === "domains" ? "domains" : searchParams.get("view") === "skills" ? "skills" : "list";
  const daMoTuLink = useRef(false);
  // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U1 — ?flow=owner_chat|care|group lives in the URL (R-ROUTE: F5 keeps it)
  const flow = normalizeFlow(searchParams.get("flow"));
  const setFlow = (id: string) => {
    const next = new URLSearchParams(searchParams);
    if (id) next.set("flow", id);
    else next.delete("flow");
    setSearchParams(next, { replace: true });
  };
  const [frame, setFrame] = useState<ScopeFrame | null>(null);
  const [settingsFor, setSettingsFor] = useState<ToolCatalogItem | null>(null);
  /** STT không phải tool (phiên âm tin thoại ĐẾN) nên có modal riêng, không đi qua settingsFor */
  const [sttOpen, setSttOpen] = useState(false);
  const [accounts, setAccounts] = useState<ManagedAccount[]>([]);
  const [agents, setAgents] = useState<ManagedAgent[]>([]);
  /** Không đọc được danh sách agent -> trang chỉ đang hiện LỚP TÀI KHOẢN */
  const [agentLoi, setAgentLoi] = useState(false);
  const [accountId, setAccountId] = useState("");
  // [2026-10-24 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C1/C2 (doc 30 ②-b) — cửa Journal của website cho số đang chọn
  const [door, setDoor] = useState<JournalDoorView | null>(null);
  const [doorBusy, setDoorBusy] = useState(false);
  const [doorError, setDoorError] = useState<string | null>(null);
  // [2026-10-24 01:37 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C3 (doc 30 ②-d) — sheet chi tiết của một tool trong nhóm Sổ ghi chép (chỉ xem)
  const [journalSheetFor, setJournalSheetFor] = useState<ToolCatalogItem | null>(null);
  const loadDoor = (refresh = false) => {
    if (!accountId) {
      setDoor(null);
      return;
    }
    setDoorBusy(true);
    setDoorError(null);
    api
      .journalDoor(accountId, refresh)
      .then(setDoor)
      .catch((e) => setDoorError(e instanceof Error ? e.message : String(e)))
      .finally(() => setDoorBusy(false));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    loadDoor(false);
  }, [accountId]);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState("");
  /** Z8-7: đè nhóm "documents" riêng cho account đang chọn - chỉ để hiện badge trên dòng */
  const [docTuningItems, setDocTuningItems] = useState<AccountTuningItem[] | null>(null);
  const [docTuningOpen, setDocTuningOpen] = useState(false);

  /** Nạp lại catalog: cấu hình sidecar/vẽ ảnh đổi thì `available` của tool đổi theo */
  const reloadTools = () => api.tools().then((res) => setTools(res.items));

  useEffect(() => {
    // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U1 — scope frame (domain order + flow caps) is secondary: a failure only costs the grouping order
    api.scopeFrame().then(setFrame).catch(() => setFrame(null));
    Promise.all([
      api.tools(),
      api.accountsAdmin.list(),
      api.vision(),
      api.imageGen(),
      api.platformMedia(),
      // Tách lỗi riêng: nhãn "agent đang tắt" là thông tin PHỤ, còn
      // /api/agents có ghi DB (ensureDefaultAgent) nên dễ lỗi hơn các endpoint
      // kia. Để nó trong Promise.all chung thì nó hỏng là mất trắng cả trang.
      // Đánh dấu HỎNG thay vì trả mảng rỗng im lặng: mảng rỗng làm nhãn "Agent
      // đang tắt" biến mất, tức trang quay về đúng trạng thái SAI mà lớp tắt
      // theo agent vừa sinh ra để sửa - mà không có dấu hiệu nào.
      api.agentsAdmin.list().catch(() => null),
    ])
      .then(([toolsRes, accountsRes, visionRes, imageRes, platformMediaRes, agentsRes]) => {
        setTools(toolsRes.items);
        setSearch(toolsRes.search);
        setFetchSettings(toolsRes.fetch);
        setVision(visionRes);
        setImageGen(imageRes);
        setPlatformMedia(platformMediaRes);
        setAccounts(accountsRes.items);
        setAgents(agentsRes?.items ?? []);
        setAgentLoi(agentsRes === null);
        if (accountsRes.items[0]) setAccountId(accountsRes.items[0].id);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  // Mở Settings theo link từ trang Agents (agent của tenant - D85-10). Chạy 1
  // lần khi catalog đã tải; xoá tham số khỏi URL để F5 không mở lại.
  useEffect(() => {
    if (daMoTuLink.current || tools.length === 0 || !platformMedia) return;
    const muon = searchParams.get("settings");
    if (!muon) return;
    daMoTuLink.current = true;
    if (muon === "stt") {
      setSttOpen(true);
    } else {
      const tool = tools.find((t) => t.key === muon && t.hasSettings);
      if (tool) setSettingsFor(tool);
    }
    const next = new URLSearchParams(searchParams);
    next.delete("settings");
    setSearchParams(next, { replace: true });
  }, [tools, platformMedia, searchParams, setSearchParams]);

  // Nạp đè tuning "documents" của account đang chọn - chỉ để hiện badge "Đang
  // dùng cấu hình riêng" trên dòng, không chặn render phần còn lại của trang
  // nếu lỗi (lặng lẽ bỏ qua, modal tự nạp lại đầy đủ khi mở).
  useEffect(() => {
    if (!accountId) {
      setDocTuningItems(null);
      return;
    }
    let huy = false;
    api.tuning
      .accountGet(accountId)
      .then((res) => !huy && setDocTuningItems(res.items))
      .catch(() => !huy && setDocTuningItems(null));
    return () => {
      huy = true;
    };
  }, [accountId]);

  const account = useMemo(() => accounts.find((a) => a.id === accountId), [accounts, accountId]);

  /**
   * Agent đang gắn vào account này. Cần ở đây vì công tắc trên trang này CHỈ nói
   * lớp account, trong khi bộ tool model thật nhận là phần GIAO với lớp agent -
   * không hiện lớp kia ra thì đây thành nơi báo sai, đúng lúc người dùng vào để
   * tra "sao bot không tra web được".
   */
  const agent = useMemo(
    () => agents.find((a) => a.id === account?.agentId),
    [agents, account],
  );

  async function toggleTool(toolKey: string) {
    if (!account || saving) return;
    const disabled = new Set(account.disabledTools);
    if (disabled.has(toolKey)) disabled.delete(toolKey);
    else disabled.add(toolKey);
    // Lọc theo catalog vừa tải - cùng lý do với `agent-tools-section.tsx`: key
    // tool lạ còn sót trong DB làm mọi lần lưu trả 400 và trang kẹt cứng.
    const hopLe = new Set(tools.map((t) => t.key));
    const disabledTools = [...disabled].filter((k) => hopLe.has(k));

    setSaving(toolKey);
    setError("");
    try {
      const res = await api.accountsAdmin.update(account.id, { disabledTools });
      setAccounts((prev) => prev.map((a) => (a.id === account.id ? res.account : a)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(null);
    }
  }

  // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U1 — group by scope.domain (second-brain order), filtered by the chosen flow; scope=null → "Khác"
  const domainGroups = groupByDomain(filterByFlow(tools, flow), frame);
  const hasJournal = tools.some((t) => t.group === "journal");
  const DOOR_BADGE: Record<string, { tone: "green" | "red" | "amber" | "gray"; text: string }> = {
    ready: { tone: "green", text: "journal: ready" },
    missing: { tone: "red", text: "journal: missing" },
    old: { tone: "amber", text: "journal: bản cũ" },
    unread: { tone: "gray", text: "journal: chưa đọc" },
  };

  return (
    <>
      {agentLoi && (
        <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-[13px] leading-relaxed text-amber-900">
          Chưa đọc được cấu hình agent, nên trang này chỉ đang hiện lớp TÀI KHOẢN.
          Công cụ bị agent tắt sẽ không có nhãn - tải lại trang để xem đầy đủ.
        </div>
      )}
      <PageHeader
        icon={IconBolt}
        title="Tools"
        subtitle="Bật/tắt công cụ cho từng tài khoản. Model chỉ nhận được công cụ mà CẢ tài khoản này LẪN agent của nó cùng bật."
        aside={
          accounts.length > 0 ? (
            <SelectMenu
              value={accountId}
              onChange={setAccountId}
              ariaLabel="Chọn account"
              options={accounts.map((a) => ({
                value: a.id,
                label: a.label,
                dotClass: a.running ? "bg-emerald-500" : "bg-neutral-300",
              }))}
            />
          ) : undefined
        }
      />

      {error && (
        <div className="mb-4 rounded-xl border border-red-100 bg-red-50 px-4 py-2.5 text-[13px] text-red-700">
          {error}
        </div>
      )}

      {/* [2026-10-23 11:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W2-4 (doc 32 §A, D130-17) — three views of the same tools: the switches (as before) · by domain with state · built-in skills */}
      <div className="mb-5 inline-flex rounded-xl border border-line p-0.5 text-[13px]" role="tablist">
        {(
          [
            ["list", "Danh sách công tắc"],
            ["domains", "Theo lĩnh vực"],
            ["skills", "Skill theo kịch bản"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={toolsView === k}
            onClick={() => {
              const next = new URLSearchParams(searchParams);
              if (k === "list") next.delete("view");
              else next.set("view", k);
              setSearchParams(next, { replace: true });
            }}
            className={`rounded-lg px-3 py-1.5 ${toolsView === k ? "bg-ink text-white" : "text-ink-soft hover:text-ink"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {toolsView !== "list" && accountId && <ToolsCapabilityView accountId={accountId} mode={toolsView} />}

      {toolsView === "list" && platformMedia && (
        <div className="gc-card mb-6 flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[14px] font-medium text-ink">Dịch vụ nền tảng cho tenant</span>
              <Badge tone={Object.values(platformMedia).some((s) => s.configured) ? "blue" : "amber"} dot={false}>
                {Object.values(platformMedia).filter((s) => s.configured).length}/{Object.keys(platformMedia).length} đã cấu hình
              </Badge>
            </div>
            <p className="mt-0.5 text-[12px] leading-[1.6] text-ink-soft">
              Khoá TTS/STT/nhạc/video/PiAPI/FreeAstrology/Apify dùng chung cho MỌI tenant (tenant không mang khoá riêng) - PHASE-0.85.
              {/* [2026-10-13 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13 — trỏ về bảng tổng quan */}
              {" "}Tất cả khoá công cụ: Cấu hình › Khoá công cụ.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setPlatformMediaTab("tts");
              setPlatformMediaOpen(true);
            }}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[13px] font-medium text-ink-soft transition-colors hover:bg-tile hover:text-ink"
          >
            <IconSliders size={15} />
            Cấu hình
          </button>
        </div>
      )}

      {toolsView === "list" && platformMedia && <GatewayStatusPanel refreshKey={JSON.stringify(platformMedia)} />}

      {toolsView === "list" && platformMedia && (
        // STT không phải tool agent gọi (bot tự phiên âm tin thoại ĐẾN), nên không
        // nằm trong catalog/không có công tắc - nhưng cấu hình nền tảng của nó
        // đặt ở đây cùng chỗ với các tool media khác (D85-10 Z8-5).
        <div className="gc-card mb-6 flex w-full items-center justify-between gap-4 px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14px] font-medium text-ink">Phiên âm tin nhắn thoại (STT)</span>
              <code className="rounded bg-tile px-1.5 py-0.5 text-[11px] text-ink-soft">stt</code>
              <PlatformRowBadge toolKey="stt" pm={platformMedia} />
            </div>
            <p className="mt-0.5 text-[12px] leading-[1.6] text-ink-soft">
              Không phải công cụ agent gọi - bot tự phiên âm tin nhắn thoại người dùng gửi tới trước khi trả lời. Agent của cell:
              mục STT ở trang Agents.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSttOpen(true)}
            className="flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] text-ink-soft transition-colors hover:bg-tile hover:text-ink"
          >
            <IconSliders size={15} />
            Settings
          </button>
        </div>
      )}

      {toolsView === "list" && account && (
        // Z8-7: trần kích thước tài liệu (Word/Excel/PowerPoint/...) RIÊNG cho
        // account đang chọn - đứng cạnh các dòng create_word_document/
        // create_excel_file/create_powerpoint_file bên dưới. Cấu hình CHUNG cho
        // cả cell vẫn ở trang Cấu hình chung; đây chỉ là lớp đè theo account.
        <div className="gc-card mb-6 flex w-full items-center justify-between gap-4 px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14px] font-medium text-ink">
                Trần kích thước tài liệu (Word/Excel/PowerPoint)
              </span>
              {docTuningItems?.some((it) => it.overridden) && (
                <Badge tone="blue" dot={false}>
                  Đang dùng cấu hình riêng
                </Badge>
              )}
            </div>
            <p className="mt-0.5 text-[12px] leading-[1.6] text-ink-soft">
              Số khối/dòng/ký tự/sheet/slide tối đa mỗi file và số file mỗi giờ, riêng cho "{account.label}" -
              đè lên cấu hình chung ở trang Cấu hình chung.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setDocTuningOpen(true)}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[13px] font-medium text-ink-soft transition-colors hover:bg-tile hover:text-ink"
          >
            <IconSliders size={15} />
            Cấu hình riêng cho số này
          </button>
        </div>
      )}

      {/* [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B7 — thẻ Harness: một chỗ cấu hình/giám sát nghiên cứu sâu */}
      {toolsView === "list" && <HarnessCard accountId={accountId} />}

      {toolsView === "list" && accounts.length > 0 && (
        <div className="mb-4" data-testid="flow-filter">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] font-semibold uppercase tracking-wide text-ink-soft">Luồng</span>
            {FLOW_CHIPS.map((c) => (
              <button
                key={c.id || "all"}
                type="button"
                aria-pressed={flow === c.id}
                onClick={() => setFlow(c.id)}
                className={`rounded-full border px-3 py-1 text-[13px] ${flow === c.id ? "border-ink bg-ink font-semibold text-white" : "border-line text-ink-soft hover:bg-tile"}`}
              >
                {c.label}
              </button>
            ))}
          </div>
          {flowCapNote(frame, flow) && <p className="mt-1.5 text-[12px] text-ink-soft">{flowCapNote(frame, flow)}</p>}
        </div>
      )}

      {toolsView === "list" && accounts.length > 0 && hasJournal && (
        <section className="mb-6">
          <div className="mb-2 text-[15px] font-semibold text-ink">Cửa Sổ ghi chép (Journal)</div>
            <div
                className="gc-card mb-3 flex flex-wrap items-center gap-3 px-5 py-3"
                data-testid="journal-door"
                data-state={door?.door.state ?? (doorBusy ? "loading" : "none")}
              >
                <span className="text-[14px] font-medium text-ink">Cửa site</span>
                {doorBusy && !door ? (
                  <Badge tone="gray" dot={false}>
                    đang đọc…
                  </Badge>
                ) : door ? (
                  <Badge tone={DOOR_BADGE[door.door.state].tone}>{DOOR_BADGE[door.door.state].text}</Badge>
                ) : (
                  <Badge tone="gray" dot={false}>
                    {accountId ? "chưa có dữ liệu" : "chọn một số để xem"}
                  </Badge>
                )}
                {door && (
                  <span className="text-[12px] text-ink-soft">
                    {door.door.reason ? `lý do: ${door.door.reason} · ` : ""}
                    {door.door.from_site ? "từ cờ của website" : "suy từ danh sách tool"}
                    {door.door.as_of ? ` · as_of ${door.door.as_of}` : ""}
                    {!door.owner_agent ? " · số này chưa bật trợ lý chủ" : ""}
                  </span>
                )}
                {doorError && <span className="text-[12px] text-red-600">{doorError}</span>}
                <button
                  type="button"
                  disabled={!accountId || doorBusy}
                  onClick={() => loadDoor(true)}
                  className="ml-auto rounded-lg border border-line px-3 py-1.5 text-[13px] font-medium text-ink-soft transition-colors hover:bg-tile hover:text-ink disabled:cursor-wait"
                >
                  Đọc lại
                </button>
                {door && door.say && (
                  <p className="w-full text-[12px] leading-[1.6] text-amber-700">Trợ lý sẽ nói: {door.say}</p>
                )}
              </div>
          <p className="text-[12px] text-ink-soft">Nối: không có tool riêng — khoá nối job-link@1 đi trong mọi lần Ghi{door ? ` · ${door.jobs_7d} việc JB- trong 7 ngày (client này)` : ""}.</p>
        </section>
      )}

      {toolsView !== "list" ? null : accounts.length === 0 ? (
        <div className="gc-card px-5 py-10 text-center text-[14px] text-ink-soft">
          Chưa có account nào - tạo account ở trang Accounts trước.
        </div>
      ) : (
        domainGroups.map(({ id: group, label, items }) => (
          <section key={group} className="mb-6" data-domain={group}>
            {/* Mobile: hint xuống dòng riêng - đứng cạnh sẽ bóp tiêu đề wrap giữa chữ */}
            <div className="mb-2 flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2.5">
              <h2 className="text-[15px] font-semibold text-ink">{label}</h2>
              <span className="text-[12px] text-ink-soft">{items.length} công cụ</span>
            </div>

            <div className="gc-card divide-y divide-line">
              {items.map((tool) => {
                const enabled = !account?.disabledTools.includes(tool.key);
                // Công tắc ở đây chỉ là lớp ACCOUNT. Agent tắt thì model cũng
                // không nhận được tool, dù công tắc này đang bật - phải nói ra,
                // không thì trang này báo ngược với thực tế.
                const agentTat = Boolean(agent?.disabledTools.includes(tool.key));
                return (
                  // Không lồng button trong button (HTML không hợp lệ) nên hàng
                  // là div, Settings và toggle là 2 nút riêng - đúng bố cục GoClaw
                  <div key={tool.key}>
                  <div className="flex w-full items-center justify-between gap-4 px-5 py-3.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {tool.group === "journal" && accountId ? (
                          // [2026-10-24 01:37 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C3 — tên tool trong nhóm Sổ ghi chép mở sheet chi tiết (lớp 1, chỉ xem)
                          <button
                            type="button"
                            onClick={() => setJournalSheetFor(tool)}
                            className="text-left text-[14px] font-medium text-ink underline decoration-dotted underline-offset-4 hover:text-brand-600"
                            data-testid={`journal-tool-${tool.key}`}
                          >
                            {tool.label}
                          </button>
                        ) : (
                          <span className="text-[14px] font-medium text-ink">{tool.label}</span>
                        )}
                        <code className="rounded bg-tile px-1.5 py-0.5 text-[11px] text-ink-soft">
                          {tool.key}
                        </code>
                        {tool.key === "web_search" && search && (
                          <Badge tone="blue" dot={false}>
                            {webSearchBadgeLabel(search)}
                          </Badge>
                        )}
                        {tool.key === "read_image" && vision && (
                          <Badge tone={IMAGE_MODE_BADGE[vision.imageMode].tone}>
                            {IMAGE_MODE_BADGE[vision.imageMode].text}
                          </Badge>
                        )}
                        {tool.key === "create_image" && imageGen?.configured && (
                          <Badge tone="blue" dot={false}>
                            {imageGen.model}
                          </Badge>
                        )}
                        {/* D85-10: nhạc/video/giọng/Apify của tenant đọc cấu hình NỀN
                            TẢNG - hiện model/nhà cung cấp như chip của Vẽ ảnh AI, hoặc
                            nói thẳng là chưa có */}
                        <PlatformRowBadge toolKey={tool.key} pm={platformMedia} />
                        {/* Apify RIÊNG của agent chỉ có nghĩa với agent của cell
                            (tenant 0) - agent tenant đọc nền tảng (badge ngay trên) */}
                        {tool.key === "scrape_social_data" && agent && (agent.tenantId ?? 0) === 0 &&
                          (agent.hasApifyToken ? (
                            <Badge tone="gray" dot={false}>
                              Agent: {[
                                agent.apifyActorFacebook && "FB",
                                agent.apifyActorTiktok && "TikTok",
                                agent.apifyActorYoutube && "YouTube",
                                agent.apifyActorShopee && "Shopee",
                              ]
                                .filter(Boolean)
                                .join(", ") || "Chưa có actor nào"}
                            </Badge>
                          ) : (
                            <Badge tone="gray">Agent chưa cấu hình Apify</Badge>
                          ))}
                        {/* Bật mà thiếu hạ tầng thì model KHÔNG nhận được tool -
                            phải nói thẳng, không để người dùng tưởng bot có khả năng đó */}
                        {!tool.available && <Badge tone="amber">Chưa dùng được</Badge>}
                        {agentTat && <Badge tone="amber">Agent đang tắt</Badge>}
                      </div>
                      <p className="mt-0.5 text-[12px] leading-[1.6] text-ink-soft">{tool.description}</p>
                      {/* [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U1 — chips: journal role · surface limit · built-in skills that use the tool */}
                      <ScopeChips tool={tool} />
                      {!tool.available && tool.unavailableHint && (
                        <p className="mt-1 text-[12px] leading-[1.6] text-amber-700">{tool.unavailableHint}</p>
                      )}
                      {/* Bật công tắc này mà agent vẫn tắt thì model KHÔNG nhận
                          được tool - nói rõ và chỉ đường sửa, đừng để người dùng
                          gạt qua gạt lại ở đây mà không hiểu vì sao bot vẫn không làm được */}
                      {agentTat && enabled && (
                        <p className="mt-1 text-[12px] leading-[1.6] text-amber-700">
                          Công tắc này đang bật nhưng agent "{agent?.name}" đã tắt công cụ, nên model vẫn
                          không nhận được. Bật lại ở trang Agents.
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2.5">
                      {tool.hasSettings && (
                        <button
                          type="button"
                          onClick={() => setSettingsFor(tool)}
                          className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] text-ink-soft transition-colors hover:bg-tile hover:text-ink"
                        >
                          <IconSliders size={15} />
                          Settings
                        </button>
                      )}
                      {/* Vẫn bấm được khi chưa dùng được (đặt sẵn cho account là
                          hợp lệ) nhưng làm mờ để báo "cài đặt này chưa có hiệu lực" */}
                      <button
                        type="button"
                        disabled={saving !== null}
                        onClick={() => toggleTool(tool.key)}
                        aria-label={`Bật tắt ${tool.label}`}
                        title={tool.available ? undefined : tool.unavailableHint}
                        className={`disabled:cursor-wait ${tool.available ? "" : "opacity-50"}`}
                      >
                        <ToggleKnob on={enabled} />
                      </button>
                    </div>
                  </div>
                  </div>
                );
              })}

            </div>
          </section>
        ))
      )}

      {platformMediaOpen && platformMedia && (
        <PlatformMediaSettingsModal
          view={platformMedia}
          initialTab={platformMediaTab}
          onClose={() => setPlatformMediaOpen(false)}
          onSaved={(next) => {
            setPlatformMedia(next);
            // Cấu hình đổi -> available của tool tenant (Z2, sau này) có thể đổi theo
            void reloadTools();
          }}
        />
      )}

      {journalSheetFor && accountId && (
        <JournalToolSheet tool={journalSheetFor} accountId={accountId} door={door} onClose={() => setJournalSheetFor(null)} />
      )}

      {settingsFor?.key === "read_image" && vision && (
        <VisionSettingsModal
          vision={vision}
          onClose={() => setSettingsFor(null)}
          onSaved={(next) => {
            setVision(next);
            // Cấu hình sidecar đổi -> read_image available đổi theo
            void reloadTools();
          }}
        />
      )}

      {settingsFor?.key === "create_image" && imageGen && (
        <ImageSettingsModal
          settings={imageGen}
          onClose={() => setSettingsFor(null)}
          onSaved={(next) => {
            setImageGen(next);
            // Cấu hình đổi -> create_image available đổi theo
            void reloadTools();
          }}
        />
      )}

      {settingsFor?.key === "create_music" && platformMedia && (
        <PlatformMusicSettingsModal
          view={platformMedia}
          onClose={() => setSettingsFor(null)}
          onSaved={(next) => {
            setPlatformMedia(next);
            void reloadTools();
          }}
        />
      )}

      {settingsFor?.key === "create_voice" && platformMedia && (
        <PlatformTtsSettingsModal
          view={platformMedia}
          onClose={() => setSettingsFor(null)}
          onSaved={(next) => {
            setPlatformMedia(next);
            void reloadTools();
          }}
        />
      )}

      {settingsFor?.key === "scrape_social_data" && platformMedia && (
        <PlatformApifySettingsModal
          view={platformMedia}
          onClose={() => setSettingsFor(null)}
          onSaved={(next) => {
            setPlatformMedia(next);
            void reloadTools();
          }}
        />
      )}

      {sttOpen && platformMedia && (
        <PlatformSttSettingsModal view={platformMedia} onClose={() => setSttOpen(false)} onSaved={setPlatformMedia} />
      )}

      {docTuningOpen && account && (
        <DocumentTuningModal
          accountId={account.id}
          accountLabel={account.label}
          onClose={() => setDocTuningOpen(false)}
          onSaved={setDocTuningItems}
        />
      )}

      {settingsFor?.key === "create_video" && platformMedia && (
        <PlatformVideoSettingsModal
          view={platformMedia}
          onClose={() => setSettingsFor(null)}
          onSaved={(next) => {
            setPlatformMedia(next);
            void reloadTools();
          }}
        />
      )}

      {/* Danh sách tường minh, KHÔNG dùng "mọi key còn lại": thêm tool có
          settings riêng mà quên loại trừ ở đây là nó mở nhầm modal chuỗi web.
          Nhạc/video/giọng/Apify (D85-10) mở modal cấu hình NỀN TẢNG riêng ở trên. */}
      {settingsFor &&
        !["read_image", "create_image", "create_music", "create_video", "create_voice", "scrape_social_data"].includes(settingsFor.key) &&
        search &&
        fetchSettings && (
          <ToolChainSettingsModal
            tool={settingsFor}
            search={search}
            fetchSettings={fetchSettings}
            onClose={() => setSettingsFor(null)}
            onSaved={(next) => {
              if (next.search) setSearch(next.search);
              if (next.fetch) setFetchSettings(next.fetch);
            }}
          />
        )}
    </>
  );
}
