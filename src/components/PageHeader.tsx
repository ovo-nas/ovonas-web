import type { ReactNode } from "react";

interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  lead?: ReactNode;
  actions?: ReactNode;
  /** 详情页返回链接。 */
  back?: { href: string; label: string };
}

/** 工作区顶部的页面说明；不抢顶栏的层级。 */
export function PageHeader({ eyebrow, title, lead, actions, back }: PageHeaderProps) {
  return (
    <div className="page-head">
      <div className="page-head__text">
        {back ? (
          <a className="back-link" href={back.href}>
            ← {back.label}
          </a>
        ) : null}
        {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
        <h2 className="page-head__title">{title}</h2>
        {lead ? <p className="page-head__lead">{lead}</p> : null}
      </div>
      {actions ? <div className="page-head__actions">{actions}</div> : null}
    </div>
  );
}
