import crypto from 'node:crypto';
import path from 'node:path';
import mammoth from 'mammoth';
import type { AttachmentKind, AttachmentMeta } from '../src/types.ts';

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB per file
export const MAX_FILES_PER_UPLOAD = 5;
const MAX_EXTRACTED_TEXT_CHARS = 120_000;
const ATTACHMENT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_STORED_ATTACHMENTS = 120;

export interface StoredAttachment {
  meta: AttachmentMeta;
  /** Raw UTF-8 text extracted from TXT, CSV, or DOCX */
  extractedText?: string;
  /** Base64 payload for PDF or image binary attachments */
  base64Data?: string;
  storedAt: number;
}

const EXTENSION_KIND_MAP: Record<string, AttachmentKind> = {
  '.pdf': 'pdf',
  '.txt': 'text',
  '.md': 'text',
  '.csv': 'csv',
  '.docx': 'docx',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.gif': 'image',
};

const MIME_KIND_MAP: Record<string, AttachmentKind> = {
  'application/pdf': 'pdf',
  'text/plain': 'text',
  'text/markdown': 'text',
  'text/csv': 'csv',
  'application/csv': 'csv',
  'application/vnd.ms-excel': 'csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'image/png': 'image',
  'image/jpeg': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
};

const SAFE_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

const attachmentStore = new Map<string, StoredAttachment>();

function sanitizeFileName(raw: string): string {
  const base = path.basename(raw || 'file');
  return base.replace(/[^\w.\- ()[\]]+/g, '_').slice(0, 120) || 'file';
}

function resolveKind(originalName: string, mimeType: string): AttachmentKind | null {
  const ext = path.extname(originalName).toLowerCase();
  const normalizedMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (MIME_KIND_MAP[normalizedMime]) return MIME_KIND_MAP[normalizedMime];
  if (EXTENSION_KIND_MAP[ext]) return EXTENSION_KIND_MAP[ext];
  return null;
}

function normalizeMime(kind: AttachmentKind, originalName: string, rawMime: string): string {
  const clean = (rawMime || '').split(';')[0].trim().toLowerCase();
  if (kind === 'image') {
    if (SAFE_IMAGE_MIMES.has(clean)) return clean;
    const ext = path.extname(originalName).toLowerCase();
    if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
    if (ext === '.webp') return 'image/webp';
    if (ext === '.gif') return 'image/gif';
    return 'image/png';
  }
  if (kind === 'pdf') return 'application/pdf';
  if (kind === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (kind === 'csv') return 'text/csv';
  return 'text/plain';
}

function pruneStore(): void {
  const now = Date.now();
  for (const [id, entry] of attachmentStore.entries()) {
    if (now - entry.storedAt > ATTACHMENT_TTL_MS) {
      attachmentStore.delete(id);
    }
  }
  if (attachmentStore.size > MAX_STORED_ATTACHMENTS) {
    const sorted = [...attachmentStore.entries()].sort((a, b) => a[1].storedAt - b[1].storedAt);
    const excess = sorted.length - MAX_STORED_ATTACHMENTS;
    for (let i = 0; i < excess; i++) {
      attachmentStore.delete(sorted[i][0]);
    }
  }
}

export class AttachmentValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export async function processAndStoreFile(file: {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}): Promise<AttachmentMeta> {
  pruneStore();

  if (!file || !file.buffer || file.size === 0) {
    throw new AttachmentValidationError('Uploaded file is empty.');
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new AttachmentValidationError('File exceeds the 10 MB size limit.', 413);
  }

  const safeName = sanitizeFileName(file.originalname);
  const kind = resolveKind(safeName, file.mimetype);
  if (!kind) {
    throw new AttachmentValidationError(
      `Unsupported file type for "${safeName}". Supported: PDF, TXT, DOCX, CSV, PNG, JPG, WEBP, GIF.`
    );
  }

  const mimeType = normalizeMime(kind, safeName, file.mimetype);
  const id = `att_${crypto.randomUUID()}`;

  const stored: StoredAttachment = {
    meta: {
      id,
      name: safeName,
      mimeType,
      size: file.size,
      kind,
      status: 'ready',
      progress: 100,
    },
    storedAt: Date.now(),
  };

  if (kind === 'text' || kind === 'csv') {
    const text = file.buffer.toString('utf8').replace(/\0/g, '').trim();
    if (!text) {
      throw new AttachmentValidationError(`"${safeName}" does not contain readable text.`);
    }
    const truncated = text.length > MAX_EXTRACTED_TEXT_CHARS
      ? `${text.slice(0, MAX_EXTRACTED_TEXT_CHARS)}\n\n[Truncated after ${MAX_EXTRACTED_TEXT_CHARS} characters]`
      : text;
    stored.extractedText = truncated;
    stored.meta.previewText = text.slice(0, 240);
  } else if (kind === 'docx') {
    try {
      const result = await mammoth.extractRawText({ buffer: file.buffer });
      const text = (result.value || '').trim();
      if (!text) {
        throw new AttachmentValidationError(`Could not extract readable text from "${safeName}".`);
      }
      const truncated = text.length > MAX_EXTRACTED_TEXT_CHARS
        ? `${text.slice(0, MAX_EXTRACTED_TEXT_CHARS)}\n\n[Truncated after ${MAX_EXTRACTED_TEXT_CHARS} characters]`
        : text;
      stored.extractedText = truncated;
      stored.meta.previewText = text.slice(0, 240);
    } catch (err) {
      if (err instanceof AttachmentValidationError) throw err;
      throw new AttachmentValidationError(`Failed to parse DOCX file "${safeName}".`);
    }
  } else if (kind === 'pdf') {
    // Verify basic PDF magic header %PDF-
    const header = file.buffer.subarray(0, 5).toString('ascii');
    if (header !== '%PDF-') {
      throw new AttachmentValidationError(`"${safeName}" is not a valid PDF document.`);
    }
    stored.base64Data = file.buffer.toString('base64');
  } else if (kind === 'image') {
    stored.base64Data = file.buffer.toString('base64');
  }

  attachmentStore.set(id, stored);
  return structuredClone(stored.meta);
}

export function getStoredAttachments(ids: string[]): StoredAttachment[] {
  pruneStore();
  const out: StoredAttachment[] = [];
  for (const id of ids) {
    if (typeof id !== 'string') continue;
    const item = attachmentStore.get(id);
    if (item) out.push(item);
  }
  return out;
}

export function getStoredAttachment(id: string): StoredAttachment | undefined {
  pruneStore();
  return attachmentStore.get(id);
}
