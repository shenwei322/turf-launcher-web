import { Component, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/// 页面级错误边界：某个页面渲染抛错时只替换内容区，侧栏和标题栏仍然可用，
/// 用户能直接切到其他页面或点重试，不会整窗白屏。
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("页面渲染失败", error, info.componentStack);
  }

  private reset = () => {
    this.setState({ error: null });
  };

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="page" role="alert">
        <div className="error-panel">
          <span className="error-panel-mark">
            <AlertTriangle size={22} strokeWidth={1.8} />
          </span>
          <h2 className="error-panel-title">这个页面暂时无法显示</h2>
          <p className="error-panel-text">
            {this.state.error.message || "渲染时发生了未知错误"}
          </p>
          <div className="error-panel-actions">
            <button type="button" className="btn primary" onClick={this.reset}>
              <RotateCcw size={14} />
              重试
            </button>
            <button
              type="button"
              className="btn outline"
              onClick={() => {
                window.location.hash = "home";
                this.reset();
              }}
            >
              返回启动页
            </button>
          </div>
        </div>
      </div>
    );
  }
}
