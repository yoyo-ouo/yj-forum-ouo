-- 标签系统：标签表 + 帖子/评论/世界消息关联表 + 草稿暂存标签
-- 标签名不带 #；name_key = lower(trim(name))，用于大小写不敏感唯一与搜索。
CREATE TABLE IF NOT EXISTS tags (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(40) NOT NULL,
    name_key VARCHAR(40) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tags_name_key ON tags (name_key);
CREATE INDEX IF NOT EXISTS idx_tags_name_key_pattern ON tags (name_key text_pattern_ops);

CREATE TABLE IF NOT EXISTS post_tags (
    post_id VARCHAR(64) NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    tag_id BIGINT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (post_id, tag_id)
);
CREATE INDEX IF NOT EXISTS idx_post_tags_tag ON post_tags (tag_id);

CREATE TABLE IF NOT EXISTS comment_tags (
    comment_id VARCHAR(64) NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
    tag_id BIGINT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (comment_id, tag_id)
);
CREATE INDEX IF NOT EXISTS idx_comment_tags_tag ON comment_tags (tag_id);

CREATE TABLE IF NOT EXISTS world_message_tags (
    message_id BIGINT NOT NULL REFERENCES world_messages(id) ON DELETE CASCADE,
    tag_id BIGINT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (message_id, tag_id)
);
CREATE INDEX IF NOT EXISTS idx_world_message_tags_tag ON world_message_tags (tag_id);

ALTER TABLE post_drafts ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]'::jsonb;
