import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent } from 'react';
import { FileText, Image as ImageIcon, FileSpreadsheet, FileCode2, X } from 'lucide-react';
import type { AttachmentMeta, ChatMode } from '../types.ts';
import { uploadFileWithProgress } from '../lib/api.ts';
import {
  getSpeechRecognitionCtor,
  isSpeechRecognitionSupported,
  type SpeechRecognitionInstance,
} from '../lib/speech.ts';

const ACCEPTED_TYPES = '.pdf,.txt,.md,.csv,.docx,.png,.jpg,.jpeg,.webp,.gif';
const MAX_CLIENT_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHMENTS = 5;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function AttachmentIcon({ kind }: { kind: AttachmentMeta['kind'] }) {
  if (kind === 'image') return <ImageIcon size={15} aria-hidden="true" />;
  if (kind === 'csv') return <FileSpreadsheet size={15} aria-hidden="true" />;
  if (kind === 'docx') return <FileCode2 size={15} aria-hidden="true" />;
  return <FileText size={15} aria-hidden="true" />;
}

interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (payload: { text: string; attachments: AttachmentMeta[] }) => void;
  onStop?: () => void;
  mode: ChatMode;
  onModeChange: (mode: ChatMode) => void;
  attachments: AttachmentMeta[];
  onAttachmentsChange: (updater: (prev: AttachmentMeta[]) => AttachmentMeta[]) => void;
  isGenerating?: boolean;
  enterToSend?: boolean;
  compact?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  entranceAttrs?: boolean;
}

export function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  mode,
  onModeChange,
  attachments,
  onAttachmentsChange,
  isGenerating = false,
  enterToSend = true,
  compact = false,
  autoFocus = false,
  placeholder = 'Break down a decision, problem, or idea…',
  entranceAttrs = false,
}: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const modeWrapRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const speechBaseRef = useRef<string>('');

  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; kind: 'error' | 'voice' } | null>(null);

  // Auto-resize multiline textarea cleanly
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, compact ? 180 : 220)}px`;
  }, [value, compact]);

  // Close mode popover on outside click or Escape
  useEffect(() => {
    if (!modeMenuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (modeWrapRef.current && !modeWrapRef.current.contains(e.target as Node)) {
        setModeMenuOpen(false);
      }
    }
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.key === 'Escape') setModeMenuOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [modeMenuOpen]);

  // Clean up speech recognition on unmount
  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
    };
  }, []);

  const hasUploading = attachments.some((a) => a.status === 'uploading');
  const readyAttachments = attachments.filter((a) => a.status !== 'uploading' && a.status !== 'error');
  const canSubmit = !isGenerating && !hasUploading && (value.trim().length > 0 || readyAttachments.length > 0);

  const handleFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const availableSlots = MAX_ATTACHMENTS - attachments.length;
      if (availableSlots <= 0) {
        setFeedback({ text: `You can attach up to ${MAX_ATTACHMENTS} files per message.`, kind: 'error' });
        return;
      }

      const slice = files.slice(0, availableSlots);
      if (files.length > availableSlots) {
        setFeedback({ text: `Only the first ${availableSlots} file(s) were added (max ${MAX_ATTACHMENTS}).`, kind: 'error' });
      } else {
        setFeedback(null);
      }

      for (const file of slice) {
        const tempId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const ext = file.name.split('.').pop()?.toLowerCase() || '';
        const guessKind: AttachmentMeta['kind'] =
          file.type.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)
            ? 'image'
            : ext === 'pdf' || file.type === 'application/pdf'
            ? 'pdf'
            : ext === 'csv'
            ? 'csv'
            : ext === 'docx'
            ? 'docx'
            : 'text';

        if (file.size > MAX_CLIENT_BYTES) {
          onAttachmentsChange((prev) => [
            ...prev,
            {
              id: tempId,
              name: file.name,
              mimeType: file.type || 'application/octet-stream',
              size: file.size,
              kind: guessKind,
              status: 'error',
              error: 'Exceeds 10 MB limit',
            },
          ]);
          continue;
        }

        const placeholder: AttachmentMeta = {
          id: tempId,
          name: file.name,
          mimeType: file.type || 'application/octet-stream',
          size: file.size,
          kind: guessKind,
          status: 'uploading',
          progress: 5,
        };
        onAttachmentsChange((prev) => [...prev, placeholder]);

        try {
          const uploaded = await uploadFileWithProgress(file, (progress) => {
            onAttachmentsChange((prev) =>
              prev.map((a) => (a.id === tempId ? { ...a, progress } : a))
            );
          });
          onAttachmentsChange((prev) =>
            prev.map((a) => (a.id === tempId ? { ...uploaded, status: 'ready', progress: 100 } : a))
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Upload failed';
          onAttachmentsChange((prev) =>
            prev.map((a) => (a.id === tempId ? { ...a, status: 'error', error: msg } : a))
          );
          setFeedback({ text: msg, kind: 'error' });
        }
      }
    },
    [attachments.length, onAttachmentsChange]
  );

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      void handleFiles(e.target.files);
      e.target.value = '';
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files?.length) {
      void handleFiles(e.dataTransfer.files);
    }
  };

  const handleSend = () => {
    if (isGenerating) {
      onStop?.();
      return;
    }
    if (!canSubmit) return;
    if (isRecording) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      setIsRecording(false);
    }
    setFeedback(null);
    onSubmit({ text: value.trim(), attachments: readyAttachments });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && enterToSend) {
      e.preventDefault();
      handleSend();
    }
  };

  const toggleVoice = () => {
    if (isRecording) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      setIsRecording(false);
      setFeedback(null);
      return;
    }

    if (!isSpeechRecognitionSupported()) {
      setFeedback({
        text: 'Voice input is not supported in this browser. Try Chrome, Edge, or Safari.',
        kind: 'error',
      });
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = navigator.language || 'en-US';
      speechBaseRef.current = value ? `${value.trimEnd()} ` : '';

      rec.onresult = (event) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }
        onChange(`${speechBaseRef.current}${transcript}`);
      };

      rec.onerror = (event) => {
        setIsRecording(false);
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setFeedback({ text: 'Microphone permission was denied.', kind: 'error' });
        } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
          setFeedback({ text: 'Voice recognition error. Please try again.', kind: 'error' });
        } else {
          setFeedback(null);
        }
      };

      rec.onend = () => {
        setIsRecording(false);
        setFeedback((prev) => (prev?.kind === 'voice' ? null : prev));
      };

      recognitionRef.current = rec;
      rec.start();
      setIsRecording(true);
      setFeedback({ text: 'Listening… click the mic again to stop.', kind: 'voice' });
    } catch {
      setIsRecording(false);
      setFeedback({ text: 'Could not start microphone input.', kind: 'error' });
    }
  };

  const removeAttachment = (id: string) => {
    onAttachmentsChange((prev) => prev.filter((a) => a.id !== id));
    setFeedback(null);
  };

  const isDeep = mode === 'deepthink';

  return (
    <div
      className={`composer-shell${compact ? ' chat-composer-shell' : ''}`}
      {...(entranceAttrs ? { 'data-enter': 'composer' } : {})}
    >
      <div
        className={`composer${compact ? ' compact' : ''}${isDragOver ? ' drag-over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={handleDrop}
        onClick={(e) => {
          if (e.target === e.currentTarget) textareaRef.current?.focus();
        }}
      >
        <div
          className="composer-glow"
          aria-hidden="true"
          {...(entranceAttrs ? { 'data-enter': 'glow' } : {})}
        />

        {attachments.length > 0 && (
          <div className="composer-attachments" aria-label="Selected attachments">
            {attachments.map((att) => (
              <div
                key={att.id}
                className={`att-chip${att.status === 'error' ? ' error' : ''}`}
                title={att.error || att.name}
              >
                <AttachmentIcon kind={att.kind} />
                <div className="att-chip-info">
                  <span className="att-chip-name">{att.name}</span>
                  <span className="att-chip-meta">
                    {att.status === 'uploading'
                      ? `Uploading ${att.progress ?? 0}%`
                      : att.status === 'error'
                      ? att.error || 'Error'
                      : `${att.kind} · ${formatBytes(att.size)}`}
                  </span>
                  {att.status === 'uploading' && (
                    <div className="att-progress">
                      <div className="att-progress-fill" style={{ width: `${att.progress ?? 10}%` }} />
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="att-remove"
                  aria-label={`Remove ${att.name}`}
                  onClick={() => removeAttachment(att.id)}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          className="composer-textarea"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          rows={compact ? 1 : 2}
          autoFocus={autoFocus}
          aria-label="Message input"
          {...(entranceAttrs ? { 'data-enter': 'placeholder' } : {})}
        />

        {feedback && (
          <div className={`composer-feedback${feedback.kind === 'voice' ? ' voice' : ''}`} role="status">
            <span>{feedback.text}</span>
            <button
              type="button"
              className="att-remove"
              aria-label="Dismiss notice"
              onClick={() => setFeedback(null)}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="composer-controls">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ACCEPTED_TYPES}
            onChange={handleFileInputChange}
            hidden
            aria-hidden="true"
          />

          <button
            className="chip chip-round"
            type="button"
            aria-label="Add attachment"
            title="Attach PDF, TXT, DOCX, CSV, or Image (max 10 MB)"
            onClick={() => fileInputRef.current?.click()}
            {...(entranceAttrs ? { 'data-enter': 'ctrl' } : {})}
          >
            <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>

          <div className="mode-wrap" ref={modeWrapRef}>
            <button
              className={`chip chip-pill${isDeep ? ' deepthink-active' : ''}`}
              type="button"
              aria-pressed={isDeep}
              aria-haspopup="listbox"
              aria-expanded={modeMenuOpen}
              onClick={() => setModeMenuOpen((open) => !open)}
              {...(entranceAttrs ? { 'data-enter': 'ctrl' } : {})}
            >
              <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 18h6" />
                <path d="M10 21h4" />
                <path d="M12 3a6 6 0 0 0-3.8 10.6c.8.65 1.3 1.55 1.3 2.6V16h5v.2c0-1.05.5-1.95 1.3-2.6A6 6 0 0 0 12 3Z" />
              </svg>
              <span>{isDeep ? 'DeepThink' : 'Standard'}</span>
            </button>

            {modeMenuOpen && (
              <div className="mode-popover" role="listbox" aria-label="Select reasoning mode">
                <button
                  type="button"
                  role="option"
                  aria-selected={mode === 'standard'}
                  className={`mode-option std${mode === 'standard' ? ' selected' : ''}`}
                  onClick={() => {
                    onModeChange('standard');
                    setModeMenuOpen(false);
                  }}
                >
                  <span className="mode-option-dot" aria-hidden="true" />
                  <span>
                    <span className="mode-option-title">Standard</span>
                    <span className="mode-option-desc">
                      Direct answers, clear explanations, and concise general-purpose help.
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  role="option"
                  aria-selected={mode === 'deepthink'}
                  className={`mode-option deep${mode === 'deepthink' ? ' selected' : ''}`}
                  onClick={() => {
                    onModeChange('deepthink');
                    setModeMenuOpen(false);
                  }}
                >
                  <span className="mode-option-dot" aria-hidden="true" />
                  <span>
                    <span className="mode-option-title">DeepThink</span>
                    <span className="mode-option-desc">
                      Structured breakdown with assumptions, alternatives, trade-offs, and clear conclusions.
                    </span>
                  </span>
                </button>
              </div>
            )}
          </div>

          <div className="composer-spacer" aria-hidden="true" />

          <button
            className={`mic-btn${isRecording ? ' recording' : ''}`}
            type="button"
            aria-label={isRecording ? 'Stop voice recording' : 'Voice input'}
            aria-pressed={isRecording}
            title={isRecording ? 'Stop recording' : 'Voice input'}
            onClick={toggleVoice}
            {...(entranceAttrs ? { 'data-enter': 'ctrl' } : {})}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0" />
              <path d="M12 18v3" />
              <path d="M9 21h6" />
            </svg>
          </button>

          <button
            className={`send-btn${isGenerating ? ' stop-mode' : ''}`}
            type="button"
            aria-label={isGenerating ? 'Stop generating' : 'Send message'}
            title={isGenerating ? 'Stop generating' : 'Send message'}
            disabled={!isGenerating && !canSubmit}
            onClick={handleSend}
            {...(entranceAttrs ? { 'data-enter': 'ctrl' } : {})}
          >
            <span className="send-inner">
              {isGenerating ? (
                <span className="stop-square" aria-hidden="true" />
              ) : (
                <svg viewBox="0 0 24 24" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 19V5" />
                  <path d="M6 11l6-6 6 6" />
                </svg>
              )}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
