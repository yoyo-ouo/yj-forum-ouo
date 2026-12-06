#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""妖精论坛开发库「高质量真实内容」种子脚本（可重复执行）。

用法（在任意目录执行均可，脚本自己定位资源）：

    python3 scripts/seed_high_quality_content.py                 # 生成图片 + 写库 + 校验（含 HTTP）
    python3 scripts/seed_high_quality_content.py --skip-render   # 图片已存在时不重新渲染
    python3 scripts/seed_high_quality_content.py --refresh       # 把改过的文案同步到已写入的种子行

做三件事：

1. 用 Pillow 生成真实图片（会馆徽记 / 头像 / 封面 / 配图 / 设定图），写入
   ``server/data/media/`` 并同步登记 ``media_assets``（local + is_legacy，避开 GC）；
2. 按外键顺序幂等写入：users → guilds/分类/公告/成员 → posts → comments →
   会馆文章 → 角色卡（含子表）→ 论坛报（投稿/期刊/快照）→ 世界频道；
3. 为主账号（users.name='Yoyo'）制造真实的评论/点赞/提及通知，并更新站点配置与指南。

所有种子行使用固定 ID：字符串表用 SEEDU/SEEDPS/SEEDCM/SEEDAR/SEEDCS 前缀，
论坛报用固定整型 id（投稿 8001-8022、期刊 9002-9004、条目 910001+），
统一 ``ON CONFLICT DO NOTHING``，重复执行不会重复插入。不碰 migrations，不改业务代码。

主账号通知的制造方式（假定 users.name='Yoyo'）：新增 2 篇主账号署名的帖子 + 1 张主账号
角色卡，种子用户在下面评论/点赞；另在别人的帖子与世界频道里 @Yoyo（共 9 条 mention 通知）。
仅追加种子关系行；例外：会把 dev 库遗留的测试创刊号（issue_no=1 标题为 111）升级为
「灯下初见」，并会同步种子行自己的 likes/like_count 冗余计数。

安全阀：世界频道 id 1001-1140 若已存在非 SEEDU 发送者的真实消息，脚本会直接中止，
避免覆盖真实内容；其余阶段均按固定 ID 幂等写入，可重复执行。
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import os
import random
import secrets
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(SCRIPT_DIR)


def _read_server_env(key: str) -> str:
    path = os.path.join(REPO_ROOT, "server", ".env")
    try:
        with open(path, "r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if line.startswith(key + "="):
                    return line.split("=", 1)[1].strip()
    except OSError:
        pass
    return ""


MEDIA_DIR = os.environ.get("MEDIA_DIR") or _read_server_env("MEDIA_DIR") or os.path.join(
    REPO_ROOT, "server", "data", "media"
)
SEED_PASSWORD = os.environ.get("SEED_PASSWORD") or secrets.token_urlsafe(18)

sys.path.insert(0, SCRIPT_DIR)

from seed_content import dbio, imaging  # noqa: E402
from seed_content.data_users_guilds import GUILDS, SEED_USERS, EXISTING_USERS  # noqa: E402
from seed_content.data_posts import POSTS  # noqa: E402
from seed_content.data_comments import COMMENTS  # noqa: E402
from seed_content.data_articles import ARTICLES  # noqa: E402
from seed_content.data_newspaper import ISSUES  # noqa: E402
from seed_content.data_characters import SHEETS  # noqa: E402
from seed_content.data_world import WORLD  # noqa: E402
from seed_content.dbio import jsonb, lit, psql_checked  # noqa: E402

NOW = dt.datetime.now(dt.timezone.utc)


def ts_naive(days_ago: float) -> str:
    """UTC 时间字符串（用于 timestamp without time zone 列）。"""
    return (NOW - dt.timedelta(days=days_ago)).strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]


def ts_tz(days_ago: float) -> str:
    """UTC 时间字符串（用于 timestamptz 列，显式带 +00）。"""
    return (NOW - dt.timedelta(days=days_ago)).strftime("%Y-%m-%d %H:%M:%S+00")


def date_utc(days_ago: float) -> str:
    return (NOW - dt.timedelta(days=days_ago)).strftime("%Y-%m-%d")


def q_ts_naive(days_ago: float) -> str:
    """直接产出 SQL 字符串字面量（timestamp without time zone）。"""
    return lit(ts_naive(days_ago))


def q_ts_tz(days_ago: float) -> str:
    """直接产出 SQL 字符串字面量（timestamptz）。"""
    return lit(ts_tz(days_ago))


# ============================================================================
# 一、媒体规划与渲染
# ============================================================================

class MediaRegistry:
    """收集全站需要生成的图片，按 key 去重；记录了媒体 ID 与 URL。"""

    def __init__(self) -> None:
        self.specs: dict[str, dict] = {}

    def add(self, key: str, kind: str, params: dict, scene: str,
            owner_type: str = "", owner_id: str = "", uploader: str = "") -> None:
        if key in self.specs:
            return
        self.specs[key] = {"key": key, "kind": kind, "params": params, "scene": scene,
                           "owner_type": owner_type, "owner_id": owner_id, "uploader": uploader}

    def url(self, key: str) -> str:
        if key not in self.specs:
            raise KeyError(f"未规划的图片 key：{key}")
        return "/ov2/api/media/" + imaging.media_id_for(key)

    def resolve(self, text: str) -> str:
        """把 ``{{IMG:key}}`` 替换成真实媒体地址。"""
        out = text
        start = 0
        while True:
            i = out.find("{{IMG:", start)
            if i < 0:
                break
            j = out.find("}}", i)
            if j < 0:
                raise ValueError("未闭合的图片占位符")
            key = out[i + 6:j]
            out = out[:i] + self.url(key) + out[j + 2:]
            start = i + 1
        return out


def plan_media() -> MediaRegistry:
    reg = MediaRegistry()
    for u in SEED_USERS:
        reg.add(u["avatar_key"], "avatar", {"name": u["name"]}, "character_avatar",
                owner_type="user", owner_id=u["id"], uploader=u["id"])
    for g in GUILDS:
        reg.add("guild:" + g["slug"], "guild_logo",
                {"glyph": g["glyph"], "palette": g["logo_palette"]}, "post_image",
                owner_type="guild", owner_id=str(g["id"]))
    for post in POSTS:
        for spec in post.get("images", []):
            reg.add(spec["key"], "post_image",
                    {"title": spec["title"], "motif": spec["motif"], "palette": spec["palette"]},
                    "post_image", owner_type="post", owner_id=post["id"])
    for a in ARTICLES:
        key, title, alt, palette = a["cover"]
        reg.add(key, "cover", {"title": a["title"], "subtitle": a["summary"], "palette": palette,
                              "badge": "妖精论坛 · 会馆文章", "footer": ""}, "post_image",
                owner_type="article", owner_id=a["id"])
    for issue in ISSUES:
        key, label, alt, palette = issue["cover"]
        reg.add(key, "newspaper_cover",
                {"title": issue["title"], "issue_label": label, "subtitle": issue["summary"],
                 "editor": "主编：" + issue["editor"], "palette": palette}, "newspaper_image",
                owner_type="newspaper", owner_id=str(issue["id"]))
    for s in SHEETS:
        reg.add("char:" + s["id"], "character_avatar", {"name": s["name"]}, "character_avatar",
                owner_type="character", owner_id=s["id"], uploader=EXISTING_USERS.get(s["user"], s["user"]))
        for key, name, alt, palette in s["images"]:
            reg.add(key, "character_art", {"name": s["name"], "title": s["title"], "palette": palette},
                    "character_image", owner_type="character", owner_id=s["id"])
    for m in WORLD:
        if m.get("image"):
            key, title, alt, palette = m["image"]
            reg.add(key, "post_image", {"title": title, "motif": "lantern" if m["id"] % 3 else "stars",
                                       "palette": palette}, "world_message")
    return reg


def render_media(reg: MediaRegistry, skip_render: bool) -> dict[str, imaging.MediaImage]:
    print(f"[媒体] 共需 {len(reg.specs)} 张图，输出目录：{MEDIA_DIR}")
    out: dict[str, imaging.MediaImage] = {}
    os.makedirs(MEDIA_DIR, exist_ok=True)
    for i, (key, spec) in enumerate(sorted(reg.specs.items()), 1):
        mid = imaging.media_id_for(key)
        path = os.path.join(MEDIA_DIR, mid + ".png")
        if skip_render and os.path.exists(path):
            from PIL import Image
            with open(path, "rb") as fh:
                data = fh.read()
            with Image.open(path) as im:
                w, h = im.size
            out[key] = imaging.MediaImage(id=mid, key=key, filename=mid + ".png", path=path,
                                          data=data, sha256=hashlib.sha256(data).hexdigest(),
                                          width=w, height=h)
            continue
        kind = spec["kind"]
        p = spec["params"]
        if kind == "avatar":
            img = imaging.user_avatar(p["name"], key)
        elif kind == "guild_logo":
            img = imaging.guild_logo(p["glyph"], key, p["palette"])
        elif kind == "cover":
            img = imaging.cover(p["title"], p["subtitle"], key, badge=p.get("badge", "妖精论坛"),
                                footer=p.get("footer", ""), palette_index=p.get("palette"))
        elif kind == "newspaper_cover":
            img = imaging.newspaper_cover(p["title"], p["issue_label"], key,
                                          subtitle=p.get("subtitle", ""), editor=p.get("editor", ""))
        elif kind == "post_image":
            img = imaging.post_image(p["title"], p["motif"], key, palette_index=p.get("palette"))
        elif kind == "character_avatar":
            img = imaging.character_avatar(p["name"], key)
        elif kind == "character_art":
            img = imaging.character_art(p["name"], p.get("title", ""), key, palette_index=p.get("palette"))
        else:
            raise ValueError(f"未知图片类型 {kind}")
        out[key] = imaging.save_media(img, key, MEDIA_DIR)
        if i % 20 == 0:
            print(f"  已渲染 {i}/{len(reg.specs)}")
    print(f"  完成：{len(out)} 张，合计 {sum(len(m.data) for m in out.values()) / 1024 / 1024:.1f} MB")
    return out


def sql_media(reg: MediaRegistry, images: dict[str, imaging.MediaImage]) -> tuple[str, int]:
    rows = []
    for key, spec in reg.specs.items():
        m = images[key]
        rows.append("(" + ", ".join([
            lit(m.id), lit(m.filename), lit(key + ".png"), lit("image/png"), str(len(m.data)),
            lit(spec["uploader"] or None), lit(spec["scene"]), "1", q_ts_tz(0),
            lit("local"), lit(""), lit(m.filename), lit("/ov2/api/media/" + m.id),
            lit(spec["owner_type"]), lit(spec["owner_id"]), lit(""),
            str(m.width), str(m.height), lit(m.sha256), lit("public"), "TRUE", "0", lit(""),
        ]) + ")")
    sql = (
        "INSERT INTO media_assets (id, file_name, original_name, mime, size, uploader_user_id, "
        "scene, status, created_at, storage_provider, bucket, object_key, public_url, owner_type, "
        "owner_id, guild_uuid, width, height, sha256, visibility, is_legacy, gc_state, uploader_admin_id)\nVALUES\n"
        + ",\n".join(rows)
        + "\nON CONFLICT (id) DO NOTHING"
    )
    # 重跑时文件内容可能因 Pillow 版本微变：校正自己的种子媒体行（只改 sha/size/尺寸）
    fixes = ",\n".join(
        "(" + ", ".join([lit(m.id), str(len(m.data)), lit(m.sha256), str(m.width), str(m.height)]) + ")"
        for m in images.values()
    )
    fix_sql = (
        "UPDATE media_assets AS a SET size = v.size, sha256 = v.sha, width = v.w, height = v.h "
        "FROM (VALUES\n" + fixes + "\n) AS v(id, size, sha, w, h) "
        "WHERE a.id = v.id AND (a.size <> v.size OR a.sha256 <> v.sha OR a.width <> v.w OR a.height <> v.h)"
    )
    return "BEGIN;\n" + sql + ";\n" + fix_sql + ";\nCOMMIT;\n", len(rows)


# ============================================================================
# 二、主体数据写入
# ============================================================================

PASSWORD_HASH_CACHE: list[str] = []


def password_hash() -> str:
    if not PASSWORD_HASH_CACHE:
        import bcrypt
        PASSWORD_HASH_CACHE.append(bcrypt.hashpw(SEED_PASSWORD.encode(), bcrypt.gensalt(rounds=10)).decode())
    return PASSWORD_HASH_CACHE[0]


def resolve_uid(key: str) -> str:
    """种子数据里用 YOYO/XIAOHEI 等别名指代现有用户，写库前统一换成真实 ID。"""
    return EXISTING_USERS.get(key, key)


def hehai_guild_id() -> str:
    """河海会馆的 id（本机 dev 库是 1，换库可能不同）；不存在时返回空串。"""
    return psql_checked(
        "SELECT id::text FROM guilds WHERE slug = 'hehai' ORDER BY id LIMIT 1;",
        "hehai-guild",
    ).strip()


def insert_and_count(label: str, insert_sql: str, conflict: str = "DO NOTHING") -> int:
    sql = ("BEGIN;\n"
           "WITH ins AS (\n" + insert_sql + "\nON CONFLICT " + conflict + " RETURNING 1\n)\n"
           "SELECT 'INS|' || count(*) FROM ins;\n"
           "COMMIT;\n")
    out = psql_checked(sql, label)
    for line in out.splitlines():
        line = line.strip()
        if line.startswith("INS|"):
            return int(line.split("|", 1)[1])
    return 0


def stage_users(images: dict[str, imaging.MediaImage]) -> None:
    rows = []
    for u in SEED_USERS:
        rows.append("(" + ", ".join([
            lit(u["id"]), lit(u["name"]), lit("/ov2/api/media/" + images[u["avatar_key"]].id),
            lit(u["email"]), lit(password_hash()), str(u["gender"]), lit(u["age"]), lit(u["intro"]),
            lit(u["prefix"]), "0", "1", q_ts_naive(u["created_days_ago"]),
            q_ts_naive(u["last_sign_in_days_ago"]), str(u["spirit"]),
            lit(date_utc(u["last_sign_in_days_ago"])), lit(u["region"]),
        ]) + ")")
    n = insert_and_count(
        "users",
        "INSERT INTO users (id, name, avatar, email, password, gender, age, intro, prefix, is_banned, "
        "email_verified, created_at, last_login, spirit, last_sign_in, region)\nVALUES\n" + ",\n".join(rows),
    )
    # 已存在的种子账号也同步成本次随机密码（脚本启动时会打印），避免固定弱密码长期留存。
    psql_checked(
        "UPDATE users SET password = " + lit(password_hash()) + " WHERE id LIKE 'SEEDU%';",
        "seed-passwords",
    )
    print(f"[用户] 新增 {n} / {len(rows)}")


def stage_guilds(images: dict[str, imaging.MediaImage]) -> None:
    existing = psql_checked("SELECT id FROM users;", "check-users")
    existing_ids = {ln.strip() for ln in existing.splitlines() if ln.strip()}

    rows = []
    for g in GUILDS:
        rows.append("(" + ", ".join([
            str(g["id"]), lit(g["slug"]), lit(g["name"]), lit(g["intro"]),
            lit(images["guild:" + g["slug"]].id), "1", lit(g["theme_color"]),
            lit(g["leader"]), lit(g["leader_bio"]), q_ts_naive(g["created_days_ago"]),
            q_ts_naive(0.1), lit(g["uuid"]), lit(g["leader_title"]),
            lit(g["leader_page_content"]), lit(g["intro_page_content"]), lit(""),
        ]) + ")")
    n = insert_and_count(
        "guilds",
        "INSERT INTO guilds (id, slug, name, intro, logo_file_id, logo_version, theme_color, "
        "leader_user_id, leader_bio, created_at, updated_at, uuid, leader_title, leader_page_content, "
        "intro_page_content, intro_cover_file_id)\nVALUES\n" + ",\n".join(rows),
    )
    print(f"[会馆] 新增 {n} / {len(rows)}")
    # logo_file_id 必须是媒体 ID（前端 mediaUrl 只认 MD...）；修正历史上误写成 URL 的种子行
    fix = ",\n".join("(" + ", ".join([str(g["id"]), lit(g["slug"]), lit(images["guild:" + g["slug"]].id)]) + ")"
                     for g in GUILDS)
    psql_checked(
        "UPDATE guilds g SET logo_file_id = v.logo FROM (VALUES\n" + fix +
        "\n) AS v(id, slug, logo) WHERE g.id = v.id AND g.slug = v.slug "
        "AND g.logo_file_id <> v.logo;",
        "guild-logo-fix",
    )

    cat_rows, ann_rows, mem_rows = [], [], []
    ann_id = 7001
    for g in GUILDS:
        for name, sort in g["categories"]:
            cat_rows.append("(" + ", ".join([str(g["id"]), lit(name), str(sort)]) + ")")
        for text, days in g["announcements"]:
            ann_rows.append("(" + ", ".join([str(ann_id), str(g["id"]), lit(text),
                                              q_ts_naive(days), q_ts_naive(days)]) + ")")
            ann_id += 1
        for uid in g["members"]:
            if uid not in existing_ids:
                print(f"  ⚠ 跳过不存在的成员 {uid}（会馆 {g['name']}）")
                continue
            mem_rows.append("(" + ", ".join([lit(uid), str(g["id"]), q_ts_naive(g["created_days_ago"] - 1)]) + ")")

    n1 = insert_and_count("guild_categories",
                          "INSERT INTO guild_categories (guild_id, name, sort)\nVALUES\n" + ",\n".join(cat_rows),
                          "(guild_id, name) DO NOTHING")
    n2 = insert_and_count("guild_announcements",
                          "INSERT INTO guild_announcements (id, guild_id, content, created_at, updated_at)\nVALUES\n" + ",\n".join(ann_rows))
    n3 = insert_and_count("guild_members",
                          "INSERT INTO guild_members (user_id, guild_id, joined_at)\nVALUES\n" + ",\n".join(mem_rows),
                          "(user_id) DO NOTHING")
    print(f"[会馆子表] 分类 +{n1}/{len(cat_rows)}，公告 +{n2}/{len(ann_rows)}，成员 +{n3}/{len(mem_rows)}")


def stage_posts(reg: MediaRegistry) -> dict[str, dict]:
    rows = []
    meta: dict[str, dict] = {}
    for post in POSTS:
        body = reg.resolve(post["body"])
        created = ts_naive(post["days_ago"])
        rows.append("(" + ", ".join([
            lit(post["id"]), lit(resolve_uid(post["author"])), lit(post["title"]), lit(body),
            lit(post["category"]), str(post["likes"]), str(post["views"]), "1",
            lit(created), lit(created), lit(post["guild"]) if post["guild"] else "NULL",
            lit("html"), lit(created), "TRUE",
        ]) + ")")
        meta[post["id"]] = {"created": created, "author": resolve_uid(post["author"]),
                            "title": post["title"], "guild": post["guild"]}
    n = insert_and_count(
        "posts",
        "INSERT INTO posts (id, user_id, title, content, category, likes, views, status, created_at, "
        "updated_at, guild_id, content_format, published_at, publish_notified)\nVALUES\n" + ",\n".join(rows),
    )
    print(f"[帖子] 新增 {n} / {len(rows)}")
    return meta


def stage_comments(post_meta: dict[str, dict]) -> list[dict]:
    rows = []
    created_list = []
    for c in COMMENTS:
        post = post_meta[c["post"]]
        base = dt.datetime.strptime(post["created"], "%Y-%m-%d %H:%M:%S.%f")
        created = (base + dt.timedelta(hours=c["hours_after"])).strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]
        content = c["content"]
        if not content.lstrip().startswith("<"):
            content = "<p>" + content + "</p>"
        rows.append("(" + ", ".join([
            lit(c["id"]), lit(c["post"]), lit(resolve_uid(c["author"])), lit(content),
            lit(c["reply_to"]) if c["reply_to"] else "NULL", str(c["likes"]), "1",
            lit(created), lit("html"),
        ]) + ")")
        created_list.append({"id": c["id"], "post": c["post"], "author": resolve_uid(c["author"]),
                             "created": created, "content": content, "parent": c["reply_to"]})
    n = insert_and_count(
        "comments",
        "INSERT INTO comments (id, post_id, user_id, content, parent_id, likes, status, created_at, "
        "content_format)\nVALUES\n" + ",\n".join(rows),
    )
    print(f"[评论] 新增 {n} / {len(rows)}")
    return created_list


def stage_articles(reg: MediaRegistry) -> None:
    rows, part_rows = [], []
    hehai = hehai_guild_id()
    for a in ARTICLES:
        guild_id = a["guild"]
        if guild_id == 1:
            if not hehai:
                print(f"  ⚠ 跳过 {a['id']}：库中没有 slug=hehai 的会馆")
                continue
            guild_id = hehai
        body = reg.resolve(a["body"])
        created = ts_naive(a["days_ago"])
        rows.append("(" + ", ".join([
            lit(a["id"]), str(guild_id), lit(a["title"]), lit(a["summary"]), lit(body),
            lit(resolve_uid(a["author"])), str(a["views"]), lit(created), lit(created), lit("html"), lit(created),
        ]) + ")")
        for uid in a["participants"]:
            part_rows.append("(" + ", ".join([lit(a["id"]), lit(resolve_uid(uid)), lit("")]) + ")")
    n = insert_and_count(
        "guild_articles",
        "INSERT INTO guild_articles (id, guild_id, title, summary, content, author_user_id, views, "
        "created_at, updated_at, content_format, published_at)\nVALUES\n" + ",\n".join(rows),
    )
    n2 = insert_and_count(
        "guild_article_participants",
        "INSERT INTO guild_article_participants (article_id, user_id, user_name)\nVALUES\n" + ",\n".join(part_rows),
        "(article_id, user_id) DO NOTHING",
    )
    print(f"[会馆文章] 新增 {n} / {len(rows)}，参与人 +{n2}/{len(part_rows)}")


def stage_sheets(reg: MediaRegistry, images: dict[str, imaging.MediaImage]) -> None:
    rows, ab_rows, img_rows, q_rows = [], [], [], []
    ab_id, q_id = 810001, 820001
    hehai = hehai_guild_id()
    for s in SHEETS:
        created = ts_tz(s["days_ago"])
        avatar = images["char:" + s["id"]].id
        guild_ref = s["guild"]
        if guild_ref == 1:
            guild_ref = hehai or None
        rows.append("(" + ", ".join([
            lit(s["id"]), lit(resolve_uid(s["user"])), "1", "1", lit(s["name"]), lit(s["alias"]),
            lit(s["title"]), str(s["gender"]), lit(s["age"]), lit(s["build"]),
            lit(s["species"]), lit(s["identity"]), lit(s["desc"]), lit(avatar),
            str(guild_ref) if guild_ref else "NULL", lit(s["guild_custom"]), "TRUE",
            str(s["likes_seed"]), lit(created), lit(created), lit(created),
        ]) + ")")
        for i, (cat, detail) in enumerate(s["abilities"]):
            ab_rows.append("(" + ", ".join([str(ab_id), lit(s["id"]), str(i), lit(cat), lit(detail)]) + ")")
            ab_id += 1
        for i, (key, name, alt, palette) in enumerate(s["images"]):
            img_rows.append("(" + ", ".join([lit(s["id"]), lit(images[key].id), str(i)]) + ")")
        for i, q in enumerate(s["quotes"]):
            q_rows.append("(" + ", ".join([str(q_id), lit(s["id"]), lit(q), str(i), "TRUE", lit(created)]) + ")")
            q_id += 1
    n = insert_and_count(
        "character_sheets",
        "INSERT INTO character_sheets (id, user_id, status, version, name, alias, title, gender, age, "
        "build, species, identity, description_html, avatar_media_id, guild_id, guild_custom_name, "
        "quotes_visible, like_count, published_at, created_at, updated_at)\nVALUES\n" + ",\n".join(rows),
    )
    n2 = insert_and_count(
        "character_sheet_abilities",
        "INSERT INTO character_sheet_abilities (id, sheet_id, sort_order, category, detail)\nVALUES\n" + ",\n".join(ab_rows),
    )
    n3 = insert_and_count(
        "character_sheet_images",
        "INSERT INTO character_sheet_images (sheet_id, media_id, sort_order)\nVALUES\n" + ",\n".join(img_rows),
        "(sheet_id, media_id) DO NOTHING",
    )
    n4 = insert_and_count(
        "character_sheet_quotes",
        "INSERT INTO character_sheet_quotes (id, sheet_id, content, sort_order, is_active, created_at)\nVALUES\n" + ",\n".join(q_rows),
    )
    print(f"[角色卡] 新增 {n}/{len(rows)}，能力 +{n2}，设定图 +{n3}，语录 +{n4}")


def stage_newspaper(reg: MediaRegistry, images: dict[str, imaging.MediaImage]) -> None:
    sub_rows, item_rows, issue_rows = [], [], []
    item_id = 910001
    for issue in ISSUES:
        key, label, alt, palette = issue["cover"]
        created = ts_tz(issue["published_days_ago"])
        issue_rows.append("(" + ", ".join([
            str(issue["id"]), str(issue["issue_no"]), lit(issue["title"]), lit(issue["summary"]),
            lit(images[key].id), lit(issue["editor"]), "1", lit(created), lit(created), lit(created),
        ]) + ")")
        for sub in issue["submissions"]:
            body = reg.resolve(sub["body"])
            created_sub = ts_tz(sub["days_ago"])
            content_hash = hashlib.sha256(sub["title"].encode() + body.encode()).hexdigest()
            sub_rows.append("(" + ", ".join([
                str(sub["id"]), lit(resolve_uid(sub["author"])), lit(sub["title"]), lit(sub["category"]),
                lit(body), lit(content_hash), lit(""), "1", lit("审核通过，已编入 " + label),
                lit(EXISTING_USERS["YOYO"]), lit(created_sub), lit(created_sub), lit(created_sub),
            ]) + ")")
            item_rows.append("(" + ", ".join([
                str(item_id), str(issue["id"]), str(sub["id"]), lit(resolve_uid(sub["author"])), lit("__NAME__"),
                lit("__AVATAR__"), lit(sub["title"]), lit(sub["category"]), lit(body),
                str(sub["sort"]), lit(created_sub), lit(created_sub),
            ]) + ")")
            item_id += 1
    n_sub = insert_and_count(
        "newspaper_submissions",
        "INSERT INTO newspaper_submissions (id, user_id, title, category, content_html, content_hash, "
        "client_token, status, review_note, reviewed_by, reviewed_at, created_at, updated_at)\nVALUES\n"
        + ",\n".join(sub_rows),
    )
    n_issue = insert_and_count(
        "newspaper_issues",
        "INSERT INTO newspaper_issues (id, issue_no, title, summary, cover_media_id, editor_name, "
        "status, published_at, created_at, updated_at)\nVALUES\n" + ",\n".join(issue_rows),
    )
    # 快照里的作者名/头像从用户表现取，保证与实时用户一致
    item_sql = (
        "INSERT INTO newspaper_issue_items (id, issue_id, submission_id, author_id, author_name, "
        "author_avatar, title, category, content_html, sort_order, created_at, updated_at)\n"
        "SELECT v.id, v.issue_id, v.submission_id, v.author_id, COALESCE(u.name, ''), COALESCE(u.avatar, ''), "
        "v.title, v.category, v.content_html, v.sort_order, v.created_at::timestamptz, v.updated_at::timestamptz "
        "FROM (VALUES\n" + ",\n".join(item_rows) + "\n) AS v(id, issue_id, submission_id, author_id, "
        "author_name, author_avatar, title, category, content_html, sort_order, created_at, updated_at) "
        "LEFT JOIN users u ON u.id = v.author_id"
    )
    n_item = insert_and_count("newspaper_issue_items", item_sql)
    print(f"[论坛报] 期 +{n_issue}/{len(issue_rows)}，投稿 +{n_sub}/{len(sub_rows)}，条目 +{n_item}/{len(item_rows)}")


def normalize_legacy_newspaper(images: dict[str, imaging.MediaImage]) -> None:
    """把 dev 库里遗留的测试创刊号（111 / 测试投稿）升级成正式创刊号。

    只在标题仍是测试文案时更新，重复执行无副作用。封面留空，由前端渲染「第 001 期」
    真兜底，避免复用到印着第 002 期标题的封面图。
    """
    cover = "''"
    body = (
        "<p>论坛里每天都有很多话。有的说完就沉下去了，有的会在几天后被人重新翻出来，"
        "像夜里的一盏灯。</p>"
        "<p>我们办这份报，就是想把那些值得留下来的东西收在一起：一段考据、一次会馆活动、"
        "一个角色的设定，或者只是某天晚上大家聊到很晚的一段话。</p>"
        "<p>第一期的稿子不多，但都是认真写的。愿你在灯下翻开它的时候，"
        "能看见写作者当时的那一点心意。</p>"
        "<p>——编辑部</p>"
    )
    psql_checked(
        "UPDATE newspaper_issues SET title='灯下初见', "
        "summary='创刊号。把论坛里值得留下来的句子、考据和故事收在一起，做成一份可以慢慢读的报。', "
        f"cover_media_id={cover}, editor_name='编辑部', "
        f"published_at={lit(ts_tz(50))}, updated_at=NOW() "
        "WHERE issue_no=1 AND title='111';\n"
        "UPDATE newspaper_issue_items SET title='灯下初见：我们为什么办这份报', category='随笔', "
        f"content_html={lit(body)}, updated_at=NOW() "
        "WHERE issue_id=(SELECT id FROM newspaper_issues WHERE issue_no=1) AND title='测试投稿';",
        "normalize-issue-1",
    )


def stage_world() -> tuple[str, int]:
    # 世界频道需要发送人快照：从 users 表读（含昵称/头像/会馆）
    raw = psql_checked(
        "SELECT u.id, u.name, u.avatar, COALESCE(gm.guild_id::text, ''), COALESCE(g.name, ''), "
        "COALESCE(g.leader_user_id = u.id, false) FROM users u "
        "LEFT JOIN guild_members gm ON gm.user_id = u.id LEFT JOIN guilds g ON g.id = gm.guild_id;",
        "world-users",
    )
    users: dict[str, dict] = {}
    for line in raw.splitlines():
        parts = line.split("|")
        if len(parts) < 6:
            continue
        uid, name, avatar, guild_id, guild_name, is_leader = parts[:6]
        users[uid] = {"name": name, "avatar": avatar, "guild_id": guild_id,
                      "guild_name": guild_name, "leader": is_leader in ("t", "true", "1")}
    # 会馆 UUID（世界频道 guild_id 存 uuid 字符串）
    raw = psql_checked("SELECT id::text, uuid::text FROM guilds;", "world-guilds")
    guild_uuid = {}
    for line in raw.splitlines():
        parts = line.split("|", 1)
        if len(parts) == 2:
            guild_uuid[parts[0]] = parts[1]

    def uid_of(key: str) -> str:
        return EXISTING_USERS.get(key, key)

    n_total = len(WORLD)
    step = 6.9 / (n_total - 1)
    rows = []
    contents: list[tuple[int, str]] = []
    for i, m in enumerate(WORLD):
        author = uid_of(m["author"])
        if author not in users:
            raise RuntimeError(f"世界消息 {m['id']} 的发送人不存在：{author}")
        u = users[author]
        text = m["text"].strip()
        parts = []
        if text:
            html = text
            for key in m["mentions"]:
                target = uid_of(key)
                tu = users.get(target)
                if not tu:
                    raise RuntimeError(f"提及目标不存在：{key}")
                anchor = (f'<a href="/users/{target}" data-mention="1">@{tu["name"]}</a>')
                html = html.replace("@" + tu["name"], anchor, 1)
            parts.append("<p>" + html + "</p>")
        if m.get("image"):
            key, title, alt, palette = m["image"]
            parts.append(f'<p><img src="{{{{IMG:{key}}}}}" alt="{alt}"></p>')
        content = "".join(parts) or "<p></p>"
        contents.append((m["id"], content))
        created = ts_tz((n_total - 1 - i) * step)  # id 越小越早，保证「按时间递增」
        gid = guild_uuid.get(u["guild_id"], "")
        rows.append("(" + ", ".join([
            str(m["id"]), lit(author), lit(u["name"]), lit(u["avatar"]), lit(content), lit("html"),
            str(m["parent"]) if m.get("parent") else "NULL", lit(gid), lit(u["guild_name"] if gid else ""),
            "TRUE" if u["leader"] else "FALSE", "FALSE", lit(""), "1", lit(created),
        ]) + ")")
    # 只在库内时序已乱时才校正时间（否则重复执行会因 NOW 变化而反复改动）
    bad_order = psql_checked(
        "SELECT count(*) FROM (SELECT id, created_at, lag(created_at) OVER (ORDER BY id) AS prev "
        "FROM world_messages WHERE id BETWEEN 1001 AND 1140) t "
        "WHERE prev IS NOT NULL AND created_at < prev;",
        "world-order-check",
    ).strip()
    fix_sql = ""
    if bad_order not in ("", "0"):
        expected_sql_for_fix = ",".join(
            "(" + str(m["id"]) + "," + lit(resolve_uid(m["author"])) + ")" for m in WORLD
        )
        fix_sql = (
            "UPDATE world_messages w SET created_at = v.ts::timestamptz FROM (VALUES\n"
            + ",\n".join("(" + ", ".join([str(m["id"]), lit(ts_tz((n_total - 1 - i) * step))]) + ")"
                          for i, m in enumerate(WORLD))
            + "\n) AS v(id, ts) WHERE (w.id, w.sender_id) IN (" + expected_sql_for_fix + ") "
            + "AND w.created_at <> v.ts::timestamptz;\n"
        )
        print(f"[世界频道] 检测到 {bad_order} 处时序倒置，将校正种子行时间")
    expected = [(m["id"], resolve_uid(m["author"])) for m in WORLD]
    expected_sql = ",".join("(" + str(mid) + "," + lit(uid) + ")" for mid, uid in expected)
    conflict = psql_checked(
        "SELECT count(*) FROM world_messages WHERE id BETWEEN 1001 AND 1140 "
        "AND (id, sender_id) NOT IN (" + expected_sql + ");",
        "world-conflict",
    ).strip()
    if conflict not in ("", "0"):
        raise RuntimeError(
            "world_messages 1001-1140 已存在非种子真实消息，为避免覆盖已中止；"
            "请换一个 id 号段或清空 dev 库后重试。"
        )
    sql = (
        "BEGIN;\nINSERT INTO world_messages (id, sender_id, sender_name, sender_avatar, content, "
        "content_format, parent_id, guild_id, guild_name, is_leader, is_admin, admin_id, status, created_at)\n"
        "VALUES\n" + ",\n".join(rows) + "\nON CONFLICT (id) DO NOTHING;\n"
        + "UPDATE world_messages w SET content = v.content FROM (VALUES\n"
        + ",\n".join("(" + ", ".join([str(mid), lit(c)]) + ")" for mid, c in contents)
        + "\n) AS v(id, content) WHERE w.id = v.id AND (w.id, w.sender_id) IN (" + expected_sql + ") "
        + "AND w.content <> v.content;\n"
        + fix_sql +
        "SELECT 'TOTAL|' || count(*) FROM world_messages WHERE id BETWEEN 1001 AND 1140;\n"
        "SELECT setval(pg_get_serial_sequence('world_messages','id'), "
        "GREATEST((SELECT COALESCE(MAX(id), 1) FROM world_messages), 1), true);\nCOMMIT;\n"
    )
    # 用 URL 替换占位符（在 SQL 文本层面，保证与其它阶段同一口径）
    print(f"[世界频道] 准备 {n_total} 条（id 1001-1140，过去 7 天均匀分布）")
    return sql, n_total


# ============================================================================
# 三、主账号通知 / 点赞 / 提及
# ============================================================================

MENTION_COMMENTS = [
    # 在别人的帖子下提及主账号（会生成 comment 类提及通知；作者都不是主账号，符合真实风控口径）
    ("SEEDCM901", "SEEDPS005", "SEEDU08",
     "<p>补一句题外话：这篇发出来之后，<a href=\"/users/__YOYO__\" data-mention=\"1\">@Yoyo</a> "
     "在后台把匿名帖的保护开关又确认了一遍，这点很让人安心。</p>", 18.0),
    ("SEEDCM902", "SEEDPS034", "SEEDU02",
     "<p>修灯那段看得鼻子一酸。<a href=\"/users/__YOYO__\" data-mention=\"1\">@Yoyo</a> "
     "上次说想给旧物开一个专区，我觉得这类故事都可以放进去。</p>", 9.0),
    ("SEEDCM903", "SEEDPS045", "SEEDU15",
     "<p>借阅卡的五条规矩，读了三遍。<a href=\"/users/__YOYO__\" data-mention=\"1\">@Yoyo</a> "
     "要不要把这份规矩也抄一份到站点指南里。</p>", 6.5),
]

# 主账号帖子/角色上的点赞（actor 都是种子用户，保证会出现在消息中心「点赞」里）
LIKE_PLAN = {
    "posts": [
        ("SEEDPS033", ["SEEDU02", "SEEDU06", "SEEDU07", "SEEDU09"]),
        ("SEEDPS043", ["SEEDU08", "SEEDU01", "SEEDU13", "SEEDU17"]),
        ("PS1790882319468059307", ["SEEDU02", "SEEDU05"]),  # 主账号已有帖：重生之我在妖精论坛当管理
        ("PS1790446134603472571", ["SEEDU06"]),             # 主账号已有帖：船新功能测试
    ],
    "comments": [
        ("CM1787950271091408474", ["SEEDU03", "SEEDU12"]),  # 主账号已有评论
        ("SEEDCM157", ["SEEDU01", "SEEDU09"]),               # 主账号在种子帖下的回复
        ("SEEDCM202", ["SEEDU07", "SEEDU15"]),               # 主账号在种子帖下的回复
    ],
    "characters": [
        ("CS1794058553161128577", ["SEEDU05", "SEEDU11", "SEEDU14"]),  # 主账号已有角色
        ("SEEDCS013", ["SEEDU01", "SEEDU04", "SEEDU07", "SEEDU08"]),    # 种子角色（属于主账号）
    ],
}


def _ids_in(table: str, ids: list[str]) -> set[str]:
    """查某张表里真实存在的 id 集合（用于外键防护）。"""
    ids = [i for i in ids if i]
    if not ids:
        return set()
    raw = psql_checked(
        "SELECT id FROM " + table + " WHERE id IN (" + ",".join(lit(i) for i in ids) + ");",
        f"ids-{table}",
    )
    return {ln.strip() for ln in raw.splitlines() if ln.strip()}


def stage_seed_sheet_likes() -> None:
    """给种子角色卡补真实点赞行（让 like_count 与明细一致，而不是凭空写数字）。"""
    likers = [u["id"] for u in SEED_USERS]
    rows = []
    for idx, s in enumerate(SHEETS):
        if s["id"] == "SEEDCS013":  # 主账号的角色由 LIKE_PLAN 统一处理
            continue
        count = min(int(s["likes_seed"]), len(likers))
        for k in range(count):
            actor = likers[(idx * 3 + k) % len(likers)]
            if actor == s["user"]:
                actor = likers[(idx * 3 + k + 1) % len(likers)]
            # 点赞发生在角色发布之后、最近之前，避免全部集中在“1 天前”。
            days = max(0.2, float(s["days_ago"]) - 0.2 - (k % 6) * 0.9)
            rows.append((s["id"], actor, days))
    if not rows:
        return
    vals = ",\n".join(
        "(" + ", ".join([lit(sid), lit(uid), q_ts_tz(days)]) + ")" for sid, uid, days in rows
    )
    n = insert_and_count(
        "character_sheet_likes",
        "INSERT INTO character_sheet_likes (sheet_id, user_id, created_at)\nVALUES\n" + vals,
        "(sheet_id, user_id) DO NOTHING",
    )
    # 把已有种子点赞也分散到角色发布后的小时级时间线，避免全部堆在“1 天前”。
    psql_checked(
        "UPDATE character_sheet_likes l SET created_at = s.published_at + "
        "((l.id % 72) * interval '1 hour') FROM character_sheets s "
        "WHERE l.sheet_id = s.id AND s.id LIKE 'SEEDCS%';",
        "sheet-like-times",
    )
    print(f"[角色卡点赞] 新增 {n}/{len(rows)}")


def pick_main_user() -> dict:
    raw = psql_checked(
        "SELECT id, name FROM users WHERE deleted_at IS NULL AND name = 'Yoyo' LIMIT 1;", "main-user")
    for line in raw.splitlines():
        parts = line.split("|", 1)
        if len(parts) == 2:
            return {"id": parts[0], "name": parts[1]}
    raise RuntimeError("找不到主账号 users.name='Yoyo'；请先在 dev 库注册该账号后再跑种子")


def stage_extra_likes() -> None:
    """为所有种子帖/评论补确定性点赞明细，保证显示数与明细一致（不用假数字）。"""
    post_days = {p["id"]: float(p["days_ago"]) for p in POSTS}
    post_rows: list[tuple[str, str, float]] = []
    comment_rows: list[tuple[str, str, float]] = []
    seed_ids = [u["id"] for u in SEED_USERS]

    for p in POSTS:
        rnd = random.Random("like-post:" + p["id"])
        candidates = [uid for uid in seed_ids if uid != resolve_uid(p["author"])]
        # 20 个种子账号最多 18 个赞；不再写 62 这种没有明细支撑的展示数。
        count = min(int(p.get("likes", 0)), 18, len(candidates))
        if count <= 0:
            continue
        for uid in rnd.sample(candidates, count):
            days = max(0.05, post_days[p["id"]] - rnd.uniform(0.1, min(4.0, post_days[p["id"]] - 0.1)))
            post_rows.append((p["id"], uid, days))

    for c in COMMENTS:
        rnd = random.Random("like-comment:" + c["id"])
        candidates = [uid for uid in seed_ids if uid != resolve_uid(c["author"])]
        count = min(int(c.get("likes", 0)), len(candidates))
        if count <= 0 or c["post"] not in post_days:
            continue
        base_days = post_days[c["post"]] - float(c.get("hours_after", 0)) / 24.0
        for uid in rnd.sample(candidates, count):
            days = max(0.03, base_days - rnd.uniform(0.05, 1.2))
            comment_rows.append((c["id"], uid, days))

    if post_rows:
        vals = ",\n".join(
            "(" + ", ".join([lit(pid), lit(uid), q_ts_naive(days)]) + ")" for pid, uid, days in post_rows
        )
        n = insert_and_count(
            "post_likes",
            "INSERT INTO post_likes (post_id, user_id, created_at)\nVALUES\n" + vals,
            "(post_id, user_id) DO NOTHING",
        )
        print(f"[内容点赞] 帖子赞 +{n}/{len(post_rows)}")
    if comment_rows:
        vals = ",\n".join(
            "(" + ", ".join([lit(cid), lit(uid), q_ts_naive(days)]) + ")" for cid, uid, days in comment_rows
        )
        n = insert_and_count(
            "comment_likes",
            "INSERT INTO comment_likes (comment_id, user_id, created_at)\nVALUES\n" + vals,
            "(comment_id, user_id) DO NOTHING",
        )
        print(f"[内容点赞] 评论赞 +{n}/{len(comment_rows)}")


def sync_sequences() -> None:
    """显式写入了 SERIAL/BIGSERIAL id 的表，把序列推到 MAX(id)+1，避免后续真实写入撞主键。"""
    tables = [
        "guild_announcements",
        "character_sheet_abilities",
        "character_sheet_quotes",
        "newspaper_submissions",
        "newspaper_issues",
        "newspaper_issue_items",
        "world_messages",
    ]
    sql = "".join(
        f"SELECT setval(pg_get_serial_sequence('{table}', 'id'), "
        f"GREATEST((SELECT COALESCE(MAX(id), 1) FROM {table}), 1), true);\n"
        for table in tables
    )
    psql_checked(sql, "sync-sequences")
    print("[序列] 已同步显式 ID 表的自增序列")


def stage_main_notifications(post_meta: dict[str, dict], comments: list[dict], main: dict) -> None:
    yoyo = main["id"]
    post_author = {pid: m["author"] for pid, m in post_meta.items()}

    # 1) 三条带 @Yoyo 的评论（落在别人的帖子下）
    extra_rows = []
    existing_posts = _ids_in("posts", [p for _, p, _, _, _ in MENTION_COMMENTS])
    for cid, post, author, html, hours in MENTION_COMMENTS:
        if post not in existing_posts:
            print(f"  ⚠ 跳过提及评论 {cid}：帖子 {post} 不存在")
            continue
        base = dt.datetime.strptime(post_meta[post]["created"], "%Y-%m-%d %H:%M:%S.%f")
        created = (base + dt.timedelta(hours=hours)).strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]
        content = html.replace("__YOYO__", yoyo)
        extra_rows.append((cid, post, author, content, created))
    if extra_rows:
        sql_rows = []
        for cid, post, author, content, created in extra_rows:
            sql_rows.append("(" + ", ".join([lit(cid), lit(post), lit(author), lit(content), "NULL",
                                               "0", "1", lit(created), lit("html")]) + ")")
        n = insert_and_count(
            "mention_comments",
            "INSERT INTO comments (id, post_id, user_id, content, parent_id, likes, status, created_at, "
            "content_format)\nVALUES\n" + ",\n".join(sql_rows),
        )
        print(f"[提及评论] 新增 {n}/{len(sql_rows)}")
        for cid, post, author, content, created in extra_rows:
            comments.append({"id": cid, "post": post, "author": author, "created": created,
                             "content": content, "parent": None})

    # 2) 帖子评论通知（只针对主账号作为作者的帖子；跳过主账号自己的评论）
    notif_rows = []
    used_dedupe: set[str] = set()
    for c in comments:
        if post_author.get(c["post"]) != yoyo or c["author"] == yoyo:
            continue
        excerpt = _strip(c["content"])[:200]
        payload = {"post_title": post_meta[c["post"]]["title"], "excerpt": excerpt,
                   "actor_name": ACTOR_NAME_MAP.get(c["author"], c["author"]),
                   "parent_id": c["parent"] or ""}
        key = "comment_notify:" + c["id"]
        if key in used_dedupe:
            continue
        used_dedupe.add(key)
        notif_rows.append("(" + ", ".join([
            lit(yoyo), lit("post_comment"), lit(c["author"]), lit("comment"), lit(c["id"]),
            lit(c["post"]), lit(c["id"]), jsonb(payload), lit(key), "FALSE", lit(c["created"]),
        ]) + ")")

    # 3) 点赞：先算真实存在的目标，避免外键报错
    existing_posts = _ids_in("posts", [p for p, _ in LIKE_PLAN["posts"]])
    existing_comments = _ids_in("comments", [c for c, _ in LIKE_PLAN["comments"]])
    existing_sheets = _ids_in("character_sheets", [s for s, _ in LIKE_PLAN["characters"]])

    like_rows = {"posts": [], "comments": [], "characters": []}
    for pid, actors in LIKE_PLAN["posts"]:
        if pid not in existing_posts:
            print(f"  ⚠ 跳过我赞帖子 {pid}：不存在")
            continue
        title = post_meta[pid]["title"] if pid in post_meta else _post_title(pid)
        for a in actors:
            like_rows["posts"].append((pid, a))
            notif_rows.append("(" + ", ".join([
                lit(yoyo), lit("post_like"), lit(a), lit("post"), lit(pid), lit(pid), lit(""),
                jsonb({"post_id": pid, "post_title": title, "actor_name": ACTOR_NAME_MAP.get(a, a)}),
                lit(f"post_like:{pid}:{a}"), "FALSE", q_ts_tz(2.5),
            ]) + ")")
    for cid, actors in LIKE_PLAN["comments"]:
        if cid not in existing_comments:
            print(f"  ⚠ 跳过我赞评论 {cid}：不存在")
            continue
        for a in actors:
            like_rows["comments"].append((cid, a))
            notif_rows.append("(" + ", ".join([
                lit(yoyo), lit("comment_like"), lit(a), lit("comment"), lit(cid), lit(""), lit(cid),
                jsonb({"post_title": "", "excerpt": "", "actor_name": ACTOR_NAME_MAP.get(a, a)}),
                lit(f"comment_like:{cid}:{a}"), "FALSE", q_ts_tz(3.0),
            ]) + ")")
    for sid, actors in LIKE_PLAN["characters"]:
        if sid not in existing_sheets:
            print(f"  ⚠ 跳过我赞角色 {sid}：不存在")
            continue
        for a in actors:
            like_rows["characters"].append((sid, a))
            notif_rows.append("(" + ", ".join([
                lit(yoyo), lit("character_like"), lit(a), lit("character"), lit(sid), lit(""), lit(""),
                jsonb({"character_id": sid, "character_name": _sheet_name(sid), "actor_name": ACTOR_NAME_MAP.get(a, a)}),
                lit(f"character_like:{sid}:{a}"), "FALSE", q_ts_tz(4.0),
            ]) + ")")

    # 4) 提及通知：世界频道 6 条 + 评论 3 条
    mention_world = [(m["id"], m["author"], m["text"]) for m in WORLD
                     if "YOYO" in list(m["mentions"])]
    for mid, author, text in mention_world:
        author_id = EXISTING_USERS.get(author, author)
        notif_rows.append("(" + ", ".join([
            lit(yoyo), lit("mention"), lit(author_id), lit("world"), lit(str(mid)), lit(""), lit(""),
            jsonb({"kind": "world", "actor_name": ACTOR_NAME_MAP.get(author_id, author_id),
                   "excerpt": text[:200], "world_message_id": str(mid)}),
            lit(f"mention_world:{mid}:{yoyo}"), "FALSE", q_ts_tz(1.0),
        ]) + ")")
    for cid, post, author, html, created in extra_rows:
        notif_rows.append("(" + ", ".join([
            lit(yoyo), lit("mention"), lit(author), lit("comment"), lit(cid), lit(post), lit(cid),
            jsonb({"kind": "comment", "actor_name": ACTOR_NAME_MAP.get(author, author),
                   "excerpt": "@" + main["name"], "post_id": post,
                   "post_title": _post_title(post), "comment_id": cid}),
            lit(f"mention:{cid}:{yoyo}"), "FALSE", lit(created),
        ]) + ")")

    # 5) 写入点赞明细
    if like_rows["posts"]:
        vals = ",\n".join("(" + ", ".join([lit(p), lit(a), q_ts_naive(2.5)]) + ")" for p, a in like_rows["posts"])
        n = insert_and_count("post_likes",
                             "INSERT INTO post_likes (post_id, user_id, created_at)\nVALUES\n" + vals,
                             "(post_id, user_id) DO NOTHING")
        print(f"[主账号点赞] 帖子赞 +{n}/{len(like_rows['posts'])}")
    if like_rows["comments"]:
        vals = ",\n".join("(" + ", ".join([lit(c), lit(a), q_ts_naive(3.0)]) + ")" for c, a in like_rows["comments"])
        n = insert_and_count("comment_likes",
                             "INSERT INTO comment_likes (comment_id, user_id, created_at)\nVALUES\n" + vals,
                             "(comment_id, user_id) DO NOTHING")
        print(f"[主账号点赞] 评论赞 +{n}/{len(like_rows['comments'])}")
    if like_rows["characters"]:
        vals = ",\n".join("(" + ", ".join([lit(s), lit(a), q_ts_tz(4.0)]) + ")" for s, a in like_rows["characters"])
        n = insert_and_count("character_sheet_likes",
                             "INSERT INTO character_sheet_likes (sheet_id, user_id, created_at)\nVALUES\n" + vals,
                             "(sheet_id, user_id) DO NOTHING")
        print(f"[主账号点赞] 角色赞 +{n}/{len(like_rows['characters'])}")

    # 6) 同步种子行的冗余计数：严格等于明细条数，避免“列表 62 赞、明细 3 条”的不一致
    psql_checked(
        # 只同步种子行，不动真实用户的历史计数。
        "UPDATE posts p SET likes = (SELECT count(*) FROM post_likes WHERE post_id = p.id) "
        "WHERE p.id LIKE 'SEEDPS%';\n"
        "UPDATE comments c SET likes = (SELECT count(*) FROM comment_likes WHERE comment_id = c.id) "
        "WHERE c.id LIKE 'SEEDCM%';\n"
        "UPDATE character_sheets s SET like_count = "
        "(SELECT count(*) FROM character_sheet_likes WHERE sheet_id = s.id) "
        "WHERE s.id LIKE 'SEEDCS%';",
        "sync-likes",
    )

    # 7) 写入通知
    if notif_rows:
        n = insert_and_count(
            "notifications",
            "INSERT INTO notifications (user_id, type, actor_id, target_type, target_id, context_post_id, "
            "context_comment_id, payload, dedupe_key, is_read, created_at)\nVALUES\n" + ",\n".join(notif_rows),
            "(dedupe_key) WHERE dedupe_key <> '' DO NOTHING",
        )
        print(f"[主账号通知] 新增 {n}/{len(notif_rows)}")


ACTOR_NAME_MAP: dict[str, str] = {}
_POST_TITLE_CACHE: dict[str, str] = {}
_SHEET_NAME_CACHE: dict[str, str] = {}


def _strip(html: str) -> str:
    import re
    return re.sub(r"<[^>]+>", "", html).strip()


def _post_title(pid: str) -> str:
    return _POST_TITLE_CACHE.get(pid, "")


def _sheet_name(sid: str) -> str:
    return _SHEET_NAME_CACHE.get(sid, "")


def refresh_caches() -> None:
    ACTOR_NAME_MAP.clear()
    ACTOR_NAME_MAP.update({u["id"]: u["name"] for u in SEED_USERS})
    raw = psql_checked("SELECT id, name FROM users;", "cache-users")
    for line in raw.splitlines():
        parts = line.split("|", 1)
        if len(parts) == 2:
            ACTOR_NAME_MAP[parts[0]] = parts[1]
    raw = psql_checked("SELECT id, title FROM posts;", "cache-posts")
    _POST_TITLE_CACHE.clear()
    for line in raw.splitlines():
        parts = line.split("|", 1)
        if len(parts) == 2:
            _POST_TITLE_CACHE[parts[0]] = parts[1]
    raw = psql_checked("SELECT id, name FROM character_sheets;", "cache-sheets")
    _SHEET_NAME_CACHE.clear()
    for line in raw.splitlines():
        parts = line.split("|", 1)
        if len(parts) == 2:
            _SHEET_NAME_CACHE[parts[0]] = parts[1]


# ============================================================================
# 四、站点配置与指南
# ============================================================================

GUIDE_NODES = [
    {"id": "GDSEED001", "parent": None, "title": "新手指引", "kind": "folder", "sort": 10, "content": ""},
    {"id": "GDSEED002", "parent": "GDSEED001", "title": "怎么写出第一篇帖子", "kind": "doc", "sort": 1,
     "content": (
         "<h2>先写三句，再展开</h2><p>第一句说你在干什么，第二句说卡在哪里，第三句说你想让人回什么。三句写完，"
         "你会发现剩下的话自己会出来。</p><h3>几个小习惯</h3><ul><li>标题里带上关键信息，不要只写「求助」；</li>"
         "<li>正文里提到别人的设定，带上原帖链接；</li><li>问题解决之后回来补一句结果，这是给后来人的路标。</li></ul>"
         "<p>写坏了也没关系。删帖比删话说得轻。</p>"
     )},
    {"id": "GDSEED003", "parent": "GDSEED001", "title": "会馆的规矩与礼仪", "kind": "doc", "sort": 2,
     "content": (
         "<h2>进门前先看三样东西</h2><ol><li>会馆介绍页：这个会馆在做什么；</li><li>馆长的话：主事人是什么脾气；</li>"
         "<li>分类列表：帖子该放哪里。</li></ol><p>会馆帖只有本馆成员能发，评论不限。想过来说两句，直接评论就好，不用先申请。</p>"
         "<h3>几条通用的礼貌</h3><ul><li>不拿别人的旧事当下酒菜；</li><li>不把会馆当擂台；</li>"
         "<li>走的时候把椅子摆正。</li></ul>"
     )},
    {"id": "GDSEED004", "parent": "GDSEED001", "title": "图片与附件怎么传", "kind": "doc", "sort": 3,
     "content": (
         "<h2>尺寸比体积更重要</h2><p>建议把长边压到 2000 像素以内、质量 80 左右再上传。太大不但慢，在手机上看还会糊。</p>"
         "<h3>常见问题</h3><ul><li>转圈很久然后失败：先换文件名（去掉空格和特殊符号）再试；</li>"
         "<li>颜色变淡：压缩时少做色度抽样，尽量保质量；</li><li>长图被截：切成两张分开传。</li></ul>"
         "<p>传不上来的时候，把「时间 + 页面 + 文件大小」写在反馈里，我们照着日志查。</p>"
     )},
]

DAILY_QUOTE_TEXT = "愿你有一盏灯，不必很亮，刚好照得见回家的路。"
ANNOUNCEMENT_TEXT = (
    "冬至前后论坛会做一次小维护（预计十分钟内）：期间可能短暂无法发帖，已写好的内容会自动保存。"
    "另外，新的会馆「云栖茶会」「星海工房」「雾都档案馆」已经开馆，欢迎去串门。"
)


def stage_site_configs() -> None:
    now_iso = NOW.strftime("%Y-%m-%dT%H:%M:%SZ")
    quote_val = jsonb({"enabled": True, "provider": "dlystc", "text": DAILY_QUOTE_TEXT, "updated_at": now_iso})
    theme_quote = jsonb({"text": DAILY_QUOTE_TEXT, "enabled": True, "updated_at": now_iso})
    ann = jsonb({"text": ANNOUNCEMENT_TEXT, "enabled": True, "version": 4, "updated_at": now_iso})
    psql_checked(
        "BEGIN;\n"
        f"INSERT INTO site_configs (key, value, updated_at) VALUES ('daily_quote', {quote_val}, {q_ts_naive(0)}) "
        "ON CONFLICT (key) DO NOTHING;\n"
        f"INSERT INTO site_configs (key, value, updated_at) VALUES ('theme.daily_quote', {theme_quote}, {q_ts_naive(0)}) "
        "ON CONFLICT (key) DO NOTHING;\n"
        f"INSERT INTO site_configs (key, value, updated_at) VALUES ('announcement', {ann}, {q_ts_naive(0)}) "
        "ON CONFLICT (key) DO NOTHING;\n"
        "COMMIT;\n",
        "site-configs",
    )
    print("[站点配置] daily_quote / theme.daily_quote / announcement 仅在不存在时插入（不覆盖运营值）")

    rows = []
    for g in GUIDE_NODES:
        rows.append("(" + ", ".join([
            lit(g["id"]), lit(g["parent"]) if g["parent"] else "NULL", lit(g["title"]), lit(g["kind"]),
            str(g["sort"]), lit(g["content"]), lit("html"), q_ts_naive(5), q_ts_naive(5),
        ]) + ")")
    n = insert_and_count(
        "guide_nodes",
        "INSERT INTO guide_nodes (id, parent_id, title, kind, sort, content, content_format, created_at, updated_at)\n"
        "VALUES\n" + ",\n".join(rows),
    )
    print(f"[指南] 新增节点 {n}/{len(rows)}")




def refresh_seed_content(reg: MediaRegistry) -> None:
    """把种子帖/文章/评论的正文同步成数据文件里的最新版本（只动种子行）。

    默认不执行；用 ``--refresh`` 打开。插入始终是 ON CONFLICT DO NOTHING，
    这里只是让「改完文案重跑一次」不用手动删行。
    """
    post_rows = [(p["id"], p["title"], reg.resolve(p["body"])) for p in POSTS]
    art_rows = [(a["id"], a["summary"], reg.resolve(a["body"])) for a in ARTICLES]
    cmt_rows = []
    for c in COMMENTS:
        content = c["content"]
        if not content.lstrip().startswith("<"):
            content = "<p>" + content + "</p>"
        cmt_rows.append((c["id"], content))

    def _values(rows, cols):
        return ",\n".join("(" + ", ".join(lit(v) for v in r) + ")" for r in rows)

    sql = (
        "BEGIN;\n"
        "UPDATE posts p SET title = v.title, content = v.content FROM (VALUES\n"
        + _values(post_rows, 3) + "\n) AS v(id, title, content) "
        "WHERE p.id = v.id AND (p.title <> v.title OR p.content <> v.content);\n"
        "UPDATE guild_articles a SET summary = v.summary, content = v.content FROM (VALUES\n"
        + _values(art_rows, 3) + "\n) AS v(id, summary, content) "
        "WHERE a.id = v.id AND (a.summary <> v.summary OR a.content <> v.content);\n"
        "UPDATE comments c SET content = v.content FROM (VALUES\n"
        + _values(cmt_rows, 2) + "\n) AS v(id, content) "
        "WHERE c.id = v.id AND c.content <> v.content;\n"
        "COMMIT;\n"
    )
    psql_checked(sql, "refresh-content")
    print("[刷新] 种子帖子 / 文章 / 评论正文已与数据文件对齐")


# ============================================================================
# 五、校验
# ============================================================================

VERIFY_SQL = """
SELECT 'users', count(*) FROM users WHERE id LIKE 'SEEDU%'
UNION ALL SELECT 'guilds', count(*) FROM guilds WHERE id IN (20001,20002,20003)
UNION ALL SELECT 'guild_categories', count(*) FROM guild_categories WHERE guild_id IN (20001,20002,20003)
UNION ALL SELECT 'guild_announcements', count(*) FROM guild_announcements WHERE guild_id IN (20001,20002,20003)
UNION ALL SELECT 'guild_members', count(*) FROM guild_members WHERE guild_id IN (20001,20002,20003)
UNION ALL SELECT 'posts_public', count(*) FROM posts WHERE id LIKE 'SEEDPS%' AND guild_id IS NULL
UNION ALL SELECT 'posts_guild', count(*) FROM posts WHERE id LIKE 'SEEDPS%' AND guild_id IS NOT NULL
UNION ALL SELECT 'comments', count(*) FROM comments WHERE id LIKE 'SEEDCM%'
UNION ALL SELECT 'guild_articles', count(*) FROM guild_articles WHERE id LIKE 'SEEDAR%'
UNION ALL SELECT 'article_participants', count(*) FROM guild_article_participants WHERE article_id LIKE 'SEEDAR%'
UNION ALL SELECT 'character_sheets', count(*) FROM character_sheets WHERE id LIKE 'SEEDCS%'
UNION ALL SELECT 'sheet_abilities', count(*) FROM character_sheet_abilities WHERE sheet_id LIKE 'SEEDCS%'
UNION ALL SELECT 'sheet_images', count(*) FROM character_sheet_images WHERE sheet_id LIKE 'SEEDCS%'
UNION ALL SELECT 'sheet_quotes', count(*) FROM character_sheet_quotes WHERE sheet_id LIKE 'SEEDCS%'
UNION ALL SELECT 'newspaper_issues', count(*) FROM newspaper_issues WHERE id IN (9002,9003,9004)
UNION ALL SELECT 'newspaper_submissions', count(*) FROM newspaper_submissions WHERE id BETWEEN 8001 AND 8022
UNION ALL SELECT 'newspaper_items', count(*) FROM newspaper_issue_items WHERE issue_id IN (9002,9003,9004)
UNION ALL SELECT 'world_messages', count(*) FROM world_messages WHERE id BETWEEN 1001 AND 1140
UNION ALL SELECT 'seed_media', count(*) FROM media_assets WHERE id IN (__MEDIA_IDS__)
UNION ALL SELECT 'notifications_yoyo', count(*) FROM notifications WHERE user_id = (SELECT id FROM users WHERE name = 'Yoyo' LIMIT 1)
"""


def verify(expect_media: int, media_ids: list[str]) -> dict[str, int]:
    print("\n===== 只读校验：种子行计数 =====")
    sql = VERIFY_SQL.replace("__MEDIA_IDS__", ",".join(lit(i) for i in media_ids))
    out = psql_checked(sql, "verify-counts")
    counts: dict[str, int] = {}
    for line in out.splitlines():
        parts = line.split("|", 1)
        if len(parts) == 2 and parts[1].strip().isdigit():
            counts[parts[0]] = int(parts[1])
            print(f"  {parts[0]:<26} {parts[1]:>5}")
    print(f"  （本次规划的媒体数：{expect_media}）")

    print("\n===== 抽查：3 个帖子 =====")
    print(psql_checked(
        "SELECT id || ' | ' || title || ' | 作者=' || user_id || ' | 评论=' || "
        "(SELECT count(*) FROM comments c WHERE c.post_id = p.id AND c.status = 1) "
        "FROM posts p WHERE id IN ('SEEDPS001','SEEDPS033','SEEDPS046');", "spot-posts"))
    print("===== 抽查：2 期期刊 =====")
    print(psql_checked(
        "SELECT i.id || ' | 第' || i.issue_no || '期 ' || i.title || ' | 条目=' || "
        "(SELECT count(*) FROM newspaper_issue_items it WHERE it.issue_id = i.id) || ' | 封面=' || i.cover_media_id "
        "FROM newspaper_issues i WHERE i.id IN (9002,9004);", "spot-issues"))
    print("===== 抽查：3 张角色卡 =====")
    print(psql_checked(
        "SELECT s.id || ' | ' || s.name || ' | 能力=' || (SELECT count(*) FROM character_sheet_abilities a WHERE a.sheet_id = s.id) "
        "|| ' | 设定图=' || (SELECT count(*) FROM character_sheet_images im WHERE im.sheet_id = s.id) "
        "|| ' | 语录=' || (SELECT count(*) FROM character_sheet_quotes q WHERE q.sheet_id = s.id) "
        "|| ' | 赞=' || s.like_count FROM character_sheets s WHERE s.id IN ('SEEDCS001','SEEDCS003','SEEDCS013');", "spot-sheets"))
    print("===== 抽查：10 条世界消息 =====")
    print(psql_checked(
        "SELECT id || ' | ' || sender_name || ' | ' || left(regexp_replace(content, '<[^>]+>', '', 'g'), 40) "
        "|| ' | parent=' || COALESCE(parent_id::text, '-') FROM world_messages WHERE id IN "
        "(1001,1011,1021,1031,1050,1060,1073,1105,1112,1140) ORDER BY id;", "spot-world"))
    print("===== 主账号消息类型 =====")
    print(psql_checked(
        "SELECT type || ' x' || count(*) FROM notifications WHERE user_id = (SELECT id FROM users WHERE name = 'Yoyo' LIMIT 1) "
        "GROUP BY type ORDER BY type;", "spot-notif"))
    return counts


def http_verify(images: dict[str, imaging.MediaImage]) -> None:
    import urllib.request
    base = "http://127.0.0.1:8090"
    print("\n===== HTTP 校验（媒体可访问）=====")
    try:
        urllib.request.urlopen(base + "/ov2/api/site/config", timeout=2).read(1)
    except Exception as exc:  # noqa: BLE001
        print(f"  服务端未启动（{exc}），跳过；启动后可手动 curl /ov2/api/media/<id>")
        return
    sample = list(images.values())[:5]
    ok = 0
    for m in sample:
        url = f"{base}/ov2/api/media/{m.id}"
        try:
            req = urllib.request.Request(url, method="GET")
            with urllib.request.urlopen(req, timeout=5) as resp:
                ctype = resp.headers.get("Content-Type", "")
                print(f"  {resp.status} {ctype:<12} {url}")
                if resp.status == 200 and ctype.startswith("image/"):
                    ok += 1
        except Exception as exc:  # noqa: BLE001
            print(f"  ✗ {url} -> {exc}")
    print(f"  可访问 {ok}/{len(sample)}（服务端未启动时跳过，不影响 DB 数据）")


# ============================================================================
# main
# ============================================================================

def main() -> int:
    ap = argparse.ArgumentParser(description="妖精论坛开发库高质量种子内容")
    ap.add_argument("--skip-render", action="store_true", help="图片已存在时不重新渲染")
    ap.add_argument("--skip-http", action="store_true", help="跳过媒体 HTTP 可访问性检查")
    ap.add_argument("--refresh", action="store_true", help="把种子帖/文章/评论正文同步为数据文件的最新版本")
    args = ap.parse_args()

    print(f"目标：ouo-postgres / yj_forum，媒体目录 {MEDIA_DIR}")
    print(f"[种子账号] 统一密码：{SEED_PASSWORD}（可用 SEED_PASSWORD 环境变量覆盖）")
    code, out, err = dbio.psql("SELECT 1;")
    if code != 0:
        print("无法连接数据库：" + err.strip(), file=sys.stderr)
        return 2

    reg = plan_media()
    images = render_media(reg, args.skip_render)

    # 媒体行（先 INSERT ... ON CONFLICT DO NOTHING，再校正种子行的 sha/size）
    sql, planned = sql_media(reg, images)
    psql_checked(sql, "media_assets")
    raw = psql_checked("SELECT count(*) FROM media_assets WHERE id IN ("
                       + ",".join(lit(m.id) for m in images.values()) + ");", "media-count")
    print(f"[媒体] 登记 {raw.strip()} / {planned}")

    stage_users(images)
    stage_guilds(images)
    post_meta = stage_posts(reg)
    comments = stage_comments(post_meta)
    stage_articles(reg)
    stage_sheets(reg, images)
    # 帖子/角色已落库，刷新缓存供后续通知填充真实标题；必须在点赞/通知之前。
    refresh_caches()
    stage_seed_sheet_likes()
    stage_extra_likes()
    stage_newspaper(reg, images)
    normalize_legacy_newspaper(images)
    world_sql, world_n = stage_world()
    # 世界消息：先把占位符替换成真实地址
    world_sql = reg.resolve(world_sql)
    psql_checked(world_sql, "world_messages")
    print(f"[世界频道] 已处理 {world_n} 条（幂等，已有则跳过）")

    main_user = pick_main_user()
    print(f"[主账号] {main_user['name']} / {main_user['id']}")
    stage_main_notifications(post_meta, comments, main_user)
    stage_site_configs()
    sync_sequences()
    if args.refresh:
        refresh_seed_content(reg)

    counts = verify(len(images), [m.id for m in images.values()])
    if not args.skip_http:
        http_verify(images)

    print("\n完成。所有种子行均可重复执行（ON CONFLICT DO NOTHING）。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
