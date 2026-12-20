"use client";

// 图片上传公共工具：统一服务端允许的图片类型/体积校验与媒体上传入口。

import { mediaApi } from "@/lib/api";

export const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export interface ImageValidationOptions {
  /** 允许的 MIME 类型；传 null 跳过类型校验 */
  allowedTypes?: readonly string[] | null;
  maxBytes?: number;
}

/** 校验图片文件；合法返回 null，否则返回用户可见错误文案 */
export function validateImageFile(file: File, options: ImageValidationOptions = {}): string | null {
  const { allowedTypes = ALLOWED_IMAGE_TYPES, maxBytes = MAX_IMAGE_BYTES } = options;
  if (allowedTypes && !allowedTypes.includes(file.type)) return "仅支持 PNG/JPG/WebP/GIF 图片";
  if (file.size > maxBytes) return "图片大小不能超过 10MB";
  return null;
}

/** 上传图片到媒体服务（发布/评论/角色/私信/期刊等 scene） */
export async function uploadImageFile(file: File, scene: string) {
  return mediaApi.upload(file, scene);
}
