import { Component, type ReactNode } from 'react';
import { ArrowLeft, RefreshCw, Unplug } from 'lucide-react';

interface BoundaryProps {
  title: string;
  children: ReactNode;
  onBack?: () => void;
}

interface BoundaryState {
  issue: 'asset' | 'render' | null;
}

// A rejected lazy import is cached by React. Only offer an in-place retry
// for a render failure. Never refresh the page or resubmit a question here.
export class RenderBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { issue: null };

  static getDerivedStateFromError(error: unknown): BoundaryState {
    const message = error instanceof Error ? error.message : '';
    return {
      issue:
        /dynamically imported module|module script|loading chunk|preload css|importing a module/i.test(
          message,
        )
          ? 'asset'
          : 'render',
    };
  }

  override render() {
    if (!this.state.issue) return this.props.children;
    const { title, onBack } = this.props;
    const unavailable = this.state.issue === 'asset';
    return (
      <div role="alert" className="render-notice">
        <Unplug size={24} aria-hidden />
        <h3>
          {title}
          {unavailable ? '加载失败' : '显示中断'}
        </h3>
        <p>
          {unavailable
            ? '暂时无法下载页面资源。你可以继续使用已打开的工具。网络恢复后，请先保存未发送的内容再刷新页面。'
            : onBack
              ? '可重新打开此工具，或返回问答继续研究。'
              : '其他轮次仍可阅读。重新显示不会再次发送问题。'}
        </p>
        <div>
          {onBack && (
            <button type="button" onClick={onBack}>
              <ArrowLeft size={15} aria-hidden />
              返回问答
            </button>
          )}
          {!unavailable && (
            <button type="button" onClick={() => this.setState({ issue: null })}>
              <RefreshCw size={15} aria-hidden />
              重新显示
            </button>
          )}
        </div>
      </div>
    );
  }
}
