"use client";

import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

/** 首页左侧榜单的三张卡 */
export type HomeRankKey = "posts" | "guilds" | "issues";
export type HomeRankSettings = Record<HomeRankKey, boolean>;

/** 首页榜单显示设置：localStorage key 与默认值（默认全开） */
export const HOME_RANKINGS_STORAGE_KEY = "ouo:home-rankings-v1";
export const DEFAULT_HOME_RANK_SETTINGS: HomeRankSettings = { posts: true, guilds: true, issues: true };

const RANK_OPTIONS: { key: HomeRankKey; label: string }[] = [
  { key: "posts", label: "帖子热榜" },
  { key: "guilds", label: "会馆榜" },
  { key: "issues", label: "期刊榜" },
];

/** 读取首页榜单设置（隐私模式 / 存储损坏时回退默认全开） */
export function loadHomeRankSettings(): HomeRankSettings {
  try {
    const raw = localStorage.getItem(HOME_RANKINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_HOME_RANK_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<HomeRankSettings> | null;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_HOME_RANK_SETTINGS };
    return {
      posts: parsed.posts !== false,
      guilds: parsed.guilds !== false,
      issues: parsed.issues !== false,
    };
  } catch {
    return { ...DEFAULT_HOME_RANK_SETTINGS };
  }
}

/** 保存首页榜单设置（存储不可用时静默忽略，仅本次会话生效） */
export function saveHomeRankSettings(settings: HomeRankSettings) {
  try {
    localStorage.setItem(HOME_RANKINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
}

/**
 * 首页显示设置悬浮按钮（仅首页渲染）：Apple 曲率 squircle 按钮 + 三张榜单开关面板。
 * 面板点击外部 / Esc 关闭；aria-expanded / aria-controls 关联面板。
 */
export function HomeSettingsFab({
  settings,
  onChange,
}: {
  settings: HomeRankSettings;
  onChange: (next: HomeRankSettings) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="home-settings-fab" ref={rootRef}>
      <button
        type="button"
        className="fab-btn home-settings-btn"
        aria-label="首页显示设置"
        title="首页显示设置"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        <i className="fa fa-cog" aria-hidden="true"></i>
      </button>
      <div id={panelId} className="home-settings-panel" role="group" aria-label="首页显示设置" hidden={!open}>
        <h4 className="home-settings-title">首页显示设置</h4>
        {RANK_OPTIONS.map((opt) => (
          <label className="home-setting-row" key={opt.key}>
            <span>{opt.label}</span>
            <span className="home-setting-switch">
              <input
                type="checkbox"
                checked={settings[opt.key]}
                onChange={(e) => onChange({ ...settings, [opt.key]: e.target.checked })}
              />
              <span className="home-setting-track" aria-hidden="true"></span>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

/**
 * 全局返回顶部按钮（layout.tsx 挂载）：scrollY > 400 显示，点击平滑回到顶部
 * （prefers-reduced-motion 时改为瞬时）。首页右侧还有设置按钮，样式里向上让位。
 */
export function BackToTopButton() {
  const pathname = usePathname();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const update = () => setVisible(window.scrollY > 400);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [pathname]);

  const backToTop = () => {
    const reduce =
      typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // 注意：base.css 给 html 设了 scroll-behavior: smooth，behavior:"auto" 仍会平滑滚动，必须用 "instant"
    window.scrollTo({ top: 0, behavior: reduce ? "instant" : "smooth" });
  };

  return (
    <button
      type="button"
      className={`fab-btn back-top-btn${visible ? " is-visible" : ""}${pathname === "/" ? " is-home" : ""}`}
      onClick={backToTop}
      aria-label="返回顶部"
      title="返回顶部"
      aria-hidden={!visible}
      tabIndex={visible ? 0 : -1}
    >
      <i className="fa fa-arrow-up" aria-hidden="true"></i>
    </button>
  );
}
