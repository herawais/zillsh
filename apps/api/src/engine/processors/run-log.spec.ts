import { RunLog } from './run-log.js';

describe('RunLog', () => {
  it('writes batches in order, even when a write is slow', async () => {
    const written: string[] = [];
    let slow = true;
    const log = new RunLog(async (text) => {
      if (slow) {
        slow = false;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      written.push(text);
    }, 60_000);

    log.add('one');
    void log.flush(); // slow write in progress
    log.add('two');
    log.add('three');
    await log.close();

    expect(written).toEqual(['one\n', 'two\nthree\n']);
  });

  it('flushes on its own while lines keep coming', async () => {
    const written: string[] = [];
    const log = new RunLog(async (text) => void written.push(text), 20);
    log.add('a');
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(written).toEqual(['a\n']);
    await log.close();
  });
});
