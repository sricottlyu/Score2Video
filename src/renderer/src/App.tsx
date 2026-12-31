import { useEffect } from 'react';
import { startBankCatalog } from '@renderer/banks/catalog';
import { AboutButton } from '@renderer/components/AboutButton';
import { ExportControl } from '@renderer/components/export/ExportControl';
import { HorizontalScoreViewport } from '@renderer/components/HorizontalScoreViewport';
import { useVideoSheet } from '@renderer/components/VideoPreview';
import { InspectorPanel } from '@renderer/components/InspectorPanel';
import { TimelinePanel } from '@renderer/components/TimelinePanel';
import { ProjectRecovery } from '@renderer/components/ProjectControls';
import { useProjectStore } from '@renderer/store/projectStore';
import { listenForProjectLaunch } from '@renderer/store/projectLaunch';
import { projectName } from '@renderer/store/projectPersistence';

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

function useProjectWindow() {
  const name = useProjectStore(projectName);
  const dirty = useProjectStore(s => s.isDirty);
  const interval = useProjectStore(s => s.projectList.interval);
  const title = (dirty ? '* ' : '') + name;
  useEffect(() => { document.title = title + ' · Score2Video'; }, [title]);
  useEffect(listenForProjectLaunch, []);
  useEffect(() => window.score2videoApi?.onClose(useProjectStore.getState().requestClose), []);
  useEffect(() => {
    if (!interval || !window.score2videoApi) return;
    const timer = window.setInterval(() => void useProjectStore.getState().writeRecovery(), interval * 1000);
    return () => window.clearInterval(timer);
  }, [interval]);
  return title;
}

export default function App() {
  useEffect(() => startBankCatalog(useProjectStore), []);
  const title = useProjectWindow();
  const sheet = useVideoSheet();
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
      if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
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

      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === 's' || key === 'n' || key === 'o') {
          e.preventDefault();
          if (e.repeat) return;
          if (key === 's') void saveProjectToDisk(e.shiftKey);
          if (key === 'n') void useProjectStore.getState().newProject();
          if (key === 'o') void useProjectStore.getState().openProjectFromDisk();
          return;
        }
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
    <div className="app-shell" onDragOver={event => event.preventDefault()} onDrop={event => {
      // 谱面和时间轴已自行处理拖入文件，其他区域接收工程文件。
      if (event.defaultPrevented) return;
      event.preventDefault();
      const file = event.dataTransfer.files[0];
      if (file?.name.toLowerCase().endsWith('.s2v') && !document.querySelector('dialog[open]')) {
        void useProjectStore.getState().importDroppedFile(file);
      }
    }}>
      <ProjectRecovery />
      <header className="app-header">
        <div className="brand-group">
          <AboutButton />
          <span className="project-title" title={title}>{title}</span>
        </div>
        <div className="header-tips">
          <span>
            快捷键：空格 播放 · V 指针 · W 对轨 · S 磁吸 · Ctrl+S 保存 · Ctrl+Z/Y 撤回重做
          </span>
        </div>
        <ExportControl sheet={sheet} />
      </header>

      <main className="workspace-main">
        <div className="viewport-column">
          <HorizontalScoreViewport sheet={sheet} />
          <TimelinePanel />
        </div>
        <InspectorPanel />
      </main>
    </div>
  );
}
