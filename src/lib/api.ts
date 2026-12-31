import type {
  AttachmentMeta,
  ChatMode,
  Conversation,
  ConversationSummary,
  StreamEvent,
} from '../types.ts';

async function readJsonError(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    if (data && typeof data.error === 'string') return data.error;
  } catch {
    // ignore JSON parse failure
  }
  return fallback;
}

export async function fetchConversations(): Promise<ConversationSummary[]> {
  const res = await fetch('/api/conversations');
  if (!res.ok) throw new Error(await readJsonError(res, 'Failed to load conversations.'));
  const data = (await res.json()) as { conversations: ConversationSummary[] };
  return data.conversations || [];
}

export async function fetchConversation(id: string): Promise<Conversation> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(await readJsonError(res, 'Failed to load conversation.'));
  const data = (await res.json()) as { conversation: Conversation };
  return data.conversation;
}

export async function createConversation(mode: ChatMode, title?: string): Promise<Conversation> {
  const res = await fetch('/api/conversations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, title }),
  });
  if (!res.ok) throw new Error(await readJsonError(res, 'Failed to create conversation.'));
  const data = (await res.json()) as { conversation: Conversation };
  return data.conversation;
}

export async function updateConversation(
  id: string,
  patch: { title?: string; mode?: ChatMode }
): Promise<Conversation> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await readJsonError(res, 'Failed to update conversation.'));
  const data = (await res.json()) as { conversation: Conversation };
  return data.conversation;
}

export async function deleteConversation(id: string): Promise<void> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(await readJsonError(res, 'Failed to delete conversation.'));
}

export async function clearAllConversations(): Promise<void> {
  const res = await fetch('/api/conversations', { method: 'DELETE' });
  if (!res.ok) throw new Error(await readJsonError(res, 'Failed to clear conversations.'));
}

export function uploadFileWithProgress(
  file: File,
  onProgress: (percent: number) => void
): Promise<AttachmentMeta> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append('files', file);

    xhr.open('POST', '/api/upload', true);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      }
    };

    xhr.onload = () => {
      try {
        const payload = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300 && Array.isArray(payload.attachments) && payload.attachments[0]) {
          onProgress(100);
          resolve(payload.attachments[0] as AttachmentMeta);
        } else {
          reject(new Error(payload.error || 'Upload failed.'));
        }
      } catch {
        reject(new Error('Upload failed.'));
      }
    };

    xhr.onerror = () => reject(new Error('Network error while uploading file.'));
    xhr.onabort = () => reject(new Error('Upload cancelled.'));
    xhr.send(formData);
  });
}

export interface StreamChatOptions {
  conversationId?: string | null;
  message: string;
  mode: ChatMode;
  attachmentIds?: string[];
  regenerateFromMessageId?: string;
  signal: AbortSignal;
  onEvent: (event: StreamEvent) => void;
}

export async function streamChat(options: StreamChatOptions): Promise<void> {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: options.signal,
    body: JSON.stringify({
      conversationId: options.conversationId || undefined,
      message: options.message,
      mode: options.mode,
      attachmentIds: options.attachmentIds || [],
      regenerateFromMessageId: options.regenerateFromMessageId || undefined,
    }),
  });

  if (!res.ok) {
    throw new Error(await readJsonError(res, 'Unable to reach AI service.'));
  }

  if (!res.body) {
    throw new Error('Streaming response is not supported in this browser.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';

    for (const part of parts) {
      const line = part.split('\n').find((l) => l.startsWith('data:'));
      if (!line) continue;
      const jsonStr = line.slice(5).trim();
      if (!jsonStr) continue;
      try {
        const parsed = JSON.parse(jsonStr) as StreamEvent;
        options.onEvent(parsed);
      } catch {
        // Ignore malformed frame
      }
    }
  }
}
