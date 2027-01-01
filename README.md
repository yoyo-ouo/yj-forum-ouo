<p align="center">
  <a href="https://www.yjlt.top"><img src="docs/assets/logo.png" width="120" alt="妖精论坛 Logo"></a>
</p>

<h1 align="center">妖精论坛 · Fairy Forum</h1>

<p align="center">《罗小黑战记》同人社区论坛：Next.js 16 + Go 全栈，包含会馆、文章、世界频道与消息中心。</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-CC%20BY--NC%204.0-6A8C89?style=flat&labelColor=444444" alt="License: CC BY-NC 4.0"></a>
  <a href="https://github.com/yoyo-ouo/yj-forum-ouo/issues"><img src="https://img.shields.io/github/issues/yoyo-ouo/yj-forum-ouo?style=flat&label=Issues&labelColor=444444&color=1F883D" alt="Issues"></a>
  <a href="https://github.com/yoyo-ouo/yj-forum-ouo/stargazers"><img src="https://img.shields.io/github/stars/yoyo-ouo/yj-forum-ouo?style=flat&label=Stars&labelColor=444444&color=eac54f" alt="Stars"></a>
  <a href="https://www.xiaohongshu.com/user/profile/682d321b000000000a03c93b"><img src="https://img.shields.io/badge/动态-小红书-E4405F?style=flat&logo=xiaohongshu&labelColor=444444&logoColor=white" alt="小红书"></a>
  <a href="https://www.crazying-dev.top/MyWrite"><img src="https://img.shields.io/badge/-创作支持-946ce6?style=flat&logo=wechat&labelColor=444444" alt="创作支持"></a>
</p>

<p align="center">
  <a href="https://www.yjlt.top">线上站点</a> ·
  <a href="https://github.com/yoyo-ouo/yj-forum-ouo">GitHub</a> ·
  <a href="https://github.com/yoyo-ouo/yj-forum-ouo/issues">问题反馈</a>
</p>

<p align="center">
  <a href="docs/screenshots/ov2-home-2027-01.png"><img src="docs/screenshots/ov2-home-2027-01.png" width="49%" alt="首页：左侧榜单（帖子热榜 / 会馆榜 / 期刊榜）与帖子信息流"></a>
  <a href="docs/screenshots/ov2-forum-2027-01.png"><img src="docs/screenshots/ov2-forum-2027-01.png" width="49%" alt="论坛：空间筛选（全部 / 公共空间 / 会馆）与会馆帖子列表"></a>
</p>
<p align="center">
  <a href="docs/screenshots/ov2-post-2027-01.png"><img src="docs/screenshots/ov2-post-2027-01.png" width="49%" alt="帖子详情：作者会馆、正文与评论区"></a>
  <a href="docs/screenshots/ov2-guild-2027-01.png"><img src="docs/screenshots/ov2-guild-2027-01.png" width="49%" alt="会馆页：主题色头图、馆长、公告与帖子列表"></a>
</p>

<p align="center"><sub>本地开发环境实拍（2027-01）：首页 / 论坛 / 帖子详情 / 会馆</sub></p>

> [!IMPORTANT]
> 本项目是《罗小黑战记》的**非官方同人创作**，与寒木春华动画工作室无任何关联，未获官方授权；仅供学习、交流与非商业用途。完整声明见[文末](#非官方声明与许可)。

## 目录

- [项目介绍](#项目介绍)
- [功能特性](#功能特性)
- [技术栈](#技术栈)
- [快速开始](#快速开始)
- [生产部署](#生产部署)
- [项目结构](#项目结构)
- [相关仓库](#相关仓库)
- [文档](#文档)
- [贡献与反馈](#贡献与反馈)
- [非官方声明与许可](#非官方声明与许可)

## 项目介绍

妖精论坛是《罗小黑战记》同人社区，尝试还原动画中妖精与人类共存的网络社区：公共空间、会馆、论坛报、角色设定、世界频道与消息中心。

**ov2** 已上线：「Next.js 渲染层 + Go 服务层」架构，PostgreSQL 持久化，图片走 S3 兼容媒体服务（可回退本地目录）。

| 入口 | 地址 |
|---|---|
| 线上站点 | <https://www.yjlt.top>（注册后即可体验） |

## 功能特性

| 模块 | 能力 |
|---|---|
| 内容 | 帖子发布 / 分类 / 标签 / 随机推荐 / 点赞 / 收藏 / 举报 / 软删除；富文本编辑（兼容历史 Markdown）；帖子、用户、文章引用卡片；图片上传与 S3 媒体存储 |
| 评论 | 富文本评论、回复（一级归并展示）、评论点赞、评论图片与引用、引用已有标签、删除 |
| 会馆 | 会馆广场 / 详情 / 公告 / 成员名单 / 馆长介绍 / 会馆介绍页；帖子 + 文章混排信息流；入馆申请、申请进度、审批通知与退馆 |
| 论坛报 | 期刊列表 / 期刊详情（目录跳转）/ 在线投稿 |
| 标签 | 帖子与草稿：独立「标签」输入框 + 富文本内联标签（`#` 触发候选，可新建）；评论与世界频道：仅内联 `#` 引用已有标签；最多 20 个、大小写不敏感 |
| 信息流 | 首页四分区（帖子 / 会馆帖子 / 期刊 / 会馆文章）与榜单侧栏（帖子热榜 / 会馆榜 / 期刊榜，可开关）；论坛页「全部 / 公共空间 / 会馆」三档筛选与分类过滤、分页加载；全站搜索（帖子 / 用户 / 文章） |
| 社交 | 关注 / 粉丝 / 互关、共同关注、用户主页、「谁赞了我」 |
| 设定 | 角色设定卡：一人多角色、草稿自动保存（3 秒）、完成并公开 / 发布新版本、六系能力、头像与最多三图、会馆绑定（以「OC 角色」身份进入成员名单与人数）、语录彩蛋、点赞与站内通知、可被富文本引用 |
| 消息 | 消息中心：全部（聚合）/ 赞 / 评论 / 提及 / 管理团队 / 系统消息，SSE 实时未读，分类已读 |
| 世界频道 | 公开实时聊天：SSE 推送 / 轮询降级、桌面浮窗 / 移动端弹层、富文本 + 最多 9 张图（可纯图片）、单条 2000 字、引用已有标签 |
| 账号与安全 | 邮箱验证码注册 / 找回密码、邮箱换绑、账号注销、第三方 OAuth、ALTCHA 人机验证、限流 / CSRF / SafeHTML、14 天会话 |
| 站点体验 | 亮 / 暗主题（时段自动切换）、论坛指南、反馈中心、更新日志、每日一言、彩蛋、无限年换算、服务条款与隐私政策；功能可用性提示（维护中 / 暂不可用） |

## 技术栈

| 层 | 技术 |
|---|---|
| 前端 | Next.js 16（App Router）、React 19、TypeScript、Tailwind CSS 4、Tiptap 3 |
| 后端 | Go 1.26、Gin、pgx、golang-migrate、bcrypt |
| 数据 | PostgreSQL 18（开发 Docker / 生产外部实例）、SeaweedFS（S3 兼容媒体存储） |
| 实时与安全 | SSE、HttpOnly Session、CSRF、限流、SafeHTML、ALTCHA |
| 部署 | 自建服务器裸机、systemd、Nginx 反代、Next.js standalone |

## 快速开始

### 环境要求

- Go ≥ 1.26
- Node.js ≥ 20.9、pnpm 11
- Docker（`make dev` / `make db-up` 自动起开发数据库；Docker Desktop 或原生 Docker Engine 均可），也可自备 PostgreSQL 18
- 可选：SeaweedFS 或 S3 兼容存储（未配置时使用本地 `MEDIA_DIR`）

### 启动

```bash
git clone https://github.com/yoyo-ouo/yj-forum-ouo.git
cd yj-forum-ouo

make setup              # 生成 server/.env（首次运行）
pnpm -C web install     # 安装前端依赖
make dev                # Docker PGSQL + Go :8090 + Next.js :3200
```

> 使用自备 PostgreSQL 时跳过 `make dev`：先改好 `server/.env` 的 `DATABASE_URL`，再分别运行 `make server` 与 `make web-dev`。

启动后：

| 服务 | 地址 |
|---|---|
| 前端 | <http://localhost:3200> |
| API（唯一前缀） | <http://localhost:8090/ov2/api> |
| 开发数据库 | `postgres://postgres:localdev123@localhost:5432/yj_forum` |

`make dev` 会在 Docker 未运行时自动尝试启动（Docker Desktop / 原生 docker 服务），并幂等创建 `ouo-postgres` 容器；后端启动时自动执行嵌入二进制的 SQL 迁移。

> [!NOTE]
> **本地注册需要邮箱验证码，请先配好 SMTP**：`make setup` 生成的 `server/.env` 中 `SMTP_USER` 与占位密码不可用——此时发码接口仍返回成功，但邮件不会发出；请在 `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASSWORD` / `SMTP_FROM_NAME` 填入可用邮箱后重启后端。暂时没有 SMTP 时，可直接从开发库读取验证码：`docker exec ouo-postgres psql -U postgres -d yj_forum -c "select email, code, purpose, used, expires_at from verify_codes order by id desc limit 5"`。
>
> `.env.example` 默认把 `MEDIA_DIR` / `AVATAR_DIR` / `DATA_DIR` 指向 `/var/yj-forum/*`，普通用户通常无写权限；请改到仓库内可写目录（如 `server/data/media`、`server/data/avatar`、`server/data`）或先创建目录并授权，否则首次上传图片会失败。

### 常用命令

| 命令 | 说明 |
|---|---|
| `make setup` | 生成 `server/.env` |
| `make dev` | 一键启动数据库 + 后端 + 前端 |
| `make docker-up` | 确保本机 Docker 可用（未运行时自动启动 Docker Desktop / 原生 docker 服务） |
| `make db-up` / `make db-down` / `make db-logs` | 管理本机 PGSQL 容器（ouo-postgres :5432） |
| `make s3-up` / `make s3-down` / `make s3-logs` / `make s3-status` | 可选的开发 SeaweedFS（S3 兼容媒体存储，127.0.0.1:8333） |
| `make server` / `make server-run` / `make server-build` | 后端：`go run` / 编译并运行 / 仅编译 |
| `make web-dev` / `make web-build` / `make web-start` | 前端：dev / 生产构建 / 生产运行（:3200） |
| `make bench-setup` / `make bench-seed` / `make bench-run` / `make bench-report` / `make bench-down` | 基准跑分：初始化 → 造数据 → 一键跑分 → 报告 → 收尾（见 [bench/README.md](bench/README.md)） |
| `make vet` | `go vet` + `gofmt` 检查 |
| `make clean` | 清理编译产物 |

## 生产部署

详见 [deploy/README.md](deploy/README.md)。要点：

1. **数据库**：外部 PostgreSQL 18，连接串写入 `server/.env` 的 `DATABASE_URL`；
2. **后端**：`make server-build` 编译二进制，交给 `deploy/yj-forum.service`（systemd）；
3. **前端**：`pnpm build` 产出 `.next/standalone`，由 `deploy/yj-web.service` 运行；
4. **媒体**：SeaweedFS（S3 兼容）或本地目录，上传经 `/ov2/api/media/*` 代理；
5. **Nginx**：`/ov2/api/*`、`/avatar/*` 反代 Go；其余反代 Next.js（会馆/指南图片统一走 `/ov2/api/media/<id>` 媒体直出）。

## 项目结构

```
.
├── server/                # Go 服务层
│   ├── cmd/yj-forum/      # 入口（迁移 SQL 嵌入二进制）
│   └── internal/          # auth / handler / middleware / database / cache / email / media / altcha / world / sse
├── web/                   # Next.js 渲染层
│   ├── app/               # App Router 页面（首页 / 论坛 / 帖子 / 会馆 / 论坛报 / 消息 / 指南 / 反馈…）
│   ├── components/        # Header / Card / 编辑器 / 世界频道 / 引用卡片
│   ├── lib/               # API 客户端、store、SEO、Sanitize
│   └── public/assets/     # 本地化图片 / 图标字体 / CSS / JS
├── bench/                 # 基准跑分（k6 场景、三档数据集、指标与报告）
├── deploy/                # dev.sh / systemd / Nginx / SeaweedFS
├── scripts/               # 种子内容 / 数据迁移 / 升级 SQL
└── docs/                  # 架构 / API / 截图
```

## 相关仓库

| 仓库 | 说明 |
|---|---|
| [yj-forum-ouo](https://github.com/yoyo-ouo/yj-forum-ouo) | 论坛本体：Next.js Web + Go API（当前仓库） |

## 文档

| 文档 | 内容 |
|---|---|
| [技术架构](docs/architecture.md) | 渲染层 / 服务层职责、数据流、安全设计 |
| [API 文档](docs/api/README.md) | canonical `/ov2/api`、端点索引、SSE 与媒体 |
| [基准跑分](bench/README.md) | k6 场景、三档数据集、评分口径与基线 |
| [部署指南](deploy/README.md) | Nginx + systemd + 数据库 + 媒体 |

## 贡献与反馈

欢迎提交 issue 与 PR。开始前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)，并遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。安全漏洞请按 [SECURITY.md](SECURITY.md) 私密上报，不要开公开 issue。

| 角色 | 联系方式 |
|---|---|
| 当前重构者 / 维护者 | [yoyo-ouo](https://github.com/yoyo-ouo)（幽悠ouo_）· QQ 339202808 · 339202808@qq.com |
| 原作者 | [leaf-CatLin](https://github.com/leaf-CatLin)（原 crazying-dev）· QQ 3890320020 · 3890320020@qq.com · [联系](https://www.crazying-dev.top/CommentMe) |

## 非官方声明与许可

1. 本项目为《罗小黑战记》（The Legend of Luo Xiaohei）的粉丝**非官方同人创作**（Non-official Fan-made Project）；
2. 「妖精论坛」相关 IP 归属**寒木春华动画工作室（Hanmu Chunhua Animation Studio）**所有，本项目未获得官方任何授权；
3. 本项目仅用于学习、交流和非商业用途（Non-commercial use only），严禁用于商业盈利、冒充官方或误导用户；
4. 项目代码版权归 [leaf-CatLin](https://github.com/leaf-CatLin)（原 crazying-dev）所有，基于 [CC BY-NC 4.0](LICENSE) 许可证发布。

本项目无任何商业性质，「创作支持 / 打赏」仅为自愿的创作鼓励，不与项目使用挂钩，且所有收入仅用于项目相关的资源开销，不涉及《罗小黑战记》IP 的商业利用。

[![创作支持](https://img.shields.io/badge/-创作支持-946ce6?style=flat&logo=wechat&labelColor=444444)](https://www.crazying-dev.top/MyWrite)

> 开发者的话
>
> 动漫中出现的次数并不多，所以会出现一部分的不对应，希望大家可以理解一下。
>
> 算了，你们肯定不会理解我的，所以我给你们准备了惊喜。
