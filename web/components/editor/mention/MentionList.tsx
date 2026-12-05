"use client";

import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import type { MentionUser } from "./mention";

export interface MentionListHandle {
  onKeyDown: (props: { event: KeyboardEvent }) => boolean;
}

interface Props {
  items: MentionUser[];
  command: (item: { id: string; label: string }) => void;
}

const MentionList = forwardRef<MentionListHandle, Props>(function MentionList({ items, command }, ref) {
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    setSelected(0);
  }, [items]);

  const choose = (index: number) => {
    const user = items[index];
    if (user) command({ id: user.id, label: user.name });
  };

  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      if (event.key === "ArrowUp") {
        if (items.length === 0) return false;
        setSelected((s) => (s + items.length - 1) % items.length);
        return true;
      }
      if (event.key === "ArrowDown") {
        if (items.length === 0) return false;
        setSelected((s) => (s + 1) % items.length);
        return true;
      }
      if (event.key === "Enter") {
        if (items[selected]) choose(selected);
        return true;
      }
      return false;
    },
  }));

  if (items.length === 0) {
    return (
      <div className="mention-list">
        <div className="mention-empty">没有找到用户</div>
      </div>
    );
  }

  return (
    <div className="mention-list">
      <div className="mention-list-title">选择要提及的用户</div>
      {items.map((user, i) => (
        <button
          key={user.id}
          type="button"
          className={`mention-item ${i === selected ? "active" : ""}`}
          onMouseDown={(e) => {
            e.preventDefault();
            choose(i);
          }}
          onMouseEnter={() => setSelected(i)}
        >
          <img src={user.avatar || "/assets/img/favicon.png"} alt="" />
          <span className="mention-name">{user.name}</span>
          {user.prefix ? <span className="mention-prefix">{user.prefix}</span> : null}
        </button>
      ))}
    </div>
  );
});

export default MentionList;
