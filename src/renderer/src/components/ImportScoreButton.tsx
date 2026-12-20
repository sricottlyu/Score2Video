import { FolderOpen } from 'lucide-react';
import { useProjectStore } from '@renderer/store/projectStore';

export function ImportScoreButton({ className = '', includeProject = false }: { className?: string; includeProject?: boolean }) {
  const pickMedia = useProjectStore(s => s.pickMedia);
  return (
    <button type="button" className={'btn-primary import-score ' + className}
      onClick={() => void pickMedia(includeProject ? 'scoreOrProject' : 'score')}>
      <FolderOpen size={16} /> {includeProject ? '导入曲谱或工程文件' : '导入曲谱文件'}
    </button>
  );
}
