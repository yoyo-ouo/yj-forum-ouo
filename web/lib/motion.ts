/** 动效偏好工具：尊重系统「减弱动态效果」设置（无障碍）。 */

/** 当前环境是否开启 prefers-reduced-motion: reduce；SSR 环境返回 false。 */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
