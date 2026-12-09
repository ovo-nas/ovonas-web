import { useCallback, useEffect, useState } from "react";

import { UNAUTHORIZED_EVENT, logout, restoreSession } from "./api/client";
import { describeError } from "./api/messages";
import type { SessionUser } from "./api/types";
import { Layout } from "./components/Layout";
import { Dashboard } from "./pages/Dashboard";
import { Login } from "./pages/Login";
import { NotFound } from "./pages/NotFound";
import { Placeholder } from "./pages/Placeholder";
import type { PageKey } from "./routes";

type Route =
  | { name: "login" }
  | { name: "page"; page: PageKey }
  | { name: "not-found"; path: string };

const HASH_ROUTES: Record<string, PageKey> = {
  "/": "home",
  "/dashboard": "home",
  "/files": "files",
  "/docker": "docker",
  "/store": "store",
  "/storage": "storage",
  "/users": "users",
  "/settings": "settings",
};

function readHash(): string {
  const raw = window.location.hash.replace(/^#/, "");
  return raw === "" ? "/" : raw;
}

function parseRoute(path: string): Route {
  if (path === "/login") return { name: "login" };
  const page = HASH_ROUTES[path];
  if (page) return { name: "page", page };
  return { name: "not-found", path };
}

export default function App() {
  const [path, setPath] = useState<string>(() => readHash());
  const [user, setUser] = useState<SessionUser | null>(null);
  const [booting, setBooting] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const onHashChange = () => setPath(readHash());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  // 刷新页面后 Cookie 仍在，但内存里的 CSRF token 丢了：向 Core 重新取一次。
  useEffect(() => {
    let cancelled = false;
    restoreSession()
      .then((session) => {
        if (!cancelled && session) setUser(session.user);
      })
      .catch((error: unknown) => {
        if (!cancelled) setNotice(`无法恢复会话：${describeError(error)}`);
      })
      .finally(() => {
        if (!cancelled) setBooting(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null);
      setLoggingOut(false);
      setNotice("会话已过期或已被注销，请重新登录。");
      if (readHash() !== "/login") window.location.hash = "#/login";
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, []);

  const route = parseRoute(path);

  useEffect(() => {
    if (booting) return;
    if (!user && route.name !== "login") {
      window.location.hash = "#/login";
    } else if (user && route.name === "login") {
      window.location.hash = "#/dashboard";
    }
  }, [booting, user, route.name]);

  const handleLogin = useCallback((next: SessionUser) => {
    setUser(next);
    setNotice(null);
    setPath("/dashboard");
    window.location.hash = "#/dashboard";
  }, []);

  const handleLogout = useCallback(async () => {
    setLoggingOut(true);
    try {
      await logout();
    } catch {
      // 服务端不可达时也要清掉本地状态，避免界面卡在"已登录"。
    } finally {
      setUser(null);
      setLoggingOut(false);
      setPath("/login");
      window.location.hash = "#/login";
    }
  }, []);

  if (booting) {
    return (
      <div className="boot" role="status" aria-live="polite">
        <span className="boot__dot" aria-hidden="true" />
        正在连接 ovoNAS Core…
      </div>
    );
  }

  if (!user) {
    return <Login onSuccess={handleLogin} notice={notice} />;
  }

  if (route.name === "not-found") {
    return <NotFound path={route.path} />;
  }

  if (route.name === "login") {
    return null;
  }

  return (
    <Layout
      page={route.page}
      user={user}
      onLogout={() => void handleLogout()}
      loggingOut={loggingOut}
    >
      {route.page === "home" ? <Dashboard user={user} /> : <Placeholder page={route.page} />}
    </Layout>
  );
}
