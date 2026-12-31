import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { aiProvider, mapGeminiError } from './server/ai.ts';
import {
  AttachmentValidationError,
  MAX_FILE_SIZE_BYTES,
  MAX_FILES_PER_UPLOAD,
  getStoredAttachments,
  processAndStoreFile,
} from './server/attachments.ts';
import { conversationRepo, deriveTitleFromMessage } from './server/store.ts';
import { buildProjectZip } from './server/zip.ts';
import type { ChatMessage, ChatMode, StreamEvent } from './src/types.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const MAX_MESSAGE_CHARS = 32_000;

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(express.json({ limit: '2mb' }));

// Basic security headers (no X-Frame-Options so AI Studio iframe preview works)
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: MAX_FILES_PER_UPLOAD,
  },
});

function writeSse(res: Response, payload: StreamEvent): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function parseMode(raw: unknown): ChatMode {
  return raw === 'deepthink' ? 'deepthink' : 'standard';
}

function isValidId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id);
}

/* ── Health / Status (no secrets leaked) ── */
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    provider: aiProvider.name,
    model: aiProvider.model,
    configured: Boolean(process.env.GEMINI_API_KEY),
  });
});

/* ── Download standalone HTML file ── */
app.get('/api/download/html', (_req: Request, res: Response) => {
  const publicHtml = path.resolve(process.cwd(), 'public', 'deepthink.html');
  const distHtml = path.resolve(process.cwd(), 'dist', 'deepthink.html');
  const target = fs.existsSync(publicHtml) ? publicHtml : distHtml;
  if (!fs.existsSync(target)) {
    res.status(404).json({ error: 'Downloadable HTML file not found.' });
    return;
  }
  res.download(target, 'deepthink.html');
});

/* ── Download full project ZIP (excludes secrets, node_modules, dist, data) ── */
app.get('/api/download/zip', async (_req: Request, res: Response) => {
  try {
    const { buffer } = await buildProjectZip(process.cwd());
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="deepthink-ai.zip"');
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (err) {
    console.error('[GET /api/download/zip]', err);
    res.status(500).json({ error: 'Failed to generate project ZIP archive.' });
  }
});

/* ── Conversations CRUD ── */
app.get('/api/conversations', async (_req: Request, res: Response) => {
  try {
    const list = await conversationRepo.list();
    res.json({ conversations: list });
  } catch (err) {
    console.error('[GET /api/conversations]', err);
    res.status(500).json({ error: 'Failed to load conversations.' });
  }
});

app.get('/api/conversations/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    const conv = await conversationRepo.get(id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ conversation: conv });
  } catch (err) {
    console.error('[GET /api/conversations/:id]', err);
    res.status(500).json({ error: 'Failed to load conversation.' });
  }
});

app.post('/api/conversations', async (req: Request, res: Response) => {
  try {
    const title = typeof req.body?.title === 'string' ? req.body.title : undefined;
    const mode = parseMode(req.body?.mode);
    const conv = await conversationRepo.create({ title, mode });
    res.status(201).json({ conversation: conv });
  } catch (err) {
    console.error('[POST /api/conversations]', err);
    res.status(500).json({ error: 'Failed to create conversation.' });
  }
});

app.patch('/api/conversations/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    const patch: { title?: string; mode?: ChatMode } = {};
    if (typeof req.body?.title === 'string') {
      const trimmed = req.body.title.trim();
      if (!trimmed) {
        res.status(400).json({ error: 'Conversation title cannot be empty.' });
        return;
      }
      patch.title = trimmed.slice(0, 120);
    }
    if (req.body?.mode === 'standard' || req.body?.mode === 'deepthink') {
      patch.mode = req.body.mode;
    }
    if (Object.keys(patch).length === 0) {
      res.status(400).json({ error: 'No valid fields provided to update.' });
      return;
    }
    const updated = await conversationRepo.update(id, patch);
    if (!updated) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ conversation: updated });
  } catch (err) {
    console.error('[PATCH /api/conversations/:id]', err);
    res.status(500).json({ error: 'Failed to update conversation.' });
  }
});

app.delete('/api/conversations/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }
    const removed = await conversationRepo.remove(id);
    if (!removed) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ deleted: true, id });
  } catch (err) {
    console.error('[DELETE /api/conversations/:id]', err);
    res.status(500).json({ error: 'Failed to delete conversation.' });
  }
});

app.delete('/api/conversations', async (_req: Request, res: Response) => {
  try {
    await conversationRepo.clearAll();
    res.json({ cleared: true });
  } catch (err) {
    console.error('[DELETE /api/conversations]', err);
    res.status(500).json({ error: 'Failed to clear conversations.' });
  }
});

/* ── File Upload & Processing ── */
app.post('/api/upload', (req: Request, res: Response) => {
  upload.array('files', MAX_FILES_PER_UPLOAD)(req, res, async (uploadErr: unknown) => {
    if (uploadErr) {
      if (uploadErr instanceof multer.MulterError) {
        const msg =
          uploadErr.code === 'LIMIT_FILE_SIZE'
            ? 'File exceeds the 10 MB size limit.'
            : uploadErr.code === 'LIMIT_FILE_COUNT'
            ? `You can upload up to ${MAX_FILES_PER_UPLOAD} files at a time.`
            : 'Upload failed validation.';
        res.status(400).json({ error: msg });
        return;
      }
      res.status(400).json({ error: 'Could not process uploaded file.' });
      return;
    }

    const files = (req.files as Express.Multer.File[] | undefined) || [];
    if (files.length === 0) {
      res.status(400).json({ error: 'No files provided.' });
      return;
    }

    try {
      const processed = [];
      for (const file of files) {
        const meta = await processAndStoreFile({
          originalname: file.originalname,
          mimetype: file.mimetype,
          size: file.size,
          buffer: file.buffer,
        });
        processed.push(meta);
      }
      res.status(201).json({ attachments: processed });
    } catch (err) {
      if (err instanceof AttachmentValidationError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      console.error('[POST /api/upload]', err);
      res.status(500).json({ error: 'Failed to process uploaded file(s).' });
    }
  });
});

/* ── Streaming Chat Endpoint ── */
app.post('/api/chat', async (req: Request, res: Response) => {
  const mode = parseMode(req.body?.mode);
  const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  const rawConvId = req.body?.conversationId;
  const rawAttachmentIds = Array.isArray(req.body?.attachmentIds)
    ? req.body.attachmentIds.filter((id: unknown): id is string => isValidId(id))
    : [];
  const regenerateFromMessageId = isValidId(req.body?.regenerateFromMessageId)
    ? req.body.regenerateFromMessageId
    : null;

  if (rawMessage.length > MAX_MESSAGE_CHARS) {
    res.status(400).json({ error: `Message is too long (maximum ${MAX_MESSAGE_CHARS} characters).` });
    return;
  }

  const storedAttachments = getStoredAttachments(rawAttachmentIds);
  if (!regenerateFromMessageId && !rawMessage && storedAttachments.length === 0) {
    res.status(400).json({ error: 'Please enter a message or attach a supported file.' });
    return;
  }

  // Open conversation or create one
  let conv = isValidId(rawConvId) ? await conversationRepo.get(rawConvId) : null;
  if (!conv) {
    const initialTitle = deriveTitleFromMessage(
      rawMessage || storedAttachments.map((a) => a.meta.name).join(', ')
    );
    conv = await conversationRepo.create({ title: initialTitle, mode });
  }

  let isFirstTurn = false;
  let userMessage: ChatMessage | undefined;

  if (regenerateFromMessageId) {
    const truncated = await conversationRepo.truncateFromMessage(conv.id, regenerateFromMessageId);
    if (!truncated) {
      res.status(404).json({ error: 'Message to regenerate was not found.' });
      return;
    }
    conv = truncated;
    const lastUser = [...conv.messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) {
      res.status(400).json({ error: 'No preceding user message found to regenerate from.' });
      return;
    }
    userMessage = lastUser;
  } else {
    isFirstTurn = conv.messages.length === 0;
    const now = new Date().toISOString();
    userMessage = {
      id: `msg_${crypto.randomUUID()}`,
      role: 'user',
      content: rawMessage,
      mode,
      attachments: storedAttachments.length > 0 ? storedAttachments.map((a) => ({ ...a.meta })) : undefined,
      createdAt: now,
      status: 'complete',
    };
    const nextTitle =
      isFirstTurn || conv.title === 'New chat'
        ? deriveTitleFromMessage(rawMessage || storedAttachments.map((a) => a.meta.name).join(', '))
        : undefined;

    await conversationRepo.appendMessage(conv.id, userMessage);
    if (nextTitle || conv.mode !== mode) {
      const updated = await conversationRepo.update(conv.id, { title: nextTitle, mode });
      if (updated) conv = updated;
    } else {
      conv = (await conversationRepo.get(conv.id)) || conv;
    }
  }

  // Create placeholder assistant message
  const assistantMessage: ChatMessage = {
    id: `msg_${crypto.randomUUID()}`,
    role: 'assistant',
    content: '',
    mode,
    createdAt: new Date().toISOString(),
    status: 'streaming',
  };
  await conversationRepo.appendMessage(conv.id, assistantMessage);

  // Set SSE headers
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  writeSse(res, {
    type: 'meta',
    conversationId: conv.id,
    userMessageId: userMessage.id,
    assistantMessageId: assistantMessage.id,
    title: conv.title,
    mode,
  });

  const controller = new AbortController();
  let clientClosed = false;

  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
      controller.abort();
    }
  });

  // Load history up to (and including) the latest user message, excluding the streaming placeholder
  const historyForModel = conv.messages.filter((m) => m.id !== assistantMessage.id);

  // Fire optional AI title generation concurrently on first user turn (only if text exists)
  const titlePromise =
    isFirstTurn && rawMessage
      ? aiProvider.generateTitle(rawMessage)
      : Promise.resolve<string | null>(null);

  let accumulated = '';
  try {
    accumulated = await aiProvider.streamReply({
      history: historyForModel,
      attachmentsForLatest: regenerateFromMessageId
        ? getStoredAttachments((userMessage.attachments || []).map((a) => a.id))
        : storedAttachments,
      mode,
      signal: controller.signal,
      onDelta(text) {
        writeSse(res, { type: 'delta', text });
      },
    });

    if (controller.signal.aborted || clientClosed) {
      const saved = await conversationRepo.updateMessage(conv.id, assistantMessage.id, {
        content: accumulated,
        status: 'stopped',
      });
      if (!clientClosed) {
        writeSse(res, {
          type: 'stopped',
          message: saved || { ...assistantMessage, content: accumulated, status: 'stopped' },
          updatedAt: new Date().toISOString(),
        });
      }
      res.end();
      return;
    }

    const aiTitle = await Promise.race([
      titlePromise,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
    ]);

    let finalTitle = conv.title;
    if (aiTitle) {
      const renamed = await conversationRepo.update(conv.id, { title: aiTitle });
      if (renamed) finalTitle = renamed.title;
    }

    const saved = await conversationRepo.updateMessage(conv.id, assistantMessage.id, {
      content: accumulated,
      status: 'complete',
    });

    writeSse(res, {
      type: 'done',
      message: saved || { ...assistantMessage, content: accumulated, status: 'complete' },
      conversationTitle: finalTitle,
      updatedAt: new Date().toISOString(),
    });
    res.end();
  } catch (err) {
    if (controller.signal.aborted || clientClosed) {
      await conversationRepo.updateMessage(conv.id, assistantMessage.id, {
        content: accumulated,
        status: 'stopped',
      });
      if (!res.writableEnded) res.end();
      return;
    }

    const mapped = mapGeminiError(err);
    console.error('[POST /api/chat]', mapped.code, err);
    await conversationRepo.updateMessage(conv.id, assistantMessage.id, {
      content: accumulated,
      status: 'error',
      errorMessage: mapped.message,
    });
    writeSse(res, {
      type: 'error',
      error: mapped.message,
      code: mapped.code,
    });
    res.end();
  }
});

/* ── Fallback 404 for unknown API routes ── */
app.all('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

/* ── Frontend Serving (Vite dev middleware or static dist) ── */
async function startServer() {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DeepThink server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start DeepThink server:', err);
  process.exit(1);
});
