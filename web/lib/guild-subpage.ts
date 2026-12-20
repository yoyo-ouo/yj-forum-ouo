// 会馆子页（会馆介绍/馆长介绍）共用的主题与 hero 样式工具。

import type { CSSProperties } from "react";
import { guildForeground, isLightHex, themeInk, themeTint } from "./constants";
import { mediaUrl } from "./media";

/** 卡片底上的主题色文字/图标：日间用可读 ink，夜间由 .theme-ink 规则提亮 */
export function guildInkStyle(theme: string): CSSProperties {
  return { "--guild-ink": themeInk(theme) } as CSSProperties;
}

/** 会馆子页背景：顶部主题色淡入渐变 */
export function guildPageBackground(theme: string): string {
  return `linear-gradient(180deg, ${themeTint(theme, "26")} 0%, transparent 420px)`;
}

/** hero 前景色/遮罩 CSS 变量（有封面统一白字；无封面按亮/暗色主题取对比色） */
export function guildHeroVars(theme: string, hasCover = false): CSSProperties {
  const lightTheme = isLightHex(theme);
  return {
    "--guild-fg": hasCover ? "#ffffff" : guildForeground(theme),
    "--guild-fg-soft": hasCover
      ? "rgba(255, 255, 255, 0.18)"
      : lightTheme
        ? "rgba(23, 50, 58, 0.10)"
        : "rgba(255, 255, 255, 0.18)",
    "--guild-shade": hasCover
      ? "linear-gradient(180deg, rgba(8, 20, 26, 0.18) 0%, rgba(8, 20, 26, 0.62) 100%)"
      : lightTheme
        ? "linear-gradient(135deg, rgba(255, 255, 255, 0) 32%, rgba(255, 255, 255, 0.42) 100%)"
        : "linear-gradient(135deg, rgba(0, 0, 0, 0) 32%, rgba(0, 0, 0, 0.28) 100%)",
    "--guild-ts": hasCover || !lightTheme ? "0 1px 2px rgba(0, 0, 0, 0.28)" : "none",
  } as CSSProperties;
}

/** 会馆介绍页 hero 样式：有封面用封面图 + 层级遮罩，无封面用主题色渐变 */
export function guildIntroHeroStyle(theme: string, coverFileId?: string | null): CSSProperties {
  const coverUrl = mediaUrl(coverFileId);
  const hasCover = !!coverUrl;
  const vars = guildHeroVars(theme, hasCover);
  return hasCover
    ? { backgroundImage: `url(${coverUrl})`, backgroundSize: "cover", backgroundPosition: "center", ...vars }
    : { background: `linear-gradient(135deg, ${theme} 0%, ${themeTint(theme, "cc")} 100%)`, ...vars };
}
