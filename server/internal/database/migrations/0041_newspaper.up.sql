-- 论坛报：期刊、投稿、期刊项（发布快照）。
-- 投稿 status：0 待审核 / 1 已过审 / 2 未通过 / 3 已撤回。
-- 期刊 status：0 草稿 / 1 已发布 / 2 已下架。
-- 期刊项保存作者与正文快照，admin 编辑只改快照，不回写投稿。

CREATE TABLE IF NOT EXISTS newspaper_issues (
  id            BIGSERIAL PRIMARY KEY,
  issue_no      INTEGER NOT NULL,
  title         VARCHAR(120) NOT NULL,
  summary       TEXT NOT NULL DEFAULT '',
  cover_media_id VARCHAR(64) NOT NULL DEFAULT '',
  editor_name   VARCHAR(64) NOT NULL DEFAULT '',
  status        SMALLINT NOT NULL DEFAULT 0,
  published_at  TIMESTAMPTZ NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_newspaper_issues_no
  ON newspaper_issues (issue_no);
CREATE INDEX IF NOT EXISTS idx_newspaper_issues_status
  ON newspaper_issues (status, published_at DESC, issue_no DESC);

CREATE TABLE IF NOT EXISTS newspaper_submissions (
  id            BIGSERIAL PRIMARY KEY,
  user_id       VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title         VARCHAR(120) NOT NULL,
  category      VARCHAR(32) NOT NULL DEFAULT '其他',
  content_html  TEXT NOT NULL,
  content_hash  VARCHAR(64) NOT NULL DEFAULT '',
  client_token  VARCHAR(64) NOT NULL DEFAULT '',
  status        SMALLINT NOT NULL DEFAULT 0,
  review_note   TEXT NOT NULL DEFAULT '',
  reviewed_by   VARCHAR(64) NOT NULL DEFAULT '',
  reviewed_at   TIMESTAMPTZ NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_newspaper_submissions_user
  ON newspaper_submissions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_newspaper_submissions_status
  ON newspaper_submissions (status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_newspaper_submissions_client
  ON newspaper_submissions (user_id, client_token)
  WHERE client_token <> '';
CREATE UNIQUE INDEX IF NOT EXISTS uq_newspaper_submissions_pending_hash
  ON newspaper_submissions (user_id, content_hash)
  WHERE status = 0 AND content_hash <> '';

CREATE TABLE IF NOT EXISTS newspaper_issue_items (
  id            BIGSERIAL PRIMARY KEY,
  issue_id      BIGINT NOT NULL REFERENCES newspaper_issues(id) ON DELETE CASCADE,
  submission_id BIGINT NULL REFERENCES newspaper_submissions(id) ON DELETE SET NULL,
  author_id     VARCHAR(64) NOT NULL DEFAULT '',
  author_name   VARCHAR(64) NOT NULL DEFAULT '',
  author_avatar VARCHAR(512) NOT NULL DEFAULT '',
  title         VARCHAR(120) NOT NULL,
  category      VARCHAR(32) NOT NULL DEFAULT '',
  content_html  TEXT NOT NULL,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_newspaper_items_issue
  ON newspaper_issue_items (issue_id, sort_order, id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_newspaper_items_submission
  ON newspaper_issue_items (submission_id)
  WHERE submission_id IS NOT NULL;
