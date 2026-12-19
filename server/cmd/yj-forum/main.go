// yj-forum-server 妖精论坛 v2 后端服务
package main

import (
	"context"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"

	"yj-forum/server/internal/auth"
	"yj-forum/server/internal/config"
	"yj-forum/server/internal/database"
	"yj-forum/server/internal/email"
	"yj-forum/server/internal/handler"
	"yj-forum/server/internal/media"
	"yj-forum/server/internal/middleware"
	"yj-forum/server/internal/queue"
	"yj-forum/server/internal/storage"
	"yj-forum/server/internal/world"
)

// S3 启动探测：12 次 × 10s（约 2 分钟），容忍 SeaweedFS 比应用晚启动。
const (
	s3PingAttempts = 12
	s3PingInterval = 10 * time.Second
)

func main() {
	cfg := config.Load()

	if cfg.SecretKey == "" {
		if cfg.AppEnv == "prod" {
			log.Fatalf("[FATAL] 生产环境必须设置 SECRET_KEY（建议 32+ 字节随机值）")
		}
		log.Println("[WARN] SECRET_KEY 未设置，使用开发默认值")
		cfg.SecretKey = "dev-secret-key"
	}
	if cfg.AppEnv == "prod" && (cfg.SecretKey == "dev-secret-key" || cfg.SecretKey == "TestKeyFor1" || len(cfg.SecretKey) < 32) {
		log.Fatalf("[FATAL] 生产环境 SECRET_KEY 过弱（需 32+ 字节且不能使用默认值）")
	}

	// ALTCHA APP 专用通道：配置了就 fail-fast 校验，避免「app_enabled=true 但签名永远失败」的静默失效。
	checkAltchaAppSecret(cfg)

	// 旧头像目录检查：仅告警，不阻塞启动；新头像走媒体服务，旧头像依赖该目录。
	checkAvatarDir(cfg.AvatarDir)

	// 1. 数据库
	ctx := context.Background()
	db, err := database.New(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("[FATAL] 数据库初始化失败: %v", err)
	}
	defer db.Close()

	// 2. 迁移（golang-migrate，嵌入二进制，无工作目录依赖）；失败即退出（fail-fast）。
	// 生产建议 MIGRATE_ON_START=false，由一次性迁移 job 执行（见 docs/migration-baseline.md）。
	if cfg.MigrateOnStart {
		if err := database.Migrate(cfg.DatabaseURL); err != nil {
			log.Fatalf("[FATAL] 数据库迁移失败，服务退出: %v", err)
		}
		log.Println("[DB] 迁移完成")
	} else {
		log.Println("[DB] MIGRATE_ON_START=false，跳过启动迁移")
	}

	// 3. 会话/邮件
	sessions := &auth.SessionManager{DB: db}
	mailer := email.New(cfg.SMTPEnabled, cfg.SMTPHost, cfg.SMTPPort, cfg.SMTPUser, cfg.SMTPPassword, cfg.SMTPFromName, cfg.ReceiverAll)
	// 邮件页脚与默认链接跟随站点地址（PUBLIC_BASE_URL），避免镜像/测试环境指向生产域名。
	email.SetPublicBase(cfg.PublicBaseURL)

	// 3.1 媒体存储：S3 可用时新数据写 SeaweedFS，否则回退本地 MEDIA_DIR（旧资产永远可读）
	var s3Provider *storage.S3Provider
	if cfg.S3Enabled {
		var s3Err error
		s3Provider, s3Err = storage.NewS3(ctx, storage.S3Config{
			Endpoint: cfg.S3Endpoint, Region: cfg.S3Region, Bucket: cfg.S3Bucket,
			AccessKey: cfg.S3AccessKey, SecretKey: cfg.S3SecretKey, UsePathStyle: cfg.S3UsePathStyle,
		})
		if s3Err != nil {
			log.Fatalf("[FATAL] S3 初始化失败: %v", s3Err)
		}
		// fail-fast：S3 不可用时不接受流量（否则上传会持续失败）。
		if pingErr := pingS3WithRetry(ctx, s3Provider); pingErr != nil {
			log.Fatalf("[FATAL] S3 启动探测失败: %v", pingErr)
		}
		log.Printf("[MEDIA] S3 已启用: endpoint=%s bucket=%s", cfg.S3Endpoint, cfg.S3Bucket)
	} else {
		log.Println("[MEDIA] S3 未启用，新媒体落本地 MEDIA_DIR")
	}
	mediaSvc := media.NewService(db, s3Provider, cfg.MediaDir, cfg.S3Bucket, cfg.MediaVariantsEnabled)

	// 4. 路由（返回帖子处理器，供定时发布任务复用 DB/缓存）
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	// 仅信任本机反代（dev 的 Next 重写 / prod 的 Nginx）：避免客户端伪造 X-Forwarded-For 绕过 IP 限流
	if err := r.SetTrustedProxies([]string{"127.0.0.1", "::1"}); err != nil {
		log.Printf("[SERVER] 设置可信代理失败: %v", err)
	}
	cacheSet := handler.NewCacheSet()
	postsH := handler.Register(r, cfg, db, sessions, mailer, mediaSvc, cacheSet)
	hub := handler.ActiveMessageHub()

	// 5. 后台任务（10 分钟：会话/验证码；1 小时：过期媒体文件；1 分钟：定时帖到点补发通知）
	workerCtx, workerCancel := context.WithCancel(context.Background())
	defer workerCancel()
	go queue.Start(workerCtx, db, mailer, cacheSet)
	go middleware.StartFeatureAvailabilityListener(workerCtx, db)
	go world.StartPoller(workerCtx, db, hub)
	go world.StartCleanup(workerCtx, db)

	go func() {
		cleanTicker := time.NewTicker(10 * time.Minute)
		defer cleanTicker.Stop()
		mediaTicker := time.NewTicker(1 * time.Hour)
		defer mediaTicker.Stop()
		publishTicker := time.NewTicker(1 * time.Minute)
		defer publishTicker.Stop()
		for {
			select {
			case <-cleanTicker.C:
				sessions.Cleanup(ctx)
				_ = db.CleanExpiredVerifyCodes(ctx)
				if err := db.CleanExpiredVerifyTokens(ctx); err != nil {
					log.Printf("[DB] 清理过期验证 token 失败: %v", err)
				}
				if err := db.CleanOldAccountActionLimits(ctx); err != nil {
					log.Printf("[DB] 清理账号操作限流记录失败: %v", err)
				}
				if err := db.CleanExpiredAltchaUsed(ctx); err != nil {
					log.Printf("[DB] 清理 ALTCHA 记录失败: %v", err)
				}
				if err := db.CleanStaleEmptyPostDrafts(ctx, time.Now().Add(-7*24*time.Hour)); err != nil {
					log.Printf("[DB] 清理空草稿失败: %v", err)
				}
				if err := db.CleanOldPostPublishKeys(ctx, time.Now().Add(-30*24*time.Hour)); err != nil {
					log.Printf("[DB] 清理发布幂等映射失败: %v", err)
				}
				if err := db.CleanOldSearchLogs(ctx, time.Now().Add(-90*24*time.Hour)); err != nil {
					log.Printf("[DB] 清理搜索日志失败: %v", err)
				}
			case <-mediaTicker.C:
				// 每轮 GC 单独限时 5 分钟，避免卡住整个后台循环。
				gcCtx, gcCancel := context.WithTimeout(ctx, 5*time.Minute)
				cleanDeletedMediaFiles(gcCtx, db, mediaSvc)
				gcCancel()
			case <-publishTicker.C:
				postsH.ProcessScheduledPublishes(ctx)
			}
		}
	}()

	// 6. HTTP 服务
	srv := &http.Server{
		Addr:              cfg.Host + ":" + cfg.Port,
		Handler:           r,
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       60 * time.Second,
		// WriteTimeout 保持 0：SSE 需要长连接；普通接口由 handler 自身超时/限流保护
	}

	go func() {
		log.Printf("[SERVER] 妖精论坛 v2 后端启动: http://%s:%s", cfg.Host, cfg.Port)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("[FATAL] 服务启动失败: %v", err)
		}
	}()

	// 优雅退出
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit
	log.Println("[SERVER] 正在关闭...")
	workerCancel()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
}

// pingS3WithRetry 启动时探测 S3/SeaweedFS：最多 12 次、间隔 10s，全部失败返回最后一次错误。
func pingS3WithRetry(ctx context.Context, p *storage.S3Provider) error {
	var err error
	for attempt := 1; attempt <= s3PingAttempts; attempt++ {
		// 每次探测单独限时，避免 endpoint 不可达时单次 Ping 拖满 HTTP client 超时。
		pingCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		err = p.Ping(pingCtx)
		cancel()
		if err == nil {
			return nil
		}
		log.Printf("[MEDIA] S3 探测失败（%d/%d）: %v", attempt, s3PingAttempts, err)
		if attempt == s3PingAttempts {
			break
		}
		select {
		case <-ctx.Done():
			return err
		case <-time.After(s3PingInterval):
		}
	}
	return err
}

// checkAltchaAppSecret 校验 APP 专用验证通道配置，并打印零 PoW 通道的启动诊断。
// 留空 = 关闭通道：APP 不会本地求解，登录/评论会提示「人机验证暂不可用」；
// 配了就必须是强密钥且与 ALTCHA_HMAC_KEY 隔离，避免「app_enabled=true 但签名永远不匹配」的静默失效。
func checkAltchaAppSecret(cfg *config.Config) {
	secret := strings.TrimSpace(cfg.AltchaAppSecret)
	if !cfg.AltchaEnabled {
		if secret != "" {
			log.Println("[WARN] ALTCHA_APP_SECRET 已配置但 ALTCHA_ENABLED=false，零 PoW 通道不会生效")
		}
		log.Println("[ALTCHA] ALTCHA_ENABLED=false，人机验证整体关闭（/captcha/* 与 /captcha/app/* 一律 404 CAPTCHA_DISABLED）")
		return
	}
	if secret == "" {
		// 关键告警：APP 端没有本地 PoW 求解器，通道缺失等同于 APP 无法完成人机验证。
		log.Println("[WARN] ALTCHA_ENABLED=true 但 ALTCHA_APP_SECRET 为空：/captcha/app/* 将返回 404 CAPTCHA_DISABLED，APP 登录/评论将无法通过人机验证（APP 不会本地求解，将提示「人机验证暂不可用」）")
		return
	}
	if len(secret) < 32 {
		log.Fatalf("[FATAL] ALTCHA_APP_SECRET 过短（需 32+ 字符，建议 openssl rand -hex 32）")
	}
	if secret == strings.TrimSpace(cfg.AltchaHMACKey) {
		log.Fatalf("[FATAL] ALTCHA_APP_SECRET 不能与 ALTCHA_HMAC_KEY 相同（轮换会互相影响）")
	}
	if strings.TrimSpace(cfg.AltchaHMACKey) == "" {
		// 主密钥缺失时 AppEnabled() 恒为 false：即使配了 APP 密钥，两个端点仍 404。
		log.Println("[WARN] ALTCHA_ENABLED=true 但 ALTCHA_HMAC_KEY 为空：challenge/grant 无法签发，/captcha/* 与 /captcha/app/* 均不可用（fail-closed）")
		return
	}
	log.Println("[ALTCHA] APP 零 PoW 通道已开启（/captcha/app/*）")
}

// checkAvatarDir 检查旧头像目录是否可读；缺失只告警，不影响新头像（媒体服务）启动。
func checkAvatarDir(dir string) {
	if dir == "" {
		log.Println("[WARN] AVATAR_DIR 未配置，旧头像 /avatar/* 将返回 404")
		return
	}
	info, err := os.Stat(dir)
	if err != nil {
		log.Printf("[WARN] AVATAR_DIR 不可访问: %s (%v)；旧头像 /avatar/* 将返回 404", dir, err)
		return
	}
	if !info.IsDir() {
		log.Printf("[WARN] AVATAR_DIR 不是目录: %s；旧头像 /avatar/* 将返回 404", dir)
		return
	}
	f, err := os.Open(dir)
	if err != nil {
		log.Printf("[WARN] AVATAR_DIR 不可读: %s (%v)；旧头像 /avatar/* 将返回 404", dir, err)
		return
	}
	defer f.Close()
	if _, err := f.Readdirnames(1); err != nil && !errors.Is(err, io.EOF) {
		log.Printf("[WARN] AVATAR_DIR 读取失败: %s (%v)；旧头像 /avatar/* 将返回 404", dir, err)
		return
	}
	log.Printf("[AVATAR] 旧头像目录可读: %s", dir)
}

// cleanDeletedMediaFiles 清理已删除（status=0）且超过 7 天的媒体对象；
// is_legacy 与仍被 media_references 引用的资产永不删除（与查询 SQL 的 NOT EXISTS 守卫一致）；行记录保留。
func cleanDeletedMediaFiles(ctx context.Context, db *database.DB, mediaSvc *media.Service) {
	assets, err := db.ListExpiredMediaAssets(ctx, 7)
	if err != nil {
		log.Printf("[MEDIA] 过期媒体查询失败: %v", err)
		return
	}
	removed := 0
	for i := range assets {
		a := &assets[i]
		if a.IsLegacy {
			continue
		}
		if err := mediaSvc.Delete(ctx, a); err == nil {
			removed++
			// 标记已回收并清理变体行：避免每小时对历史资产重复删对象。
			if err := db.MarkMediaGCed(ctx, a.ID); err != nil {
				log.Printf("[MEDIA] 标记 GC 状态失败 media_id=%s err=%v", a.ID, err)
			}
		}
	}
	if removed > 0 {
		log.Printf("[MEDIA] 已清理 %d 个过期媒体对象", removed)
	}
}
