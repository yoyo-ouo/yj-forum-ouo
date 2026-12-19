"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import GlobalLoading from "@/components/GlobalLoading";
import RichTextEditor from "@/components/editor/RichTextEditor";
import TagInput from "@/components/editor/TagInput";
import SchedulePicker from "@/components/post/SchedulePicker";
import { useToast } from "@/components/Toast";
import BackButton from "@/components/ui/BackButton";
import {
  postDraftApi,
  userApi,
  guildApi,
  ApiException,
  apiErrorMessage,
  GuildMembership,
  PostDraft,
  PostDraftPayload,
} from "@/lib/api";
import { POST_CATEGORIES, contrastText, themeColor, themeInk, themeTint } from "@/lib/constants";
import { stripInlineTagAnchors } from "@/lib/tags";
import { useStore } from "@/lib/store";
import { useComplianceConfirm } from "@/lib/use-compliance-confirm";
import { useDraftAutosave, type DraftSaveState } from "@/lib/use-draft-autosave";

const COMPLIANCE = [
  "遵守中华人民共和国相关法律法规，不得发布违法违规内容",
  "禁止涉及政治敏感、涉黄涉暴、血腥恐怖、毒品赌博等内容",
  "禁止人身攻击、谩骂侮辱、恶意引战、网络暴力等行为",
  "禁止发布广告、 spam、外链刷量、引流等垃圾信息",
  "禁止泄露他人或自己的隐私信息（真实姓名、电话、地址等）",
  "禁止侵犯他人知识产权，转载请注明出处或获得授权",
  "内容应与论坛主题（罗小黑战记及二次元文化）相关，鼓励友善交流",
  "违反以上规定的帖子将被删除，情节严重者将封禁账号",
];

/** 富文本是否为空（无文本且无图片/引用节点）：编辑器空文档序列化为 <p></p>；仅内联标签不算正文 */
function hasRichContent(html: string): boolean {
  const text = stripInlineTagAnchors(html)
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .trim();
  return !!text || /<img\b/i.test(html) || /data-embed=/i.test(html);
}

/** 本地时区 YYYY-MM-DDTHH:mm 时间串（定时选择器与 min/max 共用口径） */
function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 定时发布时间约束：最早当前时间 +5 分钟，最晚 +1 年 */
const SCHEDULE_MIN_AHEAD_MS = 5 * 60 * 1000;
const SCHEDULE_MAX_AHEAD_MS = 365 * 24 * 60 * 60 * 1000;

/** 是否超过最晚定时发布时间（+1 年）；放在组件外，避免渲染期纯度规则误报读当前时间 */
function isBeyondScheduleMax(t: number): boolean {
  return t > Date.now() + SCHEDULE_MAX_AHEAD_MS;
}

/** 向上取整到下一整分钟（含秒/毫秒时进位）：分钟粒度下保证 min 提交时依旧有效 */
function ceilToMinute(t: number): Date {
  const d = new Date(t);
  if (d.getSeconds() > 0 || d.getMilliseconds() > 0) d.setMinutes(d.getMinutes() + 1);
  d.setSeconds(0, 0);
  return d;
}

/** 计算定时范围（最早 +5 分钟〔向上取整到分〕/ 最晚 +1 年）；在事件/effect 中调用，避免渲染期读 Date.now */
function computePublishBounds() {
  const now = Date.now();
  return {
    min: toLocalInput(ceilToMinute(now + SCHEDULE_MIN_AHEAD_MS)),
    max: toLocalInput(new Date(now + SCHEDULE_MAX_AHEAD_MS)),
  };
}

/** 本地时间串 → RFC3339（非法值返回 undefined） */
function toIsoOrUndefined(local: string): string | undefined {
  if (!local) return undefined;
  const t = new Date(local).getTime();
  return Number.isFinite(t) ? new Date(t).toISOString() : undefined;
}

/** 只显示时分（保存时间/定时提示用） */
function fmtClock(v?: string | null): string {
  if (!v) return "";
  const d = new Date(v);
  if (isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const PUBLIC_CATEGORY_KEYS = new Set(POST_CATEGORIES.map((c) => c.key));

/** 与服务端一致的正文原始字节上限（256KB） */
const MAX_POST_CONTENT_BYTES = 256 * 1024;

/** UTF-8 字节数（用于提交前提示，服务端仍会二次校验） */
function contentByteLength(html: string): number {
  if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(html).length;
  return html.length * 3;
}

/** 发布幂等 token：同一编辑器会话保持不变；草稿被别处删除后自动另存也复用它 */
function makePublishToken(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `pt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

/** 未登录路由守卫：等待会话加载完成后跳转登录页（避免未登录进入发帖界面） */
function RequireAuth({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { user, loadingUser } = useStore();

  useEffect(() => {
    if (!loadingUser && !user) router.replace("/auth");
  }, [loadingUser, user, router]);

  if (loadingUser || !user) {
    return (
      <div className="route-loading">
        <GlobalLoading />
      </div>
    );
  }
  return <>{children}</>;
}

/**
 * 发帖页（useSearchParams 需在 Suspense 内，遵循 Next.js App Router 规范）：
 * 发布到（公共空间 / 我的会馆）+ 分类联动 + 富文本编辑器（TipTap，提交 HTML）。
 * ?guild=slug 预选会馆；?draft=id 继续编辑草稿（仅作者本人可读）。
 * 所有编辑默认自动保存为草稿，点「发布」才对外可见。
 */
export default function PostCreatePage() {
  return (
    <RequireAuth>
      <Suspense
        fallback={
          <div className="route-loading">
            <GlobalLoading />
          </div>
        }
      >
        <PostCreateEntry />
      </Suspense>
    </RequireAuth>
  );
}

/** 入口：区分「新建」与「继续编辑草稿」 */
function PostCreateEntry() {
  const params = useSearchParams();
  const draftId = params.get("draft") || "";
  const guildSlug = params.get("guild") || "";
  if (draftId) return <DraftLoader key={draftId} id={draftId} guildSlug={guildSlug} />;
  return <PostCreateEditor initialDraftId={null} initialDraft={null} guildSlug={guildSlug} />;
}

/** 草稿加载器：只有作者本人能读到（服务端按 user_id 过滤，其他人一律 404） */
function DraftLoader({ id, guildSlug }: { id: string; guildSlug: string }) {
  const [draft, setDraft] = useState<PostDraft | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    postDraftApi
      .get(id)
      .then((r) => {
        if (alive) setDraft(r.draft);
      })
      .catch((e) => {
        if (alive) setError(e instanceof ApiException ? e.message : "草稿加载失败");
      });
    return () => {
      alive = false;
    };
  }, [id]);

  if (error) {
    return (
      <>
        <div className="post-create-container">
          <div className="post-create-header">
            <BackButton className="post-create-back" />
            <h1 className="post-create-title">草稿不可用</h1>
            <div style={{ width: 60 }}></div>
          </div>
          <div className="post-create-form post-draft-error-card">
            <i className="fa fa-exclamation-circle" aria-hidden="true"></i>
            <p role="alert">{error}</p>
            <p className="post-draft-error-hint">草稿只能由作者本人读取，它可能已在其他设备被删除。</p>
            <div className="form-actions">
              <Link className="btn-submit" href="/post/create">
                新建帖子
              </Link>
            </div>
          </div>
        </div>
      </>
    );
  }

  if (!draft) {
    return (
      <div className="route-loading">
        <GlobalLoading />
      </div>
    );
  }

  return (
    <PostCreateEditor
      key={draft.id}
      initialDraftId={draft.id}
      initialDraft={draft}
      guildSlug={guildSlug}
    />
  );
}

/** 草稿保存状态条 */
function DraftStatus({
  state,
  savedAt,
  error,
  onRetry,
}: {
  state: DraftSaveState;
  savedAt: string | null;
  error: string;
  onRetry: () => void;
}) {
  if (state === "saving") {
    return (
      <span className="post-draft-status is-saving">
        <i className="fa fa-spinner fa-spin" aria-hidden="true"></i> 正在保存草稿…
      </span>
    );
  }
  if (state === "dirty") {
    return (
      <span className="post-draft-status is-dirty">
        <i className="fa fa-pencil" aria-hidden="true"></i> 有新的更改，3 秒后自动保存…
      </span>
    );
  }
  if (state === "saved") {
    return (
      <span className="post-draft-status is-saved">
        <i className="fa fa-check" aria-hidden="true"></i> 已自动保存{savedAt ? ` · ${fmtClock(savedAt)}` : ""}
      </span>
    );
  }
  if (state === "error") {
    return (
      <button type="button" className="post-draft-status is-error" onClick={onRetry}>
        <i className="fa fa-exclamation-circle" aria-hidden="true"></i> {error || "自动保存失败"}，点此重试
      </button>
    );
  }
  if (savedAt) {
    return (
      <span className="post-draft-status is-saved">
        <i className="fa fa-check" aria-hidden="true"></i> 草稿已保存 · {fmtClock(savedAt)}
      </span>
    );
  }
  return (
    <span className="post-draft-status is-idle">
      <i className="fa fa-cloud" aria-hidden="true"></i> 编辑内容会自动保存为草稿，发布后才对外可见
    </span>
  );
}

function PostCreateEditor({
  initialDraftId,
  initialDraft,
  guildSlug,
}: {
  initialDraftId: string | null;
  initialDraft: PostDraft | null;
  guildSlug: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { confirm: confirmCompliance, modal: complianceModal } = useComplianceConfirm();
  // 旧草稿没有 token 时生成一个；首次保存会写回服务端，刷新后继续复用
  const [publishToken] = useState(() => initialDraft?.publish_token || makePublishToken());

  const initialCategory = initialDraft?.category || "";
  // 草稿的定时时间在首次挂载时算一次；草稿编辑器只会在客户端加载后挂载（DraftLoader 先请求），
  // 因此这里读 Date.now 不会造成 SSR/hydration 不一致。
  const initialSchedule = useMemo(() => {
    const raw = initialDraft?.scheduled_at;
    if (!raw) return null;
    const d = new Date(raw);
    if (isNaN(d.getTime())) return null;
    const live = computePublishBounds();
    const local = toLocalInput(d);
    const value = local < live.min ? live.min : local > live.max ? live.max : local;
    return { bounds: live, value, adjusted: value !== local };
  }, [initialDraft]);

  const [title, setTitle] = useState(initialDraft?.title || "");
  const [content, setContent] = useState(initialDraft?.content || "");
  // 标签（不含 #；最多 20 个），草稿读取时恢复
  const [tags, setTags] = useState<string[]>(() => (Array.isArray(initialDraft?.tags) ? initialDraft.tags : []));
  const [pubCat, setPubCat] = useState(PUBLIC_CATEGORY_KEYS.has(initialCategory) ? initialCategory : POST_CATEGORIES[0].key);
  const [guildCat, setGuildCat] = useState(initialCategory);
  const [guildCats, setGuildCats] = useState<string[]>([]);
  const [target, setTarget] = useState<"public" | "guild">("public");
  const [guild, setGuild] = useState<GuildMembership | null>(null);
  const [guildFallback, setGuildFallback] = useState(false);
  const [membershipError, setMembershipError] = useState("");
  const [noticeOpen, setNoticeOpen] = useState(false);
  // 定时发布（可选）：开关 + 日期/时间选择器（本地时间；提交转 UTC ISO）
  const [scheduled, setScheduled] = useState(!!initialSchedule);
  const [publishAt, setPublishAt] = useState(initialSchedule?.value || "");
  const [publishBounds, setPublishBounds] = useState<{ min: string; max: string } | null>(initialSchedule?.bounds || null);
  const [scheduleAdjusted, setScheduleAdjusted] = useState(!!initialSchedule?.adjusted);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const confirmTimerRef = useRef<number | null>(null);
  // 防双击「发布」造成重复帖子（第二条请求会因草稿已删除而走新建兜底）
  const publishingRef = useRef(false);
  // 会馆恢复后，若用户在加载期间已经写了内容，补一次落盘让 target/guild 与 UI 一致
  const titleRef = useRef(title);
  const contentRef = useRef(content);
  useEffect(() => {
    titleRef.current = title;
    contentRef.current = content;
  });

  // 自动保存：快照函数每次渲染后刷新，3 秒防抖由 hook 统一处理
  const autosave = useDraftAutosave({
    initialDraftId,
    getPayload: (): PostDraftPayload => {
      const category = target === "guild" ? guildCat : pubCat;
      const guildUuid = target === "guild" && guild ? guild.uuid : "";
      const scheduledAt = scheduled && publishAt ? toIsoOrUndefined(publishAt) : undefined;
      return {
        title: title.trim(),
        content,
        category,
        publish_token: publishToken,
        tags,
        ...(guildUuid ? { guild_uuid: guildUuid } : {}),
        ...(scheduledAt ? { scheduled_at: scheduledAt } : {}),
      };
    },
    hasContent: () => title.trim().length > 0 || hasRichContent(content),
  });

  // 会馆归属：新帖默认发到已加入会馆；草稿按保存时的 guild_uuid 恢复，会馆变了则回退公共空间
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await userApi.me();
        if (!alive) return;
        setMembershipError("");
        if (!r.guild) {
          if (initialDraft?.guild_uuid) setGuildFallback(true);
          return;
        }
        setGuild(r.guild);
        const d = await guildApi.detail(r.guild.slug);
        if (!alive) return;
        const names = (d.guild.categories || []).map((c) => c.name);
        setGuildCats(names);
        let nextTarget: "public" | "guild" = "public";
        if (initialDraft) {
          const draftGuild = initialDraft.guild_uuid || "";
          nextTarget = draftGuild && draftGuild === r.guild.uuid ? "guild" : "public";
          if (draftGuild && draftGuild !== r.guild.uuid) setGuildFallback(true);
        } else if (!guildSlug || guildSlug === r.guild.slug) {
          // 未指定会馆：沿用「已加入则默认发到会馆」；指定了非本人所属会馆：退回公共空间
          nextTarget = "guild";
        }
        if (nextTarget === "guild") {
          setGuildCat(names.includes(initialCategory) ? initialCategory : names[0] || "");
        } else {
          if (initialDraft) {
            setPubCat(PUBLIC_CATEGORY_KEYS.has(initialCategory) ? initialCategory : POST_CATEGORIES[0].key);
          }
          setGuildCat(names[0] || "");
        }
        setTarget(nextTarget);
        // 新帖：若会馆加载期间已经输入内容，标记一次脏数据，让草稿保存到正确的空间/分类
        if (!initialDraft && (titleRef.current.trim() || hasRichContent(contentRef.current))) {
          autosave.markDirty();
        }
      } catch (e) {
        // 会馆信息加载失败：保持公共空间，但明确提示，避免静默把会馆稿发到公共空间
        setMembershipError(apiErrorMessage(e, "会馆信息加载失败"));
        if (initialDraft?.guild_uuid) setGuildFallback(true);
      }
    })();
    return () => {
      alive = false;
    };
    // initialCategory 由 initialDraft 派生，二者同步；guildSlug 变化时需要重新匹配
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guildSlug, initialDraft]);

  // 放弃草稿的二次确认计时器清理
  useEffect(() => {
    return () => {
      if (confirmTimerRef.current) window.clearTimeout(confirmTimerRef.current);
    };
  }, []);

  /** 切换定时发布：开启时计算时间范围（最早 +5 分钟 / 最晚 +1 年） */
  const toggleScheduled = (on: boolean) => {
    setScheduled(on);
    if (on) setPublishBounds(computePublishBounds());
    setScheduleAdjusted(false);
    autosave.markDirty();
  };

  const category = target === "guild" ? guildCat : pubCat;
  const chips = target === "guild" ? guildCats : POST_CATEGORIES.map((c) => c.key);
  const theme = themeColor(guild?.theme_color);
  const themeFg = contrastText(theme);
  const inkStyle = { "--guild-ink": themeInk(theme) } as React.CSSProperties;
  const editingDraft = !!autosave.draftId || !!initialDraftId;
  const canDiscard = editingDraft || hasRichContent(content) || !!title.trim();

  const submit = async () => {
    if (publishingRef.current || discarding) return;
    if (!title.trim()) return setErr("请输入标题");
    // 编辑器空文档序列化为 <p></p>，故按「无文本且无图片/引用节点」判空
    if (!hasRichContent(content)) return setErr("请输入内容");
    if (contentByteLength(content) > MAX_POST_CONTENT_BYTES) return setErr("正文过长（上限 256KB）");
    const imgCount = (content.match(/<img\b/gi) || []).length;
    const embedCount = (content.match(/data-embed=/gi) || []).length;
    if (imgCount > 60 || embedCount > 30) return setErr("图片/引用数量过多");
    // 目标为会馆时必须携带会馆 uuid：缺失说明会馆数据异常，明确报错阻断，
    // 避免静默降级成发布到公共空间
    if (target === "guild" && !guild?.uuid) {
      toast("会馆标识缺失，请刷新重试", "error");
      return;
    }
    // 定时发布：校验范围（客户端本地时间 → UTC ISO，与服务端 RFC3339 口径一致）
    let publishedAt: string | undefined;
    if (scheduled) {
      if (!publishAt) return setErr("请选择定时发布时间");
      // 最早时间随「当前时间」实时前移：刷新边界，并把已选值收敛到最新的最早可选时间，
      // 避免「选择时合法、提交时已过期」的边界死区（选今天 → 立即提交被拒）。
      const live = computePublishBounds();
      setPublishBounds(live);
      const value = publishAt < live.min ? live.min : publishAt;
      if (value !== publishAt) setPublishAt(value);
      const t = new Date(value).getTime();
      if (!Number.isFinite(t)) return setErr("定时发布时间无效");
      if (isBeyondScheduleMax(t)) return setErr("定时发布时间不能超过 1 年");
      publishedAt = new Date(t).toISOString();
    }
    publishingRef.current = true;
    setBusy(true);
    setErr("");
    let published = false;
    try {
      // 1) 暂停自动保存（定时/离开 flush），并把最新内容强制落盘、拿到有效草稿 id
      //    （旧流程在这里只看在途状态 + getDraftId，刚输入就发布时会拿不到 id 而走新建）
      autosave.pause();
      const id = await autosave.flushNow();
      if (!id) {
        if (autosave.getLastErrorStatus() === 404) {
          // 草稿已在别处删除：保持暂停，不新建草稿/帖子，等待用户刷新查看
          setErr("草稿不存在，可能已在其他页面发布或删除，请刷新页面查看");
        } else {
          autosave.resume();
          setErr("草稿保存失败，请稍后重试");
        }
        return;
      }
      // 2) 合规确认：含链接/图片/媒体时弹窗，用户选「再想想」则回到编辑
      const ok = await confirmCompliance(content);
      if (!ok) {
        autosave.resume();
        focusEditorLater();
        return;
      }
      // 3) 只走草稿发布（不做 postApi.create 兜底：草稿 404 不新建帖子/草稿）
      const categoryValue = target === "guild" ? guildCat : pubCat;
      const guildUuid = target === "guild" && guild ? guild.uuid : undefined;
      const publishPayload: PostDraftPayload = {
        title: title.trim(),
        content,
        category: categoryValue,
        publish_token: publishToken,
        tags,
        ...(guildUuid ? { guild_uuid: guildUuid } : {}),
        ...(publishedAt ? { scheduled_at: publishedAt } : {}),
      };
      try {
        const r = await postDraftApi.publish(id, publishPayload);
        published = true;
        autosave.markPublished();
        router.push(`/post/${r.id}`);
        // 成功后保持 busy（finally 不解除）直到路由跳转完成，避免跳转前再次点击
      } catch (e) {
        if (e instanceof ApiException && e.status === 404) {
          // 草稿不存在：不 resume（否则会触发自动另存新草稿）/不新建帖子
          setErr("草稿不存在，可能已在其他页面发布或删除，请刷新页面查看");
          return;
        }
        throw e;
      }
    } catch (e) {
      autosave.resume();
      setErr(apiErrorMessage(e, "发布失败"));
    } finally {
      if (!published) {
        publishingRef.current = false;
        setBusy(false);
      }
    }
  };

  /** 「再想想」后焦点回编辑器（等待弹窗卸载与焦点归还后再聚焦） */
  const focusEditorLater = () => {
    window.setTimeout(() => {
      document.querySelector<HTMLElement>(".post-create-form .rich-editor-body")?.focus();
    }, 0);
  };

  /** 取消：尽量把内容存成草稿再离开；保存失败时留在页面提示重试 */
  const cancel = async () => {
    if (discarding) return;
    if (!canDiscard) {
      router.back();
      return;
    }
    const ok = await autosave.waitForIdle();
    if (!ok && (hasRichContent(content) || title.trim())) {
      toast("草稿自动保存失败，请点击状态条重试后再离开", "error");
      return;
    }
    // 内容已落盘：停止自动保存并放行 beforeunload，再回论坛广场。
    // 不要在这里更新地址栏（replaceState 会被 Next App Router 观察到并重挂编辑器）。
    autosave.suppress();
    toast("已保存为草稿", "success");
    router.replace("/forum");
  };

  /** 放弃草稿：二次确认后删除服务端草稿（没有草稿记录时直接离开） */
  const discardDraft = async () => {
    if (discarding) return;
    if (!confirmDiscard) {
      setConfirmDiscard(true);
      if (confirmTimerRef.current) window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = window.setTimeout(() => setConfirmDiscard(false), 4000);
      return;
    }
    if (confirmTimerRef.current) window.clearTimeout(confirmTimerRef.current);
    setDiscarding(true);
    // 暂停而不是永久停止：删除失败时要能恢复自动保存，避免编辑器进入「假保存」状态
    autosave.pause();
    const id = autosave.getDraftId();
    if (id) {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 10000);
      try {
        await postDraftApi.remove(id, controller.signal);
      } catch (e) {
        // 已在别处删除视为成功
        if (!(e instanceof ApiException) || e.status !== 404) {
          autosave.resume();
          setDiscarding(false);
          setConfirmDiscard(false);
          toast(`${e instanceof ApiException ? e.message : "草稿删除失败"}；已恢复自动保存`, "error");
          return;
        }
      } finally {
        window.clearTimeout(timeout);
      }
    }
    autosave.suppress();
    toast("已放弃草稿", "success");
    router.push("/forum");
    setDiscarding(false);
  };

  return (
    <>
      <div className="post-create-container">
        <div className="post-create-header">
          <BackButton className="post-create-back" onClick={() => void cancel()} />
          <h1 className="post-create-title">{initialDraftId ? "编辑草稿" : "发布新帖子"}</h1>
          <div style={{ width: 60 }}></div>
        </div>

        <div className="post-create-form">
          {/* 草稿状态条：让「自动保存」始终可见、可重试 */}
          <div className="post-draft-bar">
            <span className={`post-draft-chip ${editingDraft ? "is-draft" : ""}`}>
              <i className="fa fa-file-text-o" aria-hidden="true"></i> {editingDraft ? "草稿" : "自动保存"}
            </span>
            <div className="post-draft-status-wrap" role="status" aria-live="polite">
              <DraftStatus
                state={autosave.saveState}
                savedAt={autosave.savedAt || initialDraft?.updated_at || null}
                error={autosave.saveError}
                onRetry={autosave.retry}
              />
            </div>
            {canDiscard && (
              <button
                type="button"
                className={`post-draft-discard ${confirmDiscard ? "is-confirming" : ""}`}
                aria-live="polite"
                onClick={discardDraft}
              >
                <i className={`fa ${confirmDiscard ? "fa-exclamation-triangle" : "fa-trash-o"}`} aria-hidden="true"></i>
                {confirmDiscard ? "确定放弃？" : "放弃草稿"}
              </button>
            )}
          </div>

          {/* 发布到 */}
          <div className="form-group">
            <span className="form-label" id="post-target-label">发布到</span>
            <div className="post-target-segmented" role="group" aria-labelledby="post-target-label">
              <button
                type="button"
                className={`post-target-btn ${target === "public" ? "active" : ""}`}
                aria-pressed={target === "public"}
                style={target === "public" ? { background: "var(--color-primary)" } : undefined}
                onClick={() => {
                  setTarget("public");
                  autosave.markDirty();
                }}
              >
                <i className="fa fa-globe" aria-hidden="true"></i> 公共空间
              </button>
              {guild && (
                <button
                  type="button"
                  className={`post-target-btn ${target === "guild" ? "active" : ""}`}
                  aria-pressed={target === "guild"}
                  style={
                    target === "guild"
                      ? ({ background: theme, borderColor: theme, "--guild-btn-fg": themeFg } as React.CSSProperties)
                      : undefined
                  }
                  onClick={() => {
                    setTarget("guild");
                    autosave.markDirty();
                  }}
                >
                  <i className="fa fa-home" aria-hidden="true"></i> 我的会馆（{guild.name}）
                </button>
              )}
            </div>
            {target === "guild" && guild && (
              <p className="post-target-hint theme-ink" style={inkStyle}>
                <i className="fa fa-info-circle" aria-hidden="true"></i> 帖子将发布到会馆「{guild.name}」，所有访客可见
              </p>
            )}
            {guildFallback && (
              <p className="post-target-hint post-target-hint-warn">
                <i className="fa fa-info-circle" aria-hidden="true"></i> 草稿原先的会馆已不可用，将发布到公共空间
              </p>
            )}
            {membershipError && (
              <p className="post-target-hint post-target-hint-warn">
                <i className="fa fa-exclamation-circle" aria-hidden="true"></i> {membershipError}；当前按公共空间发布，请刷新页面重试
              </p>
            )}
          </div>

          {/* 分类（会馆无自定义分类时隐藏） */}
          {chips.length > 0 && (
            <div className="form-group">
              <span className="form-label" id="post-category-label">帖子分类</span>
              <div
                className="form-category-select"
                id="form-category-select"
                role="group"
                aria-labelledby="post-category-label"
              >
                {chips.map((key) => {
                  const label = target === "guild" ? key : POST_CATEGORIES.find((c) => c.key === key)?.label || key;
                  const active = category === key;
                  return (
                    <button
                      type="button"
                      key={key}
                      className={`category-chip ${active ? "active" : ""}`}
                      aria-pressed={active}
                      data-value={key}
                      style={active && target === "guild" ? { background: theme, color: themeFg } : undefined}
                      onClick={() => {
                        if (target === "guild") setGuildCat(key);
                        else setPubCat(key);
                        autosave.markDirty();
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="form-group">
            <label className="form-label" htmlFor="post-title-input">帖子标题</label>
            <input
              type="text"
              className="form-input"
              id="post-title-input"
              placeholder="请输入标题..."
              maxLength={100}
              aria-required="true"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                autosave.markDirty();
              }}
            />
          </div>

          {/* 标签（仅帖子编辑页保留独立输入框；与正文内 #标签 节点双向同步） */}
          <div className="form-group">
            <label className="form-label" htmlFor="post-tags-input">
              标签<span className="post-tag-hint">（选填，最多 20 个；与正文内 #标签 双向同步）</span>
            </label>
            <TagInput
              id="post-tags-input"
              value={tags}
              onChange={(next) => {
                setTags(next);
                autosave.markDirty();
              }}
              max={20}
              placeholder="输入标签后按回车添加，可搜索已有标签…"
            />
          </div>

          <div className="form-group">
            <span className="form-label" id="post-content-label">帖子内容</span>
            <RichTextEditor
              value={content}
              onChange={(html, meta) => {
                setContent(html);
                if (!meta?.silent) autosave.markDirty();
              }}
              tagMode="manage"
              tags={tags}
              onTagsChange={(next, meta) => {
                setTags(next);
                if (!meta?.silent) autosave.markDirty();
              }}
              placeholder="在此输入正文…"
              ariaLabel="帖子内容"
              ariaRequired
            />
          </div>

          {/* 定时发布（可选） */}
          <div className="form-group">
            <label className="post-schedule-toggle">
              <input type="checkbox" checked={scheduled} onChange={(e) => toggleScheduled(e.target.checked)} />
              <i className="fa fa-clock-o" aria-hidden="true"></i> 定时发布
            </label>
            {scheduled && publishBounds && (
              <>
                <SchedulePicker
                  value={publishAt}
                  min={publishBounds.min}
                  max={publishBounds.max}
                  onChange={(v) => {
                    setPublishAt(v);
                    setScheduleAdjusted(false);
                    autosave.markDirty();
                  }}
                />
                <p className="post-schedule-hint">
                  <i className="fa fa-info-circle" aria-hidden="true"></i> 到点后自动发布：最早为当前时间 5 分钟后，最晚 1 年内；未到时间前仅自己可见。
                </p>
                {scheduleAdjusted && (
                  <p className="post-schedule-hint post-schedule-hint-warn">
                    <i className="fa fa-exclamation-circle" aria-hidden="true"></i> 草稿里暂存的定时时间已过（或超出范围），已调整为可选范围，请确认。
                  </p>
                )}
              </>
            )}
          </div>

          {err && <p className="post-create-error" role="alert">{err}</p>}

          <div className="form-actions">
            <button type="button" className="btn-cancel" disabled={discarding} onClick={cancel}>取消</button>
            <button
              type="button"
              className="btn-submit"
              id="post-submit-btn"
              disabled={busy || discarding}
              aria-busy={busy}
              onClick={submit}
              style={target === "guild" ? { background: theme, color: themeFg } : undefined}
            >
              <i className="fa fa-paper-plane" aria-hidden="true"></i> {busy ? "发布中..." : scheduled ? "定时发布" : "发布"}
            </button>
          </div>

          {/* 发帖须知（默认收起） */}
          <div className={`post-compliance-collapse ${noticeOpen ? "open" : ""}`} style={noticeOpen ? { background: themeTint(theme, "14") } : undefined}>
            <button
              type="button"
              className="post-compliance-toggle"
              onClick={() => setNoticeOpen(!noticeOpen)}
              aria-expanded={noticeOpen}
              aria-controls="post-compliance-list"
            >
              <i className="fa fa-shield" aria-hidden="true"></i>
              <span>发帖须知</span>
              <i className={`fa ${noticeOpen ? "fa-chevron-up" : "fa-chevron-down"} post-compliance-arrow`} aria-hidden="true"></i>
            </button>
            {noticeOpen && (
              <ul className="post-compliance-list" id="post-compliance-list">
                {COMPLIANCE.map((li, i) => (
                  <li key={i}>{li}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
      {/* 内容合规确认弹窗（含链接/图片/媒体时发布前弹出） */}
      {complianceModal}
    </>
  );
}
