import type { AccountProvider } from '../shared/contracts';

export interface UnifiedNotification {
  provider: AccountProvider | 'app';
  accountId: string | null;
  notificationKey: string;
  threadId: string | null;
  messageId: string | null;
  sender: string;
  subject: string;
  snippet: string;
  silent: boolean;
  actions: Array<{
    id: string;
    title: string;
  }>;
}

type NotificationCenterOptions = {
  flushDebounceMs?: number;
  dedupeWindowMs?: number;
  onFlush(items: UnifiedNotification[]): void;
};

export class NotificationCenter {
  private readonly flushDebounceMs: number;

  private readonly dedupeWindowMs: number;

  private readonly onFlush: NotificationCenterOptions['onFlush'];

  private readonly queues = new Map<string, { items: UnifiedNotification[]; timer: NodeJS.Timeout | null }>();

  private readonly seen = new Map<string, number>();

  constructor(options: NotificationCenterOptions) {
    this.flushDebounceMs = options.flushDebounceMs ?? 1_800;
    this.dedupeWindowMs = options.dedupeWindowMs ?? 90_000;
    this.onFlush = options.onFlush;
  }

  enqueue(item: UnifiedNotification) {
    const dedupeKey = `${item.provider}:${item.accountId ?? 'app'}:${item.notificationKey}`;
    const now = Date.now();
    const lastSeen = this.seen.get(dedupeKey) ?? 0;
    if (now - lastSeen < this.dedupeWindowMs) {
      return;
    }
    this.seen.set(dedupeKey, now);
    this.pruneSeen(now);

    const queueKey = `${item.provider}:${item.accountId ?? 'app'}`;
    const queue = this.queues.get(queueKey) ?? { items: [], timer: null };
    queue.items.push(item);
    if (!queue.timer) {
      queue.timer = setTimeout(() => this.flush(queueKey), this.flushDebounceMs);
    }
    this.queues.set(queueKey, queue);
  }

  flushAll() {
    for (const key of Array.from(this.queues.keys())) {
      this.flush(key);
    }
  }

  isGroupingActive(provider: AccountProvider) {
    return Array.from(this.queues.entries()).some(
      ([key, queue]) => key.startsWith(`${provider}:`) && queue.items.length > 1,
    );
  }

  private flush(queueKey: string) {
    const queue = this.queues.get(queueKey);
    if (!queue) {
      return;
    }
    if (queue.timer) {
      clearTimeout(queue.timer);
    }
    this.queues.delete(queueKey);
    if (queue.items.length > 0) {
      this.onFlush(queue.items);
    }
  }

  private pruneSeen(now: number) {
    for (const [key, value] of this.seen.entries()) {
      if (now - value >= this.dedupeWindowMs) {
        this.seen.delete(key);
      }
    }
  }
}
