"use client";

import { createContext, useContext, useEffect, useState, ReactNode, useCallback } from "react";
import { userApi, authApi, User, ApiException } from "./api";

type Theme = "day" | "night" | "default";

interface StoreState {
  theme: Theme;
  setTheme: (t: Theme) => void;
  user: User | null;
  loadingUser: boolean;
  refreshUser: () => Promise<void>;
  userId: string | null;
  logout: () => Promise<void>;
}

// 主题切换：仅操作根节点 class（防闪屏脚本已先按同一规则加上 night-mode，此处为客户端校正）
function applyTheme(t: Theme) {
  if (t === "night") document.documentElement.classList.add("night-mode");
  else document.documentElement.classList.remove("night-mode");
}

const StoreContext = createContext<StoreState>({
  theme: "default",
  setTheme: () => {},
  user: null,
  loadingUser: true,
  refreshUser: async () => {},
  userId: null,
  logout: async () => {},
});

export function StoreProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>("default");
  const [user, setUser] = useState<User | null>(null);
  const [loadingUser, setLoadingUser] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);

  // 主题：读取 localStorage + 默认按时间（DOM 校正当场执行，setState 推迟到下一轮任务避免级联渲染）
  useEffect(() => {
    const saved = localStorage.getItem("forum-theme") as Theme | null;
    const h = new Date().getHours();
    const auto: Theme = h < 6 || h >= 18 ? "night" : "day";
    const resolved: Theme = saved === "day" || saved === "night" ? saved : auto;
    applyTheme(resolved);
    const timer = window.setTimeout(() => {
      setThemeState(saved === "day" || saved === "night" ? saved : "default");
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const setTheme = useCallback((t: Theme) => {
    setThemeState(t);
    localStorage.setItem("forum-theme", t);
    if (t === "default") {
      const h = new Date().getHours();
      applyTheme(h < 6 || h >= 18 ? "night" : "day");
    } else {
      applyTheme(t);
    }
  }, []);

  const getUserIdFromCookie = useCallback(() => {
    if (typeof document === "undefined") return null;
    const m = document.cookie.match(/(?:^|;\s*)user_id=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : null;
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const res = await userApi.me();
      if (res.user) {
        setUser(res.user);
        setUserId(res.user.id);
      } else {
        setUser(null);
        setUserId(null);
      }
    } catch (e) {
      if (e instanceof ApiException && e.status === 401) {
        // 会话确已失效：user_id Cookie 可能仍在（14 天），不能再用它冒充登录态
        setUser(null);
        setUserId(null);
      } else {
        // 网络/服务端临时故障：保留 Cookie 中的身份用于展示，写操作仍由服务端校验
        setUserId(getUserIdFromCookie());
      }
    } finally {
      setLoadingUser(false);
    }
  }, [getUserIdFromCookie]);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // 忽略
    }
    setUser(null);
    setUserId(null);
    window.location.reload();
  }, []);

  useEffect(() => {
    // 延迟一轮任务调用，避免 effect 内同步触发刷新；清理时取消未执行的调用
    const timer = window.setTimeout(() => {
      void refreshUser();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshUser]);

  return (
    <StoreContext.Provider value={{ theme, setTheme, user, loadingUser, refreshUser, userId, logout }}>
      {children}
    </StoreContext.Provider>
  );
}

export function useStore() {
  return useContext(StoreContext);
}
