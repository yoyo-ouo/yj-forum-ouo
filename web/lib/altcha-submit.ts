"use client";

// ALTCHA 提交辅助：统一「未启用 → undefined / 启用但未完成 → null（调用方中止提交并提示）」语义。

import type { AltchaWidgetHandle } from "@/components/AltchaWidget";

export async function prepareAltchaPayload(
  widget: AltchaWidgetHandle | null | undefined,
  onMissing?: () => void
): Promise<string | undefined | null> {
  if (!widget || !widget.isEnabled()) return undefined;
  const payload = await widget.ensurePayload();
  if (!payload) {
    onMissing?.();
    return null;
  }
  return payload;
}
