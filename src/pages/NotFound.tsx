interface NotFoundProps {
  /** 当前 hash 路径，便于排查手误。 */
  path: string;
}

export function NotFound({ path }: NotFoundProps) {
  return (
    <div className="auth-shell">
      <div className="auth-card auth-card--narrow">
        <p className="notfound__code">404</p>
        <h1 className="notfound__title">页面不存在</h1>
        <p className="muted">
          没有找到 <code>{path || "#/"}</code> 对应的页面。
        </p>
        <a className="button button--primary button--block" href="#/dashboard">
          返回概览
        </a>
      </div>
    </div>
  );
}
