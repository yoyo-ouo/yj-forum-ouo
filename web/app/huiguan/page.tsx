"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ListEmpty, ListLoading } from "@/components/ui/ListState";
import { apiErrorMessage, guildApi, type GuildListItem } from "@/lib/api";

function fmtDate(raw?: string | null): string {
  if (!raw) return "";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 会馆广场：展示所有会馆（与首页同风格的扁平列表） */
export default function HuiGuanSquarePage() {
  const [guilds, setGuilds] = useState<GuildListItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [errorText, setErrorText] = useState("加载失败，请稍后重试");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    guildApi
      .list()
      .then((r) => {
        if (!cancelled) setGuilds([...(r.guilds || [])].sort((a, b) => a.id - b.id));
      })
      .catch((err) => {
        if (!cancelled) {
          setGuilds([]);
          setErrorText(apiErrorMessage(err, "加载失败，请稍后重试"));
          setFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [retry]);

  return (
    <div className="home-list-page home-list-page--fill home-list-page--sticky">
      <div className="home-main">
        <div className="home-section-head">
          <h1 className="home-section-title">
            <i className="fa fa-home" aria-hidden="true"></i>
            <span>会馆广场</span>
            <span className="home-section-desc">走进会馆，遇见同好</span>
          </h1>
        </div>

        {guilds === null ? (
          <ListLoading className="home-section-state" />
        ) : guilds.length === 0 ? (
          <div className="home-section-state">
            <ListEmpty
              className="home-section-empty-text"
              text={failed ? errorText : "还没有会馆"}
            />
            {failed && (
              <button
                type="button"
                className="home-load-more-btn"
                onClick={() => {
                  setFailed(false);
                  setErrorText("加载失败，请稍后重试");
                  setGuilds(null);
                  setRetry((n) => n + 1);
                }}
              >
                <i className="fa fa-refresh" aria-hidden="true"></i> 重试
              </button>
            )}
          </div>
        ) : (
          <div className="guild-square-list">
            {guilds.map((g) => {
              const created = fmtDate(g.created_at);
              return (
                <Link key={g.uuid || g.slug} className="guild-square-item" href={`/huiguan/${g.slug}`}>
                  <div className="guild-square-main">
                    <span className="guild-square-name">{g.name}</span>
                    <p className="guild-square-intro">{g.intro || "这个会馆还没有简介～"}</p>
                    <div className="guild-square-info">
                      <span>
                        <i className="fa fa-user-o" aria-hidden="true"></i>
                        馆长：{g.leader?.name || "虚位以待"}
                      </span>
                      {created && (
                        <span>
                          <i className="fa fa-calendar-o" aria-hidden="true"></i>
                          创建于 {created}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="guild-square-stats">
                    <span className="guild-square-stat">
                      <strong>{g.member_count}</strong>
                      <span>成员</span>
                    </span>
                    <span className="guild-square-stat">
                      <strong>{g.post_count ?? 0}</strong>
                      <span>帖子</span>
                    </span>
                  </div>
                  <i className="fa fa-angle-right guild-square-arrow" aria-hidden="true"></i>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
