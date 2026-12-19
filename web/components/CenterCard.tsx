"use client";

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, ReactNode } from "react";
import { useFocusTrap } from "@/lib/useFocusTrap";

/**
 * 全局居中弹窗（WindowsCardWithCenterSreen 的原生 React 实现）。
 * 替代 legacy 的 document.getElementById + innerHTML 的 DOM 操作。
 * 用法：const { show } = useCenterCard(); show(<p>...</p>);
 */
interface CenterCardCtx {
  show: (node: ReactNode) => void;
  hide: () => void;
}

const Ctx = createContext<CenterCardCtx>({ show: () => {}, hide: () => {} });

export function CenterCardProvider({ children }: { children: ReactNode }) {
  const [content, setContent] = useState<ReactNode>(null);
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const headingId = useId();

  const show = useCallback((node: ReactNode) => {
    setContent(node);
    setOpen(true);
    document.body.style.overflow = "hidden";
  }, []);

  const hide = useCallback(() => {
    setOpen(false);
    document.body.style.overflow = "";
  }, []);

  // 内容含标题（h1-h6）时自动关联 aria-labelledby；否则保留 JSX 上的 aria-label="确认操作"
  // （两者同时存在时 aria-labelledby 优先；用 DOM 属性避免 effect 内 setState 引发的级联渲染）
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!open) {
      dialog.removeAttribute("aria-labelledby");
      return;
    }
    const panel = dialog.querySelector<HTMLElement>(
      "#WindowsCardWithCenterSreenText h1, #WindowsCardWithCenterSreenText h2, #WindowsCardWithCenterSreenText h3, " +
        "#WindowsCardWithCenterSreenText h4, #WindowsCardWithCenterSreenText h5, #WindowsCardWithCenterSreenText h6"
    );
    if (!panel) {
      dialog.removeAttribute("aria-labelledby");
      return;
    }
    if (!panel.id) panel.id = headingId;
    dialog.setAttribute("aria-labelledby", panel.id);
  }, [open, content, headingId]);

  // 焦点陷阱：打开时优先聚焦关闭按钮；ESC 关闭；关闭后焦点归还
  useFocusTrap(open, dialogRef, {
    initialFocusRef: closeButtonRef,
    onEscape: hide,
  });

  // React 19 同一批次内 hide()+show(newNode) 不会重跑焦点陷阱 effect：
  // 内容替换后若焦点掉到 body / 面板外，把焦点移回面板（关闭按钮或面板本身）。
  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const activeEl = document.activeElement;
    if (activeEl && dialog.contains(activeEl)) return;
    const target = closeButtonRef.current ?? dialog;
    if (target === dialog && !dialog.hasAttribute("tabindex")) dialog.setAttribute("tabindex", "-1");
    try {
      target.focus({ preventScroll: true });
    } catch {
      target.focus();
    }
  }, [open, content]);

  return (
    <Ctx.Provider value={{ show, hide }}>
      {children}
      <div
        id="WindowsCardWithCenterSreen"
        className={open ? "active" : ""}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="确认操作"
        tabIndex={-1}
      >
        <button ref={closeButtonRef} type="button" className="windows-card-close" onClick={hide} aria-label="关闭">
          &times;
        </button>
        <div id="WindowsCardWithCenterSreenText" className="windows-card">
          {content}
        </div>
      </div>
    </Ctx.Provider>
  );
}

export function useCenterCard() {
  return useContext(Ctx);
}
