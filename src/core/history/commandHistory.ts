// 通用不可变状态快照撤回 / 重做栈（支持 Ctrl+Z / Ctrl+Y 历史回退）

export interface CommandHistoryOptions<T> {
  initialState: T;
  maxDepth?: number;
}

export class CommandHistory<T> {
  private past: T[] = [];
  private present: T;
  private future: T[] = [];
  private readonly maxDepth: number;

  constructor(options: CommandHistoryOptions<T>) {
    this.present = options.initialState;
    this.maxDepth = Math.max(1, options.maxDepth ?? 100);
  }

  public get current(): T {
    return this.present;
  }

  public canUndo(): boolean {
    return this.past.length > 0;
  }

  public canRedo(): boolean {
    return this.future.length > 0;
  }

  /**
   * 推入新状态快照并清空重做分支；超出最大深度时丢弃最早的历史记录
   */
  public push(nextState: T): void {
    this.past.push(this.present);
    if (this.past.length > this.maxDepth) {
      this.past.shift();
    }
    this.present = nextState;
    this.future = [];
  }

  public undo(): T {
    const previous = this.past.pop();
    if (previous === undefined) {
      return this.present;
    }
    this.future.push(this.present);
    this.present = previous;
    return this.present;
  }

  public redo(): T {
    const next = this.future.pop();
    if (next === undefined) {
      return this.present;
    }
    this.past.push(this.present);
    this.present = next;
    return this.present;
  }

  public reset(initialState: T): void {
    this.past = [];
    this.present = initialState;
    this.future = [];
  }
}
