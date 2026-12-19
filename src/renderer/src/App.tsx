import { useEffect } from 'react';
import { HorizontalScoreViewport } from '@renderer/components/HorizontalScoreViewport';
import { InspectorPanel } from '@renderer/components/InspectorPanel';
import { TimelinePanel } from '@renderer/components/TimelinePanel';
import { useProjectStore } from '@renderer/store/projectStore';

// 窗口刷新只负责请求当前帧，播放时间由独立时钟决定。
function usePlaybackFrames() {
  const playing = useProjectStore(s => s.isPlaying);
  useEffect(() => {
    if (!playing) return;
    let id: number;
    function tick() {
      useProjectStore.getState().tickPlayback();
      if (useProjectStore.getState().isPlaying) id = requestAnimationFrame(tick);
    }
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing]);
}

export default function App() {
  usePlaybackFrames();
  const undo = useProjectStore((s) => s.undo);
  const redo = useProjectStore((s) => s.redo);
  const togglePlay = useProjectStore((s) => s.togglePlay);
  const setActiveTool = useProjectStore((s) => s.setActiveTool);
  const toggleSnapEnabled = useProjectStore((s) => s.toggleSnapEnabled);
  const deleteKeyframe = useProjectStore((s) => s.deleteKeyframe);
  const saveProjectToDisk = useProjectStore((s) => s.saveProjectToDisk);

  // 注册全局工作台快捷键：Ctrl+Z/Y 撤回重做、Ctrl+S 保存、空格播放、V/W 工具切换、S 磁吸、Delete 删点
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

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveProjectToDisk();
        return;
      }

      if (isEditingInput) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === 'v') {
          setActiveTool('pointer');
        } else if (key === 'w') {
          setActiveTool('barline');
        } else if (key === 's') {
          toggleSnapEnabled();
        } else if (key === 'delete' || key === 'backspace') {
          const selectedId = useProjectStore.getState().selectedKeyframeId;
          if (selectedId) {
            deleteKeyframe(selectedId);
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteKeyframe, redo, saveProjectToDisk, setActiveTool, togglePlay, toggleSnapEnabled, undo]);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand-group">
          <strong>Score2Video</strong>
          <span className="brand-badge">摇滚动态谱视频工作站</span>
        </div>
        <div className="header-tips">
          <span>
            快捷键：空格 播放 · V 指针 · W 对轨 · S 磁吸 · Ctrl+S 保存 · Ctrl+Z/Y 撤回重做
          </span>
        </div>
      </header>

      <main className="workspace-main">
        <div className="viewport-column">
          <HorizontalScoreViewport />
          <TimelinePanel />
        </div>
        <InspectorPanel />
      </main>
    </div>
  );
}
