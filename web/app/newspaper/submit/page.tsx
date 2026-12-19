"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import RichTextEditor from "@/components/editor/RichTextEditor";
import { AltchaWidget, type AltchaWidgetHandle } from "@/components/AltchaWidget";
import { useToast } from "@/components/Toast";
import { ApiException } from "@/lib/api";
import { DEFAULT_NEWSPAPER_CATEGORIES, newspaperApi } from "@/lib/api/newspaper";
import { refreshSiteConfig, type SiteConfig } from "@/lib/site-config";
import { useStore } from "@/lib/store";
import { useComplianceConfirm } from "@/lib/use-compliance-confirm";

const DRAFT_KEY_PREFIX = "ouo:newspaper-draft-v1";

/** 草稿按登录用户隔离：避免同一浏览器上不同账号互相看到/覆盖对方的草稿 */
function draftKey(userId: string): string {
  return `${DRAFT_KEY_PREFIX}:${userId}`;
}

interface Draft {
  title: string;
  category: string;
  /** 用户最初/最近一次明确选择的栏目（用于栏目停用后再恢复） */
  categoryRaw?: string;
  content: string;
  clientToken: string;
}

function genToken(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID().replace(/-/g, "");
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

function readDraft(userId: string): Draft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(draftKey(userId));
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<Draft>;
    if (!data || typeof data.content !== "string") return null;
    const category = typeof data.category === "string" && data.category ? data.category : "随笔";
    return {
      title: typeof data.title === "string" ? data.title : "",
      category,
      categoryRaw: typeof data.categoryRaw === "string" && data.categoryRaw ? data.categoryRaw : category,
      content: data.content,
      clientToken: typeof data.clientToken === "string" && data.clientToken ? data.clientToken : genToken(),
    };
  } catch {
    return null;
  }
}

function writeDraft(userId: string, draft: Draft) {
  try {
    window.localStorage.setItem(draftKey(userId), JSON.stringify(draft));
  } catch {
    // 隐私模式/配额异常：忽略
  }
}

function clearDraft(userId: string) {
  try {
    window.localStorage.removeItem(draftKey(userId));
  } catch {
    // 忽略
  }
}

function plainLength(html: string): number {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim().length;
}

export default function NewspaperSubmitPage() {
  const { user, loadingUser } = useStore();
  const { toast } = useToast();
  const router = useRouter();
  const altchaRef = useRef<AltchaWidgetHandle>(null);
  const draftCategoryRef = useRef("随笔");
  const confirmingRef = useRef(false);
  const { confirm: confirmCompliance, modal: complianceModal } = useComplianceConfirm();
  const userId = user?.id ?? "";

  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<string>("随笔");
  const [categories, setCategories] = useState<string[]>([...DEFAULT_NEWSPAPER_CATEGORIES]);
  const [categoriesLoaded, setCategoriesLoaded] = useState(false);
  const [content, setContent] = useState("");
  const [clientToken, setClientToken] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  // 投稿栏目由管理端配置（site_configs → /site/config）；不可用时回退默认栏目。
  // 页面重新聚焦/回到前台时强制刷新，及时同步停用或重新启用的栏目。
  useEffect(() => {
    let cancelled = false;
    let lastRefresh = 0;
    const apply = (cfg: SiteConfig | null) => {
      if (cancelled) return;
      const list = cfg?.newspaper_categories?.length
        ? cfg.newspaper_categories
        : [...DEFAULT_NEWSPAPER_CATEGORIES];
      setCategories(list);
      setCategoriesLoaded(true);
    };
    const refresh = () => {
      const now = Date.now();
      if (now - lastRefresh < 5000) return;
      lastRefresh = now;
      void refreshSiteConfig().then(apply);
    };
    refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // 初始化：?edit=<id> 读取本人稿件；否则恢复当前账号的本地草稿（未登录不读）
  useEffect(() => {
    if (loadingUser) return;
    let cancelled = false;
    // 延后一个 tick 执行，避免在 effect 内同步更新加载态
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      if (!userId) {
        setLoading(false);
        return;
      }
      setLoading(true);
      const editId = Number(new URLSearchParams(window.location.search).get("edit") || "");
      if (Number.isFinite(editId) && editId > 0) {
        void (async () => {
          try {
            const r = await newspaperApi.mineDetail(editId);
            if (cancelled) return;
            const s = r.submission;
            if (s.status !== 0 && s.status !== 2) {
              setError("当前状态的稿件不可修改");
            } else {
              setEditingId(s.id);
              setTitle(s.title);
              setCategory(s.category || "其他");
              draftCategoryRef.current = s.category || "其他";
              setContent(s.content_html || "");
            }
          } catch (err) {
            if (!cancelled) setError(err instanceof ApiException ? err.message : "稿件加载失败");
          } finally {
            if (!cancelled) setLoading(false);
          }
        })();
        return;
      }
      const draft = readDraft(userId);
      if (draft) {
        setTitle(draft.title);
        setCategory(draft.category);
        draftCategoryRef.current = draft.categoryRaw || draft.category;
        setContent(draft.content);
        setClientToken(draft.clientToken);
      } else {
        draftCategoryRef.current = "随笔";
        setClientToken(genToken());
      }
      setLoading(false);
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [loadingUser, userId]);

  // 本地草稿：1 秒防抖；编辑已有稿件时不覆盖新投稿草稿；未登录不写
  useEffect(() => {
    if (loading || editingId || !userId) return;
    const timer = window.setTimeout(() => {
      if (!title.trim() && !content.trim()) return;
      writeDraft(userId, { title, category, categoryRaw: draftCategoryRef.current || category, content, clientToken: clientToken || genToken() });
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [title, category, content, clientToken, loading, editingId, userId]);

  const counts = useMemo(() => ({ plain: plainLength(content) }), [content]);
  // 编辑旧稿件时其栏目可能已被管理端停用：显示但不可再选；新投稿/草稿强制使用当前栏目列表
  const categoryOptions = useMemo(() => {
    const options = categories.map((c) => ({ name: c, disabled: false }));
    if (editingId !== null && category && !categories.includes(category)) {
      options.unshift({ name: category, disabled: true });
    }
    return options;
  }, [editingId, category, categories]);

  // 非编辑态：栏目可用时恢复用户最初/最近明确选择的栏目；失效时先用 fallback 展示，
  // 但把原值保留在草稿 categoryRaw 里，栏目重新启用后可以自动恢复。
  useEffect(() => {
    if (editingId !== null) return;
    const preferred = draftCategoryRef.current;
    if (preferred && categories.includes(preferred)) {
      if (category !== preferred) setCategory(preferred);
      return;
    }
    if (categories.includes(category)) return;
    const fallback = categories.includes("其他") ? "其他" : categories[0];
    if (fallback) setCategory(fallback);
  }, [categories, category, editingId]);

  const submit = async () => {
    if (submitting || confirmingRef.current) return;
    if (!user) {
      toast("请先登录后投稿", "warning");
      router.push("/auth?next=/newspaper/submit");
      return;
    }
    const cleanTitle = title.trim();
    if (cleanTitle.length < 2 || cleanTitle.length > 80) {
      toast("标题需 2-80 个字符", "error");
      return;
    }
    if (counts.plain < 1) {
      toast("请填写正文", "error");
      return;
    }
    if (counts.plain > 20000) {
      toast("正文不能超过 20000 字", "error");
      return;
    }
    // 合规确认：含链接/图片/媒体时弹窗确认；选「再想想」则不提交（焦点回编辑器）
    confirmingRef.current = true;
    let ok = false;
    try {
      ok = await confirmCompliance(content);
    } finally {
      confirmingRef.current = false;
    }
    if (!ok) {
      window.setTimeout(() => {
        document.querySelector<HTMLElement>(".np-page .rich-editor-body")?.focus();
      }, 0);
      return;
    }
    setSubmitting(true);
    try {
      let altcha: string | null = null;
      if (altchaRef.current?.isEnabled()) {
        altcha = await altchaRef.current.ensurePayload();
        if (!altcha) {
          toast("请先完成人机验证", "error");
          setSubmitting(false);
          return;
        }
      }
      if (editingId) {
        await newspaperApi.update(editingId, { title: cleanTitle, category, content_html: content });
        toast("稿件已保存，重新进入待审", "success");
      } else {
        await newspaperApi.submit({
          title: cleanTitle,
          category,
          content_html: content,
          client_token: clientToken || genToken(),
          altcha: altcha ?? undefined,
        });
        clearDraft(userId);
        toast("已提交审核，结果将发送到邮箱", "success");
      }
      router.push(`/users/${encodeURIComponent(user.id)}?tab=submissions`);
    } catch (err) {
      toast(err instanceof ApiException ? err.message : "提交失败", "error");
      setSubmitting(false);
    }
  };

  if (loadingUser || loading) {
    return (
      <div className="np-page">
        <h1 className="sr-only">投稿</h1>
        <div className="np-empty" role="status">加载中…</div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="np-page">
        <h1 className="sr-only">投稿</h1>
        <div className="np-empty">
          登录后即可向论坛报投稿。{" "}
          <Link className="np-btn primary" href="/auth?next=/newspaper/submit">去登录</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="np-page">
      <div className="np-submit">
        <div className="np-toolbar">
          <Link className="np-btn" href="/newspaper">
            <i className="fa fa-angle-left" aria-hidden="true" /> 返回论坛报
          </Link>
          <span className="np-pill">{editingId ? "修改稿件" : "投稿"}</span>
        </div>

        <div className="np-paper" style={{ paddingTop: 26 }}>
          <h1 style={{ margin: "0 0 6px", fontFamily: "Songti SC, Noto Serif SC, serif", fontSize: 26 }}>
            {editingId ? "修改投稿" : "投一篇稿"}
          </h1>
          <p style={{ margin: "0 0 18px", fontSize: 12.5, color: "var(--color-text-tertiary)" }}>
            过审只代表稿件合格，编辑会把它编入某一期；正式发布后才会公开，届时会在消息中心通知你。
          </p>

          {error && <div className="np-note np-note-error" role="alert">{error}</div>}

          <div className="np-field">
            <label htmlFor="np-title-input">标题 <span className="hint">2-80 字</span></label>
            <input
              id="np-title-input"
              className="np-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={80}
              placeholder="给这篇稿子起个名字"
              required
              aria-required="true"
              disabled={!!error}
            />
          </div>

          <div className="np-field">
            <label id="np-category-label">
              栏目
              {categoriesLoaded ? "" : <span className="hint" role="status">加载中…</span>}
            </label>
            <div className="np-cats" role="group" aria-labelledby="np-category-label">
              {categoryOptions.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  className={`np-cat ${category === c.name ? "on" : ""}`}
                  aria-pressed={category === c.name}
                  onClick={() => {
                    draftCategoryRef.current = c.name;
                    setCategory(c.name);
                  }}
                  disabled={!!error || c.disabled}
                  title={c.disabled ? "该栏目已停用：可保留原栏目，或改选其他栏目" : undefined}
                >
                  {c.name}
                  {c.disabled && <span className="np-cat-off">已停用</span>}
                </button>
              ))}
            </div>
          </div>

          <div className="np-field">
            <label id="np-content-label">正文 <span className="hint">富文本，支持图片与引用卡片；{counts.plain} / 20000</span></label>
            <RichTextEditor
              value={content}
              onChange={setContent}
              placeholder="从这里开始写……"
              stickyToolbar={false}
              contentMaxHeight={560}
              uploadScene="newspaper_image"
              ariaLabel="正文"
              ariaRequired
            />
          </div>

          <div className="np-note">
            投稿后会进入审核队列；审核结果会发送到你的邮箱，也可在个人中心「投稿」里查看。修改待审/未通过的稿件后会重新进入待审。
          </div>

          <div className="np-actions">
            <Link className="np-btn" href={user ? `/users/${encodeURIComponent(user.id)}?tab=submissions` : "/newspaper"}>
              我的投稿
            </Link>
            <button
              type="button"
              className="np-btn primary"
              aria-busy={submitting}
              onClick={() => void submit()}
              disabled={submitting || !!error || !categoriesLoaded}
            >
              {submitting ? "提交中…" : editingId ? "保存并重新提交" : "提交审核"}
            </button>
          </div>
        </div>
      </div>

      <div style={{ display: "none" }} aria-hidden="true">
        <AltchaWidget ref={altchaRef} onError={(msg) => toast(msg, "warning")} />
      </div>
      {/* 内容合规确认弹窗（含链接/图片/媒体时提交前弹出） */}
      {complianceModal}
    </div>
  );
}
