"use client";

// 通用表单弹窗壳：基于 Modal 统一标题（图标/附加操作）、内容与底部按钮区（取消/提交 + busy 文案）。

import { useId, type CSSProperties, type ReactNode, type RefObject } from "react";
import Modal from "./Modal";

export interface FormDialogAction {
  label: string;
  onClick: () => void;
  /** cancel=次要按钮（report-cancel）；submit=主按钮（report-submit，默认） */
  variant?: "cancel" | "submit";
  /** 处理中：置为 disabled 并显示 busyLabel（缺省保持 label） */
  busy?: boolean;
  busyLabel?: string;
  disabled?: boolean;
  /** 提交类按钮是否输出 aria-busy（默认 busy 时输出） */
  ariaBusy?: boolean;
}

export interface FormDialogProps {
  open?: boolean;
  onClose: () => void;
  title: ReactNode;
  /** FontAwesome 图标类名（可选） */
  icon?: string;
  /** 标题右侧附加操作（如资料弹窗的「编辑」按钮） */
  titleExtra?: ReactNode;
  titleClassName?: string;
  children: ReactNode;
  /** 标准按钮区（取消/提交）；不传则不渲染按钮区 */
  actions?: FormDialogAction[];
  /** 追加到 report-actions 的类名（如 guild-apply-actions） */
  actionsClassName?: string;
  cardStyle?: CSSProperties;
  closeable?: boolean;
  lockScroll?: boolean;
  labelledBy?: string;
  describedBy?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
}

export default function FormDialog({
  open = true,
  onClose,
  title,
  icon,
  titleExtra,
  titleClassName,
  children,
  actions,
  actionsClassName,
  cardStyle,
  closeable = true,
  lockScroll = true,
  labelledBy,
  describedBy,
  initialFocusRef,
}: FormDialogProps) {
  const generatedId = useId();
  const headingId = labelledBy ?? generatedId;
  const titleContent = (
    <>
      {icon && <i className={`fa ${icon}`} aria-hidden="true"></i>}
      {icon ? " " : null}
      {title}
    </>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      cardStyle={cardStyle}
      closeable={closeable}
      lockScroll={lockScroll}
      labelledBy={headingId}
      describedBy={describedBy}
      initialFocusRef={initialFocusRef}
    >
      <h3 id={headingId} className={`donate-title${titleClassName ? ` ${titleClassName}` : ""}`}>
        <span className="form-dialog-title-main">{titleContent}</span>
        {titleExtra}
      </h3>
      {children}
      {actions && actions.length > 0 && (
        <div className={`report-actions${actionsClassName ? ` ${actionsClassName}` : ""}`}>
          {actions.map((action, index) => {
            const isCancel = action.variant === "cancel";
            const busy = !!action.busy;
            const showBusy = busy && !!action.busyLabel;
            return (
              <button
                key={`${action.label}-${index}`}
                type="button"
                className={isCancel ? "report-cancel" : "report-submit"}
                disabled={busy || !!action.disabled}
                aria-busy={!isCancel && (action.ariaBusy ?? busy) ? true : undefined}
                onClick={action.onClick}
              >
                {showBusy ? action.busyLabel : action.label}
              </button>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
