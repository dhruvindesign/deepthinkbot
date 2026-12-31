import { useEffect, useRef, useState } from 'react';
import type { AttachmentMeta, ChatMode } from '../types.ts';
import { Logo } from './Logo.tsx';
import { Composer } from './Composer.tsx';

interface LandingViewProps {
  draft: string;
  onDraftChange: (v: string) => void;
  mode: ChatMode;
  onModeChange: (m: ChatMode) => void;
  attachments: AttachmentMeta[];
  onAttachmentsChange: (updater: (prev: AttachmentMeta[]) => AttachmentMeta[]) => void;
  onStartChat: (payload: { text: string; attachments: AttachmentMeta[] }) => void;
  onOpenWorkspace: () => void;
  hasHistory: boolean;
}

export function LandingView({
  draft,
  onDraftChange,
  mode,
  onModeChange,
  attachments,
  onAttachmentsChange,
  onStartChat,
  onOpenWorkspace,
  hasHistory,
}: LandingViewProps) {
  const s1Ref = useRef<HTMLElement | null>(null);
  const s2Ref = useRef<HTMLElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  // Sync body class for mobile overlay
  useEffect(() => {
    document.body.classList.toggle('menu-open', menuOpen);
    return () => {
      document.body.classList.remove('menu-open');
    };
  }, [menuOpen]);

  // Close mobile menu on Escape or desktop resize
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && menuOpen) setMenuOpen(false);
    }
    function onResize() {
      if (window.innerWidth > 1024 && menuOpen) setMenuOpen(false);
    }
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [menuOpen]);

  // Exact WAAPI entrance choreography (preserved from deepthink.html)
  useEffect(() => {
    const html = document.documentElement;
    const reducedMq = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
    const w = window as unknown as { __heroFailsafe?: ReturnType<typeof setTimeout> };

    if ((reducedMq && reducedMq.matches) || !Element.prototype.animate) {
      if (w.__heroFailsafe) clearTimeout(w.__heroFailsafe);
      html.classList.remove('entrance', 'entrance-s2');
      html.classList.add('hero-ready');
      return;
    }

    const REVEAL = 'cubic-bezier(0.16, 1, 0.3, 1)';
    const LIFT = 'cubic-bezier(0.22, 1, 0.36, 1)';
    const D = window.innerWidth <= 680 ? 0.7 : 1;

    const anim = (
      el: Element | null,
      keyframes: Keyframe[],
      opts: KeyframeAnimationOptions,
      bucket: Animation[]
    ) => {
      if (!el) return null;
      const a = el.animate(keyframes, { fill: 'both', ...opts });
      bucket.push(a);
      return a;
    };

    const lift = (
      el: Element | null,
      px: number,
      dur: number,
      delay: number,
      easing: string,
      bucket: Animation[]
    ) =>
      anim(
        el,
        [
          { opacity: 0, transform: `translateY(${px * D}px)` },
          { opacity: 1, transform: 'translateY(0)' },
        ],
        { duration: dur, delay, easing },
        bucket
      );

    const headlineReveal = (lines: NodeListOf<Element>, baseDelay: number, bucket: Animation[]) => {
      lines.forEach((line, i) => {
        anim(
          line,
          [
            { opacity: 0, transform: 'translateY(108%)', offset: 0 },
            { opacity: 1, offset: 0.14 },
            { opacity: 1, transform: 'translateY(0)', offset: 1 },
          ],
          { duration: 950, delay: baseDelay + i * 90, easing: REVEAL },
          bucket
        );
      });
    };

    const activeAnims: Animation[] = [];
    let cancelled = false;
    let heroStarted = false;

    const playHero = () => {
      if (cancelled || heroStarted) return;
      heroStarted = true;
      const s1 = s1Ref.current;
      if (!s1 || !html.classList.contains('entrance')) {
        html.classList.add('hero-ready');
        return;
      }

      const anims: Animation[] = [];
      anim(
        s1.querySelector('[data-enter="logo"]'),
        [
          { opacity: 0, transform: 'scale(0.92)' },
          { opacity: 1, transform: 'scale(1)' },
        ],
        { duration: 600, delay: 0, easing: LIFT },
        anims
      );

      s1.querySelectorAll('[data-enter="nav"]').forEach((el, idx) => {
        lift(el, 10, 500, 100 + idx * 50, LIFT, anims);
      });

      const burgerEl = s1.querySelector('[data-enter="burger"]');
      if (burgerEl && getComputedStyle(burgerEl).display !== 'none') {
        lift(burgerEl, 10, 500, 160, LIFT, anims);
      }

      const cta = s1.querySelector('[data-enter="cta"]');
      if (cta && getComputedStyle(cta).display !== 'none') {
        lift(cta, 10, 500, 260, LIFT, anims);
      }

      headlineReveal(s1.querySelectorAll('.hero-title .hl-line'), 200, anims);
      lift(s1.querySelector('[data-enter="sub"]'), 14, 650, 520, LIFT, anims);

      anim(
        s1.querySelector('[data-enter="composer"]'),
        [
          { opacity: 0, transform: `translate3d(0,${22 * D}px,0) scale(0.985)` },
          { opacity: 1, transform: 'translate3d(0,0,0) scale(1)' },
        ],
        { duration: 950, delay: 640, easing: REVEAL },
        anims
      );

      lift(s1.querySelector('[data-enter="placeholder"]'), 10, 550, 780, LIFT, anims);

      s1.querySelectorAll('[data-enter="ctrl"]').forEach((el, idx) => {
        lift(el, 10, 550, 840 + idx * 55, LIFT, anims);
      });

      anim(
        s1.querySelector('[data-enter="glow"]'),
        [
          { opacity: 0, clipPath: 'inset(0 40% 0 40%)' },
          { opacity: 0.95, clipPath: 'inset(0 0% 0 0%)' },
        ],
        { duration: 800, delay: 940, easing: REVEAL },
        anims
      );

      s1.querySelectorAll('[data-enter="brand"]').forEach((el, idx) => {
        lift(el, 12, 550, 1080 + idx * 60, LIFT, anims);
      });

      activeAnims.push(...anims);

      Promise.all(anims.map((a) => a.finished.catch(() => {}))).then(() => {
        if (cancelled) return;
        if (w.__heroFailsafe) clearTimeout(w.__heroFailsafe);
        html.classList.remove('entrance');
        anims.forEach((a) => a.cancel());
        html.classList.add('hero-ready');
      });
    };

    const fontTimeout = setTimeout(playHero, 400);
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        clearTimeout(fontTimeout);
        playHero();
      });
    }

    // Section 2 observer
    let s2Played = false;
    const playS2 = () => {
      if (cancelled || s2Played) return;
      s2Played = true;
      const s2 = s2Ref.current;
      if (!s2) {
        html.classList.remove('entrance-s2');
        return;
      }

      const anims: Animation[] = [];
      headlineReveal(s2.querySelectorAll('.s2-title .hl-line'), 0, anims);

      const sub = s2.querySelector('[data-enter="sub"]');
      if (sub && getComputedStyle(sub).display !== 'none') {
        lift(sub, 14, 650, 300, LIFT, anims);
      }

      anim(
        s2.querySelector('[data-enter="panel"]'),
        [
          { opacity: 0, transform: `translateY(${26 * D}px) scale(0.985)` },
          { opacity: 1, transform: 'translateY(0) scale(1)' },
        ],
        { duration: 1000, delay: 400, easing: REVEAL },
        anims
      );

      lift(s2.querySelector('[data-enter="reasoning"]'), 10, 550, 680, LIFT, anims);

      anim(
        s2.querySelector('[data-enter="chat"]'),
        [{ transform: `translateY(${18 * D}px)` }, { transform: 'translateY(0)' }],
        { duration: 850, delay: 720, easing: REVEAL },
        anims
      );

      s2.querySelectorAll('[data-enter="msg"]').forEach((el, idx) => {
        lift(el, 10, 550, 880 + idx * 65, LIFT, anims);
      });

      lift(s2.querySelector('[data-enter="inputbar"]'), 10, 550, 1240, LIFT, anims);

      activeAnims.push(...anims);

      Promise.all(anims.map((a) => a.finished.catch(() => {}))).then(() => {
        if (cancelled) return;
        html.classList.remove('entrance-s2');
        anims.forEach((a) => a.cancel());
      });
    };

    let obs: IntersectionObserver | null = null;
    if (s2Ref.current && 'IntersectionObserver' in window) {
      obs = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              obs?.disconnect();
              playS2();
              break;
            }
          }
        },
        { rootMargin: '0px 0px -20% 0px', threshold: 0 }
      );
      obs.observe(s2Ref.current);
    } else {
      playS2();
    }

    return () => {
      cancelled = true;
      clearTimeout(fontTimeout);
      obs?.disconnect();
      activeAnims.forEach((a) => a.cancel());
      html.classList.remove('entrance', 'entrance-s2');
      html.classList.add('hero-ready');
    };
  }, []);

  return (
    <>
      <section className="section-one" id="home" ref={s1Ref}>
        <div className="page">
          <header className="topbar">
            <a className="logo-link" href="#home" aria-label="Home" data-enter="logo">
              <Logo />
            </a>

            <nav aria-label="Primary">
              <ul className="nav-links">
                <li><a href="#features" data-enter="nav">Features</a></li>
                <li><a href="#features" data-enter="nav">Benefits</a></li>
                <li>
                  <button type="button" onClick={onOpenWorkspace} data-enter="nav">
                    {hasHistory ? 'History' : 'Workspace'}
                  </button>
                </li>
                <li><a href="#features" data-enter="nav">FAQ</a></li>
              </ul>
            </nav>

            <div className="nav-right">
              <button type="button" className="cta-pill" onClick={onOpenWorkspace} data-enter="cta">
                {hasHistory ? 'Open Chat' : 'Start Free'}
              </button>
              <button
                className="burger"
                type="button"
                aria-label={menuOpen ? 'Close menu' : 'Open menu'}
                aria-expanded={menuOpen}
                aria-controls="navOverlay"
                onClick={() => setMenuOpen((o) => !o)}
                data-enter="burger"
              >
                <span />
                <span />
                <span />
              </button>
            </div>
          </header>

          <main className="hero-main">
            <h1 className="hero-title">
              <span className="hl-mask"><span className="hl-line">Think clearly.</span></span>
              <span className="hl-mask"><span className="hl-line">Decide confidently</span></span>
            </h1>

            <p className="hero-sub" data-enter="sub">
              An AI workspace that structures your reasoning,<br />not just your answers.
            </p>

            <Composer
              value={draft}
              onChange={onDraftChange}
              onSubmit={onStartChat}
              mode={mode}
              onModeChange={onModeChange}
              attachments={attachments}
              onAttachmentsChange={onAttachmentsChange}
              entranceAttrs
            />
          </main>

          <footer className="trust-strip" aria-label="Trusted by">
            <span className="trust-brand" data-enter="brand">
              <svg viewBox="0 0 28 28" fill="none" aria-hidden="true">
                <circle cx="14" cy="14" r="10.5" stroke="currentColor" strokeWidth="3" />
                <path d="M9 14h10" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
              </svg>
              <span>logoipsum</span>
            </span>

            <span className="trust-brand" data-enter="brand">
              <svg viewBox="0 0 28 28" fill="currentColor" aria-hidden="true">
                <path d="M14 2l3.4 6.9L25 10l-5.5 5.4 1.3 7.6-6.8-3.6-6.8 3.6 1.3-7.6L3 10l7.6-1.1L14 2z" opacity="0.22" />
                <path d="M5 18.5C9.5 11 18.5 8 23.5 9.5c-4.5 2-9 6-11.5 12L5 18.5z" />
                <circle cx="10.5" cy="9.5" r="2.6" />
              </svg>
              <span>logoipsum<sup>®</sup></span>
            </span>

            <span className="trust-brand" data-enter="brand">
              <svg viewBox="0 0 28 28" fill="currentColor" aria-hidden="true">
                <rect x="3" y="6" width="8" height="16" rx="4" />
                <rect x="13" y="6" width="5.5" height="16" rx="2.75" opacity="0.72" />
                <rect x="20.5" y="10" width="4.5" height="12" rx="2.25" opacity="0.45" />
              </svg>
              <span>logoipsum</span>
            </span>

            <span className="trust-brand" data-enter="brand">
              <svg viewBox="0 0 28 28" fill="none" aria-hidden="true">
                <path d="M14 3.5l9.5 5.5v10L14 24.5 4.5 19V9L14 3.5z" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" />
                <path d="M14 8.5l5 3v5l-5 3-5-3v-5l5-3z" fill="currentColor" />
              </svg>
              <span>logoipsum</span>
            </span>
          </footer>
        </div>
      </section>

      {/* MOBILE NAV OVERLAY */}
      <div
        className={`nav-overlay${menuOpen ? ' open' : ''}`}
        id="navOverlay"
        role="dialog"
        aria-modal="true"
        aria-label="Navigation menu"
        hidden={!menuOpen}
      >
        <ul className="overlay-links">
          <li><a href="#features" onClick={() => setMenuOpen(false)}>Features</a></li>
          <li><a href="#features" onClick={() => setMenuOpen(false)}>Benefits</a></li>
          <li>
            <a
              href="#workspace"
              onClick={(e) => {
                e.preventDefault();
                setMenuOpen(false);
                onOpenWorkspace();
              }}
            >
              {hasHistory ? 'History' : 'Workspace'}
            </a>
          </li>
          <li><a href="#features" onClick={() => setMenuOpen(false)}>FAQ</a></li>
        </ul>

        <div className="overlay-footer">
          <div className="overlay-grad-bar" aria-hidden="true" />
          <button
            type="button"
            className="cta-pill overlay-cta"
            onClick={() => {
              setMenuOpen(false);
              onOpenWorkspace();
            }}
          >
            {hasHistory ? 'Open Chat' : 'Start Free'}
          </button>
        </div>
      </div>

      {/* SECTION 2 — FEATURES SHOWCASE */}
      <section className="section-two" id="features" ref={s2Ref}>
        <div className="s2-wrap">
          <h2 className="s2-title">
            <span className="hl-mask"><span className="hl-line">Built for human thinking.</span></span>
            <span className="hl-mask"><span className="hl-line">Powered by structured intelligence.</span></span>
          </h2>

          <p className="s2-sub" data-enter="sub">
            Ask complex questions. Explore multiple perspectives.<br />Get structured, reliable answers — instantly.
          </p>

          <div className="panel" data-enter="panel">
            <div className="reasoning-row" data-enter="reasoning">
              <span className="reason-dot" aria-hidden="true" />
              <span>Live reasoning</span>
            </div>

            <div className="chat-card" data-enter="chat">
              <div className="msg-row user" data-enter="msg">
                <div className="bubble">Should we expand into the European market next quarter?</div>
                <div className="avatar avatar-user" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="#f2f2f2" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="8.2" r="3.4" />
                    <path d="M5.5 19.2c.8-3.4 3.4-5.2 6.5-5.2s5.7 1.8 6.5 5.2" />
                  </svg>
                </div>
              </div>

              <div className="msg-row ai" data-enter="msg">
                <div className="avatar avatar-ai" aria-hidden="true" />
                <div className="bubble">
                  <p>Let's evaluate this across four dimensions:</p>
                  <ul className="bubble-list">
                    <li>• Market demand &amp; competition</li>
                    <li>• Regulatory complexity</li>
                    <li>• Operational cost impact</li>
                    <li>• Long-term strategic value</li>
                  </ul>
                  <p>Would you like to prioritize speed or profitability?</p>
                </div>
              </div>

              <div className="msg-row user" data-enter="msg">
                <div className="bubble">Analyze the Q3 sales data. Why did revenue drop in August?</div>
                <div className="avatar avatar-user" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="#f2f2f2" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="8.2" r="3.4" />
                    <path d="M5.5 19.2c.8-3.4 3.4-5.2 6.5-5.2s5.7 1.8 6.5 5.2" />
                  </svg>
                </div>
              </div>

              <div className="msg-row ai" data-enter="msg">
                <div className="avatar avatar-ai" aria-hidden="true" />
                <div className="bubble">
                  I've reviewed the Q3 database. The drop in August correlates with a 15% decrease in enterprise renewals. I've drafted a retention strategy below.
                </div>
              </div>

              <div className="msg-row user" data-enter="msg">
                <div className="bubble">Analyze our churn rate for February and draft a re-engagement email for inactive users</div>
                <div className="avatar avatar-user" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="#f2f2f2" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="8.2" r="3.4" />
                    <path d="M5.5 19.2c.8-3.4 3.4-5.2 6.5-5.2s5.7 1.8 6.5 5.2" />
                  </svg>
                </div>
              </div>

              <button
                type="button"
                className="chat-inputbar"
                data-enter="inputbar"
                onClick={onOpenWorkspace}
                aria-label="Open DeepThink chat workspace"
              >
                <span className="chat-placeholder">What should we build today?</span>
                <span className="chat-mic" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="#111111">
                    <rect x="9" y="2.5" width="6" height="11.5" rx="3" />
                    <path d="M5 10.5a1 1 0 0 1 2 0 5 5 0 0 0 10 0 1 1 0 1 1 2 0 7 7 0 0 1-6 6.93V20h2.5a1 1 0 1 1 0 2h-7a1 1 0 1 1 0-2H11v-2.57A7 7 0 0 1 5 10.5z" />
                  </svg>
                </span>
                <span className="chat-send" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 19V5" />
                    <path d="M6 11l6-6 6 6" />
                  </svg>
                </span>
              </button>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
