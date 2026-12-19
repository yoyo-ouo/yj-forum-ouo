#!/usr/bin/env node
// 生成「功能可用性」端点目录（供 yj-forum-admin 管理页与本体中间件使用）。
// 用法：node scripts/gen-feature-catalog.mjs [--out <path>]
// 默认输出：../../yj-forum-admin/server/featurecatalog/catalog.json
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const handlerDir = path.resolve(__dirname, "../server/internal/handler");
const outArgIdx = process.argv.indexOf("--out");
const outPath = outArgIdx > 0
  ? path.resolve(process.argv[outArgIdx + 1])
  : path.resolve(__dirname, "../../yj-forum-admin/server/featurecatalog/catalog.json");

const apiPrefix = "/ov2/api";
const sources = ["router.go", "captcha.go", "site_features.go", "world.go", "messages.go"];

function read(file) {
  return fs.readFileSync(path.join(handlerDir, file), "utf8");
}

function scan(file) {
  const src = read(file);
  const found = [];
  const reApi = /\bapi\.(GET|POST|PUT|PATCH|DELETE|HEAD)\("([^"]+)"/g;
  let m;
  while ((m = reApi.exec(src))) found.push({ method: m[1], path: apiPrefix + m[2] });
  // messages.go 使用 api.Group("/messages") 的 g.METHOD(...)
  if (file === "messages.go") {
    const reGroup = /\bg\.(GET|POST|PUT|PATCH|DELETE|HEAD)\("([^"]+)"/g;
    while ((m = reGroup.exec(src))) found.push({ method: m[1], path: apiPrefix + "/messages" + m[2] });
  }
  return found;
}

const raw = [];
for (const file of sources) raw.push(...scan(file));

// 去重（方法 + 路径），忽略健康检查（不允许也不应该被关闭）。
const seen = new Set();
const routes = [];
for (const r of raw) {
  if (r.path === "/ov2/api/healthz") continue;
  const key = `${r.method} ${r.path}`;
  if (seen.has(key)) continue;
  seen.add(key);
  routes.push(r);
}

const GROUP_LABELS = {
  home: "首页榜单",
  auth: "认证与账号",
  users: "用户",
  posts: "帖子与草稿",
  comments: "评论",
  guilds: "会馆与文章",
  search: "搜索服务",
  newspaper: "论坛报",
  guides: "论坛指南",
  characters: "OC 信息",
  embeds_media: "引用与媒体",
  misc: "投票、举报与彩蛋",
  captcha: "人机验证",
  site_features: "更新日志与下载",
  site: "站点配置",
  world: "世界频道",
  messages: "消息中心",
  tags: "标签",
};

const GROUP_ORDER = Object.keys(GROUP_LABELS);

function groupOf(p) {
  if (p === "/ov2/api/rankings") return "home";
  if (p === "/ov2/api/tags") return "tags";
  if (p.startsWith("/ov2/api/auth/")) return "auth";
  if (p.startsWith("/ov2/api/users/me") || p.startsWith("/ov2/api/users/:id") || p.startsWith("/ov2/api/avatar/")) return "users";
  if (p === "/ov2/api/posts/:id/comments" || p.startsWith("/ov2/api/comments/")) return "comments";
  if (p.startsWith("/ov2/api/posts")) return "posts";
  if (p === "/ov2/api/join-request" || p.startsWith("/ov2/api/guilds") || p.startsWith("/ov2/api/feed") || p.startsWith("/ov2/api/articles")) return "guilds";
  if (p.startsWith("/ov2/api/search")) return "search";
  if (p.startsWith("/ov2/api/newspaper")) return "newspaper";
  if (p.startsWith("/ov2/api/guides")) return "guides";
  if (p.startsWith("/ov2/api/character-sheets")) return "characters";
  if (p === "/ov2/api/embeds" || p.startsWith("/ov2/api/media/")) return "embeds_media";
  if (p.startsWith("/ov2/api/votes") || p.startsWith("/ov2/api/reports/bug") || p === "/ov2/api/easter-egg") return "misc";
  if (p.startsWith("/ov2/api/captcha")) return "captcha";
  if (p.startsWith("/ov2/api/changelogs") || p.startsWith("/ov2/api/downloads") || p === "/ov2/api/site/daily-quote") return "site_features";
  if (p === "/ov2/api/site/config") return "site";
  if (p.startsWith("/ov2/api/world")) return "world";
  if (p.startsWith("/ov2/api/messages")) return "messages";
  return "misc";
}

const LABELS = {
  "GET /ov2/api/rankings": "首页榜单",
  "GET /ov2/api/tags": "标签搜索",
  "POST /ov2/api/auth/register": "注册",
  "POST /ov2/api/auth/login": "登录",
  "POST /ov2/api/auth/logout": "退出登录",
  "GET /ov2/api/auth/oauth/callback": "第三方登录回调",
  "POST /ov2/api/auth/register/code": "发送注册验证码",
  "POST /ov2/api/auth/password/reset/link": "发送重置密码链接",
  "GET /ov2/api/auth/password/reset/validate": "校验重置链接",
  "POST /ov2/api/auth/password/reset/confirm": "重置密码",
  "GET /ov2/api/auth/verify-token": "校验验证令牌",
  "GET /ov2/api/users/me": "当前用户信息",
  "PATCH /ov2/api/users/me": "更新个人资料",
  "POST /ov2/api/users/me/sign-in": "每日签到",
  "GET /ov2/api/users/me/replies": "我收到的回复",
  "GET /ov2/api/users/me/likes": "我收到的赞",
  "POST /ov2/api/users/me/verify-email": "发送邮箱验证码",
  "POST /ov2/api/users/me/verify-email/confirm": "确认邮箱验证",
  "POST /ov2/api/users/me/delete": "注销账号",
  "POST /ov2/api/users/me/email-change/code": "换绑邮箱-旧邮箱验证",
  "POST /ov2/api/users/me/email-change/verify-old": "换绑邮箱-校验旧邮箱",
  "POST /ov2/api/users/me/email-change/new-code": "换绑邮箱-新邮箱验证",
  "POST /ov2/api/users/me/email-change/confirm": "换绑邮箱-确认",
  "GET /ov2/api/users/:id": "用户主页信息",
  "GET /ov2/api/users/:id/posts": "用户的帖子",
  "GET /ov2/api/users/:id/comments": "用户的评论",
  "GET /ov2/api/users/:id/favorites": "用户的收藏",
  "POST /ov2/api/users/:id/follow": "关注/取关用户",
  "GET /ov2/api/users/:id/following": "关注列表",
  "GET /ov2/api/users/:id/followers": "粉丝列表",
  "GET /ov2/api/users/:id/mutual": "共同关注",
  "POST /ov2/api/users/me/avatar": "上传头像",
  "GET /ov2/api/avatar/:filename": "读取旧头像",
  "GET /ov2/api/posts": "帖子列表",
  "GET /ov2/api/posts/random": "随机帖子",
  "POST /ov2/api/posts": "发布帖子",
  "GET /ov2/api/posts/picker-defaults": "引用选择器默认项",
  "GET /ov2/api/posts/drafts": "草稿列表",
  "POST /ov2/api/posts/drafts": "创建草稿",
  "GET /ov2/api/posts/drafts/:id": "草稿详情",
  "PUT /ov2/api/posts/drafts/:id": "保存草稿",
  "POST /ov2/api/posts/drafts/:id/publish": "发布草稿",
  "DELETE /ov2/api/posts/drafts/:id": "删除草稿",
  "GET /ov2/api/posts/:id": "帖子详情",
  "POST /ov2/api/posts/:id/like": "帖子点赞",
  "POST /ov2/api/posts/:id/favorite": "帖子收藏",
  "POST /ov2/api/posts/:id/delete": "删除帖子",
  "POST /ov2/api/posts/:id/report": "举报帖子",
  "GET /ov2/api/posts/:id/comments": "评论列表",
  "POST /ov2/api/posts/:id/comments": "发表评论",
  "DELETE /ov2/api/comments/:id": "删除评论",
  "POST /ov2/api/comments/:id/like": "评论点赞",
  "GET /ov2/api/join-request": "我的入馆申请",
  "GET /ov2/api/guilds": "会馆列表",
  "GET /ov2/api/guilds/posts": "会馆帖子汇总",
  "GET /ov2/api/guilds/:slug": "会馆详情",
  "GET /ov2/api/guilds/:slug/feed": "会馆信息流",
  "GET /ov2/api/guilds/:slug/posts": "会馆帖子列表",
  "GET /ov2/api/guilds/:slug/posts/random": "会馆随机帖子",
  "GET /ov2/api/guilds/:slug/members": "会馆成员名单",
  "GET /ov2/api/guilds/:slug/leader": "馆长介绍页",
  "GET /ov2/api/guilds/:slug/intro": "会馆介绍页",
  "POST /ov2/api/guilds/:slug/join": "申请入馆",
  "POST /ov2/api/guilds/:slug/join/cancel": "撤回入馆申请",
  "POST /ov2/api/guilds/:slug/leave": "退出会馆",
  "GET /ov2/api/feed": "全站信息流",
  "GET /ov2/api/articles": "会馆文章列表",
  "GET /ov2/api/articles/random": "随机会馆文章",
  "GET /ov2/api/articles/search": "文章搜索",
  "GET /ov2/api/articles/:id": "会馆文章详情",
  "GET /ov2/api/search": "站内搜索",
  "GET /ov2/api/search/hot": "热搜 / 随机热搜",
  "GET /ov2/api/search/suggest": "搜索输入联想",
  "GET /ov2/api/newspaper/issues": "论坛报期刊列表",
  "GET /ov2/api/newspaper/issues/:id": "期刊详情",
  "POST /ov2/api/newspaper/submissions": "投稿",
  "GET /ov2/api/newspaper/submissions/mine": "我的投稿",
  "GET /ov2/api/newspaper/submissions/:id": "投稿详情",
  "PUT /ov2/api/newspaper/submissions/:id": "编辑投稿",
  "POST /ov2/api/newspaper/submissions/:id/withdraw": "撤回投稿",
  "GET /ov2/api/guides": "指南目录树",
  "GET /ov2/api/guides/:id": "指南文档",
  "GET /ov2/api/site/config": "站点配置",
  "GET /ov2/api/site/daily-quote": "每日一言",
  "GET /ov2/api/character-sheets/mine": "我的 OC 列表",
  "GET /ov2/api/character-sheets/search": "搜索 OC",
  "POST /ov2/api/character-sheets": "创建 OC",
  "GET /ov2/api/character-sheets/quota": "OC 配额",
  "POST /ov2/api/character-sheets/batch/preview": "批量添加 OC 预览",
  "POST /ov2/api/character-sheets/batch": "批量添加 OC",
  "POST /ov2/api/character-sheets/prompt-seen": "标记 OC 引导已读",
  "GET /ov2/api/character-sheets/user/:userId": "用户的 OC 列表",
  "GET /ov2/api/character-sheets/:id": "OC 详情",
  "PUT /ov2/api/character-sheets/:id/draft": "保存 OC 草稿",
  "DELETE /ov2/api/character-sheets/:id/draft": "丢弃 OC 草稿",
  "POST /ov2/api/character-sheets/:id/publish": "发布 OC",
  "POST /ov2/api/character-sheets/:id/like": "OC 点赞",
  "DELETE /ov2/api/character-sheets/:id": "删除 OC",
  "GET /ov2/api/embeds": "批量解析引用卡片",
  "POST /ov2/api/media/images": "上传图片",
  "GET /ov2/api/media/:id": "读取图片",
  "HEAD /ov2/api/media/:id": "读取图片元信息",
  "POST /ov2/api/votes/version": "版本投票",
  "GET /ov2/api/votes/version/stats": "版本投票统计",
  "POST /ov2/api/reports/bug": "提交问题反馈",
  "GET /ov2/api/reports/bug": "反馈列表",
  "GET /ov2/api/reports/bug/stats": "反馈统计",
  "GET /ov2/api/reports/bug/:id": "反馈详情",
  "GET /ov2/api/easter-egg": "彩蛋",
  "GET /ov2/api/captcha/config": "人机验证配置",
  "GET /ov2/api/captcha/challenge": "人机验证挑战",
  "POST /ov2/api/captcha/verify": "人机验证校验",
  "GET /ov2/api/captcha/app/challenge": "APP 专用验证挑战",
  "POST /ov2/api/captcha/app/verify": "APP 专用验证校验",
  "GET /ov2/api/changelogs": "更新日志列表",
  "GET /ov2/api/changelogs/:id": "更新日志详情",
  "GET /ov2/api/downloads/releases": "客户端版本列表",
  "GET /ov2/api/downloads/latest": "最新客户端版本",
  "GET /ov2/api/downloads/check": "客户端更新检查",
  "GET /ov2/api/downloads/mirror/:platform/:filename": "客户端镜像下载",
  "GET /ov2/api/downloads/mirrors": "客户端下载镜像列表",
  "GET /ov2/api/world/messages": "世界频道消息列表",
  "POST /ov2/api/world/messages": "发送世界频道消息",
  "GET /ov2/api/world/stream": "世界频道实时流",
  "GET /ov2/api/messages/summary": "消息中心摘要",
  "GET /ov2/api/messages/all": "全部消息",
  "GET /ov2/api/messages/likes": "赞消息",
  "GET /ov2/api/messages/comments": "评论消息",
  "GET /ov2/api/messages/mentions": "提及消息",
  "GET /ov2/api/messages/system": "系统消息",
  "GET /ov2/api/messages/chat": "管理团队私信列表",
  "POST /ov2/api/messages/chat": "发送管理团队私信",
  "POST /ov2/api/messages/chat/read": "私信已读",
  "POST /ov2/api/messages/read": "消息已读",
  "GET /ov2/api/messages/stream": "消息中心实时流",
};

const grouped = new Map(GROUP_ORDER.map((k) => [k, { key: k, label: GROUP_LABELS[k], endpoints: [] }]));
const unmapped = [];
for (const r of routes) {
  const g = groupOf(r.path);
  const label = LABELS[`${r.method} ${r.path}`];
  if (!label) unmapped.push(`${r.method} ${r.path}`);
  grouped.get(g).endpoints.push({ method: r.method, path: r.path, label: label || r.path });
}

const catalog = {
  version: 1,
  generated_at: new Date().toISOString(),
  source: "yj-forum-ouo/server/internal/handler",
  groups: GROUP_ORDER.map((k) => grouped.get(k)).filter((g) => g.endpoints.length > 0),
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(catalog, null, 2) + "\n");

console.log(`[catalog] ${routes.length} endpoints / ${catalog.groups.length} groups -> ${outPath}`);
if (unmapped.length) {
  console.warn(`[catalog] ${unmapped.length} endpoints fallback to path label:`);
  for (const u of unmapped) console.warn(`  - ${u}`);
}
