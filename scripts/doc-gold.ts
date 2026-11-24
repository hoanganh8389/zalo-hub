/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-O1 (doc 10 §7, D140-12, R-DIAG-LOCAL) — the golden-file scoreboard of the read ladder. LOCAL ONLY (never VPS / GitHub):
// the files are real papers of the owner (masked) under zalo-hub/tests/fixtures/doc-gold/ (git-ignored). Each file `<name>.<ext>` has `<name>.truth.json`:
//   { "text"?: "the true text (for CER)", "doc_type"?: "invoice", "fields"?: { "total": 1320000, … }, "book"?: { "offer": true, "family": "cashbook", "direction": "out" }, "hand"?: true }
// Run: `corepack pnpm doc-gold` (uses the cell's configured models — purpose ocr / vision / json — through the same code paths as production; tenant = DOC_GOLD_TENANT, default 0).
// Gate (doc 10 §7): CER ≤ 0.08 printed / ≤ 0.15 handwriting · fields ≥ 90 % · doc_type ≥ 90 % · book decision ≥ 90 % · 0 files silently empty. Exit 1 when a gate fails.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";

const DIR = path.resolve(process.env.DOC_GOLD_DIR ?? "tests/fixtures/doc-gold");
const TENANT = Number(process.env.DOC_GOLD_TENANT ?? 0);

/** character error rate = Levenshtein(hyp, ref) / |ref| on whitespace-normalised text. Pure. */
export function cer(hyp: string, ref: string): number {
  const a = hyp.replace(/\s+/g, " ").trim();
  const b = ref.replace(/\s+/g, " ").trim();
  if (!b.length) return a.length ? 1 : 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]! / b.length;
}

type Truth = { text?: string; doc_type?: string; fields?: Record<string, unknown>; book?: { offer: boolean; family?: string; direction?: string }; hand?: boolean };
type Row = { file: string; status: string; cer: number | null; type_ok: boolean | null; fields_ok: number | null; fields_n: number; book_ok: boolean | null; ocr_pages: number; ms: number };

async function main(): Promise<void> {
  if (!existsSync(DIR)) {
    console.log(`[doc-gold] chưa có thư mục ${DIR} — đặt tệp mẫu (đã che dữ liệu) + <tên>.truth.json vào đó (doc 10 §7).`);
    return;
  }
  const { setupTestEnv } = await import("../src/shared/test-env-setup.js");
  if (process.env.DOC_GOLD_REAL_DB !== "1") setupTestEnv(); // the dev DB is never written unless asked
  const { bizcityReadDocument, docReadText } = await import("../src/documents/doc-read.js");
  const { documentExtractPrompt } = await import("../src/brain-api/entry-meta-prompts.js");
  const { documentDocOf } = await import("../src/brain-api/entry-meta-extract.js");
  const { bizcityBookIntent } = await import("../src/brain-api/book-intent.js");
  const { generateDocumentReading } = await import("../src/brain-api/entry-meta-generate.js");
  const account = process.env.DOC_GOLD_ACCOUNT ?? "";
  const gen = (p: string) => generateDocumentReading(p, { accountId: account, threadId: "doc-gold" });
  const files = readdirSync(DIR).filter((f) => !f.endsWith(".truth.json") && !f.startsWith("."));
  const rows: Row[] = [];
  for (const f of files) {
    const base = f.replace(/\.[^.]+$/, "");
    const truthPath = path.join(DIR, `${base}.truth.json`);
    const truth: Truth = existsSync(truthPath) ? (JSON.parse(readFileSync(truthPath, "utf8")) as Truth) : {};
    const ext = (/\.([a-z0-9]+)$/i.exec(f)?.[1] ?? "").toLowerCase();
    const t0 = Date.now();
    const read = await bizcityReadDocument({ data: readFileSync(path.join(DIR, f)), ext }, { tenantId: TENANT, ref: `GOLD-${base}`.slice(0, 20), autoPages: 300 });
    const text = docReadText(read);
    const answer = text ? await gen(documentExtractPrompt("TL-0", f, text.slice(0, 12_000), text.length > 12_000)).catch(() => "") : "";
    const { doc } = documentDocOf(answer, new Date());
    let fieldsOk = 0;
    const fieldsN = Object.keys(truth.fields ?? {}).length;
    for (const [k, v] of Object.entries(truth.fields ?? {})) {
      const got = k === "total" ? doc?.totals?.amount ?? doc?.fields?.[k] : doc?.fields?.[k];
      if (String(got ?? "").replace(/\s+/g, " ").trim().toLowerCase() === String(v).replace(/\s+/g, " ").trim().toLowerCase()) fieldsOk++;
    }
    let bookOk: boolean | null = null;
    if (truth.book) {
      const i = await bizcityBookIntent({ ref: "TL-0", doc, senderRole: "owner", generate: gen }).catch(() => null);
      bookOk = !!i && i.offer === truth.book.offer && (!truth.book.offer || ((!truth.book.family || i.family === truth.book.family || (truth.book.family === "customer" && !!i.customer)) && (!truth.book.direction || i.lines[0]?.direction === truth.book.direction)));
    }
    rows.push({ file: f, status: read.status, cer: truth.text ? Math.round(cer(text, truth.text) * 1000) / 1000 : null, type_ok: truth.doc_type ? doc?.type === truth.doc_type : null, fields_ok: fieldsN ? fieldsOk : null, fields_n: fieldsN, book_ok: bookOk, ocr_pages: read.units.ocr_page, ms: Date.now() - t0 });
  }
  console.table(rows);
  const pct = (xs: (boolean | null)[]): number | null => {
    const v = xs.filter((x): x is boolean => x !== null);
    return v.length ? v.filter(Boolean).length / v.length : null;
  };
  const hand = new Set(files.filter((f) => existsSync(path.join(DIR, `${f.replace(/\.[^.]+$/, "")}.truth.json`)) && (JSON.parse(readFileSync(path.join(DIR, `${f.replace(/\.[^.]+$/, "")}.truth.json`), "utf8")) as Truth).hand));
  const cerBad = rows.filter((r) => r.cer !== null && r.cer > (hand.has(r.file) ? 0.15 : 0.08)).map((r) => r.file);
  const fieldSum = rows.reduce((s, r) => s + (r.fields_ok ?? 0), 0);
  const fieldTot = rows.reduce((s, r) => s + r.fields_n, 0);
  const typePct = pct(rows.map((r) => r.type_ok));
  const bookPct = pct(rows.map((r) => r.book_ok));
  const silent = rows.filter((r) => r.status === "failed" && r.cer === null).map((r) => r.file);
  const gates = {
    cer: cerBad.length === 0,
    fields: fieldTot === 0 || fieldSum / fieldTot >= 0.9,
    doc_type: typePct === null || typePct >= 0.9,
    book: bookPct === null || bookPct >= 0.9,
    no_silent_empty: silent.length === 0,
  };
  console.log(`[doc-gold] files=${rows.length} cer_bad=${cerBad.join(",") || "-"} fields=${fieldSum}/${fieldTot} doc_type=${typePct === null ? "-" : Math.round(typePct * 100) + "%"} book=${bookPct === null ? "-" : Math.round(bookPct * 100) + "%"} silent=${silent.join(",") || "-"}`);
  console.log(`[claude-handoff] scripts/doc-gold.ts ${Object.entries(gates).map(([k, v]) => `${k}=${v ? "PASS" : "FAIL"}`).join(" ")}`);
  if (Object.values(gates).some((v) => !v)) process.exitCode = 1;
}

if (process.argv[1] && /doc-gold\.ts$/.test(process.argv[1])) void main();
