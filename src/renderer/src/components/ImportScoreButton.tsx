import { FolderOpen } from 'lucide-react';
import { useProjectStore } from '@renderer/store/projectStore';

export function ImportScoreButton({ className = '' }: { className?: string }) {
  const loadScoreBytes = useProjectStore(s => s.loadScoreBytes);
  const handleOpenScore = async () => {
    if (window.score2videoApi) {
      const payload = await window.score2videoApi.openScoreDialog();
      if (payload) {
        loadScoreBytes(payload.bytes, payload.fileName, payload.filePath);
      }
      return;
    }

    // 浏览器调试环境兜底选择器
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.gp,.gpx,.gp5,.gp4,.gp3,.musicxml,.xml,.mxl';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const buf = await file.arrayBuffer();
      loadScoreBytes(new Uint8Array(buf), file.name, null);
    };
    input.click();
  };

  return (
    <button type="button" className={'btn-primary import-score ' + className}
      onClick={() => void handleOpenScore()}>
      <FolderOpen size={16} /> 导入曲谱文件
    </button>
  );
}
