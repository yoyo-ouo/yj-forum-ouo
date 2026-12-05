-- 用户地区：自由文本（服务端按 50 个字符校验），可留空。
ALTER TABLE users ADD COLUMN IF NOT EXISTS region VARCHAR(50) NOT NULL DEFAULT '';
