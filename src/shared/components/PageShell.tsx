import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ColorModeControl } from "../theme/ColorModeControl";

interface PageShellProps {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
  /** 标题上方的返回链接，默认回首页 */
  back?: { to: string; label: string };
}

const BACK_HOME = { to: "/", label: "返回首页" };

export function PageShell({ title, children, actions, back = BACK_HOME }: PageShellProps) {
  return (
    <div className="page-shell">
      <header className="page-header">
        <div className="page-header-left">
          <Link to={back.to} className="back-home-link">
            ← {back.label}
          </Link>
          <h1 className="page-title">{title}</h1>
        </div>
        <div className="page-header-actions">
          <ColorModeControl compact />
          {actions}
        </div>
      </header>
      <main className="page-main">{children}</main>
    </div>
  );
}
