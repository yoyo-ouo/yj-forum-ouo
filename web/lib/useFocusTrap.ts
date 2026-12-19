"use client";

import { useEffect, useRef, type RefObject } from "react";

/** 焦点陷阱选项（均为可选） */
export interface FocusTrapOptions {
  /** 激活时优先聚焦的元素（缺省：容器内首个可见可聚焦元素） */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** 按下 Escape 时的回调（不传则不拦截 Escape，交由调用方处理） */
  onEscape?: () => void;
  /** 释放时是否把焦点还给打开前的元素（默认 true） */
  restoreFocus?: boolean;
}

/** 陷阱栈条目：仅栈顶陷阱处理 Tab / Escape，支持弹窗叠加 */
interface TrapEntry {
  containerRef: RefObject<HTMLElement | null>;
}

// 模块级状态挂在 globalThis 上，避免 HMR / 多 bundle 场景下丢失
const trapState = globalThis as unknown as {
  __yjFocusTrapStack?: TrapEntry[];
  __yjFocusTrapLastOutsideFocus?: HTMLElement | null;
  __yjFocusTrapFocusInInstalled?: boolean;
};

function getTrapStack(): TrapEntry[] {
  if (!trapState.__yjFocusTrapStack) trapState.__yjFocusTrapStack = [];
  return trapState.__yjFocusTrapStack;
}

/** 元素是否处于任一活动陷阱容器内 */
function isInsideActiveTrap(el: Element): boolean {
  for (const entry of getTrapStack()) {
    const container = entry.containerRef.current;
    if (container && container.contains(el)) return true;
  }
  return false;
}

/**
 * 全局 focusin 监听（首次使用时安装）：记录最近获得焦点、且不处于任何活动陷阱容器内的元素，
 * 供陷阱激活时识别 opener（子组件 autoFocus 可能在 passive effect 之前就改变 activeElement）。
 */
function ensureOutsideFocusListener(): void {
  if (typeof document === "undefined" || trapState.__yjFocusTrapFocusInInstalled) return;
  trapState.__yjFocusTrapFocusInInstalled = true;
  document.addEventListener(
    "focusin",
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (isInsideActiveTrap(target)) return;
      trapState.__yjFocusTrapLastOutsideFocus = target;
    },
    true
  );
}

/** 可聚焦元素选择器（按钮/链接等均排除 tabindex="-1"） */
const FOCUSABLE_SELECTOR = [
  'a[href]:not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  '[contenteditable="true"]:not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(",");

/** 容器内全部可见、可聚焦元素（无布局框 / visibility:hidden 视为不可见） */
function getFocusableElements(container: HTMLElement): HTMLElement[] {
  if (container.getClientRects().length === 0) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hasAttribute("disabled")) return false;
    if (el.getAttribute("aria-hidden") === "true") return false;
    if (el.getClientRects().length === 0) return false;
    if (getComputedStyle(el).visibility === "hidden") return false;
    return true;
  });
}

/** 当前应处理键盘事件的陷阱：栈顶且容器可见（不可见容器不阻塞外层） */
function getTopVisibleEntry(): TrapEntry | null {
  const stack = getTrapStack();
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const container = stack[i].containerRef.current;
    if (container && container.getClientRects().length > 0) return stack[i];
  }
  return null;
}

/**
 * 焦点陷阱：active 为 true 时把焦点移入容器、Tab 在容器内循环、
 * 可选响应 Escape，释放时把焦点归还给打开前的元素。
 */
export function useFocusTrap(
  active: boolean,
  containerRef: RefObject<HTMLElement | null>,
  options?: FocusTrapOptions
): void {
  // 首次使用时安装全局 focusin 监听（渲染期即安装，确保打开前的焦点事件已被记录）
  ensureOutsideFocusListener();

  // 用 ref 保存选项：调用方可传内联对象，避免每次渲染都重跑 effect
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  useEffect(() => {
    if (!active) return;
    const container = containerRef.current;
    if (!container) return;

    // 容器不可见（如宽屏下 display:none 的移动抽屉）：不抢焦、不挂拦截、不设置 opener
    if (container.getClientRects().length === 0) return;

    // 记录打开前的焦点元素（opener）：优先取最近获得焦点的陷阱外元素，
    // 避免子组件 autoFocus 已把焦点移入弹层时误记为弹层内元素
    const lastOutside = trapState.__yjFocusTrapLastOutsideFocus;
    const opener =
      lastOutside && document.contains(lastOutside) && !container.contains(lastOutside)
        ? lastOutside
        : document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;

    const entry: TrapEntry = { containerRef };
    const stack = getTrapStack();
    stack.push(entry);

    const focusInitial = () => {
      const currentContainer = containerRef.current;
      if (!currentContainer || currentContainer.getClientRects().length === 0) return;
      // 焦点已在容器内（子组件 autoFocus / 子 effect 已聚焦）时不抢
      if (document.activeElement && currentContainer.contains(document.activeElement)) return;
      const preferred = optionsRef.current?.initialFocusRef?.current;
      const target = preferred ?? getFocusableElements(currentContainer)[0] ?? currentContainer;
      // 容器需要可获得焦点（tabIndex=-1）才能作为兜底
      if (target === currentContainer && !currentContainer.hasAttribute("tabindex")) {
        currentContainer.setAttribute("tabindex", "-1");
      }
      if (typeof target.focus !== "function") return;
      try {
        target.focus({ preventScroll: true });
      } catch {
        target.focus();
      }
    };

    // 延迟到下一帧聚焦，确保容器已渲染且尺寸稳定
    let rafId: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        focusInitial();
      });
    } else {
      timerId = setTimeout(() => {
        timerId = null;
        focusInitial();
      }, 0);
    }

    const onKeyDown = (event: KeyboardEvent) => {
      // 只有栈顶陷阱处理 Tab / Escape；非栈顶直接放行（不 preventDefault / stopPropagation）
      if (getTopVisibleEntry() !== entry) return;
      const currentContainer = containerRef.current;
      if (!currentContainer || currentContainer.getClientRects().length === 0) return;

      if (event.key === "Escape") {
        const onEscape = optionsRef.current?.onEscape;
        if (onEscape) {
          event.stopPropagation();
          onEscape();
        }
        return;
      }
      if (event.key !== "Tab") return;
      const focusables = getFocusableElements(currentContainer);
      if (focusables.length === 0) {
        // 没有可聚焦元素：把焦点固定在容器自身
        event.preventDefault();
        if (!currentContainer.hasAttribute("tabindex")) currentContainer.setAttribute("tabindex", "-1");
        currentContainer.focus({ preventScroll: true });
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const activeEl = document.activeElement as HTMLElement | null;
      const inside = !!activeEl && currentContainer.contains(activeEl) && activeEl !== currentContainer;
      if (event.shiftKey) {
        if (!inside || activeEl === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (!inside || activeEl === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown, true);

    return () => {
      if (rafId !== null && typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(rafId);
      }
      if (timerId !== null) clearTimeout(timerId);
      document.removeEventListener("keydown", onKeyDown, true);
      const i = stack.lastIndexOf(entry);
      if (i >= 0) stack.splice(i, 1);
      const restore = optionsRef.current?.restoreFocus;
      if (restore !== false && opener && document.contains(opener) && typeof opener.focus === "function") {
        try {
          opener.focus({ preventScroll: true });
        } catch {
          opener.focus();
        }
      }
    };
  }, [active, containerRef]);
}
