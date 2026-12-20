import { createStore, del, entries, set } from 'idb-keyval';
import { api } from '../api';
import type { Block } from '../types';

export type SaveState = 'saved' | 'saving' | 'dirty' | 'failed';
type Content = Block[] | string;
export interface Draft {
  key: string;
  pageId: string;
  value: Content;
  base: string;
  time: number;
}

let store: ReturnType<typeof createStore> | undefined;
function drafts() {
  return store ??= createStore('quillio-drafts', 'pending');
}

export async function readDrafts(pageId: string) {
  const all = await entries<string, Draft>(drafts());
  return all.map(([, draft]) => draft).filter(draft => draft.pageId === pageId)
    .sort((a, b) => b.time - a.time);
}

export async function forgetDraft(key: string) {
  await del(key, drafts());
}

export async function writeSnapshot(pageId: string, value: Content, base: string, keepalive = false) {
  if (typeof value === 'string') return (await api.saveTitle(pageId, value, base, keepalive)).page.title;
  return (await api.saveBlocks(pageId, value, base, keepalive)).revision;
}

const pending = new Set<SaveQueue>();
export async function flushChanges() {
  await Promise.all([...pending].map(queue => queue.flush()));
  return pending.size === 0;
}

window.addEventListener('online', () => void flushChanges());
window.addEventListener('beforeunload', event => {
  if (!pending.size) return;
  for (const queue of pending) void queue.flush(true);
  event.preventDefault();
  event.returnValue = true;
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) void flushChanges();
});
Object.assign(window, { quillioFlush: flushChanges });

// One writer per editor. New edits replace only the waiting snapshot, never
// an in-flight write. Each window has its own draft, even for the same page.
export class SaveQueue {
  private pageId: string;
  private base: string;
  private key = crypto.randomUUID();
  private latest?: Draft;
  private timer?: number;
  private running?: Promise<void>;
  private retries = 0;
  private warned = false;
  private detached = false;
  private notify: (state: SaveState, error?: string) => void;

  constructor(pageId: string, base: string, notify: (state: SaveState, error?: string) => void) {
    this.pageId = pageId;
    this.base = base;
    this.notify = notify;
  }

  private async persist(draft?: Draft) {
    try {
      if (draft) await set(this.key, draft, drafts());
      else await forgetDraft(this.key);
    } catch {
      if (!this.warned) this.notify(draft ? 'dirty' : 'saved', 'Local draft storage unavailable. Check browser storage.');
      this.warned = true;
    }
  }

  edit(value: Content) {
    const draft = { key: this.key, pageId: this.pageId, base: this.base, value, time: Date.now() };
    this.latest = draft;
    pending.add(this);
    void this.persist(draft);
    this.notify('dirty');
    this.retries = 0;
    this.schedule(550);
  }

  private schedule(delay: number) {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.flush(), delay);
  }

  flush(keepalive = false): Promise<void> {
    if (this.running) return this.running;
    window.clearTimeout(this.timer);
    this.running = this.drain(keepalive).finally(() => {
      this.running = undefined;
      if (!this.latest || this.detached) pending.delete(this);
    });
    return this.running;
  }

  private async drain(keepalive: boolean) {
    while (this.latest) {
      const snapshot = this.latest;
      this.notify('saving');
      try {
        this.base = await writeSnapshot(this.pageId, snapshot.value, this.base, keepalive);
      } catch (error) {
        const status = (error as { status?: number }).status;
        if ((!status || status >= 500) && !this.detached && this.retries < 3) {
          this.schedule(1000 * 2 ** this.retries++);
          this.notify('dirty');
        } else {
          this.notify('failed', error instanceof Error ? error.message : 'Save failed.');
        }
        return;
      }
      this.retries = 0;
      if (snapshot === this.latest) {
        this.latest = undefined;
        await this.persist();
        if (!this.latest) this.notify('saved');
      } else {
        this.latest = { ...this.latest, base: this.base };
        void this.persist(this.latest);
      }
    }
  }

  attach() {
    this.detached = false;
    return () => {
      this.detached = true;
      if (this.latest) void this.flush();
    };
  }
}
