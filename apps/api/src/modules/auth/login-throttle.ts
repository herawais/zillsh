// ponytail: failures are counted in this process's memory. Zillsh runs one API
// process; move the counter to Redis when it runs several.
export class LoginThrottle {
  private readonly failures = new Map<
    string,
    { count: number; resetAt: number }
  >();

  constructor(
    private readonly limit = 10,
    private readonly windowMs = 15 * 60_000,
    private readonly now = Date.now,
  ) {}

  blocked(key: string): boolean {
    const entry = this.current(key);
    return entry !== undefined && entry.count >= this.limit;
  }

  fail(key: string): void {
    const entry = this.current(key);
    if (entry) entry.count++;
    else
      this.failures.set(key, { count: 1, resetAt: this.now() + this.windowMs });
  }

  reset(key: string): void {
    this.failures.delete(key);
  }

  private current(key: string) {
    const entry = this.failures.get(key);
    if (entry && entry.resetAt <= this.now()) {
      this.failures.delete(key);
      return undefined;
    }
    return entry;
  }
}
