-- 论坛报稿件栏目筛选/历史栏目 DISTINCT 查询优化。
-- 只索引非空栏目，避免默认空串占用索引。
CREATE INDEX IF NOT EXISTS idx_newspaper_submissions_category
  ON newspaper_submissions (category)
  WHERE category <> '';
