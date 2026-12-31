import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { ChatMessage, ChatMode, Conversation, ConversationSummary } from '../src/types.ts';

export interface ConversationRepository {
  list(): Promise<ConversationSummary[]>;
  get(id: string): Promise<Conversation | null>;
  create(input?: { title?: string; mode?: ChatMode }): Promise<Conversation>;
  update(id: string, patch: { title?: string; mode?: ChatMode }): Promise<Conversation | null>;
  remove(id: string): Promise<boolean>;
  clearAll(): Promise<void>;
  appendMessage(conversationId: string, message: ChatMessage): Promise<Conversation | null>;
  updateMessage(
    conversationId: string,
    messageId: string,
    patch: Partial<Pick<ChatMessage, 'content' | 'status' | 'errorMessage' | 'mode'>>
  ): Promise<ChatMessage | null>;
  truncateFromMessage(conversationId: string, messageId: string): Promise<Conversation | null>;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'deepthink.json');

interface StoreShape {
  version: number;
  conversations: Conversation[];
}

function toSummary(conv: Conversation): ConversationSummary {
  const lastMsg = conv.messages[conv.messages.length - 1];
  const rawPreview = lastMsg ? lastMsg.content.replace(/\s+/g, ' ').trim() : '';
  return {
    id: conv.id,
    title: conv.title,
    mode: conv.mode,
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt,
    messageCount: conv.messages.length,
    lastMessagePreview: rawPreview ? rawPreview.slice(0, 90) : undefined,
  };
}

export function deriveTitleFromMessage(text: string, fallback = 'New chat'): string {
  const cleaned = text.replace(/\s+/g, ' ').replace(/[#*`_~]/g, '').trim();
  if (!cleaned) return fallback;
  if (cleaned.length <= 48) return cleaned;
  const slice = cleaned.slice(0, 48);
  const lastSpace = slice.lastIndexOf(' ');
  return (lastSpace > 20 ? slice.slice(0, lastSpace) : slice).trim() + '…';
}

export class FileConversationRepository implements ConversationRepository {
  private cache: StoreShape | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  private async ensureLoaded(): Promise<StoreShape> {
    if (this.cache) return this.cache;
    try {
      const raw = await fs.readFile(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw) as StoreShape;
      if (parsed && Array.isArray(parsed.conversations)) {
        this.cache = parsed;
        return this.cache;
      }
    } catch {
      // First run or unreadable store — initialize cleanly
    }
    this.cache = { version: 1, conversations: [] };
    await this.flush();
    return this.cache;
  }

  private async flush(): Promise<void> {
    if (!this.cache) return;
    const snapshot = JSON.stringify(this.cache, null, 2);
    const nextWrite = this.writeQueue.then(async () => {
      await fs.mkdir(DATA_DIR, { recursive: true });
      const tmpPath = `${DB_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      await fs.writeFile(tmpPath, snapshot, 'utf8');
      await fs.rename(tmpPath, DB_FILE);
    });
    this.writeQueue = nextWrite.catch(() => {});
    return nextWrite;
  }

  async list(): Promise<ConversationSummary[]> {
    const store = await this.ensureLoaded();
    return [...store.conversations]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(toSummary);
  }

  async get(id: string): Promise<Conversation | null> {
    const store = await this.ensureLoaded();
    const found = store.conversations.find((c) => c.id === id);
    return found ? structuredClone(found) : null;
  }

  async create(input?: { title?: string; mode?: ChatMode }): Promise<Conversation> {
    const store = await this.ensureLoaded();
    const now = new Date().toISOString();
    const conv: Conversation = {
      id: `conv_${crypto.randomUUID()}`,
      title: (input?.title || 'New chat').trim().slice(0, 120) || 'New chat',
      mode: input?.mode === 'deepthink' ? 'deepthink' : 'standard',
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
      messages: [],
    };
    store.conversations.unshift(conv);
    await this.flush();
    return structuredClone(conv);
  }

  async update(id: string, patch: { title?: string; mode?: ChatMode }): Promise<Conversation | null> {
    const store = await this.ensureLoaded();
    const conv = store.conversations.find((c) => c.id === id);
    if (!conv) return null;
    if (typeof patch.title === 'string') {
      const trimmed = patch.title.trim().slice(0, 120);
      if (trimmed) conv.title = trimmed;
    }
    if (patch.mode === 'standard' || patch.mode === 'deepthink') {
      conv.mode = patch.mode;
    }
    conv.updatedAt = new Date().toISOString();
    await this.flush();
    return structuredClone(conv);
  }

  async remove(id: string): Promise<boolean> {
    const store = await this.ensureLoaded();
    const idx = store.conversations.findIndex((c) => c.id === id);
    if (idx === -1) return false;
    store.conversations.splice(idx, 1);
    await this.flush();
    return true;
  }

  async clearAll(): Promise<void> {
    const store = await this.ensureLoaded();
    store.conversations = [];
    await this.flush();
  }

  async appendMessage(conversationId: string, message: ChatMessage): Promise<Conversation | null> {
    const store = await this.ensureLoaded();
    const conv = store.conversations.find((c) => c.id === conversationId);
    if (!conv) return null;
    conv.messages.push(structuredClone(message));
    conv.messageCount = conv.messages.length;
    conv.updatedAt = new Date().toISOString();
    await this.flush();
    return structuredClone(conv);
  }

  async updateMessage(
    conversationId: string,
    messageId: string,
    patch: Partial<Pick<ChatMessage, 'content' | 'status' | 'errorMessage' | 'mode'>>
  ): Promise<ChatMessage | null> {
    const store = await this.ensureLoaded();
    const conv = store.conversations.find((c) => c.id === conversationId);
    if (!conv) return null;
    const msg = conv.messages.find((m) => m.id === messageId);
    if (!msg) return null;
    if (patch.content !== undefined) msg.content = patch.content;
    if (patch.status !== undefined) msg.status = patch.status;
    if (patch.errorMessage !== undefined) msg.errorMessage = patch.errorMessage;
    if (patch.mode !== undefined) msg.mode = patch.mode;
    conv.updatedAt = new Date().toISOString();
    await this.flush();
    return structuredClone(msg);
  }

  async truncateFromMessage(conversationId: string, messageId: string): Promise<Conversation | null> {
    const store = await this.ensureLoaded();
    const conv = store.conversations.find((c) => c.id === conversationId);
    if (!conv) return null;
    const idx = conv.messages.findIndex((m) => m.id === messageId);
    if (idx === -1) return null;
    conv.messages = conv.messages.slice(0, idx);
    conv.messageCount = conv.messages.length;
    conv.updatedAt = new Date().toISOString();
    await this.flush();
    return structuredClone(conv);
  }
}

export const conversationRepo: ConversationRepository = new FileConversationRepository();
