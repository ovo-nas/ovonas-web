import { useCallback, useEffect, useState } from "react";

import { UNAUTHORIZED_EVENT, logout, restoreSession } from "./api/client";
import { describeError } from "./api/messages";
import type { SessionUser } from "./api/types";
import { Layout } from "./components/Layout";
import { ReauthProvider } from "./components/ReauthProvider";
import { Dashboard } from "./pages/Dashboard";
import { DockerPage } from "./pages/DockerPage";
import { FilesPage } from "./pages/FilesPage";
import { Login } from "./pages/Login";
import { NotFound } from "./pages/NotFound";
import { SettingsPage } from "./pages/SettingsPage";
import { StorageDetailPage } from "./pages/StorageDetailPage";
import { StorageNewPage } from "./pages/StorageNewPage";
import { StoragePage } from "./pages/StoragePage";
import { StorePage } from "./pages/StorePage";
import { UsersPage } from "./pages/UsersPage";
import {
  pageOfRoute,
  parseRoute,
  titleOfRoute,
  type AppRoute,
} from "./routes";

function readHash(): string {
  const raw = window.location.hash.replace(/^#/, "");
  return raw === "" ? "/" : raw;
}

function renderPage(route: AppRoute, user: SessionUser) {
  switch (route.name) {
    case "home":
      return <Dashboard user={user} />;
    case "storage":
      return route.poolId ? (
        <StorageDetailPage poolId={route.poolId} taskId={route.taskId} />
      ) : (
        <StoragePage taskId={route.taskId} />
      );
    case "storage-new":
      return <StorageNewPage taskId={route.taskId} />;
    case "files":
      return <FilesPage poolId={route.poolId} path={route.path} />;
    case "docker":
      return <DockerPage />;
    case "store":
      return <StorePage appId={route.appId} />;
    case "users":
      return <UsersPage />;
    case "settings":
      return <SettingsPage />;
    default:
      return null;
  }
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
    <ReauthProvider defaultHostUser={user.username}>
      <Layout
        page={pageOfRoute(route) ?? "home"}
        title={titleOfRoute(route)}
        user={user}
        onLogout={() => void handleLogout()}
        loggingOut={loggingOut}
      >
        {renderPage(route, user)}
      </Layout>
    </ReauthProvider>
  );
}
