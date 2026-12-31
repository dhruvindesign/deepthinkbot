import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppSettings, AttachmentMeta, ChatMessage, ChatMode, ConversationSummary } from './types.ts';
import {
  clearAllConversations,
  deleteConversation,
  fetchConversation,
  fetchConversations,
  streamChat,
  updateConversation,
} from './lib/api.ts';
import { speakText, stopSpeaking } from './lib/speech.ts';
import { LandingView } from './components/LandingView.tsx';
import { ChatView } from './components/ChatView.tsx';

const SETTINGS_KEY = 'deepthink_settings_v1';

const DEFAULT_SETTINGS: AppSettings = {
  defaultMode: 'deepthink',
  enterToSend: true,
  autoReadAloud: false,
  speechRate: 1.0,
};

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      defaultMode: parsed.defaultMode === 'standard' ? 'standard' : 'deepthink',
      enterToSend: typeof parsed.enterToSend === 'boolean' ? parsed.enterToSend : true,
      autoReadAloud: typeof parsed.autoReadAloud === 'boolean' ? parsed.autoReadAloud : false,
      speechRate:
        typeof parsed.speechRate === 'number' && parsed.speechRate >= 0.8 && parsed.speechRate <= 1.4
          ? parsed.speechRate
          : 1.0,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [view, setView] = useState<'landing' | 'chat'>('landing');
  const [mode, setMode] = useState<ChatMode>(() => loadSettings().defaultMode);

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [activeTitle, setActiveTitle] = useState<string>('New chat');
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<AttachmentMeta[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const sendingGuardRef = useRef(false);

  // Persist UI preferences locally (never API keys or secrets)
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // ignore storage errors
    }
  }, [settings]);

  const refreshConversationList = useCallback(async () => {
    try {
      const list = await fetchConversations();
      setConversations(list);
    } catch (err) {
      console.error('Failed to fetch conversation list:', err);
    }
  }, []);

  useEffect(() => {
    void refreshConversationList();
  }, [refreshConversationList]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      stopSpeaking();
    };
  }, []);

  const stopGeneration = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsGenerating(false);
    sendingGuardRef.current = false;
    setMessages((prev) =>
      prev.map((m) => (m.status === 'streaming' ? { ...m, status: 'stopped' } : m))
    );
  }, []);

  const handleModeChange = useCallback(
    (nextMode: ChatMode) => {
      setMode(nextMode);
      if (activeConversationId) {
        void updateConversation(activeConversationId, { mode: nextMode })
          .then(() => refreshConversationList())
          .catch(() => {});
      }
    },
    [activeConversationId, refreshConversationList]
  );

  const runStreamingTurn = useCallback(
    async (opts: {
      conversationId: string | null;
      text: string;
      readyAttachments: AttachmentMeta[];
      regenerateFromMessageId?: string;
      turnMode: ChatMode;
    }) => {
      if (sendingGuardRef.current) return;
      sendingGuardRef.current = true;
      stopSpeaking();

      const tempUserId = `tmp_u_${Date.now()}`;
      const tempAssistantId = `tmp_a_${Date.now()}`;
      const now = new Date().toISOString();

      if (opts.regenerateFromMessageId) {
        setMessages((prev) => {
          const idx = prev.findIndex((m) => m.id === opts.regenerateFromMessageId);
          const sliced = idx >= 0 ? prev.slice(0, idx) : prev;
          return [
            ...sliced,
            {
              id: tempAssistantId,
              role: 'assistant',
              content: '',
              mode: opts.turnMode,
              createdAt: now,
              status: 'streaming',
            },
          ];
        });
      } else {
        const userMsg: ChatMessage = {
          id: tempUserId,
          role: 'user',
          content: opts.text,
          mode: opts.turnMode,
          attachments: opts.readyAttachments.length > 0 ? opts.readyAttachments : undefined,
          createdAt: now,
          status: 'complete',
        };
        const assistantMsg: ChatMessage = {
          id: tempAssistantId,
          role: 'assistant',
          content: '',
          mode: opts.turnMode,
          createdAt: now,
          status: 'streaming',
        };
        setMessages((prev) => [...prev, userMsg, assistantMsg]);
        setDraft('');
        setAttachments([]);
      }

      setIsGenerating(true);
      const controller = new AbortController();
      abortRef.current = controller;

      let resolvedAssistantId = tempAssistantId;
      let resolvedConversationId = opts.conversationId;
      let finalAssistantText = '';

      try {
        await streamChat({
          conversationId: opts.conversationId,
          message: opts.text,
          mode: opts.turnMode,
          attachmentIds: opts.readyAttachments.map((a) => a.id),
          regenerateFromMessageId: opts.regenerateFromMessageId,
          signal: controller.signal,
          onEvent(event) {
            if (event.type === 'meta') {
              resolvedConversationId = event.conversationId;
              resolvedAssistantId = event.assistantMessageId;
              setActiveConversationId(event.conversationId);
              if (event.title) setActiveTitle(event.title);
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id === tempUserId) return { ...m, id: event.userMessageId };
                  if (m.id === tempAssistantId) return { ...m, id: event.assistantMessageId };
                  return m;
                })
              );
            } else if (event.type === 'delta') {
              finalAssistantText += event.text;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === resolvedAssistantId || m.id === tempAssistantId
                    ? { ...m, content: m.content + event.text, status: 'streaming' }
                    : m
                )
              );
            } else if (event.type === 'done') {
              if (event.conversationTitle) setActiveTitle(event.conversationTitle);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === resolvedAssistantId || m.id === tempAssistantId ? event.message : m
                )
              );
              if (settings.autoReadAloud && event.message.content) {
                speakText(event.message.content, settings.speechRate);
              }
            } else if (event.type === 'stopped') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === resolvedAssistantId || m.id === tempAssistantId ? event.message : m
                )
              );
            } else if (event.type === 'error') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === resolvedAssistantId || m.id === tempAssistantId
                    ? { ...m, status: 'error', errorMessage: event.error }
                    : m
                )
              );
            }
          },
        });
      } catch (err) {
        if (controller.signal.aborted) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === resolvedAssistantId || m.id === tempAssistantId
                ? { ...m, status: 'stopped', content: m.content || finalAssistantText }
                : m
            )
          );
        } else {
          const message = err instanceof Error ? err.message : 'Unable to reach AI service.';
          setMessages((prev) =>
            prev.map((m) =>
              m.id === resolvedAssistantId || m.id === tempAssistantId
                ? { ...m, status: 'error', errorMessage: message }
                : m
            )
          );
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setIsGenerating(false);
        sendingGuardRef.current = false;
        void refreshConversationList();
        if (resolvedConversationId) {
          setActiveConversationId(resolvedConversationId);
        }
      }
    },
    [refreshConversationList, settings.autoReadAloud, settings.speechRate]
  );

  const handleSend = useCallback(
    (payload: { text: string; attachments: AttachmentMeta[] }) => {
      if (!payload.text.trim() && payload.attachments.length === 0) return;
      if (view === 'landing') {
        setView('chat');
      }
      void runStreamingTurn({
        conversationId: activeConversationId,
        text: payload.text,
        readyAttachments: payload.attachments,
        turnMode: mode,
      });
    },
    [activeConversationId, mode, runStreamingTurn, view]
  );

  const handleRegenerate = useCallback(
    (assistantMessageId: string) => {
      if (!activeConversationId || isGenerating) return;
      const idx = messages.findIndex((m) => m.id === assistantMessageId);
      const precedingUser = idx > 0 ? [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user') : undefined;
      void runStreamingTurn({
        conversationId: activeConversationId,
        text: precedingUser?.content || '',
        readyAttachments: [],
        regenerateFromMessageId: assistantMessageId,
        turnMode: mode,
      });
    },
    [activeConversationId, isGenerating, messages, mode, runStreamingTurn]
  );

  const handleNewChat = useCallback(() => {
    stopGeneration();
    stopSpeaking();
    setActiveConversationId(null);
    setActiveTitle('New chat');
    setMessages([]);
    setDraft('');
    setAttachments([]);
    setMode(settings.defaultMode);
    setView('chat');
  }, [settings.defaultMode, stopGeneration]);

  const handleSelectConversation = useCallback(
    async (id: string) => {
      stopGeneration();
      stopSpeaking();
      try {
        const conv = await fetchConversation(id);
        setActiveConversationId(conv.id);
        setActiveTitle(conv.title);
        setMessages(conv.messages);
        setMode(conv.mode);
        setDraft('');
        setAttachments([]);
        setView('chat');
      } catch (err) {
        console.error('Failed to open conversation:', err);
      }
    },
    [stopGeneration]
  );

  const handleRenameConversation = useCallback(
    async (id: string, title: string) => {
      try {
        const updated = await updateConversation(id, { title });
        if (id === activeConversationId) setActiveTitle(updated.title);
        await refreshConversationList();
      } catch (err) {
        console.error('Failed to rename conversation:', err);
      }
    },
    [activeConversationId, refreshConversationList]
  );

  const handleDeleteConversation = useCallback(
    async (id: string) => {
      try {
        await deleteConversation(id);
        if (id === activeConversationId) {
          stopGeneration();
          setActiveConversationId(null);
          setActiveTitle('New chat');
          setMessages([]);
        }
        await refreshConversationList();
      } catch (err) {
        console.error('Failed to delete conversation:', err);
      }
    },
    [activeConversationId, refreshConversationList, stopGeneration]
  );

  const handleClearAll = useCallback(async () => {
    try {
      stopGeneration();
      await clearAllConversations();
      setConversations([]);
      setActiveConversationId(null);
      setActiveTitle('New chat');
      setMessages([]);
    } catch (err) {
      console.error('Failed to clear conversations:', err);
    }
  }, [stopGeneration]);

  const handleOpenWorkspace = useCallback(() => {
    setView('chat');
    if (messages.length === 0 && !activeConversationId && conversations.length > 0) {
      // Keep fresh empty workspace ready for typing
    }
  }, [activeConversationId, conversations.length, messages.length]);

  const handleGoHome = useCallback(() => {
    stopSpeaking();
    setView('landing');
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  if (view === 'landing') {
    return (
      <LandingView
        draft={draft}
        onDraftChange={setDraft}
        mode={mode}
        onModeChange={setMode}
        attachments={attachments}
        onAttachmentsChange={setAttachments}
        onStartChat={handleSend}
        onOpenWorkspace={handleOpenWorkspace}
        hasHistory={conversations.length > 0}
      />
    );
  }

  return (
    <ChatView
      conversations={conversations}
      activeConversationId={activeConversationId}
      activeTitle={activeTitle}
      messages={messages}
      mode={mode}
      onModeChange={handleModeChange}
      draft={draft}
      onDraftChange={setDraft}
      attachments={attachments}
      onAttachmentsChange={setAttachments}
      isGenerating={isGenerating}
      onSend={handleSend}
      onStop={stopGeneration}
      onRegenerate={handleRegenerate}
      onNewChat={handleNewChat}
      onSelectConversation={(id) => void handleSelectConversation(id)}
      onRenameConversation={handleRenameConversation}
      onDeleteConversation={handleDeleteConversation}
      onClearAllConversations={handleClearAll}
      onGoHome={handleGoHome}
      settings={settings}
      onSettingsChange={setSettings}
    />
  );
}
