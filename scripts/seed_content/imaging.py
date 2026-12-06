#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Pillow 确定性绘图：会馆徽记 / 用户头像 / 封面 / 帖子配图 / 角色设定图。

设计要点：

- 所有图都按 ``key`` 确定性生成（同一 key 的随机数种子固定），重复执行像素一致；
- 只用 Pillow（本机无 numpy），渐变用 1px 柱状渐变放大，噪点用小图放大模拟纸纹；
- 中文字体优先 Noto Sans / Noto Serif CJK SC（字体索引 2 为简体）；
- 文本统一走 ``_fit_lines``，自动换行 + 自动降字号，保证不溢出画布。
"""

from __future__ import annotations

import hashlib
import io
import os
import random
from dataclasses import dataclass

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

# ---- 字体 ----------------------------------------------------------------

FONT_DIR = "/usr/share/fonts/opentype/noto"
_FONT_FILES = {
    "sans": "NotoSansCJK-Regular.ttc",
    "sans-medium": "NotoSansCJK-Medium.ttc",
    "sans-bold": "NotoSansCJK-Bold.ttc",
    "sans-black": "NotoSansCJK-Black.ttc",
    "sans-light": "NotoSansCJK-Light.ttc",
    "serif": "NotoSerifCJK-Regular.ttc",
    "serif-bold": "NotoSerifCJK-Bold.ttc",
    "serif-black": "NotoSerifCJK-Black.ttc",
}
_FONT_CACHE: dict[tuple[str, int], ImageFont.FreeTypeFont] = {}
_SC_INDEX_CACHE: dict[str, int] = {}


def _sc_index(path: str) -> int:
    """在 .ttc 中挑出简体（CJK SC）那一个字面；找不到就回退 0。"""
    cached = _SC_INDEX_CACHE.get(path)
    if cached is not None:
        return cached
    picked = 0
    for idx in range(12):
        try:
            probe = ImageFont.truetype(path, 18, index=idx)
        except OSError:
            break
        name = " ".join(probe.getname())
        if "SC" in name:
            picked = idx
            break
    _SC_INDEX_CACHE[path] = picked
    return picked


def font(weight: str = "sans", size: int = 40) -> ImageFont.FreeTypeFont:
    key = (weight, int(size))
    hit = _FONT_CACHE.get(key)
    if hit is not None:
        return hit
    path = os.path.join(FONT_DIR, _FONT_FILES.get(weight, _FONT_FILES["sans"]))
    if not os.path.exists(path):
        # 兜底：字体缺失时仍能出图（DejaVu 无中文，只用于数字/西文）
        path = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
        f = ImageFont.truetype(path, int(size))
    else:
        try:
            f = ImageFont.truetype(path, int(size), index=_sc_index(path))
        except OSError:
            f = ImageFont.truetype(path, int(size))
    _FONT_CACHE[key] = f
    return f


# ---- 颜色与基础绘制 -------------------------------------------------------

def hex_rgb(value: str) -> tuple[int, int, int]:
    v = value.strip().lstrip("#")
    if len(v) == 3:
        v = "".join(ch * 2 for ch in v)
    return tuple(int(v[i : i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def mix(c1: tuple[int, int, int], c2: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    t = max(0.0, min(1.0, t))
    return tuple(int(round(a + (b - a) * t)) for a, b in zip(c1, c2))  # type: ignore[return-value]


def rng_for(key: str) -> random.Random:
    digest = hashlib.sha256(key.encode("utf-8")).digest()
    return random.Random(int.from_bytes(digest[:8], "big"))


def vertical_gradient(size: tuple[int, int], top: str, bottom: str, tilt: float = 0.0) -> Image.Image:
    """竖向渐变；``tilt`` 给左侧压暗/右侧提亮一点，避免大面积平涂。"""
    w, h = size
    c1, c2 = hex_rgb(top), hex_rgb(bottom)
    strip = Image.new("RGB", (1, h))
    px = strip.load()
    for y in range(h):
        px[0, y] = mix(c1, c2, y / max(1, h - 1))
    base = strip.resize((w, h), Image.BILINEAR)
    if abs(tilt) > 1e-6:
        shade = Image.new("L", (w, 1))
        sp = shade.load()
        for x in range(w):
            sp[x, 0] = int(max(0, min(255, 128 + (x / max(1, w - 1) - 0.5) * tilt * 255)))
        shade = shade.resize((w, h), Image.BILINEAR)
        overlay = Image.new("RGB", (w, h), (255, 255, 255))
        base = Image.composite(overlay, base, shade.point(lambda v: min(255, max(0, v - 128) * 2)))
        dark = Image.new("RGB", (w, h), (0, 0, 0))
        base = Image.composite(dark, base, shade.point(lambda v: min(255, max(0, 128 - v) * 2)))
    return base


def radial_mask(size: tuple[int, int], center: tuple[int, int], radius: int, invert: bool = True) -> Image.Image:
    """圆形径向蒙版（中心不透明、边缘透明）。"""
    d = max(2, radius * 2)
    grad = Image.radial_gradient("L").resize((d, d), Image.BILINEAR)
    if invert:
        grad = ImageChops.invert(grad)
    mask = Image.new("L", size, 0)
    mask.paste(grad, (center[0] - radius, center[1] - radius))
    return mask


def add_glow(img: Image.Image, center: tuple[int, int], radius: int, color: str, alpha: int = 90) -> None:
    mask = radial_mask(img.size, center, radius)
    if alpha != 255:
        mask = mask.point(lambda v: int(v * alpha / 255))
    layer = Image.new("RGB", img.size, hex_rgb(color))
    img.paste(layer, (0, 0), mask)


def add_noise(img: Image.Image, key: str, scale: int = 6, alpha: int = 16) -> Image.Image:
    """低频噪点模拟纸纹/笔触；小图随机后放大，避免逐像素慢。"""
    w, h = img.size
    sw, sh = max(8, w // scale), max(8, h // scale)
    rnd = rng_for("noise:" + key)
    data = bytes(rnd.randrange(256) for _ in range(sw * sh))
    noise = Image.frombytes("L", (sw, sh), data).resize((w, h), Image.BILINEAR)
    noise = noise.filter(ImageFilter.GaussianBlur(0.6))
    layer = Image.new("RGB", (w, h), (255, 255, 255))
    return Image.composite(layer, img, noise.point(lambda v: int(max(0, v - 96) * alpha / 159)))


def add_vignette(img: Image.Image, strength: int = 70) -> None:
    mask = Image.radial_gradient("L").resize(img.size, Image.BILINEAR)
    dark = Image.new("RGB", img.size, (0, 0, 0))
    img.paste(dark, (0, 0), mask.point(lambda v: int(v * strength / 255)))


def fit_lines(draw: ImageDraw.ImageDraw, text: str, weight: str, max_width: int,
              max_height: int, start: int, minimum: int = 16, line_gap: float = 1.35,
              max_lines: int | None = None) -> tuple[list[str], ImageFont.FreeTypeFont]:
    """自动换行 + 自动降字号，直到行数与高度都装得下。"""
    size = start
    while True:
        f = font(weight, size)
        lines = _wrap(draw, text, f, max_width)
        need = len(lines) * int(size * line_gap)
        if (need <= max_height and (max_lines is None or len(lines) <= max_lines)) or size <= minimum:
            if max_lines is not None and len(lines) > max_lines:
                lines = lines[:max_lines]
                if lines:
                    lines[-1] = lines[-1][:-1] + "…" if len(lines[-1]) > 1 else lines[-1]
            return lines, f
        size = max(minimum, int(size * 0.92))


def _wrap(draw: ImageDraw.ImageDraw, text: str, f: ImageFont.FreeTypeFont, max_width: int) -> list[str]:
    out: list[str] = []
    for para in text.split("\n"):
        cur = ""
        for ch in para:
            trial = cur + ch
            if draw.textlength(trial, font=f) <= max_width or cur == "":
                cur = trial
            else:
                out.append(cur)
                cur = ch
        out.append(cur)
    return [ln for ln in out if ln != ""] or [""]


def draw_text(draw: ImageDraw.ImageDraw, xy: tuple[int, int], text: str, f: ImageFont.FreeTypeFont,
              fill: str, anchor: str = "la", shadow: bool = True) -> None:
    if shadow:
        sh = 2 if f.size >= 28 else 1
        draw.text((xy[0] + sh, xy[1] + sh), text, font=f, fill=(0, 0, 0, 110), anchor=anchor)
    draw.text(xy, text, font=f, fill=fill, anchor=anchor)


def rounded_frame(draw: ImageDraw.ImageDraw, size: tuple[int, int], inset: int,
                  color: str | tuple[int, int, int], width: int = 2) -> None:
    w, h = size
    draw.rounded_rectangle([inset, inset, w - inset - 1, h - inset - 1], radius=max(6, inset), outline=color, width=width)


# ---- 调色板 ---------------------------------------------------------------

# 每套：(顶部深色, 底部中间色, 点缀色, 文字色)
PALETTES: list[tuple[str, str, str, str]] = [
    ("#0d2620", "#2f6b58", "#e8d5a3", "#f7f3e6"),  # 竹青
    ("#101a30", "#2e4675", "#9cc0ff", "#eef3ff"),  # 星蓝
    ("#1f1729", "#4a3a5e", "#d8b6f2", "#f6effc"),  # 雾紫
    ("#2a1b14", "#6b4630", "#f0c489", "#fdf4e6"),  # 陶土
    ("#0f1f19", "#274b3b", "#b9e5c3", "#eefaf2"),  # 苔绿
    ("#1d1212", "#5b2b28", "#f2a79e", "#fdeeed"),  # 灯红
    ("#101b1e", "#2c4a53", "#a3dbe3", "#ebf8fa"),  # 潮青
    ("#17171c", "#3c3c4b", "#cfc8ff", "#f3f1ff"),  # 石墨
    ("#101d24", "#3d5a4f", "#f0d9a8", "#f8f4ea"),  # 松墨
    ("#1b1620", "#52405c", "#ffd6a8", "#fff4e8"),  # 暮金
]


def palette_for(key: str, index: int | None = None) -> tuple[str, str, str, str]:
    if index is not None:
        return PALETTES[index % len(PALETTES)]
    digest = hashlib.sha256(key.encode("utf-8")).digest()
    return PALETTES[digest[0] % len(PALETTES)]


# ---- 骨架剪影 -------------------------------------------------------------

def draw_bust(draw: ImageDraw.ImageDraw, cx: int, top: int, height: int, fill: tuple[int, int, int, int],
              lean: int = 0) -> None:
    """画一个抽象胸像剪影：头 + 颈 + 肩。``lean`` 给头部一点偏移，避免像证件照。"""
    head_r = max(6, int(height * 0.155))
    hx = cx + lean
    draw.ellipse([hx - head_r, top, hx + head_r, top + int(head_r * 1.9)], fill=fill)
    draw.rectangle([hx - int(head_r * 0.34), top + int(head_r * 1.6), hx + int(head_r * 0.34), top + int(head_r * 2.3)], fill=fill)
    shoulder_top = top + int(head_r * 2.0)
    draw.pieslice([cx - int(height * 0.40), shoulder_top, cx + int(height * 0.40), shoulder_top + int(height * 0.95)], 180, 360, fill=fill)


# ---- 会馆徽记 -------------------------------------------------------------

def guild_logo(glyph: str, key: str, palette_index: int | None = None, size: int = 512) -> Image.Image:
    top, bottom, accent, ink = palette_for(key, palette_index)
    img = vertical_gradient((size, size), top, bottom, tilt=0.5)
    add_glow(img, (size // 2, int(size * 0.42)), int(size * 0.46), accent, alpha=56)

    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    cx = cy = size // 2
    ac = hex_rgb(accent)
    # 同心圆环
    for radius, width, alpha in ((int(size * 0.45), 2, 150), (int(size * 0.38), 1, 90), (int(size * 0.33), 8, 40)):
        d.ellipse([cx - radius, cy - radius, cx + radius, cy + radius], outline=ac + (alpha,), width=width)
    # 旋转方框徽记（45° 交错）
    rnd = rng_for("logo:" + key)
    for i, base_r in enumerate((int(size * 0.30), int(size * 0.24))):
        off = rnd.uniform(0, 45)
        pts = []
        for k in range(4):
            ang = (off + k * 90) * 3.1415926 / 180
            pts.append((cx + int(base_r * 1.25 * __import__("math").cos(ang)), cy + int(base_r * 1.25 * __import__("math").sin(ang))))
        d.polygon(pts, outline=ac + (110 if i == 0 else 60,))
    # 中心盘 + 内圈
    d.ellipse([cx - int(size * 0.24), cy - int(size * 0.24), cx + int(size * 0.24), cy + int(size * 0.24)],
              fill=ac + (34,), outline=ac + (190,), width=3)
    d.ellipse([cx - int(size * 0.20), cy - int(size * 0.20), cx + int(size * 0.20), cy + int(size * 0.20)],
              outline=ac + (70,), width=1)
    # 四角小菱形
    for sx, sy in ((1, 1), (-1, 1), (1, -1), (-1, -1)):
        px, py = cx + sx * int(size * 0.35), cy + sy * int(size * 0.35)
        d.polygon([(px, py - 7), (px + 7, py), (px, py + 7), (px - 7, py)], fill=ac + (150,))
    img = Image.alpha_composite(img.convert("RGBA"), layer)

    draw = ImageDraw.Draw(img)
    f = font("serif-bold", int(size * 0.34))
    draw_text(draw, (cx, cy), glyph, f, ink, anchor="mm")

    img = add_noise(img.convert("RGB"), "logo:" + key, scale=4, alpha=12)
    add_vignette(img, 62)
    rounded_frame(ImageDraw.Draw(img), (size, size), int(size * 0.03), hex_rgb(accent))
    return img


# ---- 用户头像 -------------------------------------------------------------

def user_avatar(name: str, key: str, size: int = 256) -> Image.Image:
    top, bottom, accent, ink = palette_for(key)
    img = vertical_gradient((size, size), top, bottom, tilt=0.8)
    rnd = rng_for("avatar:" + key)

    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    ac = hex_rgb(accent)
    # 抽象色块 / 弧线：每个头像的构图不同
    for _ in range(rnd.randint(4, 7)):
        r = rnd.randint(size // 8, size // 2)
        cx = rnd.randint(-size // 6, size + size // 6)
        cy = rnd.randint(-size // 6, size + size // 6)
        tint = mix(ac, hex_rgb(ink), rnd.uniform(0.0, 0.5))
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=tint + (rnd.randint(14, 34),))
    for _ in range(rnd.randint(2, 4)):
        x0, y0 = rnd.randint(0, size), rnd.randint(0, size)
        d.arc([x0 - size, y0 - size, x0 + size, y0 + size], rnd.randint(0, 180), rnd.randint(200, 350),
              fill=ac + (rnd.randint(40, 90),), width=rnd.randint(1, 3))
    # 一条对角光带
    band = [(0, size), (size * rnd.uniform(0.2, 0.5), 0), (size, 0), (size, size * 0.25)]
    d.polygon(band, fill=hex_rgb(ink) + (12,))
    img = Image.alpha_composite(img.convert("RGBA"), layer)

    draw = ImageDraw.Draw(img)
    # 名字取 1~2 个字符：中文取首字，英文取首字母
    core = name.strip()
    glyph = core[0] if core else "妖"
    if len(core) >= 2 and core[0].isascii():
        glyph = (core[0] + (core[1] if core[1].isascii() else "")).upper()
    f = font("serif-bold", int(size * 0.46))
    draw_text(draw, (size // 2, int(size * 0.52)), glyph, f, ink, anchor="mm")
    # 底部细线 + 小点，弱化“纯大字”感
    draw.line([(size * 0.34, size * 0.80), (size * 0.66, size * 0.80)], fill=ac + (150,), width=2)
    draw.ellipse([size * 0.49, size * 0.855, size * 0.51, size * 0.875], fill=ac + (170,))

    img = add_noise(img.convert("RGB"), "avatar:" + key, scale=3, alpha=10)
    add_vignette(img, 55)
    # 圆形描边（头像在页面上多数按圆形裁切）
    ImageDraw.Draw(img).ellipse([3, 3, size - 4, size - 4], outline=ac, width=2)
    return img


# ---- 封面（文章 / 期刊） --------------------------------------------------

def cover(title: str, subtitle: str, key: str, size: tuple[int, int] = (1200, 630),
          badge: str = "妖精论坛", footer: str = "", palette_index: int | None = None) -> Image.Image:
    top, bottom, accent, ink = palette_for(key, palette_index)
    w, h = size
    img = vertical_gradient(size, top, bottom, tilt=0.6)
    ac = hex_rgb(accent)
    add_glow(img, (int(w * 0.78), int(h * 0.30)), int(min(w, h) * 0.55), accent, alpha=46)

    layer = Image.new("RGBA", size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    rnd = rng_for("cover:" + key)
    # 大圆 / 细网格 / 斜线
    d.ellipse([int(w * 0.56), int(-h * 0.22), int(w * 1.18), int(h * 0.72)], outline=ac + (66,), width=2)
    d.ellipse([int(w * 0.62), int(-h * 0.10), int(w * 1.10), int(h * 0.60)], outline=ac + (34,), width=1)
    step = max(28, w // 26)
    for x in range(step, w, step):
        d.line([(x, 0), (x, h)], fill=ac + (10,), width=1)
    for y in range(step, h, step):
        d.line([(0, y), (w, y)], fill=ac + (10,), width=1)
    # 左下装饰角标
    d.line([(int(w * 0.06), int(h * 0.86)), (int(w * 0.30), int(h * 0.86))], fill=ac + (150,), width=3)
    for i in range(rnd.randint(3, 6)):
        r = rnd.randint(2, 5)
        px = rnd.randint(int(w * 0.08), int(w * 0.55))
        py = rnd.randint(int(h * 0.10), int(h * 0.22))
        d.ellipse([px - r, py - r, px + r, py + r], fill=ac + (90,))
    img = Image.alpha_composite(img.convert("RGBA"), layer)

    draw = ImageDraw.Draw(img)
    # 顶部小字
    small = font("sans-medium", max(18, int(h * 0.032)))
    draw.text((int(w * 0.06), int(h * 0.085)), badge, font=small, fill=ac + (220,))
    draw.line([(int(w * 0.06), int(h * 0.125)), (int(w * 0.06) + int(w * 0.09), int(h * 0.125))], fill=ac + (180,), width=2)

    # 标题（自适应字号）
    lines, f = fit_lines(draw, title, "serif-bold", int(w * 0.60), int(h * 0.42), int(h * 0.115), minimum=int(h * 0.052), max_lines=3)
    y = int(h * 0.40)
    for ln in lines:
        draw_text(draw, (int(w * 0.06), y), ln, f, ink, anchor="la")
        y += int(f.size * 1.28)

    # 副标题
    if subtitle:
        sub_lines, sf = fit_lines(draw, subtitle, "sans", int(w * 0.62), int(h * 0.16), max(20, int(h * 0.046)), minimum=16, max_lines=2)
        sy = y + int(h * 0.02)
        for ln in sub_lines:
            draw.text((int(w * 0.06), sy), ln, font=sf, fill=ink, anchor="la")
            sy += int(sf.size * 1.35)

    if footer:
        ff = font("sans-light", max(16, int(h * 0.030)))
        tw = draw.textlength(footer, font=ff)
        draw.text((w - int(w * 0.06) - tw, h - int(h * 0.09)), footer, font=ff, fill=ac + (200,), anchor="la")

    img = add_noise(img.convert("RGB"), "cover:" + key, scale=5, alpha=14)
    add_vignette(img, 54)
    rounded_frame(ImageDraw.Draw(img), size, max(10, int(min(w, h) * 0.022)), ac)
    return img


def newspaper_cover(title: str, issue_label: str, key: str, size: tuple[int, int] = (900, 1200),
                    subtitle: str = "", editor: str = "") -> Image.Image:
    """论坛报封面：纸色 + 报头 + 竖排装饰线 + 红色印章，整体像一张旧报。"""
    w, h = size
    paper_top, paper_bottom = "#f6f0e2", "#e8ddc7"
    ink = "#2a2520"
    seal = "#a33a2f"
    img = vertical_gradient(size, paper_top, paper_bottom, tilt=0.25)
    ac = hex_rgb(seal)
    rnd = rng_for("newspaper:" + key)

    layer = Image.new("RGBA", size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    # 纸张纤维 + 边角暗斑
    for _ in range(26):
        r = rnd.randint(20, 160)
        cx, cy = rnd.randint(0, w), rnd.randint(0, h)
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=hex_rgb("#b8a98c") + (rnd.randint(3, 9),))
    img = Image.alpha_composite(img.convert("RGBA"), layer)

    draw = ImageDraw.Draw(img)
    margin = int(w * 0.085)
    # 外框双线
    draw.rectangle([margin // 2, margin // 2, w - margin // 2, h - margin // 2], outline=ink, width=3)
    draw.rectangle([margin // 2 + 8, margin // 2 + 8, w - margin // 2 - 8, h - margin // 2 - 8], outline=ink, width=1)

    # 报头
    mast = font("serif-black", int(w * 0.105))
    draw.text((w // 2, margin + int(h * 0.012)), "妖精论坛", font=mast, fill=ink, anchor="ma")
    draw.line([(margin, margin + int(h * 0.075)), (w - margin, margin + int(h * 0.075))], fill=ink, width=2)
    sub = font("sans-medium", int(w * 0.026))
    draw.text((w // 2, margin + int(h * 0.088)), "YJ FORUM · NEWSPAPER", font=sub, fill=(90, 82, 70), anchor="ma")
    draw.line([(margin, margin + int(h * 0.118)), (w - margin, margin + int(h * 0.118))], fill=ink, width=1)

    # 期号
    lab = font("serif-bold", int(w * 0.045))
    draw.text((margin, margin + int(h * 0.145)), issue_label, font=lab, fill=ac)
    draw.line([(margin, margin + int(h * 0.203)), (w - margin, margin + int(h * 0.203))], fill=(120, 110, 96), width=1)

    # 大标题（竖排感：靠左，逐行）
    title_lines, tf = fit_lines(draw, title, "serif-black", int(w * 0.64), int(h * 0.30), int(w * 0.125), minimum=int(w * 0.062), max_lines=3, line_gap=1.22)
    ty = int(h * 0.245)
    for ln in title_lines:
        draw.text((margin, ty), ln, font=tf, fill=ink, anchor="la")
        ty += int(tf.size * 1.22)

    if subtitle:
        s_lines, sf = fit_lines(draw, subtitle, "sans", int(w * 0.66), int(h * 0.12), int(w * 0.036), minimum=int(w * 0.026), max_lines=2)
        sy = ty + int(h * 0.018)
        for ln in s_lines:
            draw.text((margin, sy), ln, font=sf, fill=(70, 64, 55), anchor="la")
            sy += int(sf.size * 1.4)

    # 中间装饰：三条竖线 + 目录栏（模拟报纸栏目）
    col_top = int(h * 0.60)
    draw.line([(margin, col_top), (w - margin, col_top)], fill=ink, width=2)
    cols = 3
    col_w = (w - 2 * margin) // cols
    small = font("sans", int(w * 0.021))
    for c in range(cols):
        x = margin + c * col_w
        if c:
            draw.line([(x, col_top + int(h * 0.02)), (x, col_top + int(h * 0.26))], fill=(150, 140, 124), width=1)
        for i in range(9):
            lw = int(col_w * (0.55 + rnd.random() * 0.35))
            y = col_top + int(h * 0.035) + i * int(h * 0.024)
            if i == 0:
                draw.text((x + 8, y - 2), "本期要目", font=small, fill=ac) if c == 0 else None
            draw.line([(x + 8, y + int(h * 0.012)), (x + 8 + lw, y + int(h * 0.012))], fill=(120, 112, 98), width=2)

    # 底部：编辑 + 印章
    draw.line([(margin, h - margin - int(h * 0.055)), (w - margin, h - margin - int(h * 0.055))], fill=ink, width=1)
    if editor:
        ef = font("sans", int(w * 0.024))
        draw.text((margin, h - margin - int(h * 0.045)), editor, font=ef, fill=(80, 74, 64))
    # 红色圆章
    cx, cy, r = w - margin - int(w * 0.085), h - margin - int(w * 0.10), int(w * 0.07)
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], outline=ac, width=4)
    draw.ellipse([cx - r + 8, cy - r + 8, cx + r - 8, cy + r - 8], outline=ac, width=1)
    seal_f = font("serif-bold", int(w * 0.036))
    draw.text((cx, cy - int(w * 0.012)), "妖精", font=seal_f, fill=ac, anchor="mm")
    draw.text((cx, cy + int(w * 0.032)), "论坛", font=seal_f, fill=ac, anchor="mm")

    img = add_noise(img.convert("RGB"), "newspaper:" + key, scale=3, alpha=26)
    add_vignette(img, 40)
    return img


# ---- 帖子配图 -------------------------------------------------------------

def _scene_mountains(d: ImageDraw.ImageDraw, w: int, h: int, ac, ink, rnd: random.Random) -> None:
    base = int(h * 0.72)
    for layer in range(4):
        amp = h * (0.18 - layer * 0.03)
        y0 = base - h * 0.01 + layer * h * 0.045
        pts = [(0, h)]
        x = 0
        phase = rnd.uniform(0, 6.28)
        while x <= w:
            y = y0 - abs(__import__("math").sin(x / (w / 7.0) + phase)) * amp
            pts.append((x, y))
            x += w // 48
        pts += [(w, h)]
        shade = mix(hex_rgb("#0b1512"), ac, 0.10 + layer * 0.16)
        d.polygon(pts, fill=shade + (235 - layer * 22,))


def _scene_waves(d: ImageDraw.ImageDraw, w: int, h: int, ac, ink, rnd: random.Random) -> None:
    for layer in range(5):
        y0 = h * (0.52 + layer * 0.09)
        pts = [(0, h)]
        x = 0
        phase = rnd.uniform(0, 6.28)
        while x <= w:
            y = y0 + __import__("math").sin(x / (w / 9.0) + phase) * h * 0.028
            pts.append((x, y))
            x += w // 40
        pts += [(w, h)]
        shade = mix(hex_rgb("#08181b"), ac, 0.08 + layer * 0.14)
        d.polygon(pts, fill=shade + (210 - layer * 18,))
        d.line(pts[:-1], fill=hex_rgb("#ffffff") + (28,), width=1)


def _scene_gears(d: ImageDraw.ImageDraw, w: int, h: int, ac, ink, rnd: random.Random) -> None:
    for i in range(4):
        cx = int(w * (0.18 + i * 0.22))
        cy = int(h * (0.56 + (i % 2) * 0.12))
        r = int(min(w, h) * (0.16 - i * 0.022))
        teeth = 12 + i * 3
        pts = []
        for k in range(teeth * 2):
            ang = k * 3.1415926 / teeth
            rr = r * (1.0 if k % 2 == 0 else 0.82)
            pts.append((cx + rr * __import__("math").cos(ang), cy + rr * __import__("math").sin(ang)))
        d.polygon(pts, outline=hex_rgb(ink) + (90,), fill=mix(hex_rgb("#101418"), ac, 0.18) + (120,))
        d.ellipse([cx - int(r * 0.28), cy - int(r * 0.28), cx + int(r * 0.28), cy + int(r * 0.28)], fill=mix(hex_rgb("#0b0f12"), ac, 0.3) + (200,))


def _scene_archive(d: ImageDraw.ImageDraw, w: int, h: int, ac, ink, rnd: random.Random) -> None:
    # 书架
    for row in range(3):
        y = int(h * (0.40 + row * 0.15))
        d.rectangle([int(w * 0.08), y, int(w * 0.92), y + 6], fill=hex_rgb("#0d1214") + (200,))
        x = int(w * 0.10)
        while x < int(w * 0.90):
            bw = rnd.randint(int(w * 0.018), int(w * 0.036))
            bh = rnd.randint(int(h * 0.06), int(h * 0.11))
            if x + bw > int(w * 0.90):
                break
            d.rectangle([x, y - bh, x + bw, y - 2], fill=mix(hex_rgb("#1a2226"), ac, rnd.uniform(0.05, 0.4)) + (215,))
            x += bw + rnd.randint(2, 6)


def _scene_tea(d: ImageDraw.ImageDraw, w: int, h: int, ac, ink, rnd: random.Random) -> None:
    cx = int(w * 0.50)
    top = int(h * 0.52)
    # 茶盏
    d.pieslice([cx - int(w * 0.16), top, cx + int(w * 0.16), top + int(h * 0.26)], 0, 180, fill=mix(hex_rgb("#131a18"), ac, 0.35) + (230,))
    d.ellipse([cx - int(w * 0.14), top - int(h * 0.014), cx + int(w * 0.14), top + int(h * 0.02)], fill=mix(hex_rgb("#0d1614"), ac, 0.5) + (220,))
    # 蒸汽
    for i in range(3):
        x = cx - int(w * 0.06) + i * int(w * 0.06)
        pts = []
        for k in range(16):
            yy = top - int(h * 0.03) - k * int(h * 0.018)
            xx = x + int(__import__("math").sin(k * 0.7 + i) * w * 0.012)
            pts.append((xx, yy))
        d.line(pts, fill=hex_rgb("#ffffff") + (36,), width=3)
    # 桌面
    d.rectangle([0, top + int(h * 0.20), w, h], fill=mix(hex_rgb("#14100c"), ac, 0.10) + (170,))


def _scene_stars(d: ImageDraw.ImageDraw, w: int, h: int, ac, ink, rnd: random.Random) -> None:
    for _ in range(120):
        x, y = rnd.randint(0, w), rnd.randint(0, int(h * 0.68))
        r = rnd.choice([1, 1, 1, 2, 2, 3])
        d.ellipse([x - r, y - r, x + r, y + r], fill=hex_rgb("#ffffff") + (rnd.randint(40, 190),))
    # 星座连线
    pts = [(rnd.randint(int(w * 0.1), int(w * 0.9)), rnd.randint(int(h * 0.08), int(h * 0.5))) for _ in range(5)]
    d.line(pts, fill=hex_rgb(ink) + (60,), width=1)
    for p in pts:
        d.ellipse([p[0] - 2, p[1] - 2, p[0] + 2, p[1] + 2], fill=hex_rgb("#ffffff") + (220,))


def _scene_lantern(d: ImageDraw.ImageDraw, w: int, h: int, ac, ink, rnd: random.Random) -> None:
    for i in range(5):
        x = int(w * (0.15 + i * 0.17))
        y = int(h * (0.14 + (i % 2) * 0.10))
        r = int(min(w, h) * 0.055)
        add = hex_rgb("#f0b46a")
        d.line([(x, 0), (x, y - r)], fill=hex_rgb("#1a1512") + (200,), width=2)
        d.ellipse([x - r, y - r, x + r, y + r], fill=add + (215,), outline=hex_rgb("#fbe3bd") + (170,), width=2)
        d.ellipse([x - int(r * 0.35), y - int(r * 1.5), x + int(r * 0.35), y + int(r * 1.5)], fill=add + (70,))


def _scene_forest(d: ImageDraw.ImageDraw, w: int, h: int, ac, ink, rnd: random.Random) -> None:
    for i in range(9):
        x = int(w * (0.05 + i * 0.105)) + rnd.randint(-10, 10)
        tw = rnd.randint(int(w * 0.008), int(w * 0.016))
        d.rectangle([x - tw, int(h * 0.30), x + tw, h], fill=hex_rgb("#0a1210") + (225,))
        for k in range(4):
            cy = int(h * (0.24 + k * 0.08))
            rr = int(w * (0.055 - k * 0.008))
            d.ellipse([x - rr, cy - rr, x + rr, cy + rr], fill=mix(hex_rgb("#0d1a14"), ac, 0.10 + k * 0.05) + (170,))


_SCENES = {
    "mountains": _scene_mountains,
    "waves": _scene_waves,
    "gears": _scene_gears,
    "archive": _scene_archive,
    "tea": _scene_tea,
    "stars": _scene_stars,
    "lantern": _scene_lantern,
    "forest": _scene_forest,
}


def post_image(title: str, motif: str, key: str, size: tuple[int, int] = (960, 640),
               palette_index: int | None = None) -> Image.Image:
    top, bottom, accent, ink = palette_for(key, palette_index)
    w, h = size
    img = vertical_gradient(size, top, bottom, tilt=0.5)
    ac = hex_rgb(accent)
    # 天体的位置随 key 变化
    rnd = rng_for("post:" + key)
    sun_r = int(min(w, h) * rnd.uniform(0.07, 0.11))
    sun_x = int(w * rnd.uniform(0.62, 0.82))
    sun_y = int(h * rnd.uniform(0.16, 0.30))
    add_glow(img, (sun_x, sun_y), sun_r * 4, accent, alpha=70)

    layer = Image.new("RGBA", size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.ellipse([sun_x - sun_r, sun_y - sun_r, sun_x + sun_r, sun_y + sun_r], fill=hex_rgb(ink) + (225,))
    fn = _SCENES.get(motif, _scene_mountains)
    fn(d, w, h, ac, ink, rnd)
    img = Image.alpha_composite(img.convert("RGBA"), layer)

    draw = ImageDraw.Draw(img)
    # 底部标题条
    bar_h = int(h * 0.16)
    strip = Image.new("RGBA", (w, bar_h), (6, 8, 10, 150))
    img.alpha_composite(strip, (0, h - bar_h))
    draw = ImageDraw.Draw(img)
    tf = font("serif-bold", max(20, int(h * 0.045)))
    draw.text((int(w * 0.045), h - int(bar_h * 0.72)), title, font=tf, fill=ink, anchor="la")
    draw.line([(int(w * 0.045), h - int(bar_h * 0.26)), (int(w * 0.045) + int(w * 0.10), h - int(bar_h * 0.26))], fill=ac + (200,), width=2)

    img = add_noise(img.convert("RGB"), "post:" + key, scale=5, alpha=14)
    add_vignette(img, 58)
    rounded_frame(ImageDraw.Draw(img), size, 12, ac)
    return img


# ---- 角色卡 ---------------------------------------------------------------

def character_avatar(name: str, key: str, size: int = 512) -> Image.Image:
    top, bottom, accent, ink = palette_for(key)
    img = vertical_gradient((size, size), top, bottom, tilt=0.6)
    ac = hex_rgb(accent)
    add_glow(img, (size // 2, int(size * 0.40)), int(size * 0.40), accent, alpha=80)

    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    rnd = rng_for("char:" + key)
    # 光环
    for r, a in ((int(size * 0.40), 40), (int(size * 0.33), 60), (int(size * 0.26), 26)):
        d.ellipse([size // 2 - r, int(size * 0.42) - r, size // 2 + r, int(size * 0.42) + r], outline=ac + (a,), width=2)
    # 胸像剪影
    draw_bust(d, size // 2, int(size * 0.20), int(size * 0.70), hex_rgb("#0b0f12") + (215,), lean=rnd.randint(-8, 8))
    # 轮廓光
    d.arc([size // 2 - int(size * 0.20), int(size * 0.18), size // 2 + int(size * 0.20), int(size * 0.58)], 200, 340, fill=ac + (150,), width=3)
    # 粒子
    for _ in range(28):
        x, y = rnd.randint(0, size), rnd.randint(0, size)
        r = rnd.choice([1, 1, 2, 2, 3])
        d.ellipse([x - r, y - r, x + r, y + r], fill=ac + (rnd.randint(40, 140),))
    img = Image.alpha_composite(img.convert("RGBA"), layer)

    draw = ImageDraw.Draw(img)
    f = font("serif-bold", int(size * 0.10))
    draw.text((size // 2, int(size * 0.86)), name, font=f, fill=ink, anchor="mm")
    draw.line([(int(size * 0.38), int(size * 0.92)), (int(size * 0.62), int(size * 0.92))], fill=ac + (180,), width=2)

    img = add_noise(img.convert("RGB"), "char:" + key, scale=4, alpha=10)
    add_vignette(img, 60)
    ImageDraw.Draw(img).ellipse([4, 4, size - 5, size - 5], outline=ac, width=3)
    return img


def character_art(name: str, title_text: str, key: str, size: tuple[int, int] = (900, 1200),
                  palette_index: int | None = None) -> Image.Image:
    top, bottom, accent, ink = palette_for(key, palette_index)
    w, h = size
    img = vertical_gradient(size, top, bottom, tilt=0.45)
    ac = hex_rgb(accent)
    add_glow(img, (int(w * 0.5), int(h * 0.32)), int(w * 0.46), accent, alpha=60)

    layer = Image.new("RGBA", size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    rnd = rng_for("art:" + key)
    # 大月轮
    mr = int(w * rnd.uniform(0.20, 0.26))
    mx, my = int(w * rnd.uniform(0.40, 0.62)), int(h * rnd.uniform(0.24, 0.32))
    d.ellipse([mx - mr, my - mr, mx + mr, my + mr], fill=hex_rgb(ink) + (30,), outline=ac + (110,), width=2)
    d.ellipse([mx - mr + 10, my - mr + 10, mx + mr - 10, my + mr - 10], outline=ac + (50,), width=1)
    # 远景横线（地平/屋檐）
    for i in range(3):
        y = int(h * (0.50 + i * 0.035))
        d.line([(int(w * 0.08), y), (int(w * 0.92), y)], fill=ac + (30 - i * 8,), width=1)
    # 人物剪影（居中偏下）
    draw_bust(d, w // 2, int(h * 0.40), int(h * 0.50), hex_rgb("#080c0e") + (235,), lean=rnd.randint(-12, 12))
    # 披风（三角）
    d.polygon([(w // 2, int(h * 0.58)), (int(w * 0.26), h), (int(w * 0.74), h)], fill=hex_rgb("#080c0e") + (215,))
    # 粒子与飘带
    for _ in range(40):
        x, y = rnd.randint(0, w), rnd.randint(0, h)
        r = rnd.choice([1, 1, 2, 2, 3, 4])
        d.ellipse([x - r, y - r, x + r, y + r], fill=ac + (rnd.randint(30, 120),))
    for i in range(2):
        pts = []
        x0 = int(w * (0.2 + i * 0.5))
        for k in range(24):
            pts.append((x0 + int(__import__("math").sin(k * 0.4 + i) * w * 0.06), int(h * (0.32 + k * 0.027))))
        d.line(pts, fill=ac + (40,), width=2)
    img = Image.alpha_composite(img.convert("RGBA"), layer)

    draw = ImageDraw.Draw(img)
    # 底部信息条
    bar_h = int(h * 0.115)
    img.alpha_composite(Image.new("RGBA", (w, bar_h), (5, 7, 9, 165)), (0, h - bar_h))
    draw = ImageDraw.Draw(img)
    nf = font("serif-bold", int(w * 0.062))
    draw.text((int(w * 0.07), h - int(bar_h * 0.72)), name, font=nf, fill=ink, anchor="la")
    if title_text:
        tf = font("sans-light", int(w * 0.028))
        draw.text((int(w * 0.07), h - int(bar_h * 0.30)), title_text, font=tf, fill=ac + (220,), anchor="la")
    draw.line([(int(w * 0.07), h - bar_h), (w - int(w * 0.07), h - bar_h)], fill=ac + (120,), width=2)

    img = add_noise(img.convert("RGB"), "art:" + key, scale=5, alpha=12)
    add_vignette(img, 62)
    rounded_frame(ImageDraw.Draw(img), size, 14, ac)
    return img


# ---- 输出 ----------------------------------------------------------------

@dataclass
class MediaImage:
    id: str
    key: str
    filename: str
    path: str
    data: bytes
    sha256: str
    width: int
    height: int


def media_id_for(key: str) -> str:
    """由内容 key 派生稳定的媒体 ID（MD + 32 位 hex）。"""
    return "MD" + hashlib.sha256(("yj-seed-media:" + key).encode("utf-8")).hexdigest()[:32]


def save_media(img: Image.Image, key: str, media_dir: str) -> MediaImage:
    mid = media_id_for(key)
    filename = mid + ".png"
    path = os.path.join(media_dir, filename)
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="PNG", optimize=False, compress_level=6)
    data = buf.getvalue()
    # 文件已存在时不重复写盘（内容确定性生成，字节一致）
    if not (os.path.exists(path) and os.path.getsize(path) == len(data)):
        os.makedirs(media_dir, exist_ok=True)
        with open(path, "wb") as fh:
            fh.write(data)
    return MediaImage(
        id=mid, key=key, filename=filename, path=path, data=data,
        sha256=hashlib.sha256(data).hexdigest(),
        width=img.width, height=img.height,
    )


