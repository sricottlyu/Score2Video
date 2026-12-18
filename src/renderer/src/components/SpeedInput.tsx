import { useEffect, useState } from 'react';

// 输入期间保留草稿，避免清空数字重输时误删关键帧或产生中间撤销记录。
export function SpeedInput({ bpm, label = bpm === null ? '' : String(Number(bpm.toFixed(2))), commit }: {
  bpm: number | null; label?: string; commit: (value: number) => void
}) {
  const [value, setValue] = useState(label);
  useEffect(() => setValue(label), [label]);
  return <input type="number" min={10} max={500} step="any" placeholder="待填写" value={value}
    onChange={e => setValue(e.target.value)}
    onBlur={e => {
      const raw = e.currentTarget.value;
      setValue(label);
      if (raw && raw !== label && Number.isFinite(Number(raw))) commit(Number(raw));
    }}
    onKeyDown={e => {
      if (e.key === 'Enter') e.currentTarget.blur();
      if (e.key === 'Escape') {
        e.currentTarget.value = label;
        e.currentTarget.blur();
      }
    }} />;
}
