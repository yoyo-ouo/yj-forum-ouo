# 功能可用性（Feature Availability，2026-12-20）

管理端超管可在「系统设置 → 功能可用性」按 API 端点（整组或单端点）切换状态：正常 / 维护中 / 不可用。

## 配置存储

论坛 PG `site_configs` 中 `key = 'feature_availability'`，`value` 为 JSON：

```json
{
  "version": 1,
  "updated_at": "2026-12-20T02:00:00Z",
  "statuses": {
    "GET /ov2/api/search": "maintenance",
    "POST /ov2/api/posts/:id": "disabled",
    "GET /ov2/api/tags": "normal"
  }
}
```

- 键为 `METHOD + " " + Gin FullPath`（带 `:id` 等占位符的路由用占位符形式，如 `GET /ov2/api/posts/:id`；HEAD 与 GET 独立匹配）；
- 状态值：`normal`（等价未配置）、`maintenance`、`disabled`；未知值按 normal 处理并记一次日志。

## 运行时行为（`internal/middleware/feature.go`）

- 所有 `/ov2/api` 路由统一挂载 `FeatureAvailability(db)` 中间件；
- `maintenance` → HTTP `503`，`Cache-Control: no-store`，JSON：
  `{ "success": false, "code": 50301, "message": "该功能正在维护中，请稍后再试" }`；
- `disabled` → HTTP `503`，`Cache-Control: no-store`，JSON：
  `{ "success": false, "code": 50302, "message": "该功能暂不可用" }`；
- `code` 必须为**数字**（前端按 `typeof payload.code === 'number'` 识别，区别于旧的字符串错误码）；
- 生效方式：管理端保存后执行 `SELECT pg_notify('feature_availability_changed', '')`，论坛进程通过 `LISTEN feature_availability_changed` 立即清空进程内缓存（同时写入 `cache_invalidations(scope=site_config,key=feature_availability)` 供 1s 队列消费兜底）；缓存 TTL 保留 5 秒作为最终兜底；过期瞬间串行刷新避免击穿 DB；
- 前端不可用文案：按响应体数字 `code` 区分，`50301` → 「该功能正在维护中，请稍后再试」；`50302` → 「该功能暂不可用」；
- 配置缺失（`pgx.ErrNoRows`）、DB 异常、JSON 非法、`db == nil` 时一律 fail-open（全部放行，不阻断业务）；
- 加载失败不永久缓存，TTL 到期后重试。

## 管理端接口（仅 superadmin）

- `GET /api/feature-availability`：读取配置与端点目录（按组）；
- `PUT /api/feature-availability`：保存状态表（写审计日志 `feature_availability.update`）；
- 端点目录由 `yj-forum-ouo/scripts/gen-feature-catalog.mjs` 从路由清单生成到 `yj-forum-admin/server/featurecatalog/catalog.json`（含分组与全部 `/ov2/api` 端点）。

## 前端展示

- `web/lib/api.ts`：`ApiException.featureCode` 识别数字 50301/50302，`featureErrorMessage` 映射存量文案；
- 页面在请求位置就地展示 `components/ui/FeatureUnavailable.tsx`（维护/不可用提示 + 重试），不使用全局顶部浮层 toast；
- 管理端 `FeatureAvailabilityPage` 按分组折叠展示，非 normal 项自动展开。
