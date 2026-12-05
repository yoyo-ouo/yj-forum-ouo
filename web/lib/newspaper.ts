import type { NewspaperIssueSummary } from "./api/newspaper";

/** 期刊封面的年月（YYYY.MM）；无效日期返回空串。 */
export function issueCoverDate(
  issue: Pick<NewspaperIssueSummary, "published_at" | "created_at">
): string {
  const raw = issue.published_at || issue.created_at;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(d);
  const year = parts.find((p) => p.type === "year")?.value || "";
  const month = parts.find((p) => p.type === "month")?.value || "";
  return year && month ? `${year}.${month}` : "";
}
