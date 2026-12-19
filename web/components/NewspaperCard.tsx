import Link from "next/link";
import type { NewspaperIssueSummary } from "@/lib/api/newspaper";
import { mediaUrl } from "@/lib/media";
import { issueCoverDate } from "@/lib/newspaper";

/** 期刊卡片（首页分区网格 / 论坛报列表共用）：文本区在左、封面在右；期号/日期 → 标题 → 摘要 → 篇数/主编 */
export default function NewspaperCard({ issue }: { issue: NewspaperIssueSummary }) {
  const cover = mediaUrl(issue.cover_media_id);
  const date = issueCoverDate(issue);

  return (
    <Link className="news-card" href={`/newspaper/${issue.id}`}>
      <div className="news-card-body">
        <div className="news-card-meta">
          <span className="news-card-no">第 {String(issue.issue_no).padStart(3, "0")} 期</span>
          {date && <span>{date}</span>}
        </div>
        <h3 className="news-card-title">{issue.title}</h3>
        {issue.summary && <p className="news-card-summary">{issue.summary}</p>}
        <div className="news-card-footer">
          <span>
            <i className="fa fa-file-text-o" aria-hidden="true"></i> {issue.item_count} 篇稿件
          </span>
          {issue.editor_name && <span>主编 {issue.editor_name}</span>}
        </div>
      </div>
      <div className="news-card-cover">
        {cover ? (
          <img src={cover} alt={`${issue.title} 封面`} loading="lazy" />
        ) : (
          <i className="fa fa-newspaper-o" aria-hidden="true"></i>
        )}
      </div>
    </Link>
  );
}
