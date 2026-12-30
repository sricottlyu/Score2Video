import { useState, type InputHTMLAttributes } from 'react';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'value'> {
  value: number;
  onValue(value: number): void;
}

// 数值输入允许中途留空、键入负号。离开字段或按回车时仅提交一次，Esc 放弃。
export function NumberField({ value, onValue, ...props }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  return <input {...props} type="number" value={draft ?? value}
    onChange={e => setDraft(e.currentTarget.value)}
    onKeyDown={e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setDraft(null);
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        e.currentTarget.blur();
      }
    }}
    onBlur={e => {
      const num = e.currentTarget.valueAsNumber;
      if (draft !== null && Number.isFinite(num) && num !== value) onValue(num);
      setDraft(null);
    }} />;
}
