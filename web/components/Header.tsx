"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { useState, useRef, useEffect, useCallback } from "react";
import { useStore } from "@/lib/store";
import { miscApi } from "@/lib/api";
import { apiUrl } from "@/lib/api-base";
import { getSiteConfig } from "@/lib/site-config";
import { fetchDailyQuote, QUOTE_CHANCE } from "@/lib/daily-quote";
import { useToast } from "./Toast";
import Modal from "./ui/Modal";
import { UserAvatar } from "./ui/UserAvatar";
import ConsoleModal, { type MessageUnread } from "./ConsoleModal";
import { WorldChannelLauncher } from "./world/WorldChannelLauncher";
import SearchSuggestPanel from "./search/SearchSuggestPanel";
import { pushSearchHistory } from "@/lib/search-history";
import { useFocusTrap } from "@/lib/useFocusTrap";

// 世界频道窗口带 TipTap/ProseMirror（共用评论编辑器），按需加载：
// 旧写法在 Header 里静态 import，导致每个页面首屏都下载整套富文本编辑器。
const WorldChannelModal = dynamic(() => import("./world/WorldChannelModal"), { ssr: false });

/** 彩蛋数据含少量 HTML（<br> 换行等）：转为单行纯文本，供胶囊提示展示 */
function eggPlainText(s: string): string {
  return s
    .replace(/<\s*br\b[^>]*>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export default function Header() {
  const { setTheme, user, userId, logout } = useStore();
  const { toast } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  // 顶部栏下拉菜单："" = 收起，"user" 对应用户菜单（控制台改为弹窗）
  const [openMenu, setOpenMenu] = useState<"" | "user">("");
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [showSearchLayer, setShowSearchLayer] = useState(false);
  const [showDonate, setShowDonate] = useState(false);
  const [showConsole, setShowConsole] = useState(false);
  const [showWorld, setShowWorld] = useState(false);
  // 首次打开后才挂载世界频道窗口（首次点击前不下载它的 chunk）
  const [worldMounted, setWorldMounted] = useState(false);
  const [focusWorldId, setFocusWorldId] = useState<number | undefined>(undefined);
  const openWorld = useCallback((messageId?: number) => {
    setWorldMounted(true);
    setFocusWorldId(messageId);
    setShowWorld(true);
  }, []);
  // 消息中心未读数（GET /messages/summary）：仅登录后拉取
  const [unread, setUnread] = useState<MessageUnread>({ likes: 0, comments: 0, mentions: 0, system: 0, chat: 0 });
  const menuRef = useRef<HTMLUListElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const searchLayerRef = useRef<HTMLDivElement>(null);
  const userMenuBtnRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchLayerInputRef = useRef<HTMLInputElement>(null);

  // 路由切换后关闭移动端菜单 / 搜索弹层：在渲染期比对 pathname 并调整状态
  // （React 推荐的「prop 变化时调整 state」写法，避免在 effect 内同步 setState 引发级联渲染）
  const [lastPathname, setLastPathname] = useState(pathname);
  if (lastPathname !== pathname) {
    setLastPathname(pathname);
    setShowMobileMenu(false);
    setShowSearchLayer(false);
    setSearchOpen(false);
  }

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenu("");
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  // 抽屉 / 搜索弹层打开时锁定背景滚动，ESC 关闭；用户下拉菜单也响应 ESC 关闭
  useEffect(() => {
    const lockScroll = showMobileMenu || showSearchLayer;
    if (!lockScroll && !openMenu) return;
    const prevOverflow = document.body.style.overflow;
    if (lockScroll) document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (openMenu) userMenuBtnRef.current?.focus();
        setShowMobileMenu(false);
        setShowSearchLayer(false);
        setSearchOpen(false);
        setOpenMenu("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [showMobileMenu, showSearchLayer, openMenu]);

  // 宽屏（>700px）下关闭移动端抽屉 / 搜索弹层：变宽后不残留仅移动端可见的覆盖层
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(min-width: 701px)");
    const onChange = () => {
      if (!mq.matches) return;
      setShowMobileMenu(false);
      setShowSearchLayer(false);
      // 搜索弹层关闭时其联想面板也应一并收起
      setSearchOpen(false);
    };
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    // 兼容旧版 Safari：仅支持 addListener/removeListener
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  // 移动端抽屉 / 全屏搜索层：焦点陷阱（Esc 仍由上方全局监听关闭，不传 onEscape）
  // 搜索弹层的初始聚焦交给陷阱（initialFocusRef），避免手动 focus 先于陷阱捕获 opener
  useFocusTrap(showMobileMenu, drawerRef, { restoreFocus: true });
  useFocusTrap(showSearchLayer, searchLayerRef, { initialFocusRef: searchLayerInputRef, restoreFocus: true });

  // 消息中心未读：登录后拉取；路由切换 / 窗口重新可见时刷新（进入消息中心后徽标可及时清除）
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const loadUnread = async () => {
      try {
        const res = await fetch(apiUrl("/messages/summary"), { credentials: "include" });
        const data = await res.json().catch(() => null);
        if (cancelled || !data?.success) return;
        setUnread({
          likes: Number(data.likes) || 0,
          comments: Number(data.comments) || 0,
          mentions: Number(data.mentions) || 0,
          system: Number(data.system) || 0,
          chat: Number(data.chat) || 0,
        });
      } catch {
        // 未读数失败不影响导航
      }
    };
    loadUnread();
    const onVisible = () => {
      if (document.visibilityState === "visible") loadUnread();
    };
    // 消息中心标记已读后立即刷新徽标（无需等待路由变化/窗口重新可见）
    const onMessagesRead = () => loadUnread();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("ouo:messages-read", onMessagesRead);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("ouo:messages-read", onMessagesRead);
    };
  }, [user, pathname]);

  // 消息中心提及通知 → 打开世界频道并定位到对应消息
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ messageId?: number }>).detail;
      openWorld(detail?.messageId);
    };
    window.addEventListener("ouo:open-world", handler);
    return () => window.removeEventListener("ouo:open-world", handler);
  }, [openWorld]);

  // OAuth 授权等页不显示全局导航栏（Header 保持挂载，仅不渲染内容，避免导航时品牌图重载）
  if (pathname.startsWith("/oauth")) return null;

  // /search 页隐藏桌面搜索框（页内已有搜索入口）
  const isSearchPage = pathname.startsWith("/search");
  // 未登录不展示未读徽标（登出会整页刷新，无需在副作用里重置状态）
  const unreadTotal = user ? unread.likes + unread.comments + unread.mentions + unread.system + unread.chat : 0;
  const unreadBadge = unreadTotal > 99 ? "99+" : String(unreadTotal);

  const doSearch = () => {
    const k = search.trim();
    if (k) {
      pushSearchHistory(k);
      router.push(`/search?k=${encodeURIComponent(k)}`);
      setShowSearchLayer(false);
      setSearchOpen(false);
    }
  };

  const handleSearchPick = (keyword: string) => {
    const k = keyword.trim();
    if (!k) return;
    setSearch(k);
    router.push(`/search?k=${encodeURIComponent(k)}`);
    setShowSearchLayer(false);
    setSearchOpen(false);
  };

  const showEasterEgg = async () => {
    // 站点配置开启「每日一言」时，按概率改播引言（与彩蛋同为顶部胶囊提示）；否则维持原彩蛋
    const cfg = await getSiteConfig();
    if (cfg?.daily_quote.enabled && Math.random() < QUOTE_CHANCE) {
      const q = await fetchDailyQuote();
      if (q) {
        toast(`「${q.text}」${q.from ? ` —— ${q.from}` : ""}`, "info");
        return;
      }
    }
    try {
      const egg = await miscApi.easterEgg();
      const name = eggPlainText(egg.Name);
      const text = eggPlainText(egg.Text);
      if (egg.Kind === "quote") {
        // 角色设定语录：「语录正文 —— 角色名」
        toast(text ? `${text} —— ${name || "佚名"}` : name || "彩蛋", "info");
        return;
      }
      toast(name && text ? `${name}：${text}` : name || text || "彩蛋", "info");
    } catch {
      toast("彩蛋获取失败", "error");
    }
  };

  return (
    <>
      <header id="header">
        <div className="header-left">
          {/* 移动端侧边栏展开按钮（仅 ≤700px 显示） */}
          <button
            className="header-btn header-menu-toggle"
            type="button"
            aria-label="打开导航菜单"
            aria-expanded={showMobileMenu}
            aria-controls="headerMobileMenu"
            onClick={() => setShowMobileMenu(!showMobileMenu)}
          >
            <i className="fa fa-bars" aria-hidden="true"></i>
          </button>
          <Link className="header-left-link" href="/">
            <img src="/assets/img/favicon.png" alt="" id="logo" style={{ borderRadius: "50%" }} />
            <span className="header-brand-name">
              妖精论坛
              <span className="header-brand-badge" aria-hidden="true" title="重构预览版 ov2">ov2</span>
            </span>
          </Link>
        </div>
        {!isSearchPage && (
          <div className="header-center">
            <div id="search">
              <label htmlFor="search_input" className="sr-only">搜索帖子、用户、文章</label>
              <input
                id="search_input"
                ref={searchInputRef}
                type="text"
                name="search_query"
                placeholder="搜索帖子、用户、文章..."
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                enterKeyHint="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onFocus={() => setSearchOpen(true)}
              />
              <button id="search_button" type="button" aria-label="搜索" onClick={doSearch}>
                <img alt="" src="/assets/img/search.svg" id="search_Button_ICON" />
              </button>
            </div>
            <SearchSuggestPanel
              open={searchOpen}
              query={search}
              variant="desktop"
              inputRef={searchInputRef}
              onPick={handleSearchPick}
              onSubmit={doSearch}
              onClose={() => setSearchOpen(false)}
            />
          </div>
        )}
        <div className="header-right">
          {/* 移动端世界频道按钮（仅 ≤700px 显示）：打开世界频道窗口 */}
          <button
            className="header-btn header-world-toggle"
            type="button"
            aria-label="世界频道"
            onClick={() => openWorld()}
          >
            <i className="fa fa-globe" aria-hidden="true"></i>
          </button>
          {/* 移动端发帖按钮（仅 ≤700px 显示，样式见 header-responsive.css） */}
          <Link className="header-btn header-post-toggle" href="/post/create" aria-label="发帖">
            <i className="fa fa-pencil" aria-hidden="true"></i>
            <span>发帖</span>
          </Link>
          {/* 移动端搜索按钮（仅 ≤700px 显示），点击打开全屏搜索弹层 */}
          <button
            className="header-btn header-search-toggle"
            type="button"
            aria-label="搜索"
            aria-haspopup="dialog"
            aria-expanded={showSearchLayer}
            aria-controls="header-search-layer"
            onClick={() => {
              setShowSearchLayer(true);
              setSearchOpen(true);
            }}
          >
            <i className="fa fa-search" aria-hidden="true"></i>
          </button>
          <nav className="header-nav" aria-label="主导航">
            <ul ref={menuRef}>
              <li className="header-collapsible">
                <Link className="header-btn" href="/guilds/posts">
                  <i className="fa fa-home" aria-hidden="true"></i>
                  <span>会馆帖</span>
                </Link>
              </li>
              {/* 控制台：次级功能与偏好设置收纳（弹窗）；内有消息中心，未读时按钮显示总数徽标 */}
              <li className="header-collapsible">
                <button
                  className="header-btn header-console-btn"
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={showConsole}
                  aria-label={unreadTotal > 0 ? `控制台，${unreadTotal} 条未读消息` : "控制台"}
                  title={unreadTotal > 0 ? `${unreadTotal} 条未读消息` : "控制台"}
                  onClick={() => setShowConsole(true)}
                >
                  <i className="fa fa-sliders" aria-hidden="true"></i>
                  <span>控制台</span>
                  {unreadTotal > 0 && <span className="header-unread-badge" aria-hidden="true">{unreadBadge}</span>}
                </button>
              </li>
              <li className="header-collapsible">
                <Link className="header-btn" href="/post/create">
                  <i className="fa fa-pencil" aria-hidden="true"></i>
                  <span>发帖</span>
                </Link>
              </li>
              <li className={`header-setting ${openMenu === "user" ? "active" : ""}`}>
                {user ? (
                  <>
                    <button
                      id="UserInfo"
                      ref={userMenuBtnRef}
                      type="button"
                      aria-expanded={openMenu === "user"}
                      aria-controls="header-user-menu"
                      onClick={() => setOpenMenu(openMenu === "user" ? "" : "user")}
                    >
                      <div className="user-avatar" id="user-avatar">
                        <UserAvatar
                          src={user.avatar}
                          imgWidth={32}
                          imgHeight={32}
                          imgStyle={{ borderRadius: "50%" }}
                          fallbackClassName=""
                          loading="eager"
                        />
                      </div>
                      <div id="user-name" className="Username">{user.name}</div>
                    </button>
                    {openMenu === "user" && (
                      <div className="setting-dropdown" id="header-user-menu">
                        <ul className="setting-dropdown-menu" aria-label="用户菜单">
                          <li className="setting-dropdown-title">{user.name}</li>
                          <li>
                            <button
                              type="button"
                              className="setting-dropdown-item"
                              onClick={() => { setOpenMenu(""); router.push(`/users/${userId}`); }}
                            >
                              <i className="fa fa-user-circle-o" aria-hidden="true"></i>
                              <span className="setting-item-text">个人中心</span>
                            </button>
                          </li>
                          <li>
                            <button
                              type="button"
                              id="logoutBtn"
                              className="setting-dropdown-item"
                              onClick={() => { setOpenMenu(""); logout(); }}
                            >
                              <i className="fa fa-sign-out" aria-hidden="true"></i>
                              <span className="setting-item-text">退出登录</span>
                            </button>
                          </li>
                        </ul>
                      </div>
                    )}
                  </>
                ) : (
                  <Link id="UserInfo" href="/auth">
                    <div className="user-avatar" id="user-avatar">
                      <i className="fa fa-user" aria-hidden="true"></i>
                    </div>
                    <div id="user-name" className="Username">登录</div>
                  </Link>
                )}
              </li>
            </ul>
          </nav>
          {/* 侧边栏遮罩（点击关闭；仅抽屉打开时可见） */}
          <div
            className={`header-mobile-overlay ${showMobileMenu ? "open" : ""}`}
            aria-hidden="true"
            onClick={() => setShowMobileMenu(false)}
          ></div>
          {/* 移动端侧边栏：左侧滑出抽屉（打开时作为模态对话框并启用焦点陷阱） */}
          <nav
            ref={drawerRef}
            className={`header-mobile-menu ${showMobileMenu ? "open" : ""}`}
            id="headerMobileMenu"
            role="dialog"
            aria-modal={showMobileMenu ? "true" : undefined}
            aria-label="导航菜单"
            aria-hidden={!showMobileMenu}
          >
            <button
              className="mobile-menu-close"
              type="button"
              aria-label="关闭菜单"
              onClick={() => setShowMobileMenu(false)}
            >
              &times;
            </button>
            <div className="mobile-menu-user">
              {user ? (
                <Link className="mobile-menu-user-link" href={`/users/${userId}`} onClick={() => setShowMobileMenu(false)}>
                  <div className="mobile-menu-user-avatar">
                    <UserAvatar src={user.avatar} fallbackClassName="" loading="eager" />
                  </div>
                  <span className="mobile-menu-user-name">{user.name}</span>
                </Link>
              ) : (
                <Link className="mobile-menu-user-link" href="/auth" onClick={() => setShowMobileMenu(false)}>
                  <div className="mobile-menu-user-avatar"><i className="fa fa-user" aria-hidden="true"></i></div>
                  <span className="mobile-menu-user-name">登录</span>
                </Link>
              )}
            </div>
            {/* 社区 */}
            <div className="mobile-menu-title">社区</div>
            <Link className="mobile-menu-item" href="/" onClick={() => setShowMobileMenu(false)}><i className="fa fa-home" aria-hidden="true"></i> 首页</Link>
            <Link className="mobile-menu-item" href="/messages" onClick={() => setShowMobileMenu(false)}>
              <i className="fa fa-envelope-o" aria-hidden="true"></i> 消息中心
              {unreadTotal > 0 && (
                <>
                  <span className="mobile-menu-badge" aria-hidden="true">{unreadBadge}</span>
                  <span className="sr-only">{`${unreadTotal} 条未读消息`}</span>
                </>
              )}
            </Link>
            <Link className="mobile-menu-item" href="/guilds/posts" onClick={() => setShowMobileMenu(false)}><i className="fa fa-home" aria-hidden="true"></i> 会馆帖子</Link>
            <Link className="mobile-menu-item" href="/newspaper" onClick={() => setShowMobileMenu(false)}><i className="fa fa-newspaper-o" aria-hidden="true"></i> 论坛报</Link>
            <button className="mobile-menu-item" type="button" onClick={() => { setShowMobileMenu(false); openWorld(); }}><i className="fa fa-globe" aria-hidden="true"></i> 世界频道</button>
            <div className="mobile-menu-divider"></div>
            {/* 工具与服务 */}
            <div className="mobile-menu-title">工具与服务</div>
            <Link className="mobile-menu-item" href="/download" onClick={() => setShowMobileMenu(false)}><i className="fa fa-download" aria-hidden="true"></i> 客户端下载</Link>
            <Link className="mobile-menu-item" href="/changelog" onClick={() => setShowMobileMenu(false)}><i className="fa fa-history" aria-hidden="true"></i> 更新日志</Link>
            <Link className="mobile-menu-item" href="/tools/year-converter" onClick={() => setShowMobileMenu(false)}><i className="fa fa-hourglass-half" aria-hidden="true"></i> 无限年换算</Link>
            <div className="mobile-menu-divider"></div>
            {/* 帮助与支持 */}
            <div className="mobile-menu-title">帮助与支持</div>
            <Link className="mobile-menu-item" href="/guide" onClick={() => setShowMobileMenu(false)}><i className="fa fa-map-o" aria-hidden="true"></i> 论坛指南</Link>
            <Link className="mobile-menu-item" href="/feedback" onClick={() => setShowMobileMenu(false)}><i className="fa fa-comments-o" aria-hidden="true"></i> 反馈中心</Link>
            <button className="mobile-menu-item" type="button" onClick={() => { setShowMobileMenu(false); router.push("/feedback/submit"); }}><i className="fa fa-bug" aria-hidden="true"></i> 提交反馈</button>
            <button className="mobile-menu-item" type="button" onClick={() => { setShowDonate(true); setShowMobileMenu(false); }}><i className="fa fa-heart" aria-hidden="true"></i> 赞赏</button>
            <button className="mobile-menu-item" type="button" onClick={showEasterEgg}><i className="fa fa-gift" aria-hidden="true"></i> 彩蛋</button>
            <div className="mobile-menu-divider"></div>
            {/* 外观 */}
            <div className="mobile-menu-title">外观</div>
            <button className="mobile-menu-item mobile-theme-btn" type="button" onClick={() => setTheme("day")}><i className="fa fa-sun-o" aria-hidden="true"></i> 亮色</button>
            <button className="mobile-menu-item mobile-theme-btn" type="button" onClick={() => setTheme("night")}><i className="fa fa-moon-o" aria-hidden="true"></i> 暗色</button>
            <button className="mobile-menu-item mobile-theme-btn" type="button" onClick={() => setTheme("default")}><i className="fa fa-desktop" aria-hidden="true"></i> 默认</button>
            <div className="mobile-menu-divider"></div>
            {user && (
              <button className="mobile-menu-item" type="button" onClick={logout}><i className="fa fa-sign-out" aria-hidden="true"></i> 退出登录</button>
            )}
          </nav>
        </div>
      </header>

      {/* 移动端全屏搜索弹层 */}
      {showSearchLayer && (
        <div
          ref={searchLayerRef}
          id="header-search-layer"
          className="search-layer"
          role="dialog"
          aria-modal="true"
          aria-label="搜索"
          onClick={() => {
            setShowSearchLayer(false);
            setSearchOpen(false);
          }}
        >
          <div className="search-layer-bar-wrap" onClick={(e) => e.stopPropagation()}>
            <div className="search-layer-top">
              <button
                className="search-layer-back"
                type="button"
                aria-label="返回"
                onClick={() => {
                  setShowSearchLayer(false);
                  setSearchOpen(false);
                }}
              >
                <i className="fa fa-arrow-left" aria-hidden="true" />
              </button>
              <div className="search-layer-bar">
                <input
                  ref={searchLayerInputRef}
                  className="search-layer-input"
                  type="text"
                  name="search_query"
                  aria-label="搜索帖子、用户、文章"
                  placeholder="搜索帖子、用户、文章..."
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  enterKeyHint="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onFocus={() => setSearchOpen(true)}
                />
              </div>
              <button className="search-layer-submit" type="button" onClick={doSearch}>
                搜索
              </button>
            </div>
            <SearchSuggestPanel
              open={searchOpen}
              query={search}
              variant="mobile"
              inputRef={searchLayerInputRef}
              onPick={handleSearchPick}
              onSubmit={doSearch}
              onClose={() => setSearchOpen(false)}
            />
          </div>
        </div>
      )}

      {/* 世界频道：桌面端右上角悬浮入口（组件内 CSS 在 ≤700px 自动隐藏，移动端走顶部栏图标/抽屉） */}
      <WorldChannelLauncher onOpen={openWorld} />
      {/* 世界频道窗口（受控）：桌面拖拽窗口 / 移动端底部全屏；首次打开后才挂载 */}
      {worldMounted && (
        <WorldChannelModal
          open={showWorld}
          onClose={() => setShowWorld(false)}
          focusId={focusWorldId}
        />
      )}

      {/* 控制台弹窗（桌面端「控制台」按钮） */}
      <ConsoleModal
        open={showConsole}
        onClose={() => setShowConsole(false)}
        onDonate={() => setShowDonate(true)}
        onEasterEgg={showEasterEgg}
        onOpenWorld={openWorld}
        unread={unread}
      />

      {/* 赞赏弹窗 */}
      <Modal open={showDonate} onClose={() => setShowDonate(false)} labelledBy="header-donate-title">
        <h3 id="header-donate-title" className="donate-title"><i className="fa fa-heart" aria-hidden="true"></i> 赞赏支持</h3>
        <p className="donate-subtitle">个人自发投喂，不为项目收益</p>
        <div className="donate-qr-wrap">
          <img src="/assets/img/help.png" alt="赞赏码" />
        </div>
        <p className="donate-tip">你的支持是我持续创作的动力 ❤️</p>
      </Modal>
    </>
  );
}
