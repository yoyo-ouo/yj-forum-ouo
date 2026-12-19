"use client";

// 角色设定独立页：只读完整立绘卡 + 点赞 + 返回所有者主页。

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import CharacterSheetCard from "@/components/character/CharacterSheetCard";
import BackButton from "@/components/ui/BackButton";
import { useToast } from "@/components/Toast";
import { useStore } from "@/lib/store";
import { ApiException } from "@/lib/api";
import { characterApi, characterSheetForDisplay, type CharacterSheet } from "@/lib/api/character";

export default function CharacterPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? "";
  const { user } = useStore();
  const { toast } = useToast();
  const [sheet, setSheet] = useState<CharacterSheet | null>(null);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  // 已完成的请求（按 id + reloadKey 记账）：loading 用派生值，避免在 effect 里同步 setLoading
  const [settled, setSettled] = useState<{ id: string; key: number } | null>(null);
  const loading = settled?.id !== id || settled.key !== reloadKey;

  useEffect(() => {
    if (!id) return;
    let alive = true;
    characterApi
      .detail(id)
      .then((r) => {
        if (!alive) return;
        setSheet(characterSheetForDisplay(r.item));
        setError("");
        setSettled({ id, key: reloadKey });
      })
      .catch((e) => {
        if (!alive) return;
        setError(e instanceof ApiException ? e.message : "加载失败");
        setSettled({ id, key: reloadKey });
      });
    return () => {
      alive = false;
    };
  }, [id, reloadKey]);

  /** 重试：重新触发一次请求（loading 由 settled 与 reloadKey 派生） */
  const handleRetry = () => {
    setReloadKey((v) => v + 1);
  };

  const handleLike = async () => {
    if (!sheet) return;
    if (!user) {
      toast("登录后才能点赞", "info");
      return;
    }
    try {
      const r = await characterApi.like(sheet.id);
      setSheet({ ...sheet, liked: r.liked, like_count: r.likes });
    } catch (e) {
      toast(e instanceof ApiException ? e.message : "操作失败", "error");
    }
  };

  return (
    <div className="cs-page">
      {/* 页面级 h1（头部站名已改为非标题元素） */}
      <h1 className="sr-only">{sheet?.name ? `${sheet.name} 的角色设定` : "角色设定"}</h1>
      <BackButton />
      <div className="cs-page-inner">
        {loading ? (
          <p className="loading-text" role="status">加载中…</p>
        ) : error ? (
          <div className="cs-page-empty">
            <i className="fa fa-chain-broken" aria-hidden="true"></i>
            <p role="alert">{error}</p>
            <div className="cs-page-empty-actions">
              <button
                type="button"
                className="cs-btn cs-btn-ghost"
                onClick={handleRetry}
              >
                <i className="fa fa-refresh" aria-hidden="true"></i> 重试
              </button>
              <Link href="/forum" className="cs-btn cs-btn-ghost">
                回论坛逛逛
              </Link>
            </div>
          </div>
        ) : sheet ? (
          <>
            <CharacterSheetCard sheet={sheet} expanded hideExpand onLike={sheet.mine ? undefined : handleLike} showOwner />
            <div className="cs-page-foot">
              <Link href={`/users/${sheet.user_id}`} className="cs-btn cs-btn-ghost">
                <i className="fa fa-user-o" aria-hidden="true"></i> 去 {sheet.owner_name || "TA"} 的主页
              </Link>
              {sheet.published_at ? (
                <span className="cs-page-time">
                  发布于 {new Date(sheet.published_at).toLocaleDateString("zh-CN")}
                </span>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
