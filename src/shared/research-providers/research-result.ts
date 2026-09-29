/**
 * Hình dạng kết quả DÙNG CHUNG cho mọi provider nghiên cứu (arXiv, Scholar,
 * GitHub, StackExchange, Hacker News, Wikipedia) và cách format chúng thành
 * chữ cho model đọc - 6 tool cùng cần đúng logic này nên gom một chỗ thay vì
 * chép lại 6 lần.
 */
export type ResearchResult = {
  title: string;
  url: string;
  snippet: string;
  date?: string;
  source?: string;
};

export function formatResearchResults(header: string, results: ResearchResult[]): string {
  const lines = [header];
  results.forEach((r, i) => {
    lines.push(`${i + 1}. ${r.title}`);
    const meta = [r.date, r.source].filter(Boolean).join(" | ");
    lines.push(`   ${r.url}${meta ? `  ${meta}` : ""}`);
    if (r.snippet) lines.push(`   ${r.snippet}`);
  });
  return lines.join("\n");
}
