"use client";

// 内容合规确认弹窗：内容含链接/图片/媒体时，发布前由 useComplianceConfirm 弹出。
// 文案固定（产品要求），按钮：「再想想」= 阻止发布回到编辑；「内容合理」= 继续发布。
import { useId, useRef } from "react";
import Modal from "./Modal";

export interface ContentComplianceModalProps {
  open: boolean;
  /** 「再想想」/ 关闭 / ESC / 点遮罩 */
  onCancel: () => void;
  /** 「内容合理」 */
  onConfirm: () => void;
}

export default function ContentComplianceModal({ open, onCancel, onConfirm }: ContentComplianceModalProps) {
  const titleId = useId();
  const descId = useId();
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  return (
    <Modal
      open={open}
      onClose={onCancel}
      labelledBy={titleId}
      describedBy={descId}
      initialFocusRef={cancelRef}
      cardStyle={{ maxWidth: 520 }}
    >
      <div className="compliance-modal">
        <h3 className="compliance-modal-title" id={titleId}>
          内容合规确认
        </h3>
        <p className="compliance-modal-line" id={descId}>
          您好。已检测到您的输入含有链接或者是图片。
        </p>
        <p className="compliance-modal-line">请确认您发布的内容合法合规、不侵犯他人权益。</p>
        <p className="compliance-modal-agreement">
          既然您已经点击「内容合理」，即表示您保证上述内容合理合规；日后如查出问题，平台可以直接对该帖子或该用户账号进行处理，无需另行协商。
        </p>
        <div className="compliance-modal-actions">
          <button ref={cancelRef} type="button" className="compliance-modal-btn is-cancel" onClick={onCancel}>
            再想想
          </button>
          <button type="button" className="compliance-modal-btn is-confirm" onClick={onConfirm}>
            内容合理
          </button>
        </div>
      </div>
    </Modal>
  );
}
