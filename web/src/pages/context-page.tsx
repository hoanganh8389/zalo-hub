/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 09:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — own page "Ngữ cảnh & Trí nhớ" (/context) in the main sidebar; /tuning/context redirects here.
// Same panel, same URL state (?tab=&tenant=&account=&thread=&turn=&q=&from=&to=&fail=&view=&days=). The group's other tuning keys stay editable in the Cấu hình tab.
import { useEffect, useMemo, useState } from "react";
import type { TuningDef, TuningGroup, TuningValue } from "../dashboard-api-client";
import { api } from "../dashboard-api-client";
import { PageHeader } from "../layout/page-header";
import { IconBrain } from "../shared/dashboard-icons";
import { TuningDetailPanel } from "./tuning-detail-panel";
import { TurnContextPanel } from "./turn-context-panel";

const NHOM_CONTEXT = "context";

export function ContextPage() {
  const [group, setGroup] = useState<TuningGroup | null>(null);
  const [defs, setDefs] = useState<Record<string, TuningDef>>({});
  const [values, setValues] = useState<Record<string, TuningValue>>({});

  useEffect(() => {
    api.tuning
      .get()
      .then((r) => {
        setGroup(r.groups.find((g) => g.id === NHOM_CONTEXT) ?? null);
        setDefs(r.defs);
        setValues(Object.fromEntries(r.values.map((v) => [v.key, v])));
      })
      .catch(() => undefined);
  }, []);

  const keys = useMemo(() => Object.entries(defs).filter(([k, d]) => d.group === NHOM_CONTEXT && !k.startsWith("TURN_CONTEXT_")).map(([k]) => k), [defs]);

  async function luuMot(key: string, value: number | boolean | string | null): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      const r = await api.tuning.save({ [key]: value });
      setValues((truoc) => ({ ...truoc, ...Object.fromEntries(r.values.map((v) => [v.key, v])) }));
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  async function resetNhom() {
    for (const k of keys.filter((x) => !values[x]?.fromEnv)) await luuMot(k, null);
  }

  return (
    <>
      <PageHeader icon={IconBrain} title="Ngữ cảnh & Trí nhớ" subtitle="Cấu hình, soi và kiểm thử Turn Context của từng số Zalo." />
      <div className="pb-10">
        <TurnContextPanel
          others={
            group && keys.length > 0 ? (
              <TuningDetailPanel
                group={{ ...group, title: "Ngữ cảnh khác của nhóm", hint: "Lịch sử nạp lại, tóm tắt, trí nhớ — tự lưu từng ô như mọi nhóm khác." }}
                keys={keys}
                defs={defs}
                values={values}
                onSaveOne={luuMot}
                onResetGroup={() => void resetNhom()}
              />
            ) : null
          }
        />
      </div>
    </>
  );
}
