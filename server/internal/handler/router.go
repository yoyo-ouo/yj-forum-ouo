package handler

import (
	"context"
	"log"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"yj-forum/server/internal/altcha"
	"yj-forum/server/internal/auth"
	"yj-forum/server/internal/config"
	"yj-forum/server/internal/database"
	"yj-forum/server/internal/email"
	"yj-forum/server/internal/media"
	"yj-forum/server/internal/middleware"
	"yj-forum/server/internal/releases"
	"yj-forum/server/internal/sse"
)

type apiHandlers struct {
	authH                  *AuthHandler
	postsH                 *PostsHandler
	miscH                  *MiscHandler
	accountH               *AccountHandler
	siteH                  *SiteHandler
	guildsH                *GuildsHandler
	mediaH                 *MediaHandler
	embedsH                *EmbedsHandler
	guidesH                *GuidesHandler
	characterH             *CharacterSheetsHandler
	newspaperH             *NewspaperHandler
	captchaH               *CaptchaHandler
	siteFeatureH           *SiteFeatureHandlers
	messagesH              *MessageHandler
	worldH                 *WorldHandler
	rankingsH              *RankingsHandler
	tagsH                  *TagsHandler
	emailChangeVerifyLimit gin.HandlerFunc
}

// Register 注册全部路由：/ov2/api 为唯一 API 前缀。
// 原 /api/v1 别名与旧 APP 兼容层 /api/* 已移除；仅保留 /avatar/* 等静态资源兼容路由。
func Register(r *gin.Engine, cfg *config.Config, db *database.DB, sessions *auth.SessionManager, mailer *email.Sender, mediaSvc *media.Service, cacheSet *CacheSet) *PostsHandler {
	r.Use(middleware.Logger())
	r.Use(middleware.SecurityHeaders())
	r.Use(middleware.CORS(cfg.CORSOrigins, cfg.AppEnv != "prod"))
	r.Use(middleware.Gzip())
	r.Use(middleware.CSRF(cfg.CORSOrigins))

	if cacheSet == nil {
		cacheSet = NewCacheSet()
	}

	// 根路径健康检查：DB 与 S3（启用时）各限时 3s 探测，全部正常 200，否则 503。
	r.GET("/healthz", func(c *gin.Context) {
		resp := gin.H{"ok": true, "service": "yj-forum", "db": "ok", "s3": "disabled"}
		code := http.StatusOK
		if db == nil || db.Pool == nil {
			resp["ok"], resp["db"] = false, "error"
			code = http.StatusServiceUnavailable
		} else {
			dbCtx, dbCancel := context.WithTimeout(c.Request.Context(), 3*time.Second)
			err := db.Pool.Ping(dbCtx)
			dbCancel()
			if err != nil {
				resp["ok"], resp["db"] = false, "error"
				code = http.StatusServiceUnavailable
			}
		}
		if mediaSvc != nil && mediaSvc.S3 != nil {
			s3Ctx, s3Cancel := context.WithTimeout(c.Request.Context(), 3*time.Second)
			err := mediaSvc.S3.Ping(s3Ctx)
			s3Cancel()
			if err != nil {
				resp["ok"], resp["s3"] = false, "error"
				code = http.StatusServiceUnavailable
			} else {
				resp["s3"] = "ok"
			}
		}
		c.JSON(code, resp)
	})
	altchaSvc := altcha.New(db, altcha.Config{
		Enabled: cfg.AltchaEnabled, HMACKey: cfg.AltchaHMACKey,
		Algorithm: cfg.AltchaAlgorithm, Cost: cfg.AltchaCost, Expires: cfg.AltchaExpires,
		AppSecret: cfg.AltchaAppSecret,
	})
	authH := &AuthHandler{DB: db, Cfg: cfg, Sessions: sessions, Mailer: mailer, Altcha: altchaSvc}
	postsH := &PostsHandler{DB: db, Cfg: cfg, Cache: cacheSet, Mailer: mailer, Sessions: sessions, Media: mediaSvc, Altcha: altchaSvc}
	miscH := &MiscHandler{DB: db, Cfg: cfg, Mailer: mailer, Sessions: sessions, Altcha: altchaSvc}
	accountH := &AccountHandler{DB: db, Cfg: cfg, Mailer: mailer, Sessions: sessions, Cache: cacheSet}
	siteH := &SiteHandler{DB: db}
	guildsH := &GuildsHandler{DB: db, Cache: cacheSet, Sessions: sessions}
	mediaH := &MediaHandler{DB: db, Cfg: cfg, Media: mediaSvc, Sessions: sessions}
	embedsH := &EmbedsHandler{DB: db}
	guidesH := &GuidesHandler{DB: db}
	characterH := &CharacterSheetsHandler{DB: db, Sessions: sessions}
	newspaperH := &NewspaperHandler{DB: db, Altcha: altchaSvc}

	hub := sse.NewHub()
	SetMessageHub(hub)
	messagesH := &MessageHandler{DB: db, Sessions: sessions}
	worldH := &WorldHandler{DB: db, Cfg: cfg, Hub: hub, Sessions: sessions}
	rankingsH := &RankingsHandler{DB: db, Cache: cacheSet}
	tagsH := &TagsHandler{DB: db}
	captchaH := NewCaptchaHandler(altchaSvc)
	releaseSvc := releases.NewService(
		cfg.GitHubToken,
		releases.WithRepo(cfg.GitHubReleasesRepo),
	)
	log.Printf("[DOWNLOAD] GitHub Releases 数据源: %s", releaseSvc.Repo())
	siteFeatureH := NewSiteFeatureHandlers(db, releaseSvc)
	siteFeatureH.DownloadMirrors = cfg.DownloadMirrors

	h := apiHandlers{
		authH: authH, postsH: postsH, miscH: miscH, accountH: accountH,
		siteH: siteH, guildsH: guildsH, mediaH: mediaH, embedsH: embedsH, guidesH: guidesH,
		characterH: characterH,
		newspaperH: newspaperH,
		captchaH:   captchaH, siteFeatureH: siteFeatureH, messagesH: messagesH, worldH: worldH,
		rankingsH: rankingsH,
		tagsH:     tagsH,
		// 邮箱换绑两步验证共用同一 IP 频控桶（两侧使用同一实例才能共享计数）
		emailChangeVerifyLimit: middleware.RateLimit("email_change_verify", 15, 5*time.Minute),
	}

	apiV2 := r.Group("/ov2/api")
	// 功能可用性中间件：按 METHOD + FullPath 返回 50301/50302（配置存 site_configs.feature_availability）
	apiV2.Use(middleware.FeatureAvailability(db))
	registerAPIRoutes(apiV2, h)

	// 旧头像静态资源（非 API）：历史 /avatar/<uuid>.webp 仍可直接访问，
	// 新头像已走媒体服务 /ov2/api/media/<id>。
	r.GET("/avatar/:filename", postsH.ServeAvatar)

	// 基准测试调试能力：仅在 BENCH_DEBUG=true 且非生产环境时启用（config 已做生产守卫）。
	if cfg.BenchDebug && !cfg.IsProd() {
		middleware.SetRateLimitBypass(true)
		RegisterDebugRoutes(r, db, cacheSet)
		log.Printf("[BENCH] 调试端点与 IP 限流旁路已开启（仅限非生产）：/debug/metrics、/debug/pprof")
	}

	return postsH
}

func registerAPIRoutes(api *gin.RouterGroup, h apiHandlers) {
	authH, postsH, miscH, accountH := h.authH, h.postsH, h.miscH, h.accountH
	siteH, guildsH, mediaH, embedsH, guidesH := h.siteH, h.guildsH, h.mediaH, h.embedsH, h.guidesH
	characterH := h.characterH
	newspaperH := h.newspaperH
	rankingsH := h.rankingsH

	api.GET("/healthz", func(c *gin.Context) {
		c.JSON(200, gin.H{"ok": true, "service": "yj-forum"})
	})

	// ---- 首页榜单 / 标签 ----
	api.GET("/rankings", rankingsH.Home)
	api.GET("/tags", middleware.RateLimit("tags_search", 120, time.Minute), h.tagsH.Search)

	// ---- 认证 ----
	api.POST("/auth/register", authH.Register)
	api.POST("/auth/login", authH.Login)
	api.POST("/auth/logout", authH.Logout)
	api.GET("/auth/oauth/callback", authH.HandleOAuth) // 兼容第三方登录（TheDoorOfBings）

	// ---- 验证码/邮件 ----
	api.POST("/auth/register/code", miscH.SendRegisterCode)
	api.POST("/auth/password/reset/link", middleware.RateLimit("reset_link", 10, time.Hour), miscH.SendResetLink)
	api.GET("/auth/password/reset/validate", middleware.RateLimit("reset_validate", 30, 5*time.Minute), miscH.ValidateResetToken)
	api.POST("/auth/password/reset/confirm", miscH.ResetPasswordByToken)
	api.GET("/auth/verify-token", miscH.VerifyToken)

	// ---- 用户 ----
	api.GET("/users/me", authH.Me)
	api.PATCH("/users/me", authH.AuthRequired(), authH.UpdateMe)
	api.POST("/users/me/sign-in", authH.AuthRequired(), authH.SignIn)
	api.GET("/users/me/replies", authH.AuthRequired(), authH.MyReplies)
	api.GET("/users/me/likes", authH.AuthRequired(), authH.MyLikes)
	api.POST("/users/me/verify-email", authH.AuthRequired(), middleware.RateLimit("verify_email_send", 5, 10*time.Minute), miscH.SendVerifyEmailCode)
	api.POST("/users/me/verify-email/confirm", middleware.RateLimit("verify_email", 10, 5*time.Minute), authH.AuthRequired(), miscH.VerifyCodeEmail)
	api.POST("/users/me/delete", middleware.RateLimit("account_delete", 5, 300*time.Second), authH.AuthRequired(), accountH.DeleteAccount)
	// 邮箱换绑：限流必须在 AuthRequired 之后，才能拿到 userID 按用户分桶（否则 NAT 下多人共享 IP 桶）。
	api.POST("/users/me/email-change/code", authH.AuthRequired(), middleware.RateLimit("email_change_code", 10, 10*time.Minute), accountH.SendEmailChangeOldCode)
	api.POST("/users/me/email-change/verify-old", authH.AuthRequired(), h.emailChangeVerifyLimit, accountH.VerifyEmailChangeOld)
	api.POST("/users/me/email-change/new-code", authH.AuthRequired(), middleware.RateLimit("email_change_new", 10, 10*time.Minute), accountH.SendEmailChangeNewCode)
	api.POST("/users/me/email-change/confirm", authH.AuthRequired(), h.emailChangeVerifyLimit, accountH.ConfirmEmailChange)
	api.GET("/users/:id", authH.UserProfile)
	api.GET("/users/:id/posts", authH.UserPosts)
	api.GET("/users/:id/comments", authH.UserComments)
	api.GET("/users/:id/favorites", authH.UserFavorites)
	api.POST("/users/:id/follow", authH.AuthRequired(), authH.ToggleFollow)
	api.GET("/users/:id/following", authH.Following)
	api.GET("/users/:id/followers", authH.Followers)
	api.GET("/users/:id/mutual", authH.Mutual)

	// ---- 帖子 ----
	api.GET("/posts", postsH.List)
	api.GET("/posts/random", postsH.Random)
	// 草稿路由必须在 /posts/:id 之前注册（静态段优先）
	api.GET("/posts/drafts", postsH.AuthRequired(), postsH.ListDrafts)
	api.POST("/posts/drafts", postsH.AuthRequired(), middleware.RateLimit("post_draft_create", 30, 10*time.Minute), postsH.CreateDraft)
	api.GET("/posts/drafts/:id", postsH.AuthRequired(), postsH.GetDraft)
	api.PUT("/posts/drafts/:id", postsH.AuthRequired(), middleware.RateLimit("post_draft_save", 240, time.Minute), postsH.SaveDraft)
	api.POST("/posts/drafts/:id/publish", postsH.AuthRequired(), middleware.RateLimit("post_draft_publish", 30, time.Minute), postsH.PublishDraft)
	api.DELETE("/posts/drafts/:id", postsH.AuthRequired(), postsH.DeleteDraft)
	api.GET("/posts/picker-defaults", postsH.AuthRequired(), postsH.PickerDefaults)
	api.GET("/posts/:id", postsH.Detail)
	api.POST("/posts", postsH.AuthRequired(), postsH.Create)
	api.POST("/posts/:id/like", postsH.AuthRequired(), postsH.Like)
	api.POST("/posts/:id/favorite", postsH.AuthRequired(), postsH.Favorite)
	api.POST("/posts/:id/delete", postsH.AuthRequired(), postsH.Delete)
	api.POST("/posts/:id/report", postsH.AuthRequired(), middleware.RateLimit("post_report", 10, time.Hour), postsH.Report)

	// ---- 评论 ----
	api.GET("/posts/:id/comments", postsH.Comments)
	api.POST("/posts/:id/comments", postsH.AuthRequired(), postsH.CreateComment)
	api.DELETE("/comments/:id", postsH.AuthRequired(), postsH.DeleteComment)
	api.POST("/comments/:id/like", postsH.AuthRequired(), postsH.LikeComment)

	// ---- 会馆 / 信息流 ----
	// 全局待审入馆申请（匿名返回 data:null；详情页/列表页/移动端共用）
	api.GET("/join-request", guildsH.MyJoinRequest)
	api.GET("/guilds", guildsH.List)
	// 静态段须在 /guilds/:slug 之前注册
	api.GET("/guilds/posts", guildsH.ListGuildPosts)
	api.GET("/guilds/:slug", guildsH.Detail)
	api.GET("/guilds/:slug/feed", guildsH.Feed)
	api.GET("/guilds/:slug/posts", guildsH.Posts)
	api.GET("/guilds/:slug/posts/random", guildsH.RandomPosts)
	api.GET("/guilds/:slug/members", guildsH.Members)
	api.GET("/guilds/:slug/leader", guildsH.LeaderPage)
	api.GET("/guilds/:slug/intro", guildsH.IntroPage)
	api.POST("/guilds/:slug/join", authH.AuthRequired(), guildsH.Join)
	api.POST("/guilds/:slug/join/cancel", authH.AuthRequired(), guildsH.CancelJoin)
	api.POST("/guilds/:slug/leave", authH.AuthRequired(), guildsH.Leave)
	api.GET("/feed", guildsH.GlobalFeed)
	api.GET("/articles", guildsH.ListArticles)
	api.GET("/articles/random", guildsH.RandomArticles)
	api.GET("/articles/search", guildsH.SearchArticles)
	api.GET("/articles/:id", guildsH.Article)

	// ---- 搜索 ----
	api.GET("/search", authH.OptionalAuth(), middleware.RateLimit("search", 60, time.Minute), postsH.Search)
	api.GET("/search/hot", middleware.RateLimit("search_hot", 120, time.Minute), postsH.SearchHot)
	api.GET("/search/suggest", middleware.RateLimit("search_suggest", 240, time.Minute), postsH.SearchSuggest)

	// ---- 论坛报 ----
	api.GET("/newspaper/issues", newspaperH.ListIssues)
	api.GET("/newspaper/issues/:id", newspaperH.IssueDetail)
	// 投稿限流（L-05）：现有 RateLimit 中间件在进入 handler 前就计数，无法区分成功/失败，
	// 校验失败、ALTCHA 失败、幂等 409 冲突、网络重试都会被计入；旧的 3 次/24h 会让正常用户
	// 改几次稿就被锁死。若要做到「成功后才计数」需要中间件支持延迟记账（本次不引入），
	// 因此改为较宽松的 10 次/24h，并给更新/撤回各加独立的 30 次/小时限流避免刷写放大。
	api.POST("/newspaper/submissions", authH.AuthRequired(), middleware.RateLimit("newspaper_submit", 10, 24*time.Hour), newspaperH.CreateSubmission)
	api.GET("/newspaper/submissions/mine", authH.AuthRequired(), newspaperH.MySubmissions)
	api.GET("/newspaper/submissions/:id", authH.AuthRequired(), newspaperH.MySubmissionDetail)
	api.PUT("/newspaper/submissions/:id", authH.AuthRequired(), middleware.RateLimit("newspaper_submit_update", 30, time.Hour), newspaperH.UpdateSubmission)
	api.POST("/newspaper/submissions/:id/withdraw", authH.AuthRequired(), middleware.RateLimit("newspaper_submit_withdraw", 30, time.Hour), newspaperH.WithdrawSubmission)

	// ---- 指南（公开读取）----
	api.GET("/guides", guidesH.List)
	api.GET("/guides/:id", guidesH.Detail)

	// ---- 站点配置（公开）----
	api.GET("/site/config", siteH.SiteConfig)

	// ---- 设定记录（角色设定卡）----
	// 静态路由必须写在 /:id 之前（gin 虽能区分，但保持可读性）。
	api.GET("/character-sheets/mine", authH.AuthRequired(), characterH.Mine)
	api.GET("/character-sheets/search", middleware.RateLimit("character_search", 120, time.Minute), characterH.Search)
	api.POST("/character-sheets", middleware.RateLimit("character_create", 5, 10*time.Minute), authH.AuthRequired(), characterH.Create)
	api.GET("/character-sheets/quota", authH.AuthRequired(), characterH.Quota)
	api.POST("/character-sheets/batch/preview", middleware.RateLimit("character_batch_preview", 30, 10*time.Minute), authH.AuthRequired(), characterH.BatchPreview)
	api.POST("/character-sheets/batch", middleware.RateLimit("character_batch_create", 5, 10*time.Minute), authH.AuthRequired(), characterH.BatchCreate)
	api.POST("/character-sheets/prompt-seen", authH.AuthRequired(), characterH.PromptSeen)
	api.GET("/character-sheets/user/:userId", characterH.ByUser)
	api.GET("/character-sheets/:id", characterH.Detail)
	api.PUT("/character-sheets/:id/draft", middleware.RateLimit("character_draft", 120, time.Minute), authH.AuthRequired(), characterH.SaveDraft)
	api.DELETE("/character-sheets/:id/draft", authH.AuthRequired(), characterH.DiscardDraft)
	api.POST("/character-sheets/:id/publish", middleware.RateLimit("character_publish", 30, time.Minute), authH.AuthRequired(), characterH.Publish)
	api.POST("/character-sheets/:id/like", middleware.RateLimit("character_like", 60, time.Minute), authH.AuthRequired(), characterH.Like)
	api.DELETE("/character-sheets/:id", authH.AuthRequired(), characterH.Delete)

	// ---- 引用卡片 / 媒体 ----
	api.GET("/embeds", embedsH.List)
	api.POST("/media/images", middleware.RateLimit("media_image", 30, 600*time.Second), authH.AuthRequired(), mediaH.UploadImage)
	api.GET("/media/:id", authH.OptionalAuth(), mediaH.ServeImage)
	// HEAD 供探针/爬虫与 nginx 缓存校验使用（gin 不会自动为 GET 注册 HEAD）。
	api.HEAD("/media/:id", authH.OptionalAuth(), mediaH.ServeImage)

	// ---- 投票 / 举报 / 杂项 ----
	api.POST("/votes/version", miscH.VoteVersion)
	api.GET("/votes/version/stats", miscH.VoteVersionStats)
	// 反馈接口限流：提交 20 次/小时，公开读取 120 次/分钟（按 IP 分桶）
	api.POST("/reports/bug", middleware.RateLimit("report_bug_create", 20, time.Hour), miscH.ReportBug)
	api.GET("/reports/bug", middleware.RateLimit("report_bug_list", 120, time.Minute), miscH.ListBugReports)
	api.GET("/reports/bug/stats", middleware.RateLimit("report_bug_stats", 120, time.Minute), miscH.BugReportStats)
	api.GET("/reports/bug/:id", middleware.RateLimit("report_bug_detail", 120, time.Minute), miscH.BugReportDetail)
	api.GET("/easter-egg", miscH.EasterEgg)

	api.POST("/users/me/avatar", middleware.RateLimit("avatar_upload", 10, time.Hour), authH.AuthRequired(), postsH.UploadAvatar)
	api.GET("/avatar/:filename", postsH.ServeAvatar)

	// ---- 新增模块（Batch 2）----
	RegisterCaptchaRoutes(api, h.captchaH)
	RegisterSiteFeatureRoutes(api, h.siteFeatureH)
	RegisterMessageRoutes(api, h.messagesH)
	RegisterWorldRoutes(api, h.worldH)
}
