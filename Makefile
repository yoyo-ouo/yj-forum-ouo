# ============================================================
# 妖精论坛 ov2 — 统一构建/开发入口
# 用法：make help 查看全部命令；make dev 一键起开发环境
# ============================================================

SHELL := /bin/bash
ROOT  := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))
SERVER := server
WEB    := web
BIN    := $(SERVER)/bin/yj-forum

S3_DIR       := $(ROOT)/deploy/seaweedfs
S3_COMPOSE   := $(S3_DIR)/docker-compose.dev.yml
S3_CONTAINER := ouo-seaweedfs
S3_PORT      := 8333

.DEFAULT_GOAL := help

.PHONY: help dev setup docker-up db-up db-down db-logs s3-up s3-down s3-logs s3-status server server-run server-build web web-dev web-build web-start vet clean bench-setup bench-db bench-seed bench-server bench-run bench-report bench-down

help: ## 显示本帮助
	@echo "妖精论坛 ov2 开发命令："
	@grep -E '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

# ---- 一键 ----------------

dev: ## 一键起开发环境（Docker PGSQL + Go 后端 :8090 + Next.js 前端 :3200）
	@bash $(ROOT)/deploy/dev.sh

setup: ## 初始化配置（生成 server/.env）
	@test -f $(SERVER)/.env || cp $(SERVER)/.env.example $(SERVER)/.env
	@echo "已生成 $(SERVER)/.env，请按需修改 SECRET_KEY / SMTP / 存储路径等"

# ---- Docker / 数据库 ----------------

docker-up: ## 确保本机 Docker 可用（未运行时自动启动 Docker Desktop / 原生 docker 服务）
	@bash $(ROOT)/deploy/docker-ensure.sh

db-up: ## 启动本机开发数据库容器（ouo-postgres :5432，自动拉起本机 Docker）
	@bash $(ROOT)/deploy/db-up.sh

db-down: ## 停止开发数据库容器
	@if docker stop ouo-postgres >/dev/null 2>&1; then \
		echo "ouo-postgres 已停止"; \
	elif ! docker info >/dev/null 2>&1; then \
		echo "Docker 未运行，ouo-postgres 已随之停止"; \
	else \
		echo "ouo-postgres 未运行"; \
	fi

db-logs: ## 查看数据库容器日志（需 Docker 在运行）
	@if ! docker info >/dev/null 2>&1; then \
		echo "[!] Docker 未运行，请先执行: make docker-up"; exit 1; \
	fi
	@docker logs -f ouo-postgres

# ---- SeaweedFS（新媒体，仅开发 Docker） ----

s3-up: ## 启动开发 SeaweedFS Docker（127.0.0.1:8333，bucket yj-forum）
	@bash -c 'set -uo pipefail; mkdir -p "$(S3_DIR)/data"; if [ ! -f "$(S3_DIR)/s3.json" ]; then cp "$(S3_DIR)/s3.json.example" "$(S3_DIR)/s3.json"; echo "[warn] 已生成 s3.json（开发默认 key），生产请改强随机值"; fi; if ! docker info >/dev/null 2>&1; then echo "[warn] Docker 不可用，跳过 SeaweedFS（生产环境用 deploy/native/，不依赖 Docker）"; exit 0; fi; if docker ps -a --format "{{.Names}}" | grep -qx "$(S3_CONTAINER)"; then proj=$$(docker inspect -f "{{index .Config.Labels \"com.docker.compose.project\"}}" "$(S3_CONTAINER)" 2>/dev/null || true); if [ "$$proj" != "ouo-seaweedfs-dev" ]; then echo "[info] 移除旧版 docker run 创建的 $(S3_CONTAINER)（数据目录不受影响）"; docker rm -f "$(S3_CONTAINER)" >/dev/null 2>&1 || true; fi; fi; if ! docker compose -f "$(S3_COMPOSE)" up -d --remove-orphans; then echo "[warn] SeaweedFS 启动失败（查看：make s3-logs）"; exit 0; fi; for i in $$(seq 1 30); do code=$$(curl -s -o /dev/null -w "%{http_code}" --max-time 1 http://127.0.0.1:$(S3_PORT)/ || true); [ "$$code" = "403" ] || [ "$$code" = "200" ] && break; sleep 0.5; done; ok=0; for i in $$(seq 1 20); do out=$$(printf "s3.bucket.create -name yj-forum\ns3.bucket.list\n" | docker compose -f "$(S3_COMPOSE)" exec -T seaweedfs weed shell 2>/dev/null || true); if printf "%s" "$$out" | grep -q "yj-forum"; then ok=1; break; fi; sleep 1; done; if [ "$$ok" = "1" ]; then echo "[OK] bucket yj-forum 就绪"; else echo "[warn] bucket yj-forum 创建未确认，请执行 make s3-logs 检查"; fi; echo "[OK] SeaweedFS（开发 Docker）已启动：127.0.0.1:$(S3_PORT)"'

s3-down: ## 停止并移除开发 SeaweedFS 容器（数据目录保留）
	@docker compose -f $(S3_COMPOSE) down --remove-orphans >/dev/null 2>&1 || true; docker rm -f $(S3_CONTAINER) >/dev/null 2>&1 || true; echo "已停止 SeaweedFS（数据目录 $(S3_DIR)/data 保留）"

s3-logs: ## 查看开发 SeaweedFS 容器日志
	@docker compose -f $(S3_COMPOSE) logs -f --tail=200

s3-status: ## 查看开发 SeaweedFS 容器、健康检查与 S3 端口状态
	@docker compose -f $(S3_COMPOSE) ps 2>/dev/null || true; docker inspect --format 'health: {{if .State.Health}}{{.State.Health.Status}}{{else}}n/a{{end}}' $(S3_CONTAINER) 2>/dev/null || true; curl -s -o /dev/null -w 'S3 HTTP %{http_code}\n' --max-time 3 http://127.0.0.1:$(S3_PORT)/ || true

# ---- 后端 ----------------

server: ## 仅启动 Go 后端（go run，任意目录下执行均可，迁移自动执行）
	@cd $(ROOT)/$(SERVER) && go run ./cmd/yj-forum

server-run: ## 一键编译并运行后端二进制（build + 启动）
	@cd $(ROOT)/$(SERVER) && go build -o bin/yj-forum ./cmd/yj-forum && exec ./bin/yj-forum

server-build: ## 仅编译后端二进制到 $(BIN)
	@cd $(ROOT)/$(SERVER) && go build -o bin/yj-forum ./cmd/yj-forum && echo "已生成 $(BIN)"

# ---- 前端 ----------------

web-dev: ## 启动 Next.js 开发服务器（:3200）
	@cd $(ROOT)/$(WEB) && pnpm dev -p 3200

web-build: ## 构建 Next.js 生产产物（.next）
	@cd $(ROOT)/$(WEB) && pnpm build

web-start: ## 运行 Next.js 生产服务器（:3200，需先执行 web-build）
	@cd $(ROOT)/$(WEB) && pnpm start -p 3200

web: web-dev ## 别名：同 web-dev

# ---- 质量 / 清理 ----------------

vet: ## go vet + 格式检查
	@cd $(ROOT)/$(SERVER) && go vet ./... && (gofmt -l . | grep -v '^$$' || true)

clean: ## 清理编译产物
	@rm -f $(ROOT)/$(BIN) && echo "已清理 $(BIN)"

# ---- 基准跑分（bench/）----

bench-setup: ## 基准环境初始化（安装 k6 + 构建工具 + 建库）
	@bash $(ROOT)/bench/scripts/setup.sh

bench-db: ## 启动基准数据库容器 ouo-postgres-bench :5433
	@bash $(ROOT)/bench/scripts/db-bench.sh

bench-seed: ## 生成基准数据集（SCALE=small|medium|large）
	@bash $(ROOT)/bench/scripts/seed.sh $(or $(SCALE),small)

bench-server: ## 启动基准服务端 :8091（BENCH_DEBUG 生效）
	@bash $(ROOT)/bench/scripts/server.sh start

bench-run: ## 一键跑分（SCALE/ PROFILE=full|fast|capacity / PHASES / RATE / DURATION 可覆盖）
	@SCALE=$(or $(SCALE),small) PROFILE=$(or $(PROFILE),fast) PHASES=$(or $(PHASES),cold,warm) \
		bash $(ROOT)/bench/scripts/run.sh

bench-report: ## 重新生成最近一次跑分报告
	@bash $(ROOT)/bench/scripts/report.sh

bench-down: ## 停止基准服务端与数据库容器
	@bash $(ROOT)/bench/scripts/server.sh stop || true
	@docker stop ouo-postgres-bench >/dev/null 2>&1 && echo "已停止 ouo-postgres-bench" || true
