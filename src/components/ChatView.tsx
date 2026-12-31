import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  Check,
  ChevronDown,
  Copy,
  FileText,
  PanelLeft,
  RotateCcw,
  Settings,
  SquarePen,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AppSettings, AttachmentMeta, ChatMessage, ChatMode, ConversationSummary } from '../types.ts';
import { isSpeechSynthesisSupported, speakText, stopSpeaking } from '../lib/speech.ts';
import { Logo } from './Logo.tsx';
import { Composer } from './Composer.tsx';
import { ChatSidebar } from './ChatSidebar.tsx';
import { MarkdownMessage } from './MarkdownMessage.tsx';
import { SettingsModal } from './SettingsModal.tsx';

const STARTER_PROMPTS = [
  'Should we expand into the European market next quarter? Weigh trade-offs and assumptions.',
  'Compare microservices vs a modular monolith for a 10-person engineering team.',
  'Outline a practical 90-day plan to reduce B2B SaaS churn from 6% to 3%.',
  'Help me think through a career move from senior IC to engineering manager.',
];

interface ChatViewProps {
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  activeTitle: string;
  messages: ChatMessage[];
  mode: ChatMode;
  onModeChange: (mode: ChatMode) => void;
  draft: string;
  onDraftChange: (v: string) => void;
  attachments: AttachmentMeta[];
  onAttachmentsChange: (updater: (prev: AttachmentMeta[]) => AttachmentMeta[]) => void;
  isGenerating: boolean;
  onSend: (payload: { text: string; attachments: AttachmentMeta[] }) => void;
  onStop: () => void;
  onRegenerate: (assistantMessageId: string) => void;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onRenameConversation: (id: string, title: string) => Promise<void>;
  onDeleteConversation: (id: string) => Promise<void>;
  onClearAllConversations: () => Promise<void>;
  onGoHome: () => void;
  settings: AppSettings;
  onSettingsChange: (next: AppSettings) => void;
}

export function ChatView({
  conversations,
  activeConversationId,
  activeTitle,
  messages,
  mode,
  onModeChange,
  draft,
  onDraftChange,
  attachments,
  onAttachmentsChange,
  isGenerating,
  onSend,
  onStop,
  onRegenerate,
  onNewChat,
  onSelectConversation,
  onRenameConversation,
  onDeleteConversation,
  onClearAllConversations,
  onGoHome,
  settings,
  onSettingsChange,
}: ChatViewProps) {
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 768 : true
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [headerModeOpen, setHeaderModeOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const headerModeRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const ttsSupported = isSpeechSynthesisSupported();

  // Auto-scroll smoothly when streaming or new messages arrive (respecting manual scroll up)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !stickToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, isGenerating]);

  // Close header mode dropdown on outside click
  useEffect(() => {
    if (!headerModeOpen) return;
    function onDocClick(e: MouseEvent) {
      if (headerModeRef.current && !headerModeRef.current.contains(e.target as Node)) {
        setHeaderModeOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [headerModeOpen]);

  // Stop speech when leaving view
  useEffect(() => {
    return () => stopSpeaking();
  }, []);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 96;
    stickToBottomRef.current = nearBottom;
    setShowScrollBottom(!nearBottom && messages.length > 0);
  };

  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottomRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore
    }
  };

  const handleSpeak = (id: string, text: string) => {
    if (speakingId === id) {
      stopSpeaking();
      setSpeakingId(null);
      return;
    }
    setSpeakingId(id);
    const started = speakText(text, settings.speechRate, () => {
      setSpeakingId((prev) => (prev === id ? null : prev));
    });
    if (!started) setSpeakingId(null);
  };

  const lastMessage = messages[messages.length - 1];

  return (
    <div className="chat-workspace">
      <ChatSidebar
        conversations={conversations}
        activeId={activeConversationId}
        isOpen={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
        onNewChat={() => {
          onNewChat();
          if (window.innerWidth <= 768) setSidebarOpen(false);
        }}
        onSelect={(id) => {
          onSelectConversation(id);
          if (window.innerWidth <= 768) setSidebarOpen(false);
        }}
        onRename={onRenameConversation}
        onDelete={onDeleteConversation}
        onGoHome={onGoHome}
      />

      <div className="chat-main">
        <header className="chat-header">
          <div className="chat-header-left">
            <button
              type="button"
              className="hdr-icon-btn"
              aria-label={sidebarOpen ? 'Hide chat history' : 'Show chat history'}
              onClick={() => setSidebarOpen((o) => !o)}
            >
              <PanelLeft size={18} aria-hidden="true" />
            </button>

            <button
              type="button"
              className="chat-brand-btn"
              onClick={onGoHome}
              title="Return to landing page"
            >
              <Logo size={24} className="" />
              <span>DeepThink</span>
            </button>

            {activeConversationId && activeTitle && activeTitle !== 'New chat' && (
              <span
                style={{
                  color: '#71717a',
                  fontSize: '0.84rem',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  maxWidth: 260,
                }}
                className="hidden md:inline"
              >
                {activeTitle}
              </span>
            )}
          </div>

          <div className="chat-header-right">
            <div className="mode-wrap" ref={headerModeRef}>
              <button
                type="button"
                className={`hdr-mode-btn${mode === 'deepthink' ? ' deep' : ''}`}
                aria-haspopup="listbox"
                aria-expanded={headerModeOpen}
                onClick={() => setHeaderModeOpen((o) => !o)}
              >
                <span>{mode === 'deepthink' ? 'DeepThink' : 'Standard'}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>

              {headerModeOpen && (
                <div
                  className="mode-popover dropdown-down"
                  style={{ left: 'auto', right: 0 }}
                  role="listbox"
                  aria-label="Choose assistant mode"
                >
                  <button
                    type="button"
                    role="option"
                    aria-selected={mode === 'standard'}
                    className={`mode-option std${mode === 'standard' ? ' selected' : ''}`}
                    onClick={() => {
                      onModeChange('standard');
                      setHeaderModeOpen(false);
                    }}
                  >
                    <span className="mode-option-dot" aria-hidden="true" />
                    <span>
                      <span className="mode-option-title">Standard</span>
                      <span className="mode-option-desc">Direct, concise, general-purpose answers.</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="option"
                    aria-selected={mode === 'deepthink'}
                    className={`mode-option deep${mode === 'deepthink' ? ' selected' : ''}`}
                    onClick={() => {
                      onModeChange('deepthink');
                      setHeaderModeOpen(false);
                    }}
                  >
                    <span className="mode-option-dot" aria-hidden="true" />
                    <span>
                      <span className="mode-option-title">DeepThink</span>
                      <span className="mode-option-desc">Structured analysis, assumptions, trade-offs, and conclusions.</span>
                    </span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              className="hdr-icon-btn"
              aria-label="New chat"
              title="New chat"
              onClick={onNewChat}
            >
              <SquarePen size={17} aria-hidden="true" />
            </button>

            <button
              type="button"
              className="hdr-icon-btn"
              aria-label="Settings"
              title="Settings"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings size={17} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="chat-scroll" ref={scrollRef} onScroll={handleScroll}>
          {messages.length === 0 ? (
            <div className="chat-empty">
              <Logo size={44} className="" />
              <h2>Think clearly. Decide confidently.</h2>
              <p>
                Ask a complex question, attach a PDF, CSV, DOCX, TXT, or image, or switch to DeepThink for structured trade-off analysis.
              </p>
              <div className="empty-prompts">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className="empty-prompt-card"
                    onClick={() => {
                      stickToBottomRef.current = true;
                      onSend({ text: prompt, attachments: [] });
                    }}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="chat-thread" role="log" aria-live="polite" aria-label="Conversation messages">
              {messages.map((msg) => {
                const isUser = msg.role === 'user';
                const isStreaming = msg.status === 'streaming';
                const isError = msg.status === 'error';
                const isStopped = msg.status === 'stopped';
                const isLatestAssistant = !isUser && lastMessage?.id === msg.id;

                return (
                  <div key={msg.id} className={`ws-msg ${isUser ? 'user' : 'assistant'}`}>
                    {!isUser && (
                      <div className="avatar avatar-ai" aria-hidden="true" style={{ width: 32, height: 32 }} />
                    )}

                    <div className="ws-msg-body">
                      {isUser ? (
                        <>
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="ws-msg-atts">
                              {msg.attachments.map((att) => (
                                <span key={att.id} className="ws-att-tag">
                                  <FileText size={13} aria-hidden="true" />
                                  <span>{att.name}</span>
                                </span>
                              ))}
                            </div>
                          )}
                          {msg.content && <div className="ws-user-bubble">{msg.content}</div>}
                        </>
                      ) : (
                        <>
                          {isStreaming && !msg.content ? (
                            <div className="ws-thinking">
                              <span className="ws-thinking-dots" aria-hidden="true">
                                <span />
                                <span />
                                <span />
                              </span>
                              <span>
                                {msg.mode === 'deepthink' ? 'Structuring analysis…' : 'Thinking…'}
                              </span>
                            </div>
                          ) : msg.content ? (
                            <div className="ws-assistant-bubble">
                              <MarkdownMessage content={msg.content} />
                              {isStreaming && <span className="ws-cursor" aria-hidden="true" />}
                            </div>
                          ) : null}

                          {isError && (
                            <div className="ws-error-box" role="alert">
                              <span>{msg.errorMessage || 'Something went wrong while generating a response.'}</span>
                              {!isGenerating && (
                                <button
                                  type="button"
                                  className="ws-error-retry"
                                  onClick={() => onRegenerate(msg.id)}
                                >
                                  Retry
                                </button>
                              )}
                            </div>
                          )}

                          {isStopped && (
                            <div className="ws-status-note">Generation stopped</div>
                          )}

                          {!isStreaming && (msg.content || isStopped) && (
                            <div className="ws-msg-actions">
                              {msg.content && (
                                <button
                                  type="button"
                                  className="ws-action-btn"
                                  onClick={() => void handleCopy(msg.id, msg.content)}
                                  aria-label="Copy response"
                                >
                                  {copiedId === msg.id ? (
                                    <Check size={13} aria-hidden="true" />
                                  ) : (
                                    <Copy size={13} aria-hidden="true" />
                                  )}
                                  <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                                </button>
                              )}

                              {ttsSupported && msg.content && (
                                <button
                                  type="button"
                                  className={`ws-action-btn${speakingId === msg.id ? ' active' : ''}`}
                                  onClick={() => handleSpeak(msg.id, msg.content)}
                                  aria-label={speakingId === msg.id ? 'Stop reading aloud' : 'Read aloud'}
                                >
                                  {speakingId === msg.id ? (
                                    <VolumeX size={13} aria-hidden="true" />
                                  ) : (
                                    <Volume2 size={13} aria-hidden="true" />
                                  )}
                                  <span>{speakingId === msg.id ? 'Stop' : 'Read'}</span>
                                </button>
                              )}

                              {(isLatestAssistant || isError || isStopped) && !isGenerating && (
                                <button
                                  type="button"
                                  className="ws-action-btn"
                                  onClick={() => onRegenerate(msg.id)}
                                  aria-label="Regenerate response"
                                >
                                  <RotateCcw size={13} aria-hidden="true" />
                                  <span>Regenerate</span>
                                </button>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    {isUser && (
                      <div className="avatar avatar-user" aria-hidden="true" style={{ width: 32, height: 32 }}>
                        <svg viewBox="0 0 24 24" fill="none" stroke="#f2f2f2" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                          <circle cx="12" cy="8.2" r="3.4" />
                          <path d="M5.5 19.2c.8-3.4 3.4-5.2 6.5-5.2s5.7 1.8 6.5 5.2" />
                        </svg>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {showScrollBottom && (
          <button
            type="button"
            className="scroll-bottom-btn"
            aria-label="Scroll to latest message"
            onClick={scrollToBottom}
          >
            <ArrowDown size={16} aria-hidden="true" />
          </button>
        )}

        <div className="chat-composer-dock">
          <Composer
            value={draft}
            onChange={onDraftChange}
            onSubmit={(payload) => {
              stickToBottomRef.current = true;
              onSend(payload);
            }}
            onStop={onStop}
            mode={mode}
            onModeChange={onModeChange}
            attachments={attachments}
            onAttachmentsChange={onAttachmentsChange}
            isGenerating={isGenerating}
            enterToSend={settings.enterToSend}
            compact
            autoFocus
            placeholder={
              mode === 'deepthink'
                ? 'Ask a complex question for structured analysis…'
                : 'Message DeepThink…'
            }
          />
          <span className="chat-disclaimer">
            DeepThink can make mistakes. Verify important facts and decisions.
          </span>
        </div>
      </div>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChange={onSettingsChange}
        onClearAllChats={onClearAllConversations}
        conversationCount={conversations.length}
      />
    </div>
  );
}
