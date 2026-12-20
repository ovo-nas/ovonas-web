# ovoNAS Web UI

ovoNAS 管理界面：React 19 + TypeScript + Vite 7 + TanStack Query 5。构建产物 `dist/` 由 Core 从 `/usr/lib/ovonas/web` 托管，生产环境不需要 Node 或独立 Web 服务器。

## 设计语言

- 全宽内容工作区：文件管理与设置采用 `content--wide`，主区域占满可用宽度；应用外壳固定在视口高度，页面内部滚动。
- 内部侧栏：文件管理左侧「常用位置 / 固定文件夹 / 存储池」；设置左侧「系统（关于、日志）/ 管理（用户、存储）」。
- 视觉：无 UI 组件库、无渐变/装饰性动效；主题切换跟随系统并可手动切换，深色模式低对比深灰。
- 右下角提示统一管理：
  - 任务提示：未结束任务在刷新后从 Core `/tasks?status=running|queued` 恢复；结束后显示约 2 秒读条并隐藏。
  - 撤销提示：普通操作显示约 2 秒读条，提示隐藏后仍可用 `Ctrl+Z` 撤销。
  - 操作提示 `Notice`：右下角固定、约 2 秒自动隐藏；三类提示按高度自动堆叠避让。
- 自定义组件：`Select`（Portal 下拉）、`ContextMenu`（Portal 右键菜单）、`Modal`（焦点圈定/Esc/滚动锁）、`TaskProgress`（完整/紧凑）。

## 目录

```text
web/
├── index.html
├── package.json
├── vite.config.ts
├── tsconfig.json
├── tsconfig.node.json
└── src/
    ├── main.tsx                     # QueryClientProvider + App
    ├── App.tsx                      # Hash 路由、会话恢复、Provider 装配
    ├── routes.ts                    # 路由解析、导航、hash 助手
    ├── styles.css                   # 全局主题、布局、响应式与组件样式
    ├── api/
    │   ├── client.ts                # fetch 封装：Cookie/CSRF/ticket、problem+json、401
    │   ├── endpoints.ts             # 路径与 DTO 类型
    │   ├── messages.ts              # 错误码文案
    │   └── types.ts                 # SystemInfo / Task / Session 等类型
    ├── components/
    │   ├── Layout.tsx               # 全局侧栏 + 顶栏 + 内容滚动区
    │   ├── FileWorkspace.tsx        # 文件内部侧栏 + 固定文件夹拖放
    │   ├── ReauthProvider.tsx       # 二次认证弹窗与票据
    │   ├── UndoProvider.tsx         # 撤销栈与右下角提示
    │   ├── TaskTipsProvider.tsx     # 全局任务提示（刷新恢复）
    │   ├── TaskProgress.tsx         # 任务进度/紧凑模式/类型中文名
    │   ├── ContextMenu.tsx          # 右键菜单
    │   ├── Modal.tsx                # Modal / ConfirmDialog
    │   ├── Notice.tsx               # 右下角操作提示
    │   ├── Select.tsx               # 自定义下拉
    │   ├── PageState.tsx            # 空态/错误/待实现/骨架屏
    │   ├── StatusBadge.tsx / Icon.tsx / PageHeader.tsx / ThemeToggle.tsx
    ├── lib/
    │   ├── digest.ts                # 与 Rust 一致的 operationDigest
    │   ├── fileDrag.ts              # 文件拖拽数据与内存兜底
    │   ├── pinned.ts                # 固定文件夹 localStorage 同步
    │   ├── format.ts / status.ts / storage.ts
    └── pages/
        ├── Login.tsx / SetupPage.tsx / Dashboard.tsx / NotFound.tsx
        ├── FilesPage.tsx / RecycleBinPage.tsx
        ├── SharesPage.tsx / ContainersPage.tsx / StorePage.tsx
        ├── StoragePage.tsx / StorageDetailPage.tsx / StorageNewPage.tsx
        ├── UsersPage.tsx（可嵌入设置）
        ├── SettingsPage.tsx         # 设置壳：关于/日志/用户/存储
        └── settings/
            ├── SettingsShell.tsx
            ├── SettingsAbout.tsx    # 系统信息/服务状态/依赖检查
            └── SettingsLogs.tsx     # 日志浏览器 + 归档设置弹窗
```

## 路由

| Hash | 页面 |
|---|---|
| `#/login` / `#/dashboard` | 登录 / 主页 |
| `#/files?pool=&path=` | 文件管理（无 pool 为所有存储池统一根视图） |
| `#/recycle` | 回收站（设置布局外的兼容旧入口，内部位置栏仍显示） |
| `#/shares`、`#/containers`（旧 `#/docker` 兼容）、`#/store/{app}` | 文件共享、用户态 Podman 容器/镜像管理、应用商店 |
| `#/settings/about` | 关于：系统信息/服务状态/依赖检查 |
| `#/settings/logs` | 日志：结果/类别筛选、分页、清空、归档设置弹窗 |
| `#/settings/users` | 用户与用户组 |
| `#/settings/storage`、`/storage/{poolId}`、`/storage/new` | 存储设备/存储池、详情、创建向导 |
| `#/storage...`、`#/users` | 旧地址兼容到设置对应子页 |

## 主要交互

- 文件管理：`Ctrl/Shift` 多选、`Ctrl+A` 全选、`Ctrl+C/X/V` 复制/剪切/粘贴、`Delete` 进回收站、`Shift+Delete` 永久删除、`Ctrl+Z` 撤销、框选、拖拽移动、固定文件夹拖入/上下排序/取消、右键菜单、双击空白打开目录/下载文件。
- 回收站：统一视图、恢复、永久删除、按池清空；恢复/删除改变后自动刷新。
- 存储详情：已挂载的 Btrfs 池可在线扩容，弹窗筛选空闲整盘并重新认证后提交后台任务。
- 容器管理：显示当前登录用户的 rootless Podman 状态、映射用户、存储路径、容器与镜像；容器日志抽屉、启动/停止/重启/删除、镜像删除；变更均通过二次认证并自动携带票据；非托管容器只读展示。
- 设置：全宽工作区；关于/日志/用户/存储子页嵌入时隐藏重复页头；日志表格内部滚动、分页栏贴底常驻。
- 安全响应头：CSP（脚本仅 self，主题引导脚本抽离到 `/theme-init.js`）、nosniff、X-Frame-Options DENY、no-referrer。
- 认证：会话 Cookie + CSRF；登录与二次认证共用映射的 Linux 账号密码（Helper PAM）；二次认证弹窗只要求密码；无有效票据不执行高危操作（容器/镜像操作使用 `container.*` / `image.remove` 摘要）。
- 提示：清理/归档/重命名/删除/上传/新建等操作结果显示为右下角提示并自动隐藏；任务和撤销提示互不重叠。

## 开发

要求 Node.js ≥ 20.19。

```bash
cd web
npm ci
npm run dev       # Vite dev server，/api 代理到本地 Core
```

生产构建：

```bash
npm run typecheck
npm run build     # 生成 web/dist
```

## API 约定

- 所有请求 `credentials: "include"`；非 GET 自动附加内存中的 CSRF token；若已有票据会附加 `X-Ovonas-Ticket`。
- 错误体为 `application/problem+json`；401 广播 `UNAUTHORIZED_EVENT`（登录/重新认证除外）。
- 重新认证摘要 `operationDigest(op, target, plan)` 必须与 Rust `ovonas_common::rpc::operation_digest` 完全一致（规范化 JSON 按键排序 + SHA-256）。
- 任务 SSE/轮询、审计查询、存储计划等 DTO 与 `crates/ovonas-common` / `crates/ovonas-core/src/api` 对齐。

## 已知限制

- 应用商店目前只展示本地 Catalog 与风险；安装接口返回未开放提示。
- 容器页只管理当前登录用户映射的 rootless Podman 命名空间；不提供 Podman 自动安装、exec、任意参数或容器创建表单；仅带 `ovonas.managed=true` 的容器可变更。
- 日志归档设置保存在浏览器 `localStorage`，尚未接后台归档任务。
- 文件名/事件文案等中文界面文案只维护在 `web/src` 中，未做 i18n。

## 许可

AGPL-3.0-or-later，见 [LICENSE](LICENSE)。
