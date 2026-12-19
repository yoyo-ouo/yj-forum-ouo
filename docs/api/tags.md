# 标签系统（2026-12-20）

标签独立于正文（不写进正文 `#tag`，避免与 Markdown 冲突），帖子 / 评论 / 世界频道消息均支持通过独立 `tags: string[]` 字段提交，列表与详情响应返回 `tags: [{id,name}]`（无标签为非 nil 空数组）。

## 数据表（迁移 0044）

- `tags(id, name, name_key)`：`name_key = lower(trim(name))`，唯一索引保证大小写不敏感唯一；
- `post_tags(post_id, tag_id)` / `comment_tags(comment_id, tag_id)` / `world_message_tags(message_id, tag_id)`：关联表（冲突忽略、删除内容时清理）；
- `post_drafts.tags JSONB`：草稿暂存标签数组（默认 `[]`）。

## 命名规则

- 去首尾空白与前导 `#` / `＃`，单个标签 1–20 码点；
- 禁止内部 `#` / `＃`、控制字符（含 C1 控制字符）与零宽字符；
- 大小写不敏感去重（保留首次写法）；
- 单条帖子 / 评论 / 世界消息最多 20 个标签（草稿同）。

## 公开搜索接口

`GET /ov2/api/tags?q=<关键词>&limit=<1-50>`（默认 20，上限 50）

- 响应：`{ "success": true, "tags": [{ "id": 1, "name": "Go", "use_count": 12 }] }`；
- `q` 为空返回热门标签；前导 `#` 自动忽略；`%` / `_` / `\` 按字面量匹配（已转义 LIKE 通配符）；
- 排序：完全匹配 > 前缀匹配 > 包含匹配，其次 `use_count DESC`、`name ASC`（使用次数为三张关联表计数之和）。

## 写入与草稿

- 发帖：`POST /ov2/api/posts` 可选 `tags`；
- 草稿：`PUT /ov2/api/posts/drafts/:id` 携带 `tags`（含空数组）时覆盖；**未携带（nil）时保留草稿原有标签**（仅改正文的自动保存不丢标签）；`POST /ov2/api/posts/drafts/:id/publish` 未携带 tags 时回退草稿暂存标签；
- 评论：`POST /ov2/api/posts/:id/comments` 可选 `tags`；
- 世界频道：`POST /ov2/api/world/messages` 可选 `tags`；
- 管理端标签改名 / 合并 / 删除会同步更新 `post_drafts.tags`，并写入缓存失效（含 `posts:feed:*`）。
