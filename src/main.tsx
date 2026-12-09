import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import App from "./App";
import "./styles.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      // 系统状态本来就短命，不做缓存复用；轮询由各查询自己控制。
      staleTime: 0,
      refetchOnWindowFocus: true,
    },
  },
});

const container = document.getElementById("root");
if (!container) {
  throw new Error("index.html 缺少 #root 容器");
}

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
