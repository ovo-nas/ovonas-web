# ovoNAS Web UI

ovoNAS 管理界面的前端骨架（P0）：登录页 + 系统信息页，React 19 + TypeScript + Vite 7 + TanStack Query 5。

本目录**只做静态资源**。构建产物 `dist/` 随后端一起发布，由 Core 从
`/usr/lib/ovonas/web`（`config.toml` 的 `web.dist_dir`）直接托管；生产环境不需要
Node，也不需要单独的 Web 服务器。

## 目录

```text
web/
├── index.html
├── package.json
├── vite.config.ts          # dev proxy: /api → https://127.0.0.1:8443（secure:false）
├── tsconfig.json
├── tsconfig.node.json
└── src/
    ├── main.tsx            # QueryClient + 挂载
    ├── App.tsx             # 极简 hash 路由 + 会话恢复
    ├── styles.css          # 深色 NAS 风格，无 UI 库
    ├── api/
    │   ├── client.ts       # fetch 封装：Cookie、CSRF、problem+json、401 处理
    │   ├── messages.ts     # 机器码 → 中文文案
    │   └── types.ts        # Problem / SystemInfo / Task 等共享类型
    ├── components/
    │   ├── Layout.tsx
    │   └── StatusBadge.tsx
    ├── lib/format.ts
    └── pages/
        ├── Login.tsx
        ├── Dashboard.tsx
        └── NotFound.tsx
```

## 开发

要求 Node.js ≥ 20.19（Vite 7 的下限）。

```bash
cd web
npm install
npm run dev          # http://127.0.0.1:5173
```

开发服务器把 `/api` 代理到 `https://127.0.0.1:8443`，即 `config.toml` 中
`server.bind` 的默认值。Core 使用本地 CA 签发的证书，开发时 Node 不校验证书
（`secure: false`），因此**只应监听回环地址**；不要把该代理指向远端生产实例。

`npm run dev` 下页面与 API 同源（都经 5173），Cookie 的 `Secure` 属性对
`http://127.0.0.1` 属于浏览器认可的"安全上下文"，可以正常携带。

## 构建

```bash
cd web
npm install          # 首次会生成 package-lock.json
npm run build        # 先 tsc --noEmit，再 vite build → web/dist
```

提交 `package-lock.json` 后，CI/其他机器可用 `npm ci` 复现依赖。

## 随 Core 分发

```text
构建产物 web/dist/  →  /usr/lib/ovonas/web/
```

`deploy/install.sh` 在源码树中存在 `web/dist` 时会复制过去（`0755` 目录、`0644` 文件）。
Core 的静态托管规则（P0 实现约定）：

- `/`、`/assets/*` → 直接返回 `dist` 下的文件；
- 未命中的非 `/api/*` 路径 → 返回 `index.html`（hash 路由本身不依赖它，但便于直接访问根路径）；
- `/api/*` 永不回退到 `index.html`，避免把 404 伪装成 200；
- 缺失 `dist_dir` 时 Core 应给出明确日志，而不是 panic。

## API 契约（前端使用的子集）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/v1/auth/login` | `{username,password}` → `{user, csrf_token, expires_at}` |
| POST | `/api/v1/auth/logout` | 注销当前会话 |
| GET | `/api/v1/auth/session` | 用 Cookie 恢复会话并取回 CSRF token（刷新页面时用） |
| GET | `/api/v1/health` | `{status, version, uptime_secs?, helper?}`，`helper.reachable=false` 表示特权侧不可达 |
| GET | `/api/v1/system/info` | 与 `crates/common/src/rpc.rs::SystemInfo` 字段完全一致 |
| GET | `/api/v1/tasks` | `{tasks:[Task]}` 或数组；P0 仅保留类型 |

约定：

- 所有响应错误体为 `application/problem+json`，字段 `code` / `message` / `detail?` / `trace_id?`；
- 会话 Cookie 为 `HttpOnly; Secure; SameSite=Lax`，前端不可读取；
- **CSRF token 只保存在内存**（`src/api/client.ts` 的模块变量），不写
  `localStorage` / `sessionStorage`。代价是刷新页面后需要 `GET /auth/session`
  重新取回；取不到就回到登录页；
- 写请求统一带 `X-CSRF-Token`；任意接口返回 401 时客户端广播
  `ovonas:unauthorized`，`App` 统一清除用户状态并跳转登录页；
- 页面每 5 秒轮询 `/health` 与 `/system/info`，浏览器标签页隐藏时 TanStack Query
  默认暂停轮询。

## P0 范围

- ✅ 登录 / 登出、错误码文案、会话过期处理
- ✅ 系统概览：主机名、OS、内核、架构、CPU、内存、负载、运行时间、版本
- ✅ Helper 不可达 / 未以 root 运行的显著提示
- ⬜ 任务列表、存储池、文件浏览（P1+）
