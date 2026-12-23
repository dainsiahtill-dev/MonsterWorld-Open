/**
 * Unified transactional undo/redo history for creature documents (spine, body move,
 * limbs, free mounts, socket edits, paint strokes, and surface appearance).
 */
export interface HistoryEntry<T> {
  readonly label: string;
  readonly state: T;
}

export class CreatureHistory<T> {
  private readonly past: HistoryEntry<T>[] = [];
  private readonly future: HistoryEntry<T>[] = [];
  private current?: HistoryEntry<T>;

  constructor(private readonly maxEntries = 60) {}

  reset(initial: T, label = '初始形态'): void {
    this.past.length = 0;
    this.future.length = 0;
    this.current = { label, state: structuredClone(initial) };
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get undoCount(): number {
    return this.past.length;
  }

  get redoCount(): number {
    return this.future.length;
  }

  get snapshot(): T | undefined {
    return this.current ? structuredClone(this.current.state) : undefined;
  }

  /** Record a new state after a committed user action. Skips no-op identical snapshots. */
  push(next: T, label: string): boolean {
    const serializedNext = JSON.stringify(next);
    if (this.current && JSON.stringify(this.current.state) === serializedNext) {
      return false;
    }
    if (this.current) {
      this.past.push(this.current);
      if (this.past.length > this.maxEntries) this.past.shift();
    }
    this.current = { label, state: structuredClone(next) };
    this.future.length = 0;
    return true;
  }

  undo(): HistoryEntry<T> | undefined {
    if (!this.past.length) return undefined;
    if (this.current) this.future.push(this.current);
    this.current = this.past.pop()!;
    return { label: this.current.label, state: structuredClone(this.current.state) };
  }

  redo(): HistoryEntry<T> | undefined {
    if (!this.future.length) return undefined;
    if (this.current) this.past.push(this.current);
    this.current = this.future.pop()!;
    return { label: this.current.label, state: structuredClone(this.current.state) };
  }
}
