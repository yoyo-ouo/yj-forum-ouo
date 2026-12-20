"use client";

// 编辑器表情面板（按需动态加载）：10 类 / 252 个 Unicode 表情
// 单独成文件是为了把表情数据从编辑器主 chunk 拆出，仅在用户点开表情面板时下载。

import { useId, useState } from "react";

const EMOJI_CATEGORIES: { name: string; icon: string; emojis: string[] }[] = [
  {
    name: "表情",
    icon: "😀",
    emojis: [
      "😀", "😁", "😂", "🤣", "😊", "😍", "🥰", "😘", "😎", "🤔",
      "😅", "😉", "🙃", "😭", "😢", "😡", "🤬", "😤", "😳", "🥺",
      "😴", "🤯", "😇", "🙄", "😋", "🤗", "🤩", "😱", "😜", "😏",
      "😐", "😬", "🤫", "😷", "🥳", "😌", "😔", "🤤", "🙁", "😆",
    ],
  },
  {
    name: "手势",
    icon: "👍",
    emojis: [
      "👍", "👎", "👏", "🙏", "💪", "🤝", "✌️", "🤞", "👌", "👊",
      "🖐️", "🙌", "🤙", "👋", "💅", "🫶", "👆", "👇", "👈", "👉",
      "✊", "🫰", "🤟", "🖖", "☝️", "🤲",
    ],
  },
  {
    name: "爱心",
    icon: "❤️",
    emojis: [
      "❤️", "💔", "💕", "💖", "💘", "💝", "💯", "✨", "🔥", "⭐",
      "🌟", "💫", "⚡", "💥", "💤", "💦", "❣️", "💞", "💓", "💗",
      "💟", "💜", "🤍", "🖤", "💙", "💚",
    ],
  },
  {
    name: "食物",
    icon: "🍕",
    emojis: [
      "🍎", "🍌", "🍉", "🍇", "🍓", "🍔", "🍕", "🍟", "🌭", "🍜",
      "🍣", "🍰", "🍦", "☕", "🍺", "🥤", "🍊", "🍑", "🍍", "🥝",
      "🍋", "🍒", "🧁", "🍩", "🍭", "🍪",
    ],
  },
  {
    name: "动物",
    icon: "🐱",
    emojis: [
      "🐱", "🐶", "🐼", "🐰", "🦊", "🐸", "🐷", "🐵", "🐯", "🦁",
      "🐦", "🐧", "🌹", "🌸", "🌵", "🌈", "🐨", "🐻", "🐮", "🐔",
      "🦄", "🐝", "🦋", "🐢", "🦉", "🐺",
    ],
  },
  {
    name: "活动",
    icon: "🎉",
    emojis: [
      "🎉", "🎊", "🎈", "🎁", "🏆", "🚀", "🎮", "🎯", "🎨", "🎤",
      "🎧", "⚽", "🏀", "🏸", "🎳", "🎲", "🎸", "🎭", "🏅", "🎿",
      "🏓", "🎪", "🎬", "🎵", "🎻", "🥇",
    ],
  },
  {
    name: "符号",
    icon: "✅",
    emojis: [
      "✅", "❌", "⭕", "❗", "❓", "💢", "💬", "💭", "🔔", "🔕",
      "♻️", "🔱", "📢", "📣", "🉑", "🆗", "🆒", "🆕", "🔴", "🔵", "➕", "💠",
    ],
  },
  {
    name: "自然",
    icon: "🌿",
    emojis: [
      "🌙", "☀️", "⛅", "☁️", "🌧️", "⛈️", "❄️", "⛄", "🌊", "🌪️",
      "🌱", "🌲", "🌴", "🌻", "🌞", "🌤️", "🌎", "🌋", "🌠", "🌾",
    ],
  },
  {
    name: "交通",
    icon: "🚗",
    emojis: [
      "🚗", "🚕", "🚌", "🚎", "🏎️", "🚓", "🚑", "🚒", "🚐", "🚚",
      "🚜", "🛵", "🏍️", "🚲", "✈️", "🚁", "⛵", "🚢", "🚂", "🚆",
    ],
  },
  {
    name: "物品",
    icon: "📦",
    emojis: [
      "💻", "📱", "⌚", "📷", "🎥", "💡", "🔦", "🔋", "🔌", "💰",
      "💎", "🔑", "🔒", "📚", "✏️", "📝", "📦", "🎓", "🧸", "🛒",
    ],
  },
];

export default function EmojiPanel({
  id,
  onPick,
}: {
  /** 面板 id（由触发按钮 aria-controls 关联） */
  id?: string;
  onPick: (emoji: string) => void;
}) {
  const [emojiCat, setEmojiCat] = useState(0);
  const fallbackId = useId();
  const panelId = id ?? fallbackId;

  return (
    <div className="comment-emoji-panel" id={panelId} role="group" aria-label="表情面板">
      <div className="comment-emoji-grid">
        {EMOJI_CATEGORIES[emojiCat].emojis.map((e) => (
          <button
            type="button"
            className="comment-emoji-item"
            key={e}
            aria-label={`插入表情 ${e}`}
            onClick={() => onPick(e)}
          >
            {e}
          </button>
        ))}
      </div>
      <div className="comment-emoji-tabs">
        {EMOJI_CATEGORIES.map((c, i) => (
          <button
            type="button"
            className={`comment-emoji-tab ${i === emojiCat ? "active" : ""}`}
            key={c.name}
            aria-pressed={i === emojiCat}
            onClick={() => setEmojiCat(i)}
            title={c.name}
          >
            <span className="comment-emoji-tab-icon" aria-hidden="true">{c.icon}</span>
            <span className="comment-emoji-tab-label">{c.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
