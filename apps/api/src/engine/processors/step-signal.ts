// Says "this update's current step changed" while a playbook runs, without an
// event storm: a long log may print hundreds of task headers a minute.

/**
 * Calls `emit` on a line that starts a task (`TASK [`), at most once per
 * `minIntervalMs`. A task header seen while waiting gives one more emit when
 * the interval ends, so the last step always gets through.
 */
export class StepSignal {
  private cooling: NodeJS.Timeout | null = null;
  private pending = false;

  constructor(
    private readonly emit: () => void,
    private readonly minIntervalMs = 3000,
  ) {}

  line(text: string): void {
    if (!text.startsWith('TASK [')) return;
    if (this.cooling) this.pending = true;
    else this.fire();
  }

  /** Stops the timer; a trailing emit not yet made is dropped. */
  close(): void {
    if (this.cooling) clearTimeout(this.cooling);
    this.cooling = null;
    this.pending = false;
  }

  private fire(): void {
    this.emit();
    this.cooling = setTimeout(() => {
      this.cooling = null;
      if (!this.pending) return;
      this.pending = false;
      this.fire();
    }, this.minIntervalMs);
  }
}
