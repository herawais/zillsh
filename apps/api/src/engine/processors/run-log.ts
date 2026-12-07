// Collects a playbook's output and appends it to the run's log in batches, so
// someone polling the run sees progress without a write per line.
export class RunLog {
  private pending: string[] = [];
  private writing: Promise<void> = Promise.resolve();
  private readonly timer: NodeJS.Timeout;

  constructor(
    private readonly append: (text: string) => Promise<void>,
    intervalMs = 1000,
  ) {
    this.timer = setInterval(() => void this.flush(), intervalMs);
  }

  add(line: string): void {
    this.pending.push(`${line}\n`);
  }

  /** Writes what has been added so far, after any write still in progress. */
  flush(): Promise<void> {
    if (this.pending.length) {
      const text = this.pending.join('');
      this.pending = [];
      this.writing = this.writing.then(() => this.append(text));
    }
    return this.writing;
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    await this.flush();
  }
}
