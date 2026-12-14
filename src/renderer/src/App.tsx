import { useEffect } from 'react';
import { HorizontalScoreViewport } from '@renderer/components/HorizontalScoreViewport';
import { InspectorPanel } from '@renderer/components/InspectorPanel';
import { TransportPreviewBar } from '@renderer/components/TransportPreviewBar';
import { useProjectStore } from '@renderer/store/projectStore';

/**
 * Score2Video 主工作区：整合顶部标题栏、60fps 横向滚谱预览舞台、右侧设置面板与底部走带条
 */
export default function App() {
  const undo = useProjectStore((s) => s.undo);
  const redo = useProjectStore((s) => s.redo);
  const togglePlay = useProjectStore((s) => s.togglePlay);

  // 注册全局快捷键：Ctrl+Z 撤回、Ctrl+Y / Ctrl+Shift+Z 重做、空格播放/暂停
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingInput =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }

      if (!isEditingInput && e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [redo, togglePlay, undo]);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand-group">
          <strong>Score2Video</strong>
          <span className="brand-badge">摇滚动态谱视频工作站</span>
        </div>
        <div className="header-tips">
          <span>快捷键：空格 播放/暂停 · Ctrl+Z 撤回 · Ctrl+Y 重做</span>
        </div>
      </header>

      <main className="workspace-main">
        <div className="viewport-column">
          <HorizontalScoreViewport />
          <TransportPreviewBar />
        </div>
        <InspectorPanel />
      </main>
    </div>
  );
}
