import { describe, expect, it } from 'vitest';
import { CommandHistory } from '@core/history/commandHistory';

describe('CommandHistory 不可变快照撤回栈', () => {
  it('支持多步推送、撤回、重做及新编辑清空重做分支', () => {
    const history = new CommandHistory<number>({ initialState: 100, maxDepth: 100 });
    expect(history.current).toBe(100);
    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(false);

    history.push(120);
    history.push(140);
    expect(history.current).toBe(140);
    expect(history.canUndo()).toBe(true);

    expect(history.undo()).toBe(120);
    expect(history.canRedo()).toBe(true);
    expect(history.undo()).toBe(100);
    expect(history.canUndo()).toBe(false);

    expect(history.redo()).toBe(120);
    history.push(135);
    expect(history.current).toBe(135);
    expect(history.canRedo()).toBe(false);
  });

  it('超出最大深度时丢弃最早的历史快照', () => {
    const history = new CommandHistory<number>({ initialState: 0, maxDepth: 3 });
    history.push(1);
    history.push(2);
    history.push(3);
    history.push(4);

    expect(history.undo()).toBe(3);
    expect(history.undo()).toBe(2);
    expect(history.undo()).toBe(1);
    expect(history.canUndo()).toBe(false);
  });
});
