import { RefreshCw } from 'lucide-react';
import { Component, type ReactNode, Suspense, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { queryClient } from './api.ts';
import { t as tr } from './i18n.ts';
import { checkVersion, isOldPart, useNewVersion } from './newVersion.ts';
import { useTopHost } from './ui.tsx';

type Props = {
  children: ReactNode;
  /** The whole page, a part of it that stays in its place, or a window over it that can be closed. */
  kind?: 'page' | 'part' | 'window';
  /** Closes the window. */
  onClose?: () => void;
  /** When this changes, such as another card being opened, the part is tried again. */
  resetKey?: unknown;
};

/** Keeps a mistake in one part of the page from blanking all of it: that part says so, and the rest goes on working. */
export class Guard extends Component<Props, { error: unknown }> {
  state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidCatch(error: unknown, info: { componentStack?: string | null }) {
    console.error(error, info.componentStack);
    if (isOldPart(error)) void checkVersion();
  }

  /** Tries the part again with what the server says now: what it had read, kept for the parts no longer on the page, may be what it could not show. */
  retry = () => {
    queryClient.removeQueries({ type: 'inactive' });
    this.setState({ error: null });
  };

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    // A part loaded only when needed shows nothing for the moment that takes.
    if (!error) return <Suspense fallback={null}>{this.props.children}</Suspense>;
    const kind = this.props.kind ?? 'part';
    const isOld = isOldPart(error);
    const message = isOld
      ? tr("새 버전이 나와 이 화면의 일부를 불러오지 못했습니다. 새로고침해 주세요.")
      : kind === 'page'
        ? tr("화면을 보여 주지 못했습니다.")
        : kind === 'window'
          ? tr("이 창을 보여 주지 못했습니다.")
          : tr("이 부분을 보여 주지 못했습니다.");
    return (
      <div className={`guard ${kind}`} role="alert">
        <p>{message}</p>
        {!isOld && <p className="guard-detail">{String((error as Error)?.message ?? error)}</p>}
        <div className="guard-actions">
          {!isOld && kind !== 'page' && <button className="button" onClick={this.retry}>{tr("다시 시도")}</button>}
          <button className="button" onClick={() => location.reload()}><RefreshCw size={16} />{tr("새로고침")}</button>
          {kind === 'window' && this.props.onClose && <button className="button" onClick={() => { this.setState({ error: null }); this.props.onClose!(); }}>{tr("닫기")}</button>}
        </div>
      </div>
    );
  }
}

/** Says that the server has a newer version, with a button to reload. Not by itself: someone may be writing. */
export function NewVersionBar() {
  const isNew = useNewVersion();
  const ref = useRef<HTMLDivElement>(null);
  // A popover, drawn above a dialog that is open, and put in it, so that its button can be pressed. Shown again when
  // another one opens, to stay above that too.
  const host = useTopHost();
  useEffect(() => {
    const el = ref.current;
    if (!isNew || !el?.isConnected) return;
    if (el.matches(':popover-open')) el.hidePopover();
    el.showPopover();
  }, [isNew, host]);
  if (!isNew) return null;
  return createPortal(
    <div ref={ref} popover="manual" className="new-version" role="status">
      <span>{tr("새 버전이 나왔습니다. 새로고침하면 바뀐 화면으로 씁니다.")}</span>
      <button className="button small primary" onClick={() => location.reload()}><RefreshCw size={14} />{tr("새로고침")}</button>
    </div>,
    host,
  );
}
