package database

import (
	"context"
	"errors"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"yj-forum/server/internal/models"
)

var (
	ErrNewspaperDuplicatePending = errors.New("newspaper: 已有相同内容的待审稿件")
	ErrNewspaperNotEditable      = errors.New("newspaper: 当前状态不可编辑")
	ErrNewspaperNotWithdrawable  = errors.New("newspaper: 当前状态不可撤回")
	// ErrNewspaperClientTokenMismatch client_token 幂等命中但内容不一致（前端复用了旧提交标识）。
	ErrNewspaperClientTokenMismatch = errors.New("newspaper: 提交标识已用于其他内容")
)

// errNewspaperClientTokenRace 内部哨兵：并发插入撞上 uq_newspaper_submissions_client。
// 此时事务已中止，必须回滚后重新查询既有稿件再比较内容；不向 handler 暴露。
var errNewspaperClientTokenRace = errors.New("newspaper: client token conflict")

// CreateNewspaperSubmissionInput 创建投稿。
type CreateNewspaperSubmissionInput struct {
	UserID      string
	Title       string
	Category    string
	ContentHTML string
	ContentHash string
	ClientToken string
}

// maxNewspaperPage 分页上限：防止 (page-1)*pageSize 在极端输入下溢出/拖垮查询。
const maxNewspaperPage = 100000

func normalizeNewspaperPage(page, pageSize int) (int, int) {
	if page < 1 {
		page = 1
	}
	if page > maxNewspaperPage {
		page = maxNewspaperPage
	}
	if pageSize < 1 {
		pageSize = 12
	}
	if pageSize > 50 {
		pageSize = 50
	}
	return page, pageSize
}

// ListPublishedNewspaperIssues 公开期刊列表（草稿/下架不可见）。
func (d *DB) ListPublishedNewspaperIssues(ctx context.Context, page, pageSize int) ([]models.NewspaperIssue, bool, error) {
	page, pageSize = normalizeNewspaperPage(page, pageSize)
	offset := (page - 1) * pageSize
	rows, err := d.Query(ctx, `SELECT i.id, i.issue_no, i.title, i.summary, i.cover_media_id, i.editor_name,
			i.status, i.published_at, i.created_at, i.updated_at,
			COALESCE(c.cnt, 0)::int
		FROM newspaper_issues i
		LEFT JOIN (
			SELECT issue_id, COUNT(*) AS cnt FROM newspaper_issue_items GROUP BY issue_id
		) c ON c.issue_id = i.id
		WHERE i.status = 1 AND i.published_at <= NOW()
		ORDER BY i.issue_no DESC, i.id DESC
		LIMIT $1 OFFSET $2`, pageSize+1, offset)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	items := []models.NewspaperIssue{}
	for rows.Next() {
		var it models.NewspaperIssue
		if err := rows.Scan(&it.ID, &it.IssueNo, &it.Title, &it.Summary, &it.CoverMediaID, &it.EditorName,
			&it.Status, &it.PublishedAt, &it.CreatedAt, &it.UpdatedAt, &it.ItemCount); err != nil {
			return nil, false, err
		}
		// 列表不带稿件正文，但显式给空切片，避免 JSON 输出 "items":null。
		it.Items = []models.NewspaperIssueItem{}
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	hasMore := len(items) > pageSize
	if hasMore {
		items = items[:pageSize]
	}
	return items, hasMore, nil
}

// GetPublishedNewspaperIssue 公开期刊详情（含有序稿件快照）。
func (d *DB) GetPublishedNewspaperIssue(ctx context.Context, id int64) (*models.NewspaperIssue, error) {
	var it models.NewspaperIssue
	err := d.QueryRow(ctx, `SELECT id, issue_no, title, summary, cover_media_id, editor_name,
			status, published_at, created_at, updated_at
		FROM newspaper_issues
		WHERE id = $1 AND status = 1 AND published_at <= NOW()`, id).Scan(
		&it.ID, &it.IssueNo, &it.Title, &it.Summary, &it.CoverMediaID, &it.EditorName,
		&it.Status, &it.PublishedAt, &it.CreatedAt, &it.UpdatedAt)
	if err != nil {
		return nil, err
	}
	rows, err := d.Query(ctx, `SELECT id, issue_id, submission_id, author_id, author_name, author_avatar,
			title, category, content_html, sort_order, created_at, updated_at
		FROM newspaper_issue_items
		WHERE issue_id = $1
		ORDER BY sort_order ASC, id ASC`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []models.NewspaperIssueItem{}
	for rows.Next() {
		var item models.NewspaperIssueItem
		if err := rows.Scan(&item.ID, &item.IssueID, &item.SubmissionID, &item.AuthorID, &item.AuthorName,
			&item.AuthorAvatar, &item.Title, &item.Category, &item.ContentHTML, &item.SortOrder,
			&item.CreatedAt, &item.UpdatedAt); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	it.Items = items
	it.ItemCount = len(items)
	return &it, nil
}

// newspaperClientTokenHit 幂等命中检查（同事务）。
//   - token 不存在：返回 (false, 0, nil)；
//   - token 已存在且 content_hash 一致：补同步一次媒体引用（修复上线前创建、尚无 media_references 的旧稿件），返回 (true, id, nil)；
//   - token 已存在但内容不同：返回 ErrNewspaperClientTokenMismatch（L-06：复用旧 token 不应静默返回旧 id）。
func newspaperClientTokenHit(ctx context.Context, tx pgx.Tx, userID, token, contentHash string) (bool, int64, error) {
	var id int64
	var existingHash, existingContent string
	err := tx.QueryRow(ctx, `SELECT id, content_hash, content_html FROM newspaper_submissions
		WHERE user_id = $1 AND client_token = $2`, userID, token).Scan(&id, &existingHash, &existingContent)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, 0, nil
	}
	if err != nil {
		return false, 0, err
	}
	if existingHash != contentHash {
		return false, 0, ErrNewspaperClientTokenMismatch
	}
	if err := syncMediaReferencesTx(ctx, tx, "newspaper_submission", strconv.FormatInt(id, 10), existingContent); err != nil {
		return false, 0, err
	}
	return true, id, nil
}

// CreateNewspaperSubmission 创建投稿；client_token 相同且内容一致则幂等返回已有稿件。
// 写投稿与登记媒体引用在同一事务内完成（H-02），避免正文图片失去引用被 GC 清理。
func (d *DB) CreateNewspaperSubmission(ctx context.Context, in CreateNewspaperSubmissionInput) (int64, bool, error) {
	var id int64
	created := false
	err := pgx.BeginFunc(ctx, d.Pool, func(tx pgx.Tx) error {
		if in.ClientToken != "" {
			hit, existing, err := newspaperClientTokenHit(ctx, tx, in.UserID, in.ClientToken, in.ContentHash)
			if err != nil {
				return err
			}
			if hit {
				id = existing
				return nil
			}
		}
		err := tx.QueryRow(ctx, `INSERT INTO newspaper_submissions
			(user_id, title, category, content_html, content_hash, client_token, status)
			VALUES ($1, $2, $3, $4, $5, $6, 0)
			RETURNING id`, in.UserID, in.Title, in.Category, in.ContentHTML, in.ContentHash, in.ClientToken).Scan(&id)
		if err != nil {
			var pgErr *pgconn.PgError
			if errors.As(err, &pgErr) && pgErr.Code == "23505" {
				switch pgErr.ConstraintName {
				case "uq_newspaper_submissions_pending_hash":
					return ErrNewspaperDuplicatePending
				case "uq_newspaper_submissions_client":
					return errNewspaperClientTokenRace
				}
			}
			return err
		}
		if err := syncMediaReferencesTx(ctx, tx, "newspaper_submission", strconv.FormatInt(id, 10), in.ContentHTML); err != nil {
			return err
		}
		created = true
		return nil
	})
	if errors.Is(err, errNewspaperClientTokenRace) {
		// 并发同 token：回滚后读取已提交稿件，按 L-06 同样比较 content_hash。
		var existing int64
		var existingHash string
		if qerr := d.QueryRow(ctx, `SELECT id, content_hash FROM newspaper_submissions
			WHERE user_id = $1 AND client_token = $2`, in.UserID, in.ClientToken).Scan(&existing, &existingHash); qerr != nil {
			return 0, false, qerr
		}
		if existingHash != in.ContentHash {
			return 0, false, ErrNewspaperClientTokenMismatch
		}
		return existing, false, nil
	}
	if err != nil {
		return 0, false, err
	}
	return id, created, nil
}

// ListUserNewspaperSubmissions 我的投稿（含所属期刊摘要）。
func (d *DB) ListUserNewspaperSubmissions(ctx context.Context, userID string, page, pageSize int) ([]models.NewspaperSubmission, bool, error) {
	page, pageSize = normalizeNewspaperPage(page, pageSize)
	offset := (page - 1) * pageSize
	rows, err := d.Query(ctx, `SELECT s.id, s.user_id, s.title, s.category, s.status, s.review_note,
			s.reviewed_at, s.created_at, s.updated_at,
			i.id, i.issue_no, i.title, i.status, i.published_at
		FROM newspaper_submissions s
		LEFT JOIN newspaper_issue_items it ON it.submission_id = s.id
		LEFT JOIN newspaper_issues i ON i.id = it.issue_id
		WHERE s.user_id = $1
		ORDER BY s.created_at DESC, s.id DESC
		LIMIT $2 OFFSET $3`, userID, pageSize+1, offset)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	items := []models.NewspaperSubmission{}
	for rows.Next() {
		var s models.NewspaperSubmission
		var issueID *int64
		var issueNo *int
		var issueTitle *string
		var issueStatus *int
		var issuePublished *time.Time
		if err := rows.Scan(&s.ID, &s.UserID, &s.Title, &s.Category, &s.Status, &s.ReviewNote,
			&s.ReviewedAt, &s.CreatedAt, &s.UpdatedAt,
			&issueID, &issueNo, &issueTitle, &issueStatus, &issuePublished); err != nil {
			return nil, false, err
		}
		if issueID != nil {
			s.Issue = &models.NewspaperSubmissionIssue{
				ID: *issueID, IssueNo: derefInt(issueNo), Title: derefString(issueTitle),
				Status: derefInt(issueStatus), PublishedAt: issuePublished,
			}
		}
		items = append(items, s)
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	hasMore := len(items) > pageSize
	if hasMore {
		items = items[:pageSize]
	}
	return items, hasMore, nil
}

// GetUserNewspaperSubmission 读取本人稿件详情（含正文，供重新编辑）。
func (d *DB) GetUserNewspaperSubmission(ctx context.Context, id int64, userID string) (*models.NewspaperSubmission, error) {
	var s models.NewspaperSubmission
	err := d.QueryRow(ctx, `SELECT id, user_id, title, category, status, content_html, review_note,
			reviewed_at, created_at, updated_at
		FROM newspaper_submissions
		WHERE id = $1 AND user_id = $2`, id, userID).Scan(
		&s.ID, &s.UserID, &s.Title, &s.Category, &s.Status, &s.ContentHTML, &s.ReviewNote,
		&s.ReviewedAt, &s.CreatedAt, &s.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return &s, nil
}

// UpdateUserNewspaperSubmission 用户修改待审/未通过稿件；修改后重新进入待审。
// 更新正文与同步媒体引用在同一事务内完成（H-02），新增/移除的图片引用与正文保持强一致。
func (d *DB) UpdateUserNewspaperSubmission(ctx context.Context, id int64, userID, title, category, contentHTML, contentHash string) error {
	return pgx.BeginFunc(ctx, d.Pool, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `UPDATE newspaper_submissions
			SET title = $3, category = $4, content_html = $5, content_hash = $6,
				status = 0, review_note = '', reviewed_by = '', reviewed_at = NULL, updated_at = now()
			WHERE id = $1 AND user_id = $2 AND status IN (0, 2)`, id, userID, title, category, contentHTML, contentHash)
		if err != nil {
			var pgErr *pgconn.PgError
			if errors.As(err, &pgErr) && pgErr.Code == "23505" && pgErr.ConstraintName == "uq_newspaper_submissions_pending_hash" {
				return ErrNewspaperDuplicatePending
			}
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrNewspaperNotEditable
		}
		return syncMediaReferencesTx(ctx, tx, "newspaper_submission", strconv.FormatInt(id, 10), contentHTML)
	})
}

// WithdrawUserNewspaperSubmission 撤回未入刊的稿件（待审或已过审均可）。
// 先对投稿行 SELECT ... FOR UPDATE，再校验未被编入期刊并更新：
// admin 加稿时 newspaper_issue_items.submission_id 的外键检查会对同一投稿行加 KEY SHARE 锁，
// 两者在行锁上串行化，保证「检查未被编入期刊 + 置为已撤回」是原子的；
// 若加稿已先提交，撤回方的 NOT EXISTS 必然看到该 item 而拒绝。
// 注：admin 侧读取稿件状态未加锁（SELECT 后 INSERT），若要彻底消除
// 「撤回先提交、admin 随后带着旧快照插入 item」的窄窗口，需要对 admin 的
// AddNewspaperIssueItem 同样加 FOR UPDATE（不在本仓库范围内，已写入审计跟踪）。
func (d *DB) WithdrawUserNewspaperSubmission(ctx context.Context, id int64, userID string) error {
	return pgx.BeginFunc(ctx, d.Pool, func(tx pgx.Tx) error {
		var status int
		err := tx.QueryRow(ctx, `SELECT status FROM newspaper_submissions
			WHERE id = $1 AND user_id = $2 FOR UPDATE`, id, userID).Scan(&status)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNewspaperNotWithdrawable
		}
		if err != nil {
			return err
		}
		if status != 0 && status != 1 {
			return ErrNewspaperNotWithdrawable
		}
		var inIssue bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM newspaper_issue_items WHERE submission_id = $1
		)`, id).Scan(&inIssue); err != nil {
			return err
		}
		if inIssue {
			return ErrNewspaperNotWithdrawable
		}
		_, err = tx.Exec(ctx, `UPDATE newspaper_submissions SET status = 3, updated_at = now()
			WHERE id = $1`, id)
		return err
	})
}

// IsNewspaperMediaPublished 判断论坛报媒体是否已随稿件编入「已发布」期刊。
// 投稿图片以 unlisted 上传（未发布前仅作者/后台可见）；期刊发布后正文快照引用同一媒体，
// 读取 ACL 需要据此对全部读者放行，否则已发布期刊里的配图会 404。
//
// 先查 media_references（(media_id, owner_type, owner_id) 主键，快）；未命中再回退到
// 已发布快照的 content_html 匹配：兼容 H-02 上线前创建、尚未登记引用的旧稿件，
// 并保证 admin 从期刊项里删掉的图片会失去公开读取权限。
func (d *DB) IsNewspaperMediaPublished(ctx context.Context, mediaID string) (bool, error) {
	if mediaID == "" {
		return false, nil
	}
	var ok bool
	err := d.QueryRow(ctx, `SELECT EXISTS (
		SELECT 1
		FROM media_references mr
		JOIN newspaper_issue_items it ON it.submission_id::text = mr.owner_id
		JOIN newspaper_issues i ON i.id = it.issue_id
		WHERE mr.owner_type = 'newspaper_submission'
		  AND mr.media_id = $1
		  AND i.status = 1
		  AND i.published_at IS NOT NULL
		  AND i.published_at <= NOW()
	)`, mediaID).Scan(&ok)
	if err != nil || ok {
		return ok, err
	}
	err = d.QueryRow(ctx, `SELECT EXISTS (
		SELECT 1
		FROM newspaper_issue_items it
		JOIN newspaper_issues i ON i.id = it.issue_id
		WHERE i.status = 1
		  AND i.published_at IS NOT NULL
		  AND i.published_at <= NOW()
		  AND position($1 in it.content_html) > 0
	)`, mediaID).Scan(&ok)
	return ok, err
}

func derefInt(v *int) int {
	if v == nil {
		return 0
	}
	return *v
}

func derefString(v *string) string {
	if v == nil {
		return ""
	}
	return *v
}
