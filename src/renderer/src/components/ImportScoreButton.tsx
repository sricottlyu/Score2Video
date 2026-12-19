import { FolderOpen } from 'lucide-react';
import { useProjectStore } from '@renderer/store/projectStore';

export function ImportScoreButton({ className = '' }: { className?: string }) {
  const pickMedia = useProjectStore(s => s.pickMedia);
  return (
    <button type="button" className={'btn-primary import-score ' + className}
      onClick={() => void pickMedia('score')}>
      <FolderOpen size={16} /> 导入曲谱文件
    </button>
  );
}
