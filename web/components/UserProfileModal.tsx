"use client";

import { useEffect, useRef, useState } from "react";
import Modal from "./ui/Modal";
import FormDialog from "./ui/FormDialog";
import ChoiceGroup from "./ui/ChoiceGroup";
import { UserAvatar } from "./ui/UserAvatar";
import { userApi, User, ApiException } from "@/lib/api";
import { useToast } from "./Toast";
import { ageDisplay } from "@/lib/constants";
import { validateImageFile } from "@/lib/image-upload";

/**
 * 用户资料弹窗（对齐 legacy ShowUserProfileDetail / ShowUserProfileEdit）：
 * - 详情：用户名/年龄/性别/注册时间（本人额外显示编辑按钮）
 * - 编辑：头像（URL 或上传）/用户名/简介/性别/出生日期
 */
export default function UserProfileModal({
  profile,
  isSelf,
  onClose,
  onSaved,
  initialMode = "detail",
}: {
  profile: User;
  isSelf: boolean;
  onClose: () => void;
  onSaved: () => void;
  /** 初始模式：移动端「编辑」按钮直接打开编辑态 */
  initialMode?: "detail" | "edit";
}) {
  const { toast } = useToast();
  const [mode, setMode] = useState<"detail" | "edit">(initialMode);
  const [name, setName] = useState(profile.name || "");
  const [intro, setIntro] = useState(profile.intro || "");
  const [region, setRegion] = useState(profile.region || "");
  const [avatar, setAvatar] = useState(profile.avatar || "");
  const [avatarTab, setAvatarTab] = useState<"url" | "upload">("url");
  const [gender, setGender] = useState<number>(profile.gender ?? 0);
  const [birthday, setBirthday] = useState<{ y: string; m: string; d: string }>(() => {
    const a = profile.age || "";
    if (/^\d{8}$/.test(a)) return { y: a.slice(0, 4), m: a.slice(4, 6), d: a.slice(6, 8) };
    return { y: "", m: "", d: "" };
  });
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [showCalendar, setShowCalendar] = useState(false);
  const [calView, setCalView] = useState<{ y: number; m: number }>(() => ({ y: new Date().getFullYear(), m: new Date().getMonth() + 1 }));
  const fileRef = useRef<HTMLInputElement>(null);

  // 详情 → 编辑切换时「编辑」按钮被卸载，主动把焦点移到首个输入框，避免焦点掉到 body
  useEffect(() => {
    if (mode !== "edit") return;
    const timer = window.setTimeout(() => {
      document.getElementById("profile-name")?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [mode]);

  const toggleCalendar = () => {
    if (!showCalendar) {
      setCalView({ y: parseInt(birthday.y, 10) || new Date().getFullYear(), m: parseInt(birthday.m, 10) || new Date().getMonth() + 1 });
    }
    setShowCalendar(!showCalendar);
  };

  const stepCalMonth = (delta: number) => {
    setCalView((v) => {
      let m = v.m + delta;
      let y = v.y;
      if (m < 1) { m = 12; y -= 1; }
      if (m > 12) { m = 1; y += 1; }
      return { y, m };
    });
  };

  const stepYear = (delta: number) => {
    setBirthday((b) => {
      const cur = parseInt(b.y, 10) || new Date().getFullYear();
      return { ...b, y: String(Math.max(1900, cur + delta)) };
    });
  };

  const doSave = async () => {
    if (saving) return;
    const cleanName = name.trim();
    if (cleanName.length < 2 || cleanName.length > 20) {
      toast("用户名需2-20个字符", "error");
      return;
    }
    const { y, m, d } = birthday;
    const ym = parseInt(m, 10);
    const yd = parseInt(d, 10);
    let bd = "";
    if (y || m || d) {
      if (!/^\d{4}$/.test(y) || !ym || !yd || ym < 1 || ym > 12 || yd < 1 || yd > 31) {
        toast("请检查出生日期", "error");
        return;
      }
      bd = `${y}${String(ym).padStart(2, "0")}${String(yd).padStart(2, "0")}`;
    }
    const payload: Record<string, unknown> = {};
    if (cleanName !== profile.name) payload.Name = cleanName;
    if (intro !== (profile.intro || "")) payload.intro = intro;
    if (region.trim() !== (profile.region || "")) payload.region = region.trim();
    if (gender !== (profile.gender ?? 0)) payload.gender = gender;
    if (bd !== (profile.age || "")) payload.age = bd;
    const avatarVal = avatar.trim();
    if (avatarVal !== (profile.avatar || "")) payload.avatar = avatarVal;
    if (Object.keys(payload).length === 0) {
      toast("未修改任何内容", "info");
      return;
    }
    setSaving(true);
    try {
      await userApi.updateMe(payload);
      toast("保存成功", "success");
      onSaved();
      onClose();
    } catch (e) {
      toast(e instanceof ApiException ? e.message : "保存失败", "error");
      setSaving(false);
    }
  };

  const onUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    const validationError = validateImageFile(f, { allowedTypes: null });
    if (validationError) {
      toast(validationError, "error");
      return;
    }
    setUploading(true);
    try {
      const r = await userApi.uploadAvatar(f);
      setAvatar(r.avatar);
      toast("头像已上传，点击保存后生效", "success");
    } catch (err) {
      toast(err instanceof ApiException ? err.message : "上传失败", "error");
    } finally {
      setUploading(false);
    }
  };

  return (
    <>
      <FormDialog
        onClose={onClose}
        title={mode === "detail" ? "个人详情" : "编辑信息"}
        icon={mode === "detail" ? "fa-id-card-o" : "fa-pencil"}
        titleClassName={mode === "detail" ? "profile-modal-title" : undefined}
        titleExtra={
          mode === "detail" && isSelf ? (
            <button type="button" className="profile-detail-edit-btn" onClick={() => setMode("edit")}>
              <i className="fa fa-pencil" aria-hidden="true"></i> 编辑
            </button>
          ) : undefined
        }
        cardStyle={{ maxWidth: 440 }}
        closeable={mode !== "detail"}
        lockScroll
      >
      {mode === "detail" ? (
        <>
          <div className="profile-modal-body">
            <div className="profile-detail-row"><span className="label">用户名</span><span className="value Username">{profile.name}</span></div>
            <div className="profile-detail-row"><span className="label">年龄</span><span className="value">{ageDisplay(profile.age)}</span></div>
            <div className="profile-detail-row"><span className="label">性别</span><span className="value">{profile.gender === 1 ? "男" : profile.gender === 2 ? "女" : "保密"}</span></div>
            <div className="profile-detail-row"><span className="label">地区</span><span className="value">{profile.region || "-"}</span></div>
            <div className="profile-detail-row"><span className="label">注册时间</span><span className="value">{profile.created_at ? new Date(profile.created_at).toLocaleDateString("zh-CN") : "-"}</span></div>
          </div>
        </>
      ) : (
        <>
          <div className="profile-modal-body">
            <div className="profile-edit-form">
              <div className="profile-edit-group">
                <label htmlFor="profile-avatar-url">头像</label>
                <div className="profile-avatar-edit">
                  <div className="profile-avatar-preview">
                    <UserAvatar
                      src={avatar || "/assets/img/favicon.png"}
                      alt="头像预览"
                      fallbackClassName=""
                      loading="eager"
                    />
                  </div>
                  <div className="profile-avatar-fields">
                    <input id="profile-avatar-url" className="profile-edit-input" value={avatar} onChange={(e) => setAvatar(e.target.value)} placeholder="输入头像图片URL" />
                    <div className="profile-avatar-switch-row">
                      <button
                        type="button"
                        className="profile-avatar-switch-btn"
                        aria-expanded={avatarTab === "upload"}
                        aria-controls={avatarTab === "upload" ? "profile-avatar-upload-area" : undefined}
                        onClick={() => setAvatarTab(avatarTab === "upload" ? "url" : "upload")}
                      >
                        <i className={`fa ${avatarTab === "upload" ? "fa-link" : "fa-upload"}`} aria-hidden="true"></i>
                        {avatarTab === "upload" ? "使用URL" : "上传本地图片"}
                      </button>
                    </div>
                  </div>
                </div>
                {avatarTab === "upload" && (
                  <button
                    type="button"
                    id="profile-avatar-upload-area"
                    className="profile-avatar-upload-area"
                    disabled={uploading}
                    aria-busy={uploading || undefined}
                    onClick={() => fileRef.current?.click()}
                  >
                    {uploading ? (
                      <>
                        <i className="fa fa-spinner fa-spin" aria-hidden="true"></i>
                        <span>上传中...</span>
                        <span className="profile-avatar-upload-hint">正在压缩为 400x400</span>
                      </>
                    ) : (
                      <>
                        <i className="fa fa-cloud-upload" aria-hidden="true"></i>
                        <span>点击选择图片</span>
                        <span className="profile-avatar-upload-hint">支持 JPG/PNG/WebP，将压缩为400x400</span>
                      </>
                    )}
                  </button>
                )}
                <input ref={fileRef} type="file" accept="image/*" aria-label="选择头像文件" style={{ display: "none" }} onChange={onUpload} />
              </div>
              <div className="profile-edit-group">
                <label htmlFor="profile-name">用户名</label>
                <input id="profile-name" className="profile-edit-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={20} placeholder="2-20个字符" />
              </div>
              <div className="profile-edit-group">
                <label htmlFor="profile-intro">简介</label>
                <textarea id="profile-intro" className="profile-edit-input profile-edit-textarea" value={intro} onChange={(e) => setIntro(e.target.value)} rows={3} placeholder="这个人很懒，什么都没留下~" maxLength={200} />
              </div>
              <div className="profile-edit-group">
                <label htmlFor="profile-region">地区</label>
                <input
                  id="profile-region"
                  className="profile-edit-input"
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  maxLength={50}
                  placeholder="例如：龙游、兰溪"
                  aria-describedby="profile-region-hint"
                />
                <div className="profile-edit-hint" id="profile-region-hint">常驻地区（公开）：现实城市或作品地名均可，50 字以内，可留空</div>
              </div>
              <div className="profile-edit-group">
                <label id="profile-gender-label">性别</label>
                <ChoiceGroup
                  className="profile-gender-options"
                  labelledBy="profile-gender-label"
                  itemClassName="profile-gender-opt"
                  /* 旧实现里非 1/2 的值都视为「保密」，保持同口径 */
                  value={gender === 1 ? 1 : gender === 2 ? 2 : 0}
                  onChange={setGender}
                  options={[
                    {
                      key: 1,
                      label: (
                        <>
                          <i className="fa fa-mars" aria-hidden="true"></i> 男
                        </>
                      ),
                    },
                    {
                      key: 2,
                      label: (
                        <>
                          <i className="fa fa-venus" aria-hidden="true"></i> 女
                        </>
                      ),
                    },
                    {
                      key: 0,
                      label: (
                        <>
                          <i className="fa fa-user" aria-hidden="true"></i> 保密
                        </>
                      ),
                    },
                  ]}
                />
              </div>
              <div className="profile-edit-group" role="group" aria-labelledby="profile-birthday-label">
                <label id="profile-birthday-label" htmlFor="profile-birth-year">出生日期</label>
                <div className="profile-birthday-row">
                  <div className="profile-birthday-picker">
                    <button type="button" className="bp-arrow" onClick={() => stepYear(-1)} title="上一年" aria-label="上一年"><i className="fa fa-chevron-left" aria-hidden="true"></i></button>
                    <input id="profile-birth-year" className="bp-year" value={birthday.y} placeholder="1996" maxLength={4} inputMode="numeric" onChange={(e) => setBirthday((b) => ({ ...b, y: e.target.value.replace(/\D/g, "") }))} />
                    <button type="button" className="bp-arrow" onClick={() => stepYear(1)} title="下一年" aria-label="下一年"><i className="fa fa-chevron-right" aria-hidden="true"></i></button>
                    <span className="bp-sep" aria-hidden="true">-</span>
                    <label htmlFor="profile-birth-month" className="sr-only">出生月份</label>
                    <input id="profile-birth-month" className="bp-month" value={birthday.m} placeholder="01" maxLength={2} inputMode="numeric" onChange={(e) => setBirthday((b) => ({ ...b, m: e.target.value.replace(/\D/g, "") }))} />
                    <span className="bp-sep" aria-hidden="true">-</span>
                    <label htmlFor="profile-birth-day" className="sr-only">出生日</label>
                    <input id="profile-birth-day" className="bp-day" value={birthday.d} placeholder="01" maxLength={2} inputMode="numeric" onChange={(e) => setBirthday((b) => ({ ...b, d: e.target.value.replace(/\D/g, "") }))} />
                  </div>
                  <button
                    type="button"
                    className="profile-cal-btn"
                    onClick={toggleCalendar}
                    title="打开日历选择"
                    aria-label="打开日历选择出生日期"
                    aria-expanded={showCalendar}
                    aria-controls={showCalendar ? "profile-birthday-calendar" : undefined}
                    aria-haspopup="dialog"
                  >
                    <i className="fa fa-calendar" aria-hidden="true"></i>
                  </button>
                </div>
              </div>
              <div className="profile-edit-actions">
                <button type="button" className="profile-action-btn profile-action-cancel" onClick={() => setMode("detail")}>取消</button>
                <button type="button" className="profile-action-btn profile-action-save" disabled={saving} aria-busy={saving || undefined} onClick={doSave}>
                  {saving ? "保存中..." : "保存"}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
      </FormDialog>
      {showCalendar && (
        <Modal
          open
          onClose={() => setShowCalendar(false)}
          cardStyle={{ maxWidth: 320 }}
          lockScroll
          labelledBy="profile-calendar-title"
        >
          <div className="profile-cal-title" id="profile-calendar-title"><i className="fa fa-calendar" aria-hidden="true"></i> 选择日期</div>
          <div className="profile-calendar" id="profile-birthday-calendar">
            <div className="profile-calendar-head">
              <button type="button" className="profile-cal-nav" onClick={() => stepCalMonth(-1)} aria-label="上个月"><i className="fa fa-chevron-left" aria-hidden="true"></i></button>
              <span className="profile-cal-month-title">{calView.y}年{calView.m}月</span>
              <button type="button" className="profile-cal-nav" onClick={() => stepCalMonth(1)} aria-label="下个月"><i className="fa fa-chevron-right" aria-hidden="true"></i></button>
            </div>
            <div className="profile-cal-grid">
              {["日", "一", "二", "三", "四", "五", "六"].map((w) => (
                <span className="profile-cal-week" key={w}>{w}</span>
              ))}
              {(() => {
                const daysInMonth = new Date(calView.y, calView.m, 0).getDate();
                const firstWeekday = new Date(calView.y, calView.m - 1, 1).getDay();
                const cells = [];
                for (let i = 0; i < firstWeekday; i++) cells.push(<span className="profile-cal-empty" key={`e${i}`} />);
                for (let d = 1; d <= daysInMonth; d++) {
                  const selected = parseInt(birthday.y, 10) === calView.y && parseInt(birthday.m, 10) === calView.m && parseInt(birthday.d, 10) === d;
                  cells.push(
                    <button
                      type="button"
                      key={d}
                      className={`profile-cal-day${selected ? " selected" : ""}`}
                      aria-label={`${calView.y}年${calView.m}月${d}日`}
                      aria-pressed={selected}
                      aria-current={selected ? "date" : undefined}
                      onClick={() => {
                        setBirthday({ y: String(calView.y), m: String(calView.m).padStart(2, "0"), d: String(d).padStart(2, "0") });
                        setShowCalendar(false);
                      }}
                    >
                      {d}
                    </button>
                  );
                }
                return cells;
              })()}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}