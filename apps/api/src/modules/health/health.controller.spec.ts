import { ServiceUnavailableException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { HealthController } from './health.controller.js';

const withQuery = (query: () => Promise<unknown>) =>
  new HealthController({ query } as unknown as DataSource);

describe('HealthController', () => {
  it('reports ok when the database answers', async () => {
    await expect(withQuery(async () => [{}]).check()).resolves.toEqual({
      status: 'ok',
    });
  });

  it('fails with 503 when the database does not answer', async () => {
    const down = withQuery(() => Promise.reject(new Error('ECONNREFUSED')));
    await expect(down.check()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
