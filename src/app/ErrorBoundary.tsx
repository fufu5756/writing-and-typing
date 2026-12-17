import { Component, type ErrorInfo, type ReactNode } from "react";
import { Link } from "react-router-dom";

interface Props {
  children: ReactNode;
  moduleName?: string;
}

interface State {
  error: Error | null;
}

/** 计划书 §12.3：每个模块外层错误边界，出错显示友好提示并提供返回首页 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(
      `[ErrorBoundary${this.props.moduleName ? `:${this.props.moduleName}` : ""}]`,
      error,
      info,
    );
  }

  render() {
    if (this.state.error) {
      return (
        <div className="error-boundary">
          <h2>出了点问题</h2>
          <p>
            {this.props.moduleName
              ? `「${this.props.moduleName}」模块遇到错误，其他模块不受影响。`
              : "应用遇到错误。"}
          </p>
          <pre className="error-boundary-detail">{this.state.error.message}</pre>
          <div className="error-boundary-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => this.setState({ error: null })}
            >
              重试
            </button>
            <Link to="/" className="btn btn-primary">
              返回首页
            </Link>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
