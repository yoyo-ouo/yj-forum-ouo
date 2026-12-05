package handler

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"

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
	newspaperCategories = map[string]bool{
		"随笔": true, "考据": true, "同人": true, "会馆记事": true, "其他": true,
	}
	reNewspaperClientToken = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)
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

func normalizeNewspaperCategory(raw string) string {
	v := strings.TrimSpace(raw)
	if newspaperCategories[v] {
		return v
	}
	return "其他"
}

func newspaperContentHash(title, category, content string) string {
	sum := sha256.Sum256([]byte(title + "\n" + category + "\n" + content))
	return hex.EncodeToString(sum[:])
}

// validateNewspaperSubmission 校验并净化投稿内容；返回可直接入库的字段。
func validateNewspaperSubmission(req *newspaperSubmissionReq) (string, string, string, string, error) {
	title := strings.TrimSpace(req.Title)
	if n := utf8.RuneCountInString(title); n < newspaperTitleMinRunes || n > newspaperTitleMaxRunes {
		return "", "", "", "", errors.New("标题需 2-80 个字符")
	}
	if len(req.ContentHTML) > newspaperMaxBodyBytes {
		return "", "", "", "", errors.New("正文过长")
	}
	content := sanitize.SanitizeRichContent(strings.TrimSpace(req.ContentHTML))
	if strings.Count(content, "<img") > newspaperMaxImages || strings.Count(content, "data-embed=") > newspaperMaxEmbeds {
		return "", "", "", "", errors.New("图片/引用数量过多")
	}
	plain := sanitize.StripTagsAndTrim(content)
	if n := utf8.RuneCountInString(plain); n < 1 || n > newspaperTextMaxRunes {
		return "", "", "", "", errors.New("正文需 1-20000 个字符")
	}
	category := normalizeNewspaperCategory(req.Category)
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
	title, category, content, hash, err := validateNewspaperSubmission(&req)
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
	title, category, content, hash, err := validateNewspaperSubmission(&req)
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
