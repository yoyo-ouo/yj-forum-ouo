"use client";

// 富文本格式轮盘（原型 富文本编辑器.html 的交互迁入，配色改用 main 设计令牌）
// - 唤出：正文聚焦时单击 Command / Ctrl；与其它键组成快捷键时不触发（不抢 ⌘C / Ctrl+V）
// - 操作：↑/↓ 旋转切换 · Enter 应用 · Esc 或再按一次修饰键收起 · 点击扇区先转到该扇区再 Enter 应用
// - 视觉：右对齐抽屉（宽 0 → 整圆），轮盘自编辑器右缘向左滑出，浮在正文上不挤占布局
// - 主题：全部走 --color-* 令牌，浅色 / 夜间 / 国庆主题自动适配
// - 动效：角度走 state 逐帧缓动（只重渲染 4 个扇区）；减少动态偏好下直接吸附、抽屉不过渡

import { useCallback, useEffect, useRef, useState } from "react";

/** 轮盘扇区（由宿主传入，轮盘本身不关心格式如何执行） */
export interface RadialFormatItem {
  /** 回调标识（bold / italic / underline / emoji …） */
  key: string;
  /** 扇区文字 */
  label: string;
  /** 当前选区已应用该格式（扇区内显示实心点） */
  active?: boolean;
}

/** 指针方向：固定在轮盘左侧（9 点钟），指向编辑器正文内部 */
const NEEDLE_DEG = 270;
/** SVG 坐标系边长（实际尺寸由 CSS 控制，等比缩放） */
const SIZE = 240;
const CENTER = SIZE / 2;
const RADIUS = 118;
/** 文字半径系数（与原型一致：R * 0.68） */
const LABEL_RADIUS = 0.68;
/** 已应用标记半径系数 */
const DOT_RADIUS = 0.44;
const ANIM_MS = 220;

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** 极坐标：0° 朝上，顺时针递增 */
function polar(deg: number, radius: number) {
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: round2(CENTER + radius * Math.cos(rad)), y: round2(CENTER + radius * Math.sin(rad)) };
}

/** 轮盘角度 → 当前瞄准的扇区下标 */
function indexOfAngle(angle: number, count: number, sector: number): number {
  const local = (((NEEDLE_DEG - angle) % 360) + 360) % 360;
  return Math.floor(local / sector) % count;
}

export default function RadialFormatPalette({
  items,
  open,
  onOpenChange,
  onApply,
}: {
  items: RadialFormatItem[];
  /** 由宿主控制显隐（应用「表情」时要让位给表情面板） */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 应用某个格式（Enter 或点击后确认） */
  onApply: (key: string) => void;
}) {
  const count = items.length;
  const sector = 360 / Math.max(1, count);
  const baseAngle = NEEDLE_DEG - sector / 2;

  const [angle, setAngle] = useState(baseAngle);
  const angleRef = useRef(baseAngle);
  const rootRef = useRef<HTMLDivElement>(null);
  const animRef = useRef<number | null>(null);
  // 全局监听只注册一次，最新的 props / state 由 ref 提供
  const latest = useRef({ open, items, onApply, onOpenChange });
  useEffect(() => {
    latest.current = { open, items, onApply, onOpenChange };
  });

  useEffect(
    () => () => {
      if (animRef.current !== null) cancelAnimationFrame(animRef.current);
    },
    [],
  );

  /** 最短路径旋转到目标角度（rAF 缓动；减少动态偏好下直接吸附） */
  const animateTo = useCallback((target: number) => {
    if (animRef.current !== null) cancelAnimationFrame(animRef.current);
    const reduce =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      angleRef.current = target;
      setAngle(target);
      return;
    }
    const start = angleRef.current;
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ANIM_MS);
      const eased = 1 - Math.pow(1 - k, 3);
      const value = start + (target - start) * eased;
      angleRef.current = value;
      setAngle(value);
      animRef.current = k < 1 ? requestAnimationFrame(step) : null;
    };
    animRef.current = requestAnimationFrame(step);
  }, []);

  /** 旋转到某个扇区（先瞄准、不直接应用，避免切换途中误改格式） */
  const rotateTo = useCallback(
    (index: number) => {
      const s = 360 / Math.max(1, latest.current.items.length);
      const target = NEEDLE_DEG - (index * s + s / 2);
      const delta = (((target - angleRef.current) % 360) + 540) % 360 - 180;
      animateTo(angleRef.current + delta);
    },
    [animateTo],
  );

  /** ↑/↓ 步进一个扇区 */
  const stepBy = useCallback(
    (dir: number) => {
      const n = Math.max(1, latest.current.items.length);
      const s = 360 / n;
      const index = indexOfAngle(angleRef.current, n, s);
      rotateTo((index + dir + n) % n);
    },
    [rotateTo],
  );

  /** 应用当前瞄准的扇区 */
  const applyCurrent = useCallback(() => {
    const list = latest.current.items;
    if (!list.length) return;
    const index = indexOfAngle(angleRef.current, list.length, 360 / list.length);
    latest.current.onApply(list[index].key);
  }, []);

  // 键盘：修饰键单击开关抽屉；打开后接管 ↑/↓、Enter、Esc（捕获阶段，先于编辑器）
  useEffect(() => {
    let modDown = false;
    let modUsedAsCombo = false;
    const resetMod = () => {
      modDown = false;
      modUsedAsCombo = false;
    };
    const isModifier = (e: KeyboardEvent) => e.key === "Meta" || e.key === "Control";
    /** 只在本编辑器正文内响应，避免抢走页面其它输入框 / 本编辑器弹出层（链接弹窗）的 Command */
    const inScope = () => {
      const scope = rootRef.current?.closest(".rich-editor");
      const active = document.activeElement;
      if (!scope || !active || !scope.contains(active)) return false;
      return !!active.closest(".rich-editor-body");
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isModifier(e)) {
        if (!modDown) {
          modDown = true;
          modUsedAsCombo = false;
        }
        return;
      }
      if (modDown) modUsedAsCombo = true;
      if (!latest.current.open) return;
      // 输入法组字中（回车用于选词）不接管
      if (e.isComposing) return;
      // 接管后要挡住编辑器 / 弹窗的后续处理（ProseMirror 方向键移光标、Modal 的 Esc 关窗）
      switch (e.key) {
        case "Escape":
          e.preventDefault();
          e.stopPropagation();
          latest.current.onOpenChange(false);
          break;
        case "ArrowUp":
          e.preventDefault();
          e.stopPropagation();
          stepBy(-1);
          break;
        case "ArrowDown":
          e.preventDefault();
          e.stopPropagation();
          stepBy(1);
          break;
        case "Enter":
          e.preventDefault();
          e.stopPropagation();
          applyCurrent();
          break;
        default:
          break;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (!isModifier(e)) return;
      const wasCombo = modUsedAsCombo;
      resetMod();
      // ⌘C / ⌘V 之类的组合键不唤出轮盘
      if (wasCombo) return;
      const isOpen = latest.current.open;
      if (!isOpen && !inScope()) return;
      e.preventDefault();
      latest.current.onOpenChange(!isOpen);
    };

    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", resetMod);
    document.addEventListener("visibilitychange", resetMod);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", resetMod);
      document.removeEventListener("visibilitychange", resetMod);
    };
  }, [stepBy, applyCurrent]);

  // 展开时点击扇区以外任何地方即收起（编辑器正文也算外部：点正文即收，回归正常输入；
  // 底盘/转子的空白角落同样算外部，避免出现「点了没反应」的死区）
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (target instanceof Element && target.closest(".rich-editor-radial-sector")) return;
      onOpenChange(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open, onOpenChange]);

  if (!count) return null;

  const current = indexOfAngle(angle, count, sector);
  const large = sector > 180 ? 1 : 0;

  return (
    <div ref={rootRef} className={`rich-editor-radial${open ? " open" : ""}`} aria-hidden={!open}>
      <div className="rich-editor-radial-drawer">
        <div className="rich-editor-radial-disc" aria-hidden="true" />
        <div className="rich-editor-radial-rotor" style={{ transform: `rotate(${round2(angle)}deg)` }}>
          <svg
            className="rich-editor-radial-wheel"
            viewBox={`0 0 ${SIZE} ${SIZE}`}
            role="group"
            aria-label="格式轮盘：↑ / ↓ 切换，Enter 应用，Esc 收起"
          >
            {items.map((item, i) => {
              const a0 = i * sector;
              const p0 = polar(a0, RADIUS);
              const p1 = polar(a0 + sector, RADIUS);
              const mid = polar(a0 + sector / 2, RADIUS * LABEL_RADIUS);
              const dot = polar(a0 + sector / 2, RADIUS * DOT_RADIUS);
              return (
                <g
                  key={item.key}
                  className={`rich-editor-radial-sector${i === current ? " is-current" : ""}${
                    item.active ? " is-active" : ""
                  }`}
                  data-tone={i % 4}
                  role="button"
                  aria-label={`${item.label}${item.active ? "（已应用）" : ""}`}
                  onPointerDown={(e) => e.preventDefault()}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => rotateTo(i)}
                >
                  <path
                    d={`M${CENTER},${CENTER} L${p0.x},${p0.y} A${RADIUS},${RADIUS} 0 ${large} 1 ${p1.x},${p1.y} Z`}
                  />
                  <text
                    className="rich-editor-radial-label"
                    x={mid.x}
                    y={mid.y}
                    textAnchor="middle"
                    dy="0.35em"
                    transform={`rotate(${round2(-angle)} ${mid.x} ${mid.y})`}
                  >
                    {item.label}
                  </text>
                  {item.active && (
                    <circle className="rich-editor-radial-dot" cx={dot.x} cy={dot.y} r={4} />
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    </div>
  );
}
