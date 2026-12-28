import { useState } from 'react';
import type { VisitLabel } from '@core/alignment/reviewOrder';

interface Props {
  name: string;
  labels: VisitLabel[];
  index: number;
  onChange: (index: number) => void;
  scope?: { from: number; to: number };
}

// 输入的是打开对轨时的小节号。只有同一节出现多遍时才需要选遍次。
// 正在输入的无效编号保留在输入框中，不能自动跳到另一小节。
export function VisitInput({ name, labels, index, onChange, scope }: Props) {
  const [invalid, setInvalid] = useState('');
  const current = labels[index];
  const allowed = (i: number) => !scope || (i >= scope.from && i < scope.to);
  function choose(text: string) {
    setInvalid(text);
    const positions = labels.find(l => l.number === Number(text))?.positions ?? [];
    const samePass = positions[(current?.pass ?? 1) - 1];
    onChange(samePass !== undefined && allowed(samePass) ? samePass : positions.find(allowed) ?? -1);
  }
  return <span className="visit-input">
    <input type="number" min={1} value={current?.number ?? invalid} aria-label={name}
      aria-invalid={!current} onChange={e => choose(e.target.value)}/>
    {current && current.positions.length > 1 &&
      <select aria-label={name + '遍次'} value={index} onChange={e => onChange(Number(e.target.value))}>
        {current.positions.map((i, pass) => <option key={i} value={i} disabled={!allowed(i)}>第 {pass + 1} 遍</option>)}
      </select>}
  </span>;
}
