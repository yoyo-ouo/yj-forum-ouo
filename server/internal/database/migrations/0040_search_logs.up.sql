-- 搜索日志：仅用于热搜 Top10 与输入联想聚合，不保存原始 IP。
-- query_key = TrimSpace + 空白压缩 + 小写化后的归一化词；ip_hash 仅用于匿名去重/防刷。
CREATE TABLE IF NOT EXISTS search_logs (
  id BIGSERIAL PRIMARY KEY,
  keyword VARCHAR(64) NOT NULL,
  query_key VARCHAR(64) NOT NULL,
  user_id VARCHAR(64) NULL REFERENCES users(id) ON DELETE SET NULL,
  ip_hash VARCHAR(64) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_search_logs_key_created
  ON search_logs (query_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_search_logs_created
  ON search_logs (created_at DESC);
