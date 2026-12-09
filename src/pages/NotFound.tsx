interface NotFoundProps {
  /** 当前 hash 路径，便于排查手误。 */
  path: string;
}

export function NotFound({ path }: NotFoundProps) {
  return (
    <div className="auth">
      <div className="auth__card">
        <p className="eyebrow">404</p>
        <h1 className="auth__name">页面不存在</h1>
        <p className="muted">
          没有找到 <code>{path || "#/"}</code> 对应的页面。
        </p>
        <a className="button button--solid button--block" href="#/dashboard">
          返回主页
        </a>
      </div>
    </div>
  );
}
