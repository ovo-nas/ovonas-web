import { Icon } from "../components/Icon";
import type { PageKey } from "../routes";
import { NAV_ITEMS, PAGE_TITLES } from "../routes";

type PlaceholderKey = Exclude<PageKey, "home">;

const CONTENT: Record<PlaceholderKey, { lead: string; items: string[] }> = {
  files: {
    lead: "浏览与管理存储池里的文件，权限检查与回收站都由 Root Helper 执行。",
    items: ["目录浏览与上传 / 下载", "重命名、移动、复制与删除", "文件权限与属主管理", "回收站（30 天，上限 5%）"],
  },
  docker: {
    lead: "复用宿主机 Docker，不接管已有容器与数据；运行时缺失时只禁用本页功能。",
    items: ["运行时与 Compose 检测", "容器、镜像、卷与网络", "特权 / host network 等风险预检", "Docker 安装（Task Manager 异步执行）"],
  },
  store: {
    lead: "基于 Git 的 Compose 应用目录，部署前固定 commit 并展示完整配置与风险。",
    items: ["官方 / 社区 / 自定义仓库", "固定 commit 与 GPG 验签", "用户配置表单与最终 Compose 预览", "更新 Diff 与三方合并"],
  },
  storage: {
    lead: "统一存储池：ext4 单盘与 Btrfs 单盘 / 多盘，系统盘三级保护。",
    items: ["磁盘与分区识别、SMART", "存储池创建 / 导入 / 挂载", "Btrfs 子卷、快照、Scrub、Balance", "设备增删与剩余冗余评估"],
  },
  users: {
    lead: "ovoNAS 用户、用户组与宿主机 UID/GID 映射，共享权限在同一处配置。",
    items: ["用户与用户组管理", "宿主机 UID/GID 映射", "SMB / NFS / WebDAV 访问权限", "密码与登录失败策略"],
  },
  settings: {
    lead: "系统、网络、证书、审计与备份。原始配置可查看、可编辑，但只限 ovoNAS 自己生成的文件。",
    items: ["系统信息与服务状态", "网络（第一阶段只读）", "HTTPS 与本地 CA", "审计日志、备份与恢复"],
  },
};

interface PlaceholderProps {
  page: PlaceholderKey;
}

export function Placeholder({ page }: PlaceholderProps) {
  const meta = CONTENT[page];
  const nav = NAV_ITEMS.find((item) => item.key === page);

  return (
    <div className="stack">
      <section className="card card--empty">
        <span className="card__icon" aria-hidden="true">
          <Icon name={nav?.icon ?? "storage"} size={26} />
        </span>
        <h2 className="card__title">{PAGE_TITLES[page]}</h2>
        <p className="card__lead">{meta.lead}</p>
        <ul className="todo-list">
          {meta.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p className="muted">该模块尚未接入后端，当前版本只提供主页的系统概览。</p>
      </section>
    </div>
  );
}
