"use client";

// 角色切换胶囊：头像 + 名字（可横向滚动）；草稿/下架角色带角标。

import { useRef, type KeyboardEvent } from "react";
import { characterMediaUrl, type CharacterSheet } from "@/lib/api/character";

export interface CharacterSheetSwitcherProps {
  sheets: CharacterSheet[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onCreate?: () => void;
  creating?: boolean;
}

/** 角色胶囊条。 */
export default function CharacterSheetSwitcher({
  sheets,
  activeId,
  onSelect,
  onCreate,
  creating = false,
}: CharacterSheetSwitcherProps) {
  // tab 按钮引用：供方向键切换后移动焦点（Hook 必须在任何提前 return 之前）
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  if (sheets.length === 0) return null;
  const activeIndex = sheets.findIndex((sheet) => sheet.id === activeId);
  // 页签键盘导航：左右方向键循环、Home/End 跳首尾，并同步切换角色（参考 year-converter 页签实现）
  const onTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const current = activeIndex >= 0 ? activeIndex : 0;
    const nextIndex =
      e.key === "ArrowLeft"
        ? (current - 1 + sheets.length) % sheets.length
        : e.key === "ArrowRight"
          ? (current + 1) % sheets.length
          : e.key === "Home"
            ? 0
            : sheets.length - 1;
    const next = sheets[nextIndex];
    if (!next) return;
    onSelect(next.id);
    tabRefs.current[next.id]?.focus();
  };
  return (
    <div className="cs-switcher">
      {/* tablist 只包裹真正的 tab；「新建角色」是普通按钮，放在 tablist 外（外层 CSS 保持同一行布局） */}
      <div className="cs-switcher-tabs" role="tablist" aria-label="角色列表" onKeyDown={onTabKeyDown}>
        {sheets.map((sheet, index) => {
          const initial = (sheet.name || "?").trim().slice(0, 1) || "?";
          const avatar = sheet.avatar || characterMediaUrl(sheet.avatar_media_id);
          const selected = sheet.id === activeId;
          return (
            <button
              key={sheet.id}
              ref={(el) => {
                tabRefs.current[sheet.id] = el;
              }}
              id={`cs-tab-${sheet.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls="cs-tabpanel"
              tabIndex={selected || (activeIndex < 0 && index === 0) ? 0 : -1}
              className={`cs-chip${selected ? " active" : ""}`}
              onClick={() => onSelect(sheet.id)}
              title={sheet.name || "未命名角色"}
            >
              <span className="cs-chip-avatar" aria-hidden="true">
                {avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={avatar} alt="" />
                ) : (
                  initial
                )}
              </span>
              <span className="cs-chip-name">{sheet.name || "未命名角色"}</span>
              {sheet.status === 0 ? <span className="cs-chip-draft">草稿</span> : null}
              {sheet.status === 2 ? <span className="cs-chip-draft cs-chip-hidden">已下架</span> : null}
            </button>
          );
        })}
      </div>
      {onCreate ? (
        <button type="button" className="cs-chip cs-chip-add" onClick={onCreate} disabled={creating}>
          <span className="cs-chip-avatar" aria-hidden="true">
            {creating ? <i className="fa fa-spinner fa-spin" aria-hidden="true"></i> : "+"}
          </span>
          <span className="cs-chip-name">新建角色</span>
        </button>
      ) : null}
    </div>
  );
}
