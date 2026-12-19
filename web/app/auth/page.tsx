"use client";

import { useState, useEffect, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { AuthInput } from "@/components/ui/AuthInput";
import Modal from "@/components/ui/Modal";
import { AltchaWidget, type AltchaWidgetHandle } from "@/components/AltchaWidget";
import { useToast, ToastType } from "@/components/Toast";
import { authApi, ApiException, apiErrorMessage, featureErrorMessage } from "@/lib/api";
import { useStore } from "@/lib/store";

type Mode = "login" | "register" | "forgot";

function LoginInner() {
  const router = useRouter();
  const params = useSearchParams();
  const { refreshUser } = useStore();
  const { toast } = useToast();
  const [mode, setMode] = useState<Mode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [code, setCode] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [pwdMatch, setPwdMatch] = useState<"" | "ok" | "no">("");
  // 隐私政策与服务条款勾选（默认不勾选）；未勾选时先弹窗确认
  const [agreed, setAgreed] = useState(false);
  // 表单级错误（接口失败时在提交按钮附近行内展示，与 toast 同步）
  const [formError, setFormError] = useState("");
  const [agreePrompt, setAgreePrompt] = useState(false);
  const [pendingAction, setPendingAction] = useState<"login" | "register" | null>(null);
  const altchaRef = useRef<AltchaWidgetHandle>(null);

  // URL ?mode=reset&token= 兼容：带 token 的旧链接跳转到重置链接页；仅 mode=reset 时落到忘记密码
  const modeParam = params.get("mode");
  const tokenParam = params.get("token");
  // 是否由用户手动切过模式；未切过时以 URL 为准（避免 effect 内同步 setState 引发级联渲染）
  const [modePicked, setModePicked] = useState(false);
  const activeMode: Mode = modePicked ? mode : modeParam === "reset" && !tokenParam ? "forgot" : "login";
  useEffect(() => {
    if (modeParam === "reset" && tokenParam) {
      router.replace(`/reset-password?token=${encodeURIComponent(tokenParam)}`);
    }
  }, [modeParam, tokenParam, router]);

  useEffect(() => {
    if (countdown <= 0) return;
    const t = setInterval(() => setCountdown((c) => c - 1), 1000);
    return () => clearInterval(t);
  }, [countdown]);

  const showMsg = (m: string, type: ToastType = "error") => toast(m, type);

  // ALTCHA 未启用（或组件未渲染）返回 undefined，提交体不带 altcha；
  // 启用但未完成验证返回 null 并提示；完成则返回 payload。
  const prepareAltcha = async (): Promise<string | undefined | null> => {
    const widget = altchaRef.current;
    if (!widget || !widget.isEnabled()) return undefined;
    const payload = await widget.ensurePayload();
    if (!payload) {
      showMsg("请先完成人机验证", "warning");
      return null;
    }
    return payload;
  };

  const errorText = (e: unknown, fallback: string) => {
    const featureText = featureErrorMessage(e);
    if (featureText) return featureText;
    if (e instanceof ApiException && e.message === "CAPTCHA_REQUIRED") return "请先完成人机验证";
    return apiErrorMessage(e, fallback);
  };

  // 实际登录（协议确认后直接调用，避免重复弹窗）
  const doLogin = async () => {
    if (busy) return;
    if (!name || !password) return showMsg("请输入账号和密码", "warning");
    setFormError("");
    setBusy(true);
    const altcha = await prepareAltcha();
    if (altcha === null) {
      setBusy(false);
      return;
    }
    try {
      const r = await authApi.login(name, password, remember, altcha);
      await refreshUser();
      router.push(`/users/${r.id}`);
    } catch (e) {
      const msg = errorText(e, "登录失败");
      setFormError(msg);
      showMsg(msg);
    } finally {
      setBusy(false);
      altchaRef.current?.reset();
    }
  };

  const sendRegisterCode = async () => {
    if (busy) return;
    if (!email) return showMsg("请输入邮箱", "warning");
    setFormError("");
    setBusy(true);
    const altcha = await prepareAltcha();
    if (altcha === null) {
      setBusy(false);
      return;
    }
    try {
      await authApi.sendRegisterCode(email, altcha);
      showMsg("验证码已发送，请查收邮箱", "success");
      setCountdown(60);
    } catch (e) {
      const msg = errorText(e, "发送失败");
      setFormError(msg);
      showMsg(msg);
    } finally {
      setBusy(false);
      altchaRef.current?.reset();
    }
  };

  const doRegister = async () => {
    if (busy) return;
    if (!name || !email || !password || !code) return showMsg("请填写完整信息", "warning");
    if (password.length < 8) return showMsg("密码至少8位", "warning");
    if (password !== password2) return showMsg("两次密码不一致", "warning");
    setFormError("");
    setBusy(true);
    const altcha = await prepareAltcha();
    if (altcha === null) {
      setBusy(false);
      return;
    }
    try {
      const r = await authApi.register(name, email, password, code, altcha);
      await refreshUser();
      // 注册成功直接落到个人中心：OC 引导弹窗在那里一次性弹出
      if (r?.id) router.push(`/users/${r.id}`);
      else router.push("/");
    } catch (e) {
      const msg = errorText(e, "注册失败");
      setFormError(msg);
      showMsg(msg);
    } finally {
      setBusy(false);
      altchaRef.current?.reset();
    }
  };

  // 未勾选协议时先弹窗确认；确认后自动勾选并继续刚才的操作
  const requireAgreement = (action: "login" | "register") => {
    if (agreed) return true;
    setPendingAction(action);
    setAgreePrompt(true);
    return false;
  };

  const login = () => {
    if (requireAgreement("login")) void doLogin();
  };

  const register = () => {
    if (requireAgreement("register")) void doRegister();
  };

  const confirmAgreement = () => {
    setAgreed(true);
    setAgreePrompt(false);
    const action = pendingAction;
    setPendingAction(null);
    if (action === "login") void doLogin();
    else if (action === "register") void doRegister();
  };

  const dismissAgreement = () => {
    setAgreePrompt(false);
    setPendingAction(null);
  };

  const sendResetLink = async () => {
    if (busy) return;
    if (!email) return showMsg("请输入邮箱", "warning");
    setFormError("");
    setBusy(true);
    const altcha = await prepareAltcha();
    if (altcha === null) {
      setBusy(false);
      return;
    }
    try {
      await authApi.sendResetLink(email, altcha);
      showMsg("重置链接已发送至邮箱（若邮箱存在），10 分钟内有效、最多可打开 3 次，请前往邮箱查收", "success");
    } catch (e) {
      const msg = errorText(e, "发送失败");
      setFormError(msg);
      showMsg(msg);
    } finally {
      setBusy(false);
      altchaRef.current?.reset();
    }
  };

  const switchMode = (m: Mode) => {
    setModePicked(true);
    setMode(m);
    setPwdMatch("");
    setFormError("");
  };

  // 登录 / 注册 / 发码 / 找回密码共用同一个 ALTCHA（仅当前模式挂载）。
  const altchaWidget = (
    <AltchaWidget ref={altchaRef} onError={(message) => showMsg(message, "warning")} />
  );

  return (
    <div className="auth-container">
      <div className="auth-card">
        <div className="auth-tabs">
          <button type="button" className={`auth-tab ${activeMode === "login" ? "active" : ""}`} data-tab="login" aria-pressed={activeMode === "login"} onClick={() => switchMode("login")}>登录</button>
          <button type="button" className={`auth-tab ${activeMode === "register" ? "active" : ""}`} data-tab="register" aria-pressed={activeMode === "register"} onClick={() => switchMode("register")}>注册</button>
        </div>

        {activeMode === "login" && (
          <form
            className="auth-form"
            id="loginForm"
            noValidate
            onSubmit={(e) => { e.preventDefault(); login(); }}
          >
            <div className="auth-header">
              <h1>欢迎回来</h1>
              <p>登录您的妖精论坛账号</p>
            </div>
            <AuthInput icon="user" label="用户名或邮箱" autoComplete="username" placeholder="用户名或邮箱" value={name} onChange={setName} />
            <AuthInput icon="lock" type="password" label="密码" autoComplete="current-password" placeholder="密码" value={password} onChange={setPassword} />
            <div className="auth-options">
              <label className="remember-me">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                <span>记住我</span>
              </label>
              <button type="button" className="forgot-password" onClick={() => switchMode("forgot")}>忘记密码？</button>
            </div>
            <label className="auth-agree">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              <span>
                我已阅读并同意
                <Link href="/privacy" target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>《隐私政策》</Link>
                和
                <Link href="/terms" target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>《服务条款》</Link>
              </span>
            </label>
            {altchaWidget}
            {formError && <p className="auth-error" role="alert">{formError}</p>}
            <button type="submit" className="auth-btn primary" disabled={busy} aria-busy={busy}>{busy ? "登录中..." : "登录"}</button>
          </form>
        )}

        {activeMode === "register" && (
          <form
            className="auth-form"
            id="registerForm"
            noValidate
            onSubmit={(e) => { e.preventDefault(); register(); }}
          >
            <div className="auth-header">
              <h1>加入我们</h1>
              <p>创建您的妖精论坛账号</p>
            </div>
            <AuthInput icon="user" label="用户名" autoComplete="username" placeholder="用户名（2-20个字符）" value={name} onChange={setName} />
            <AuthInput icon="envelope" type="email" label="邮箱" autoComplete="email" placeholder="邮箱" value={email} onChange={setEmail} />
            <AuthInput
              icon="lock"
              type="password"
              label="密码"
              autoComplete="new-password"
              placeholder="密码（至少8位，含字母和数字）"
              value={password}
              onChange={(v) => { setPassword(v); setPwdMatch(password2 && v === password2 ? "ok" : password2 ? "no" : ""); }}
            />
            <AuthInput
              icon="lock"
              type="password"
              label="确认密码"
              autoComplete="new-password"
              placeholder="确认密码"
              value={password2}
              onChange={(v) => { setPassword2(v); setPwdMatch(password && v === password ? "ok" : v ? "no" : ""); }}
              ariaInvalid={pwdMatch === "no"}
              ariaDescribedBy={pwdMatch === "no" ? "register-pwd-error" : undefined}
            />
            <div className="auth-input-group auth-code-group">
              <span className="auth-icon" aria-hidden="true"><i className="fa fa-shield" aria-hidden="true"></i></span>
              <input
                id="register-code"
                type="text"
                placeholder="验证码（6位数字）"
                maxLength={6}
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="one-time-code"
                aria-label="邮箱验证码"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
              <button type="button" className="auth-btn code-btn" disabled={busy || countdown > 0} onClick={sendRegisterCode}>
                {countdown > 0 ? `${countdown}s` : "获取验证码"}
              </button>
            </div>
            <label className="auth-agree">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              <span>
                我已阅读并同意
                <Link href="/privacy" target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>《隐私政策》</Link>
                和
                <Link href="/terms" target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>《服务条款》</Link>
              </span>
            </label>
            {altchaWidget}
            {formError && <p className="auth-error" role="alert">{formError}</p>}
            <button type="submit" className="auth-btn primary" disabled={busy} aria-busy={busy}>{busy ? "注册中..." : "注册"}</button>
            <div id="register-pwd-error" className="auth-error" role="alert">{pwdMatch === "no" ? "❌ 两次密码不一致" : pwdMatch === "ok" ? "✅ 密码一致" : ""}</div>
          </form>
        )}

        {activeMode === "forgot" && (
          <form
            className="auth-form"
            id="forgotPasswordForm"
            noValidate
            onSubmit={(e) => { e.preventDefault(); void sendResetLink(); }}
          >
            <div className="auth-header">
              <h1>重置密码</h1>
              <p>输入注册邮箱，我们将发送重置链接</p>
            </div>
            <AuthInput icon="envelope" type="email" label="注册邮箱" autoComplete="email" placeholder="注册邮箱" value={email} onChange={setEmail} />
            {altchaWidget}
            {formError && <p className="auth-error" role="alert">{formError}</p>}
            <button type="submit" className="auth-btn primary" disabled={busy} aria-busy={busy}>{busy ? "发送中..." : "发送重置链接"}</button>
            <button type="button" className="auth-btn secondary" style={{ marginTop: 12, background: "var(--color-bg-icon)", color: "var(--color-text-secondary)" }} onClick={() => switchMode("login")}>返回登录</button>
          </form>
        )}

        <div className="auth-footer">
          <p>
            请妥善保管账号与密码，不要与他人共享；详情见<Link href="/privacy">隐私政策</Link>与
            <Link href="/terms">服务条款</Link>。
          </p>
        </div>
      </div>

      <Modal
        open={agreePrompt}
        onClose={dismissAgreement}
        lockScroll
        cardClassName="donate-card auth-agree-card"
        labelledBy="auth-agree-title"
      >
        <h3 className="auth-agree-title" id="auth-agree-title">
          <i className="fa fa-shield" aria-hidden="true"></i> 同意隐私政策与服务条款
        </h3>
        <p className="auth-agree-text">
          继续即表示你已阅读并同意<Link href="/privacy" target="_blank" rel="noopener noreferrer">《隐私政策》</Link>与
          <Link href="/terms" target="_blank" rel="noopener noreferrer">《服务条款》</Link>
          ，我们只会按照上述文件说明的方式收集与使用信息。
        </p>
        <div className="auth-agree-actions">
          <button type="button" className="auth-btn auth-agree-cancel" onClick={dismissAgreement}>
            不同意
          </button>
          <button type="button" className="auth-btn primary" onClick={confirmAgreement}>
            同意并继续
          </button>
        </div>
      </Modal>
    </div>
  );
}

export default function LoginPage() {
  return (
    <>
      <Suspense fallback={<div style={{ textAlign: "center", padding: 40 }}>加载中...</div>}>
        <LoginInner />
      </Suspense>
    </>
  );
}
