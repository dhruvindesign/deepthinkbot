import { useMemo, useState } from 'react';
import { Check, Download, Home, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import type { ConversationSummary } from '../types.ts';

function groupConversations(items: ConversationSummary[]) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const startOfWeek = startOfToday - 7 * 24 * 60 * 60 * 1000;

  const groups: Array<{ label: string; items: ConversationSummary[] }> = [
    { label: 'Today', items: [] },
    { label: 'Yesterday', items: [] },
    { label: 'Previous 7 days', items: [] },
    { label: 'Earlier', items: [] },
  ];

  for (const conv of items) {
    const t = new Date(conv.updatedAt).getTime();
    if (t >= startOfToday) groups[0].items.push(conv);
    else if (t >= startOfYesterday) groups[1].items.push(conv);
    else if (t >= startOfWeek) groups[2].items.push(conv);
    else groups[3].items.push(conv);
  }

  return groups.filter((g) => g.items.length > 0);
}

interface ChatSidebarProps {
  conversations: ConversationSummary[];
  activeId: string | null;
  isOpen: boolean;
  onCloseMobile: () => void;
  onNewChat: () => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onGoHome: () => void;
}

export function ChatSidebar({
  conversations,
  activeId,
  isOpen,
  onCloseMobile,
  onNewChat,
  onSelect,
  onRename,
  onDelete,
  onGoHome,
}: ChatSidebarProps) {
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        (c.lastMessagePreview && c.lastMessagePreview.toLowerCase().includes(q))
    );
  }, [conversations, query]);

  const groups = useMemo(() => groupConversations(filtered), [filtered]);

  const startRename = (conv: ConversationSummary) => {
    setDeletingId(null);
    setEditingId(conv.id);
    setDraftTitle(conv.title);
  };

  const commitRename = async (id: string) => {
    const trimmed = draftTitle.trim();
    setEditingId(null);
    if (!trimmed) return;
    await onRename(id, trimmed);
  };

  return (
    <>
      {isOpen && (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={onCloseMobile}
        />
      )}

      <aside
        className={`chat-sidebar${isOpen ? '' : ' collapsed'}`}
        aria-label="Conversation history"
      >
        <div className="sidebar-head">
          <button type="button" className="sidebar-new-btn" onClick={onNewChat}>
            <Plus size={16} aria-hidden="true" />
            <span>New Chat</span>
          </button>
        </div>

        <div className="sidebar-search-wrap">
          <div style={{ position: 'relative' }}>
            <Search
              size={14}
              aria-hidden="true"
              style={{
                position: 'absolute',
                left: 11,
                top: '50%',
                transform: 'translateY(-50%)',
                color: '#6e6e72',
                pointerEvents: 'none',
              }}
            />
            <input
              type="search"
              className="sidebar-search"
              placeholder="Search chats…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search conversations"
            />
          </div>
        </div>

        <div className="sidebar-list">
          {groups.length === 0 ? (
            <div style={{ padding: '20px 12px', textAlign: 'center', fontSize: '0.82rem', color: '#71717a' }}>
              {query.trim() ? 'No matching conversations.' : 'Your conversations will appear here.'}
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.label}>
                <div className="sidebar-group-label">{group.label}</div>
                {group.items.map((conv) => {
                  const isActive = conv.id === activeId;
                  const isEditing = editingId === conv.id;
                  const isConfirmDelete = deletingId === conv.id;

                  return (
                    <div
                      key={conv.id}
                      className={`sidebar-item${isActive ? ' active' : ''}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        if (!isEditing && !isConfirmDelete) {
                          onSelect(conv.id);
                        }
                      }}
                      onKeyDown={(e) => {
                        if ((e.key === 'Enter' || e.key === ' ') && !isEditing && !isConfirmDelete) {
                          e.preventDefault();
                          onSelect(conv.id);
                        }
                      }}
                    >
                      {conv.mode === 'deepthink' && (
                        <span
                          className="sidebar-item-mode-dot"
                          title="DeepThink mode"
                          aria-label="DeepThink mode"
                        />
                      )}

                      {isEditing ? (
                        <>
                          <input
                            type="text"
                            className="sidebar-rename-input"
                            value={draftTitle}
                            maxLength={120}
                            autoFocus
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setDraftTitle(e.target.value)}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === 'Enter') void commitRename(conv.id);
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                          />
                          <button
                            type="button"
                            className="sidebar-icon-btn"
                            aria-label="Save title"
                            onClick={(e) => {
                              e.stopPropagation();
                              void commitRename(conv.id);
                            }}
                          >
                            <Check size={13} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="sidebar-icon-btn"
                            aria-label="Cancel rename"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingId(null);
                            }}
                          >
                            <X size={13} aria-hidden="true" />
                          </button>
                        </>
                      ) : isConfirmDelete ? (
                        <>
                          <span className="sidebar-item-title" style={{ color: '#ffb4b4', fontSize: '0.78rem' }}>
                            Delete this chat?
                          </span>
                          <button
                            type="button"
                            className="sidebar-icon-btn danger"
                            aria-label="Confirm delete"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeletingId(null);
                              void onDelete(conv.id);
                            }}
                          >
                            <Check size={13} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="sidebar-icon-btn"
                            aria-label="Cancel delete"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeletingId(null);
                            }}
                          >
                            <X size={13} aria-hidden="true" />
                          </button>
                        </>
                      ) : (
                        <>
                          <span className="sidebar-item-title">{conv.title}</span>
                          <div className="sidebar-item-actions">
                            <button
                              type="button"
                              className="sidebar-icon-btn"
                              aria-label={`Rename ${conv.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                startRename(conv);
                              }}
                            >
                              <Pencil size={12} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="sidebar-icon-btn danger"
                              aria-label={`Delete ${conv.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingId(null);
                                setDeletingId(conv.id);
                              }}
                            >
                              <Trash2 size={12} aria-hidden="true" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="sidebar-footer">
          <button
            type="button"
            className="ws-action-btn"
            style={{ flex: 1, justifyContent: 'flex-start', padding: '0 8px', height: 34 }}
            onClick={onGoHome}
          >
            <Home size={14} aria-hidden="true" />
            <span>Home</span>
          </button>
          <a
            href="/api/download/html"
            download="deepthink.html"
            className="ws-action-btn"
            style={{ justifyContent: 'center', padding: '0 10px', height: 34, whiteSpace: 'nowrap' }}
            aria-label="Download standalone deepthink.html"
          >
            <Download size={14} aria-hidden="true" />
            <span>HTML</span>
          </a>
        </div>
      </aside>
    </>
  );
}
