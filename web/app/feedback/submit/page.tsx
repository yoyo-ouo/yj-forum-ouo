"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useToast } from "@/components/Toast";
import { ApiException, miscApi } from "@/lib/api";
import { AltchaWidget, type AltchaWidgetHandle } from "@/components/AltchaWidget";

/** 提交反馈：游客也可提交，成功后引导去反馈中心查看 */
export default function FeedbackSubmitPage() {
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [steps, setSteps] = useState("");
  const [contact, setContact] = useState("");
  // 字段级错误（与输入框 aria-describedby 关联）与提交级错误
  const [titleError, setTitleError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const altchaRef = useRef<AltchaWidgetHandle>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const detailRef = useRef<HTMLTextAreaElement>(null);

  const prepareAltcha = async (): Promise<string | undefined | null> => {
    const widget = altchaRef.current;
    if (!widget || !widget.isEnabled()) return undefined;
    const payload = await widget.ensurePayload();
    return payload || null;
  };

  const submit = async () => {
    const nextTitleError = title.trim() ? "" : "请填写标题";
    const nextDetailError = detail.trim() ? "" : "请填写详细描述";
    setTitleError(nextTitleError);
    setDetailError(nextDetailError);
    setSubmitError("");
    if (nextTitleError || nextDetailError) {
      toast("请填写标题与详细描述", "warning");
      // 聚焦首个未填写的必填项，读屏会同时朗读其错误提示
      if (nextTitleError) titleRef.current?.focus();
      else detailRef.current?.focus();
      return;
    }
    setSubmitting(true);
    const altcha = await prepareAltcha();
    if (altcha === null) {
      const msg = "请先完成人机验证";
      setSubmitError(msg);
      toast(msg, "warning");
      setSubmitting(false);
      return;
    }
    try {
      await miscApi.reportBug({
        title: title.trim(),
        detail: detail.trim(),
        steps: steps.trim(),
        contact: contact.trim(),
        page_url: window.location.href,
      }, altcha || undefined);
      altchaRef.current?.reset();
      setDone(true);
    } catch (e) {
      const msg = e instanceof ApiException ? e.message : "提交失败，请稍后重试";
      setSubmitError(msg);
      toast(msg, "error");
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <div className="forum-container feedback-submit-page">
        <div className="feedback-success">
          <i className="fa fa-check-circle feedback-success-icon" aria-hidden="true"></i>
          <h1 className="feedback-success-title">提交成功，感谢反馈！</h1>
          <p className="feedback-success-text">我们会尽快查看处理，处理进度会公开展示在反馈中心。</p>
          <div className="feedback-success-actions">
            <Link className="forum-create-btn" href="/feedback">去反馈中心看看</Link>
            <button
              type="button"
              className="feedback-secondary-btn"
              onClick={() => {
                setTitle("");
                setDetail("");
                setSteps("");
                setContact("");
                setTitleError("");
                setDetailError("");
                setSubmitError("");
                setDone(false);
              }}
            >
              再提交一条
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="forum-container feedback-submit-page">
      <div className="forum-header">
        <h1 className="forum-title">提交反馈</h1>
        <p className="forum-subtitle">无需登录也可提交，展示不会披露您的身份</p>
      </div>

      <div className="feedback-form">
        <label className="feedback-form-label" htmlFor="feedback-title">
          标题 <span className="feedback-required" aria-hidden="true">*</span>
          <span className="sr-only">（必填）</span>
        </label>
        <input
          id="feedback-title"
          ref={titleRef}
          className="feedback-form-input"
          placeholder="一句话描述问题或建议"
          maxLength={200}
          required
          aria-required="true"
          aria-invalid={titleError ? true : undefined}
          aria-describedby={titleError ? "feedback-title-error" : undefined}
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            if (titleError) setTitleError("");
          }}
        />
        {titleError && (
          <p className="feedback-form-error" id="feedback-title-error" role="alert">
            {titleError}
          </p>
        )}

        <label className="feedback-form-label" htmlFor="feedback-detail">
          详细描述 <span className="feedback-required" aria-hidden="true">*</span>
          <span className="sr-only">（必填）</span>
        </label>
        <textarea
          id="feedback-detail"
          ref={detailRef}
          className="feedback-form-input feedback-form-textarea"
          placeholder="请尽量描述清楚：你期望的结果与实际发生的情况"
          rows={6}
          maxLength={5000}
          required
          aria-required="true"
          aria-invalid={detailError ? true : undefined}
          aria-describedby={detailError ? "feedback-detail-error" : undefined}
          value={detail}
          onChange={(e) => {
            setDetail(e.target.value);
            if (detailError) setDetailError("");
          }}
        />
        {detailError && (
          <p className="feedback-form-error" id="feedback-detail-error" role="alert">
            {detailError}
          </p>
        )}

        <label className="feedback-form-label" htmlFor="feedback-steps">
          复现步骤 <span className="feedback-form-optional">（选填）</span>
        </label>
        <textarea
          id="feedback-steps"
          className="feedback-form-input feedback-form-textarea"
          placeholder="例如：1. 打开首页；2. 点击……；3. 出现……"
          rows={4}
          maxLength={3000}
          value={steps}
          onChange={(e) => setSteps(e.target.value)}
        />

        <label className="feedback-form-label" htmlFor="feedback-contact">
          联系方式 <span className="feedback-form-optional">（选填，仅管理员可见）</span>
        </label>
        <input
          id="feedback-contact"
          className="feedback-form-input"
          placeholder="邮箱 / QQ 等，便于必要时与你联系"
          maxLength={200}
          value={contact}
          onChange={(e) => setContact(e.target.value)}
        />

        <AltchaWidget ref={altchaRef} onError={(message) => toast(message, "warning")} />
        {submitError && (
          <p className="feedback-form-error feedback-submit-error" id="feedback-submit-error" role="alert">
            {submitError}
          </p>
        )}
        <button
          className="feedback-submit-btn"
          type="button"
          disabled={submitting}
          aria-busy={submitting}
          aria-describedby={submitError ? "feedback-submit-error" : undefined}
          onClick={submit}
        >
          {submitting ? "提交中..." : "提交反馈"}
        </button>
      </div>
    </div>
  );
}
