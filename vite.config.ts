import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/**
 * 开发模式：Vite 只负责前端资源，`/api` 一律代理到本机 Core。
 *
 * Core 默认监听 `https://127.0.0.1:8443`（config.toml 的 `server.bind`），
 * 证书由本地 CA 签发，浏览器/Node 不信任它，因此必须 `secure: false`。
 * 生产环境不经过 Vite：构建产物由 Core 从 `/usr/lib/ovonas/web` 直接托管，
 * API 与静态资源同源，不存在跨域与代理。
 */
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: "https://127.0.0.1:8443",
        changeOrigin: false,
        secure: false,
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    target: "es2022",
  },
});
