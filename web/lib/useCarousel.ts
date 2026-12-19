"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent } from "react";

/**
 * 轮播状态（会馆详情 / 会馆公告共用）：
 * - 默认约 5s 自动切换
 * - 鼠标悬停时暂停，移出后恢复
 * - 键盘焦点在轮播内时暂停（移出后恢复）
 * - 用户显式点击暂停按钮后持续暂停（WCAG 2.2.2）
 * - 系统开启 prefers-reduced-motion 时不做自动切换
 * - 用户交互（箭头/圆点/缩略图）后冷却一段时间再恢复自动播放
 */
export function useCarousel(length: number, interval = 5000, cooldownMs = 8000) {
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [cooling, setCooling] = useState(false);
  // 手动暂停：由可见的暂停/继续按钮切换，开启后不再自动播放
  const [manualPaused, setManualPaused] = useState(false);
  // 焦点是否在轮播容器内（键盘用户正在操作时不自动切换）
  const [focusWithin, setFocusWithin] = useState(false);
  // 系统「减弱动态效果」偏好（SSR 首屏按 false 处理，挂载后校正）
  const [reducedMotion, setReducedMotion] = useState(false);
  const coolTimer = useRef<number | null>(null);

  // 监听 prefers-reduced-motion 变化：命中时暂停自动切换
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(mq.matches);
    update();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", update);
      return () => mq.removeEventListener("change", update);
    }
    // 兼容旧版 Safari：仅支持 addListener/removeListener
    mq.addListener(update);
    return () => mq.removeListener(update);
  }, []);

  const paused = hovered || cooling || manualPaused || focusWithin || reducedMotion;

  useEffect(() => {
    if (paused || length <= 1) return;
    const t = window.setInterval(() => setIndex((i) => (i + 1) % length), interval);
    return () => window.clearInterval(t);
  }, [paused, length, interval]);

  useEffect(() => () => {
    if (coolTimer.current) window.clearTimeout(coolTimer.current);
  }, []);

  const cool = useCallback(() => {
    setCooling(true);
    if (coolTimer.current) window.clearTimeout(coolTimer.current);
    coolTimer.current = window.setTimeout(() => setCooling(false), cooldownMs);
  }, [cooldownMs]);

  const go = useCallback(
    (delta: number) => {
      if (length <= 0) return;
      setIndex((i) => (i + delta + length) % length);
      cool();
    },
    [length, cool]
  );

  const jump = useCallback(
    (i: number) => {
      setIndex(i);
      cool();
    },
    [cool]
  );

  // 手动暂停/继续：切换 manualPaused，返回切换后的值便于调用方同步 UI
  const toggleManualPause = useCallback(() => {
    const next = !manualPaused;
    setManualPaused(next);
    return next;
  }, [manualPaused]);

  // 悬停事件：挂到轮播容器实现「悬停暂停 / 移出恢复」；useMemo 保证引用稳定，避免每次渲染生成新对象
  const hoverProps = useMemo(
    () => ({
      onMouseEnter: () => setHovered(true),
      onMouseLeave: () => setHovered(false),
    }),
    []
  );

  // 焦点事件：React 的 onFocus/onBlur 会冒泡到容器；relatedTarget 仍在容器内视为焦点未离开。
  // 暂停/继续按钮不算「在轮播内操作」：聚焦到它不置 focusWithin，焦点移到它也不保持暂停，
  // 否则点击「继续自动播放」后焦点仍在按钮上，focusWithin 会一直压着轮播不恢复。
  const focusProps = useMemo(
    () => ({
      onFocus: (e: FocusEvent<HTMLElement>) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest?.(".guild-carousel-pause")) return;
        setFocusWithin(true);
      },
      onBlur: (e: FocusEvent<HTMLElement>) => {
        const related = e.relatedTarget as HTMLElement | null;
        if (related?.closest?.(".guild-carousel-pause")) {
          setFocusWithin(false);
          return;
        }
        if (!e.currentTarget.contains(related)) setFocusWithin(false);
      },
    }),
    []
  );

  // 返回：当前下标（数量变化时自动回到合法范围）、按步切换、跳转指定下标、
  // 悬停事件/焦点事件（挂到轮播容器）、手动暂停状态与切换函数
  const safeIndex = length > 0 ? index % length : 0;

  return { index: safeIndex, go, jump, hoverProps, focusProps, manualPaused, toggleManualPause };
}
