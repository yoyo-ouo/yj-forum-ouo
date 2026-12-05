-- RecordSearch 的 60 秒去重查询按 (身份, query_key, created_at) 过滤，补齐组合索引。
-- user_id 允许 NULL：普通 btree 可正常使用（NULL 不参与等值匹配，仅影响该部分行）。

CREATE INDEX IF NOT EXISTS idx_search_logs_user_key_created
  ON search_logs (user_id, query_key, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_search_logs_ip_key_created
  ON search_logs (ip_hash, query_key, created_at DESC);
