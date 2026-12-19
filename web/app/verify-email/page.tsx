"use client";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useStore } from "@/lib/store";

function VerifyInner() {
  const params = useSearchParams();
  const { userId } = useStore();
  const token = params.get("token") || "";
  const [status, setStatus] = useState<"loading" | "ok" | "fail">("loading");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetch(`${process.env.NEXT_PUBLIC_API_BASE || ""}/ov2/api/auth/verify-token?token=${encodeURIComponent(token)}&type=email_verify`, { credentials: "include" })
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (d.success) { setStatus("ok"); setMsg("邮箱验证成功！"); }
        else { setStatus("fail"); setMsg("验证失败或链接已过期"); }
      })
      .catch(() => {
        if (cancelled) return;
        setStatus("fail");
        setMsg("验证失败或链接已过期");
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  // 缺少 token 时直接展示失败态（派生值，无需在 effect 里同步 setState）
  const shownStatus = !token ? "fail" : status;
  const shownMsg = !token ? "缺少验证 token" : msg;

  return (
    <>
      <div className="verify-container">
        {shownStatus === "loading" && <div className="post-loading" role="status">验证中...</div>}
        {shownStatus === "ok" && (
          <div className="verify-card success" role="status">
            <div className="verify-icon" aria-hidden="true">
              <i className="fa fa-check-circle" aria-hidden="true"></i>
            </div>
            <h1>验证成功</h1>
            <p>{shownMsg} 您的邮箱已成功验证，感谢您的使用！</p>
            <Link className="verify-btn" href={userId ? `/users/${userId}` : "/auth"}>
              {userId ? "返回个人主页" : "返回登录"}
            </Link>
          </div>
        )}
        {shownStatus === "fail" && (
          <div className="verify-card failed" role="alert">
            <div className="verify-icon" aria-hidden="true">
              <i className="fa fa-times-circle" aria-hidden="true"></i>
            </div>
            <h1>验证失败</h1>
            <p>{shownMsg} 验证链接已过期或无效，请重新操作。</p>
            <Link className="verify-btn" href="/auth">返回登录</Link>
          </div>
        )}
      </div>
    </>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<div role="status" style={{ textAlign: "center", padding: 40 }}>加载中...</div>}>
      <VerifyInner />
    </Suspense>
  );
}
