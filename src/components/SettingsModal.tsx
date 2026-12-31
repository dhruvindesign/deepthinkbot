import { useState } from 'react';
import { Download, Trash2, X } from 'lucide-react';
import type { AppSettings } from '../types.ts';
import { isSpeechSynthesisSupported } from '../lib/speech.ts';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
  onClearAllChats: () => Promise<void>;
  conversationCount: number;
}

export function SettingsModal({
  open,
  onClose,
  settings,
  onChange,
  onClearAllChats,
  conversationCount,
}: SettingsModalProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const ttsSupported = isSpeechSynthesisSupported();

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Chat settings"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setConfirmClear(false);
          onClose();
        }
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h3>Settings</h3>
          <button
            type="button"
            className="hdr-icon-btn"
            aria-label="Close settings"
            onClick={() => {
              setConfirmClear(false);
              onClose();
            }}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="setting-row">
          <div className="setting-label">
            <strong>Default mode</strong>
            <span>Applied when starting a new conversation.</span>
          </div>
          <button
            type="button"
            className={`hdr-mode-btn${settings.defaultMode === 'deepthink' ? ' deep' : ''}`}
            onClick={() =>
              onChange({
                ...settings,
                defaultMode: settings.defaultMode === 'deepthink' ? 'standard' : 'deepthink',
              })
            }
          >
            {settings.defaultMode === 'deepthink' ? 'DeepThink' : 'Standard'}
          </button>
        </div>

        <div className="setting-row">
          <div className="setting-label">
            <strong>Enter to send</strong>
            <span>Use Shift + Enter for a new line.</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.enterToSend}
            aria-label="Toggle enter to send"
            className={`toggle-switch${settings.enterToSend ? ' on' : ''}`}
            onClick={() => onChange({ ...settings, enterToSend: !settings.enterToSend })}
          />
        </div>

        {ttsSupported && (
          <>
            <div className="setting-row">
              <div className="setting-label">
                <strong>Auto read aloud</strong>
                <span>Speak assistant replies automatically when finished.</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.autoReadAloud}
                aria-label="Toggle auto read aloud"
                className={`toggle-switch${settings.autoReadAloud ? ' on' : ''}`}
                onClick={() => onChange({ ...settings, autoReadAloud: !settings.autoReadAloud })}
              />
            </div>

            <div className="setting-row">
              <div className="setting-label">
                <strong>Speech speed</strong>
                <span>Playback rate: {settings.speechRate.toFixed(1)}×</span>
              </div>
              <input
                type="range"
                min="0.8"
                max="1.4"
                step="0.1"
                value={settings.speechRate}
                onChange={(e) => onChange({ ...settings, speechRate: Number(e.target.value) })}
                aria-label="Speech speed"
                style={{ width: 120, accentColor: '#ffd400' }}
              />
            </div>
          </>
        )}

        <hr style={{ border: 0, borderTop: '1px solid rgba(255,255,255,0.08)', margin: '2px 0' }} />

        <div className="setting-row">
          <div className="setting-label">
            <strong>Download full project ZIP</strong>
            <span>Complete source code including server/ and src/ (no secrets).</span>
          </div>
          <a
            href="/api/download/zip"
            download="deepthink-ai.zip"
            className="hdr-mode-btn"
            style={{ textDecoration: 'none' }}
          >
            <Download size={14} aria-hidden="true" />
            <span>ZIP</span>
          </a>
        </div>

        <div className="setting-row">
          <div className="setting-label">
            <strong>Download standalone HTML</strong>
            <span>Save the single-file landing page (deepthink.html).</span>
          </div>
          <a
            href="/api/download/html"
            download="deepthink.html"
            className="hdr-mode-btn"
            style={{ textDecoration: 'none' }}
          >
            <Download size={14} aria-hidden="true" />
            <span>Download</span>
          </a>
        </div>

        <div className="setting-row">
          <div className="setting-label">
            <strong>Clear conversation history</strong>
            <span>{conversationCount} saved conversation{conversationCount === 1 ? '' : 's'}</span>
          </div>
          {confirmClear ? (
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="ws-error-retry"
                style={{ borderColor: 'rgba(255,107,107,0.45)', color: '#ffb4b4' }}
                onClick={() => {
                  setConfirmClear(false);
                  void onClearAllChats();
                }}
              >
                Confirm
              </button>
              <button
                type="button"
                className="ws-error-retry"
                onClick={() => setConfirmClear(false)}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="hdr-mode-btn"
              disabled={conversationCount === 0}
              style={{ opacity: conversationCount === 0 ? 0.45 : 1 }}
              onClick={() => setConfirmClear(true)}
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>Clear all</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
