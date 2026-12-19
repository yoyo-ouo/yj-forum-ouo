"use client";

// 合规确认 hook：检测链接/媒体 → 需要时弹 ContentComplianceModal → resolve 是否继续发布。
// 调用方式：
//   const { confirm, modal } = useComplianceConfirm();
//   if (!(await confirm(html))) return; // 用户点了「再想想」
//   ...并在组件内渲染 {modal}
// 约定：无风险内容直接 resolve(true)；同一内容指纹在本 hook 生命周期内确认后再次调用直接 true；
// 内容变化（指纹不同）需要重新确认。
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import ContentComplianceModal from "@/components/ui/ContentComplianceModal";
import { contentFingerprint, detectComplianceContent } from "@/lib/content-compliance";

interface PendingConfirm {
  fingerprint: string;
  resolve: (ok: boolean) => void;
}

export function useComplianceConfirm(): {
  confirm: (html: string) => Promise<boolean>;
  modal: ReactNode;
} {
  const [open, setOpen] = useState(false);
  // 本次 hook 生命周期内已确认过的内容指纹（内容变化则指纹变化，会重新确认）
  const confirmedRef = useRef<Set<string>>(new Set());
  const pendingRef = useRef<PendingConfirm | null>(null);

  const settle = useCallback((ok: boolean) => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    setOpen(false);
    if (!pending) return;
    if (ok) confirmedRef.current.add(pending.fingerprint);
    pending.resolve(ok);
  }, []);

  const confirm = useCallback((html: string): Promise<boolean> => {
    const { risky } = detectComplianceContent(html);
    if (!risky) return Promise.resolve(true);
    const fingerprint = contentFingerprint(html);
    if (confirmedRef.current.has(fingerprint)) return Promise.resolve(true);
    // 上一轮还没等到选择：按「再想想」收尾，避免旧 Promise 悬挂
    const prev = pendingRef.current;
    if (prev) {
      pendingRef.current = null;
      prev.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      pendingRef.current = { fingerprint, resolve };
      setOpen(true);
    });
  }, []);

  // 组件卸载时：未完成的确认按「再想想」收尾，避免调用方 Promise 悬挂
  useEffect(() => {
    return () => {
      const pending = pendingRef.current;
      pendingRef.current = null;
      pending?.resolve(false);
    };
  }, []);

  const modal = (
    <ContentComplianceModal
      open={open}
      onCancel={() => settle(false)}
      onConfirm={() => settle(true)}
    />
  );

  return { confirm, modal };
}
