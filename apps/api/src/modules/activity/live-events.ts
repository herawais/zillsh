// Fans a team's events out to every open stream of that team, across API
// processes, through one Redis channel per team.
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { loadEngineConfig } from '../../engine/engine.config.js';
import type { LiveEvent } from './kinds.js';

const channel = (teamId: string) => `zill:team:${teamId}`;

@Injectable()
export class LiveEvents implements OnModuleDestroy {
  private readonly redis = loadEngineConfig().redis;
  private publisher?: Redis;
  private readonly subscribers = new Set<Redis>();

  async publish(teamId: string, event: LiveEvent): Promise<void> {
    // Fails fast when Redis is down, instead of holding the caller's request.
    this.publisher ??= new Redis({ ...this.redis, maxRetriesPerRequest: 1 });
    await this.publisher.publish(channel(teamId), JSON.stringify(event));
  }

  /**
   * Calls `onEvent` for each event published to the team from now on, on a
   * connection of its own. Resolves once subscribed; returns the unsubscribe.
   * `onLost` runs if the connection drops (or the app stops): the caller
   * should end its stream, so the browser reconnects and replays what it missed.
   */
  async subscribe(
    teamId: string,
    onEvent: (event: LiveEvent) => void,
    onLost: () => void = () => {},
  ): Promise<() => Promise<void>> {
    // No reconnecting: a gap in the relay is healed by the browser's replay instead.
    const sub = new Redis({
      ...this.redis,
      lazyConnect: true,
      retryStrategy: () => null,
    });
    sub.on('error', () => {}); // 'end' below reports a lost connection
    sub.on('message', (_channel: string, message: string) => {
      try {
        onEvent(JSON.parse(message) as LiveEvent);
      } catch {
        // not one of ours: ignore it
      }
    });
    try {
      await sub.connect();
      await sub.subscribe(channel(teamId));
    } catch (error) {
      sub.disconnect();
      throw error;
    }
    let leaving = false;
    this.subscribers.add(sub);
    sub.once('end', () => {
      this.subscribers.delete(sub);
      if (!leaving) onLost();
    });
    return async () => {
      if (leaving) return;
      leaving = true;
      this.subscribers.delete(sub);
      await sub.quit().catch(() => sub.disconnect());
    };
  }

  /** Ends every open stream (through `onLost`) before the HTTP server closes. */
  async onModuleDestroy(): Promise<void> {
    for (const sub of this.subscribers) sub.disconnect();
    await this.publisher?.quit().catch(() => this.publisher?.disconnect());
  }
}
