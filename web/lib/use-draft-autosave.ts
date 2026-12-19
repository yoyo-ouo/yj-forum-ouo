"use client";

// ===== 帖子草稿自动保存 =====
// 约定：任意改动 3 秒防抖后自动保存；首次保存时若还没有草稿记录，先创建再写。
// 设计要点：
//   - 保存失败不会丢弃本地内容（dirty 保持 true），下一次改动或手动「重试」会再试；
//   - 发布前调用 pause() 停掉定时/离开自动 flush，再用 flushNow() 等待并拿到有效 draftId；
//   - 发布/放弃草稿前调用 suppress() / markPublished()，阻止卸载或迟到响应把已发布/已删除的草稿又写回来；
//   - 404（草稿已在别处删除）：仅在普通编辑态（未暂停/未强制保存/未 suppress）才自动另存为新的草稿；
//     发布过程中/发布成功后收到 404 不得新建草稿；
//   - 页面隐藏 / 卸载时尽力落盘（暂停/永久停止时不写），浏览器真正关闭时由 beforeunload 兜底提示。

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiException, postDraftApi, type PostDraftPayload } from "@/lib/api";

export type DraftSaveState = "idle" | "dirty" | "saving" | "saved" | "error";

/** 自动保存防抖时长（产品要求：有新的更改则 3 秒后保存） */
export const DRAFT_AUTOSAVE_DELAY = 3000;

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** 草稿已在别处删除时的提示（发布流程中不自动新建草稿） */
const DRAFT_NOT_FOUND_MESSAGE = "草稿不存在，可能已在其他页面发布或删除";

export interface UseDraftAutosaveOptions {
  /** 打开已有草稿时传入其 id；新建时传 null */
  initialDraftId: string | null;
  /** 读取当前表单快照（用 ref 保存，定时器触发时总是拿最新值） */
  getPayload: () => PostDraftPayload;
  /** 是否已有可创建草稿的实际内容（标题或正文）；空页面不建草稿 */
  hasContent: () => boolean;
}

export interface DraftAutosave {
  draftId: string | null;
  saveState: DraftSaveState;
  savedAt: string | null;
  saveError: string;
  /** 当前是否处于暂停态（定时/离开自动保存均已停） */
  isPaused: boolean;
  /** 表单发生改动：标记 dirty 并重置 3 秒防抖（暂停时只记录 dirty，不排定时器） */
  markDirty: () => void;
  /** 立即保存（返回是否成功；无改动/暂停态直接返回 true）；keepalive=true 用于页面卸载 */
  flush: (keepalive?: boolean) => Promise<boolean>;
  /**
   * 立即强制保存并等待完成（发布流程专用：暂停态下仍可保存；会等待在途保存并在其后写入最新内容）。
   * 返回有效草稿 id；保存失败或无有效草稿时返回 null（可用 getLastErrorStatus 区分 404）。
   */
  flushNow: () => Promise<string | null>;
  /** 等待在途保存并确保最新内容落盘（离开前调用）；返回是否已无未保存内容 */
  waitForIdle: () => Promise<boolean>;
  /** 读取当前草稿 id（刚创建、state 尚未刷新时也能拿到） */
  getDraftId: () => string | null;
  /** 最近一次保存失败的错误状态码（用于区分 404 草稿不存在）；成功后清空 */
  getLastErrorStatus: () => number | null;
  /** 暂停自动保存（可恢复；发布流程/放弃草稿的删除请求期间使用） */
  pause: () => void;
  /** 恢复自动保存（发布失败/删除失败时回滚 pause） */
  resume: () => void;
  /** 永久停止自动保存（发布/放弃成功后的导航前调用） */
  suppress: () => void;
  /** 标记已发布：等价于 suppress + 记录发布态，后续 404 不再自动新建草稿 */
  markPublished: () => void;
  /** 手动重试失败的保存 */
  retry: () => void;
}

export function useDraftAutosave({
  initialDraftId,
  getPayload,
  hasContent,
}: UseDraftAutosaveOptions): DraftAutosave {
  const [draftId, setDraftId] = useState<string | null>(initialDraftId);
  const [saveState, setSaveState] = useState<DraftSaveState>("idle");
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [saveError, setSaveError] = useState("");
  const [isPaused, setIsPaused] = useState(false);

  const draftIdRef = useRef<string | null>(initialDraftId);
  const getPayloadRef = useRef(getPayload);
  const hasContentRef = useRef(hasContent);
  const dirtyRef = useRef(false);
  const changeVersionRef = useRef(0);
  const suppressedRef = useRef(false);
  const publishedRef = useRef(false);
  // 暂停可回滚（发布期间 / 删除草稿请求期间）
  const pausedRef = useRef(false);
  // 仅「保存成功/已发布后主动离开」才放行 beforeunload；异常态仍保留离开提示
  const allowUnloadRef = useRef(false);
  const lastErrorStatusRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  // 保存队列：所有保存尝试串行执行（避免并发 PUT 互相覆盖；在途冲突时等待而不是直接放弃）
  const queueRef = useRef<Promise<boolean>>(Promise.resolve(true));

  // 每次渲染后刷新快照函数（定时器/卸载回调读的都是最新值）
  useEffect(() => {
    getPayloadRef.current = getPayload;
    hasContentRef.current = hasContent;
  });

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const flushRef = useRef<(keepalive?: boolean) => Promise<boolean>>(async () => true);

  /** 排一个短延迟自动保存（保存期间又有改动时用） */
  const scheduleQuickSave = useCallback(() => {
    if (suppressedRef.current || pausedRef.current) return;
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void flushRef.current();
    }, 200);
  }, [clearTimer]);

  /** 单次保存尝试（force=true 时忽略暂停态，发布流程专用） */
  const doSave = useCallback(
    async (keepalive: boolean, force: boolean): Promise<boolean> => {
      if (suppressedRef.current) return true;
      if (pausedRef.current && !force) return true;
      // 强制保存：即使没有 dirty 标记，只要还没草稿且有内容也要创建（避免发布时拿不到 id）
      const needForceCreate = force && !draftIdRef.current && hasContentRef.current();
      if (!dirtyRef.current && !needForceCreate) return true;
      clearTimer();

      const version = changeVersionRef.current;
      const payload = getPayloadRef.current();
      let id = draftIdRef.current;
      // 没有草稿且还没有实际内容：什么都不写，避免空草稿堆积
      if (!id && !hasContentRef.current()) {
        dirtyRef.current = false;
        if (mountedRef.current) setSaveState("idle");
        return true;
      }

      if (mountedRef.current) {
        setSaveState("saving");
        setSaveError("");
      }
      try {
        if (!id) {
          const created = await postDraftApi.create(keepalive);
          id = created.id;
          draftIdRef.current = id;
          if (mountedRef.current) setDraftId(id);
        }
        const r = await postDraftApi.save(id, payload, keepalive);
        lastErrorStatusRef.current = null;
        if (suppressedRef.current) return true;
        if (mountedRef.current) {
          setSavedAt(r.saved_at || new Date().toISOString());
          setSaveError("");
          if (changeVersionRef.current === version) {
            dirtyRef.current = false;
            setSaveState("saved");
          } else {
            // 保存期间又有新改动：保持 dirty，稍后再存一轮
            dirtyRef.current = true;
            setSaveState("dirty");
            scheduleQuickSave();
          }
        } else if (changeVersionRef.current === version) {
          dirtyRef.current = false;
        }
        return true;
      } catch (e) {
        const status = e instanceof ApiException ? e.status : null;
        lastErrorStatusRef.current = status;
        if (mountedRef.current) {
          setSaveState("error");
          if (status === 404 && !pausedRef.current && !force && !suppressedRef.current && !publishedRef.current) {
            // 普通编辑态：草稿已在别处删除 → 清空 id，下一轮自动保存另存为新草稿（文字内容不丢）
            draftIdRef.current = null;
            setDraftId(null);
            dirtyRef.current = true;
            scheduleQuickSave();
            setSaveError("草稿已在别处删除，正在另存为新的草稿…");
          } else if (status === 404) {
            // 发布流程中 / 已永久停止：404 不得新建草稿（由页面提示刷新，不凭空多出一份）
            setSaveError(DRAFT_NOT_FOUND_MESSAGE);
          } else {
            setSaveError(e instanceof ApiException ? e.message : "自动保存失败");
          }
        }
        return false;
      }
    },
    [clearTimer, scheduleQuickSave]
  );

  /** 串行入队：在途保存完成后才执行本次尝试 */
  const enqueue = useCallback(
    (keepalive: boolean, force: boolean): Promise<boolean> => {
      const prev = queueRef.current.catch(() => false);
      const next = prev.then(() => doSave(keepalive, force));
      queueRef.current = next;
      return next;
    },
    [doSave]
  );

  const flush = useCallback(
    (keepalive = false): Promise<boolean> => {
      if (suppressedRef.current || pausedRef.current) return Promise.resolve(true);
      return enqueue(keepalive, false);
    },
    [enqueue]
  );

  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  const flushNow = useCallback(async (): Promise<string | null> => {
    clearTimer();
    // 串行队列：等在途保存结束后再强制保存最新内容；若在途保存刚刚成功且无新改动，doSave 直接返回 true
    const ok = await enqueue(false, true);
    if (!ok) return null;
    if (dirtyRef.current) {
      // 保存期间又有新改动：再排一轮尝试
      const again = await enqueue(false, true);
      if (!again) return null;
    }
    if (dirtyRef.current) return null;
    return draftIdRef.current;
  }, [clearTimer, enqueue]);

  const markDirty = useCallback(() => {
    if (suppressedRef.current) return;
    dirtyRef.current = true;
    changeVersionRef.current += 1;
    if (mountedRef.current) setSaveState("dirty");
    if (pausedRef.current) return;
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void flushRef.current();
    }, DRAFT_AUTOSAVE_DELAY);
  }, [clearTimer]);

  const waitForIdle = useCallback(async (): Promise<boolean> => {
    clearTimer();
    // 等待在途队列排空
    for (let i = 0; i < 60; i += 1) {
      const pending = queueRef.current;
      await pending.catch(() => false);
      if (queueRef.current === pending) break;
    }
    if (suppressedRef.current) return true;
    if (pausedRef.current) return !dirtyRef.current;
    if (dirtyRef.current) {
      const ok = await flushRef.current();
      if (!ok) return false;
      for (let i = 0; i < 60 && dirtyRef.current; i += 1) await sleep(50);
    }
    for (let i = 0; i < 60; i += 1) {
      const pending = queueRef.current;
      await pending.catch(() => false);
      if (queueRef.current === pending) break;
    }
    return !dirtyRef.current;
  }, [clearTimer]);

  const getDraftId = useCallback(() => draftIdRef.current, []);
  const getLastErrorStatus = useCallback(() => lastErrorStatusRef.current, []);

  const pause = useCallback(() => {
    pausedRef.current = true;
    clearTimer();
    if (mountedRef.current) setIsPaused(true);
  }, [clearTimer]);

  const resume = useCallback(() => {
    pausedRef.current = false;
    if (mountedRef.current) setIsPaused(false);
    if (suppressedRef.current) return;
    if (hasContentRef.current()) {
      dirtyRef.current = true;
      changeVersionRef.current += 1;
      if (mountedRef.current) setSaveState("dirty");
      clearTimer();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        void flushRef.current();
      }, DRAFT_AUTOSAVE_DELAY);
    }
  }, [clearTimer]);

  const suppress = useCallback(() => {
    suppressedRef.current = true;
    allowUnloadRef.current = true;
    dirtyRef.current = false;
    clearTimer();
  }, [clearTimer]);

  const markPublished = useCallback(() => {
    publishedRef.current = true;
    suppress();
  }, [suppress]);

  const retry = useCallback(() => {
    if (suppressedRef.current || pausedRef.current) return;
    dirtyRef.current = true;
    void flushRef.current();
  }, []);

  // 页面隐藏 / 关闭时尽力落盘；卸载时也保存一次（SPA 内部跳转）。暂停/永久停止时不写。
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") {
        if (!pausedRef.current && !suppressedRef.current) void flushRef.current(true);
      }
    };
    const onPageHide = () => {
      if (!pausedRef.current && !suppressedRef.current) void flushRef.current(true);
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);

  // 组件卸载：清理定时器并最后尝试保存（暂停/已发布时不写）
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
      if (dirtyRef.current && !suppressedRef.current && !pausedRef.current) {
        void flushRef.current(true);
      }
    };
  }, [clearTimer]);

  // 还有未保存内容时，真正关闭/刷新页面给出原生提示（自动保存 3 秒空窗兜底）
  useEffect(() => {
    if (saveState !== "dirty" && saveState !== "saving" && saveState !== "error") return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (allowUnloadRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [saveState]);

  return {
    draftId,
    saveState,
    savedAt,
    saveError,
    isPaused,
    markDirty,
    flush,
    flushNow,
    waitForIdle,
    getDraftId,
    getLastErrorStatus,
    pause,
    resume,
    suppress,
    markPublished,
    retry,
  };
}
