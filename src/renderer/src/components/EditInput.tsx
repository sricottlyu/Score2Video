import { useEffect, useRef, type InputHTMLAttributes } from 'react';
import { useProjectStore } from '@renderer/store/projectStore';

type EditInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'type'> & {
  type: 'range' | 'color';
  onValue: (value: string, commit: boolean) => void;
};

// 鼠标拖动、键盘长按和原生取色器的连续 input 事件分别合并为一次修改。
export function EditInput({ onValue, type, ...props }: EditInputProps) {
  const input = useRef<HTMLInputElement>(null);
  const editing = useRef(false);

  function begin() {
    if (editing.current) return;
    editing.current = true;
    useProjectStore.getState().beginInteractiveEdit();
  }

  function finish(cancel = false) {
    if (!editing.current) return;
    editing.current = false;
    const state = useProjectStore.getState();
    if (cancel) state.cancelInteractiveEdit();
    else state.commitInteractiveEdit();
  }

  useEffect(() => {
    const element = input.current;
    // React 的 onChange 在滑动过程中就会触发，取色完成以原生 change 为准。
    const commit = () => finish();
    const cancel = () => finish(true);
    if (type === 'color') element?.addEventListener('change', commit);
    else {
      // 保留浏览器滑块自身的捕获，拖到控件外松手也要结束本次操作。
      window.addEventListener('pointerup', commit);
      window.addEventListener('pointercancel', cancel);
    }
    return () => {
      element?.removeEventListener('change', commit);
      window.removeEventListener('pointerup', commit);
      window.removeEventListener('pointercancel', cancel);
      finish();
    };
  }, [type]);

  return <input {...props} ref={input} type={type}
    onPointerDown={e => {
      if (type !== 'range' || e.button !== 0) return;
      begin();
    }}
    onKeyDown={e => {
      if (e.key === 'Escape') finish(true);
      if (type === 'range' && /^(Arrow|Page|Home|End)/.test(e.key)) begin();
    }}
    onKeyUp={() => { if (type === 'range') finish(); }}
    onBlur={() => finish()}
    onChange={e => {
      if (type === 'color' && e.nativeEvent.type === 'input') begin();
      onValue(e.currentTarget.value, !editing.current);
    }}
  />;
}
