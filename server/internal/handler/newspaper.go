package handler

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"

	"yj-forum/server/internal/altcha"
	"yj-forum/server/internal/database"
	"yj-forum/server/internal/sanitize"
)

const (
	newspaperMaxBodyBytes  = 128 * 1024
	newspaperTitleMinRunes = 2
	newspaperTitleMaxRunes = 80
	newspaperTextMaxRunes  = 20000
	newspaperMaxImages     = 20
	newspaperMaxEmbeds     = 10
	// newspaperMaxPage 分页上限：防止 (page-1)*pageSize 在极端输入（如 999999999）下溢出。
	newspaperMaxPage = 100000
)

var (
	// defaultNewspaperCategories 栏目默认值：site_configs 缺失/异常时的兜底（与 admin/前端默认保持一致）。
	defaultNewspaperCategories = []string{"随笔", "考据", "同人", "会馆记事", "其他"}
	reNewspaperClientToken     = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)
)

// NewspaperHandler 论坛报公开读取与用户投稿。
type NewspaperHandler struct {
	DB     *database.DB
	Altcha *altcha.Service
}

func newspaperPage(c *gin.Context) (int, int) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "12"))
	if page < 1 {
		page = 1
	}
	if page > newspaperMaxPage {
		page = newspaperMaxPage
	}
	if pageSize < 1 {
		pageSize = 12
	}
	if pageSize > 50 {
		pageSize = 50
	}
	return page, pageSize
}

// ListIssues 公开期刊列表（仅已发布）。
func (h *NewspaperHandler) ListIssues(c *gin.Context) {
	page, pageSize := newspaperPage(c)
	items, hasMore, err := h.DB.ListPublishedNewspaperIssues(c.Request.Context(), page, pageSize)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true, "items": items, "page": page, "page_size": pageSize, "has_more": hasMore,
	})
}

// IssueDetail 公开期刊详情（仅已发布）。
func (h *NewspaperHandler) IssueDetail(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "期刊不存在"})
		return
	}
	issue, err := h.DB.GetPublishedNewspaperIssue(c.Request.Context(), id)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "期刊不存在"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "issue": issue})
}

// ---- 投稿 ----

type newspaperSubmissionReq struct {
	Title       string `json:"title"`
	Category    string `json:"category"`
	ContentHTML string `json:"content_html"`
	ClientToken string `json:"client_token"`
	Altcha      string `json:"altcha"`
	Grant       string `json:"grant"`
}

func normalizeNewspaperCategory(raw string, allowed []string, keep string) string {
	v := strings.TrimSpace(raw)
	// 历史稿件编辑：即使栏目已停用，也保留其原栏目，避免静默改写
	if keep = strings.TrimSpace(keep); keep != "" && v == keep {
		return keep
	}
	for _, category := range allowed {
		if category == v {
			return v
		}
	}
	for _, category := range allowed {
		if category == "其他" {
			return category
		}
	}
	if len(allowed) > 0 {
		return allowed[0]
	}
	return "其他"
}

// parseNewspaperCategories 解析 site_configs 中的栏目 JSON，异常时回退默认值。
func parseNewspaperCategories(raw []byte) []string {
	fallback := append([]string(nil), defaultNewspaperCategories...)
	if len(raw) == 0 {
		return fallback
	}
	var list []string
	if err := json.Unmarshal(raw, &list); err != nil {
		return fallback
	}
	seen := make(map[string]bool, len(list))
	out := make([]string, 0, len(list))
	for _, rawName := range list {
		name := strings.TrimSpace(rawName)
		if name == "" || seen[name] {
			continue
		}
		// 单个栏目过长时截断，避免异常配置把投稿页撑坏（与 admin 写入上限 12 字保持一致）
		if utf8.RuneCountInString(name) > 12 {
			name = string([]rune(name)[:12])
		}
		seen[name] = true
		out = append(out, name)
		if len(out) >= 20 {
			break
		}
	}
	if len(out) == 0 {
		return fallback
	}
	return out
}

// loadNewspaperCategories 读取投稿栏目白名单；读取失败时使用默认值，不阻断投稿。
func (h *NewspaperHandler) loadNewspaperCategories(ctx context.Context) []string {
	raw, err := h.DB.GetSiteConfig(ctx, "newspaper.categories")
	if err != nil {
		return append([]string(nil), defaultNewspaperCategories...)
	}
	return parseNewspaperCategories(raw)
}

func newspaperContentHash(title, category, content string) string {
	sum := sha256.Sum256([]byte(title + "\n" + category + "\n" + content))
	return hex.EncodeToString(sum[:])
}

// validateNewspaperSubmission 校验并净化投稿内容；返回可直接入库的字段。
func validateNewspaperSubmission(req *newspaperSubmissionReq, allowedCategories []string, keepCategory string) (string, string, string, string, error) {
	title := strings.TrimSpace(req.Title)
	if n := utf8.RuneCountInString(title); n < newspaperTitleMinRunes || n > newspaperTitleMaxRunes {
		return "", "", "", "", errors.New("标题需 2-80 个字符")
	}
	if len(req.ContentHTML) > newspaperMaxBodyBytes {
		return "", "", "", "", errors.New("正文过长")
	}
	content := sanitize.SanitizeRichContentWithoutTags(strings.TrimSpace(req.ContentHTML))
	if strings.Count(content, "<img") > newspaperMaxImages || strings.Count(content, "data-embed=") > newspaperMaxEmbeds {
		return "", "", "", "", errors.New("图片/引用数量过多")
	}
	plain := sanitize.StripTagsAndTrim(content)
	if n := utf8.RuneCountInString(plain); n < 1 || n > newspaperTextMaxRunes {
		return "", "", "", "", errors.New("正文需 1-20000 个字符")
	}
	category := normalizeNewspaperCategory(req.Category, allowedCategories, keepCategory)
	// 新投稿不允许静默改写已停用/未知栏目；编辑历史稿件时 keepCategory 允许保留原值
	rawCategory := strings.TrimSpace(req.Category)
	if rawCategory != "" && rawCategory != strings.TrimSpace(keepCategory) && category != rawCategory {
		return "", "", "", "", errors.New("该栏目已停用，请重新选择栏目")
	}
	return title, category, content, newspaperContentHash(title, category, content), nil
}

// CreateSubmission 用户投稿（登录 + ALTCHA + 每日限流）。
func (h *NewspaperHandler) CreateSubmission(c *gin.Context) {
	uid := CurrentUser(c)
	if uid == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"success": false, "message": "请先登录"})
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, newspaperMaxBodyBytes)
	var req newspaperSubmissionReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "参数错误"})
		return
	}
	if !VerifyRequest(c, h.Altcha, req.Altcha, req.Grant) {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "请先完成人机验证"})
		return
	}
	token := strings.TrimSpace(req.ClientToken)
	if token != "" && !reNewspaperClientToken.MatchString(token) {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "提交标识无效"})
		return
	}
	title, category, content, hash, err := validateNewspaperSubmission(&req, h.loadNewspaperCategories(c.Request.Context()), "")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": err.Error()})
		return
	}
	id, created, err := h.DB.CreateNewspaperSubmission(c.Request.Context(), database.CreateNewspaperSubmissionInput{
		UserID: uid, Title: title, Category: category, ContentHTML: content, ContentHash: hash, ClientToken: token,
	})
	if errors.Is(err, database.ErrNewspaperDuplicatePending) {
		c.JSON(http.StatusConflict, gin.H{"success": false, "message": "相同内容的稿件已在审核中"})
		return
	}
	if errors.Is(err, database.ErrNewspaperClientTokenMismatch) {
		// L-06：同一 client_token 对应了不同内容，说明客户端复用了旧提交标识。
		c.JSON(http.StatusConflict, gin.H{"success": false, "message": "提交标识已失效，请刷新页面后重新提交"})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "投稿失败"})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"success": true, "id": id, "created": created})
}

// MySubmissions 我的投稿（含所属期刊状态）。
func (h *NewspaperHandler) MySubmissions(c *gin.Context) {
	uid := CurrentUser(c)
	if uid == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"success": false, "message": "请先登录"})
		return
	}
	page, pageSize := newspaperPage(c)
	items, hasMore, err := h.DB.ListUserNewspaperSubmissions(c.Request.Context(), uid, page, pageSize)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true, "items": items, "page": page, "page_size": pageSize, "has_more": hasMore,
	})
}

// MySubmissionDetail 读取本人稿件详情（含正文，供重新编辑）。
func (h *NewspaperHandler) MySubmissionDetail(c *gin.Context) {
	uid := CurrentUser(c)
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "稿件不存在"})
		return
	}
	s, err := h.DB.GetUserNewspaperSubmission(c.Request.Context(), id, uid)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "稿件不存在"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "submission": s})
}

// UpdateSubmission 用户修改待审/未通过稿件（修改后重新待审）。
func (h *NewspaperHandler) UpdateSubmission(c *gin.Context) {
	uid := CurrentUser(c)
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "稿件不存在"})
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, newspaperMaxBodyBytes)
	var req newspaperSubmissionReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "参数错误"})
		return
	}
	// 读取稿件原栏目：该栏目可能已被管理端停用，编辑时应允许保留
	keepCategory := ""
	if existingCategory, getErr := h.DB.GetUserNewspaperSubmissionCategory(c.Request.Context(), id, uid); getErr == nil {
		keepCategory = existingCategory
	} else if !errors.Is(getErr, pgx.ErrNoRows) {
		// 不存在/不属于本人交给后续 Update 统一返回可编辑错误；其他数据库错误直接失败
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "保存失败"})
		return
	}
	title, category, content, hash, err := validateNewspaperSubmission(&req, h.loadNewspaperCategories(c.Request.Context()), keepCategory)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": err.Error()})
		return
	}
	if err := h.DB.UpdateUserNewspaperSubmission(c.Request.Context(), id, uid, title, category, content, hash); err != nil {
		if errors.Is(err, database.ErrNewspaperDuplicatePending) {
			c.JSON(http.StatusConflict, gin.H{"success": false, "message": "相同内容的稿件已在审核中"})
			return
		}
		if errors.Is(err, database.ErrNewspaperNotEditable) {
			c.JSON(http.StatusConflict, gin.H{"success": false, "message": "当前状态的稿件不可修改"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "保存失败"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}

// WithdrawSubmission 撤回未入刊稿件。
func (h *NewspaperHandler) WithdrawSubmission(c *gin.Context) {
	uid := CurrentUser(c)
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "稿件不存在"})
		return
	}
	if err := h.DB.WithdrawUserNewspaperSubmission(c.Request.Context(), id, uid); err != nil {
		if errors.Is(err, database.ErrNewspaperNotWithdrawable) {
			c.JSON(http.StatusConflict, gin.H{"success": false, "message": "当前状态的稿件不可撤回"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "撤回失败"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true})
}
