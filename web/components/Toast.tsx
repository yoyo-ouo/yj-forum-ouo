"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from "react";

export type ToastType = "success" | "error" | "info" | "warning";

interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
  icon: string;
  leaving?: boolean;
}

interface ToastCtx {
  toast: (message: string, type?: ToastType) => void;
}

const Ctx = createContext<ToastCtx>({ toast: () => {} });

const TYPE_ICON: Record<ToastType, string> = {
  success: "fa fa-check",
  error: "fa fa-times",
  info: "fa fa-info",
  warning: "fa fa-exclamation-triangle",
};

/** 展示时长(ms)：错误/警告 6000，成功/信息 3000；另加 LEAVE_MS 离场动画 */
const DURATION: Record<ToastType, number> = {
  success: 3000,
  info: 3000,
  error: 6000,
  warning: 6000,
};
const LEAVE_MS = 250; // 离场动画时长
let uid = 0;

/** 单个 Toast 的计时状态（悬停/聚焦可暂停并按剩余时长续时） */
interface ToastRuntime {
  remaining: number;
  deadline: number;
  timeout: ReturnType<typeof setTimeout> | null;
  leaveTimeout: ReturnType<typeof setTimeout> | null;
  leaving: boolean;
  pauseReasons: Set<"hover" | "focus">;
}

/**
 * 胶囊状态提醒 Toast(全局,单例挂在 layout)。
 * 用法:const { toast } = useToast();
 *   toast("操作成功");        // 默认 info
 *   toast("保存成功", "success");
 *   toast("保存失败", "error");
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const runtimes = useRef<Map<number, ToastRuntime>>(new Map());

  const clearRuntime = useCallback((id: number) => {
    const rt = runtimes.current.get(id);
    if (!rt) return;
    if (rt.timeout) clearTimeout(rt.timeout);
    if (rt.leaveTimeout) clearTimeout(rt.leaveTimeout);
    runtimes.current.delete(id);
  }, []);

  const remove = useCallback(
    (id: number) => {
      clearRuntime(id);
      setItems((list) => list.filter((t) => t.id !== id));
    },
    [clearRuntime]
  );

  const dismiss = useCallback(
    (id: number) => {
      const rt = runtimes.current.get(id);
      if (!rt) {
        setItems((list) => list.filter((t) => t.id !== id));
        return;
      }
      if (rt.leaving) return;
      rt.leaving = true;
      if (rt.timeout) {
        clearTimeout(rt.timeout);
        rt.timeout = null;
      }
      setItems((list) => list.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
      rt.leaveTimeout = setTimeout(() => remove(id), LEAVE_MS);
    },
    [remove]
  );

  /** 按剩余时长启动/继续自动关闭计时 */
  const startTimer = useCallback(
    (id: number) => {
      const rt = runtimes.current.get(id);
      if (!rt || rt.leaving) return;
      const ms = Math.max(0, rt.remaining);
      rt.deadline = Date.now() + ms;
      rt.timeout = setTimeout(() => {
        const current = runtimes.current.get(id);
        if (!current) return;
        current.timeout = null;
        current.remaining = 0;
        dismiss(id);
      }, ms);
    },
    [dismiss]
  );

  /** 暂停：记录剩余时长并停表（悬停/聚焦可叠加，全部解除后才续时） */
  const pause = useCallback((id: number, reason: "hover" | "focus") => {
    const rt = runtimes.current.get(id);
    if (!rt || rt.leaving) return;
    const wasPaused = rt.pauseReasons.size > 0;
    rt.pauseReasons.add(reason);
    if (wasPaused) return;
    if (rt.timeout) {
      clearTimeout(rt.timeout);
      rt.timeout = null;
    }
    rt.remaining = Math.max(0, rt.deadline - Date.now());
  }, []);

  const resume = useCallback(
    (id: number, reason: "hover" | "focus") => {
      const rt = runtimes.current.get(id);
      if (!rt || rt.leaving) return;
      if (!rt.pauseReasons.has(reason)) return;
      rt.pauseReasons.delete(reason);
      if (rt.pauseReasons.size > 0) return;
      startTimer(id);
    },
    [startTimer]
  );

  const toast = useCallback(
    (message: string, type: ToastType = "info") => {
      const id = ++uid;
      const duration = DURATION[type] ?? DURATION.info;
      setItems((list) => [...list, { id, type, message, icon: TYPE_ICON[type] }]);
      runtimes.current.set(id, {
        remaining: duration,
        deadline: Date.now() + duration,
        timeout: null,
        leaveTimeout: null,
        leaving: false,
        pauseReasons: new Set(),
      });
      startTimer(id);
    },
    [startTimer]
  );

  // 卸载时清理全部计时器
  useEffect(() => {
    const map = runtimes.current;
    return () => {
      map.forEach((rt) => {
        if (rt.timeout) clearTimeout(rt.timeout);
        if (rt.leaveTimeout) clearTimeout(rt.leaveTimeout);
      });
      map.clear();
    };
  }, []);

  return (
    <Ctx.Provider value={{ toast }}>
      {children}
      <div className="toast-container" id="toast-container">
        {items.map((t) => (
          <div
            key={t.id}
            className={`toast-pill toast-${t.type}${t.leaving ? " toast-leaving" : ""}`}
            onMouseEnter={() => pause(t.id, "hover")}
            onMouseLeave={() => resume(t.id, "hover")}
            onFocus={() => pause(t.id, "focus")}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) resume(t.id, "focus");
            }}
          >
            <i className={t.icon} aria-hidden="true"></i>
            <span className="toast-text" role={t.type === "error" ? "alert" : "status"}>
              {t.message}
            </span>
            <button
              type="button"
              className="toast-close"
              aria-label="关闭提示"
              onClick={() => dismiss(t.id)}
            >
              <i className="fa fa-times" aria-hidden="true"></i>
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useToast() {
  return useContext(Ctx);
}
