import { useEffect, useRef } from 'react';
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

  // Exact WAAPI entrance choreography for the hero section
  useEffect(() => {
    const html = document.documentElement;
    const reducedMq = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
    const w = window as unknown as { __heroFailsafe?: ReturnType<typeof setTimeout> };

    if ((reducedMq && reducedMq.matches) || !Element.prototype.animate) {
      if (w.__heroFailsafe) clearTimeout(w.__heroFailsafe);
      html.classList.remove('entrance');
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

      const cta = s1.querySelector('[data-enter="cta"]');
      if (cta && getComputedStyle(cta).display !== 'none') {
        lift(cta, 10, 500, 180, LIFT, anims);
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

    return () => {
      cancelled = true;
      clearTimeout(fontTimeout);
      activeAnims.forEach((a) => a.cancel());
      html.classList.remove('entrance');
      html.classList.add('hero-ready');
    };
  }, []);

  return (
    <section className="section-one" id="home" ref={s1Ref}>
      <div className="page">
        <header className="topbar">
          <a className="logo-link" href="#home" aria-label="Home" data-enter="logo">
            <Logo />
          </a>

          <div className="nav-right">
            <button type="button" className="cta-pill" onClick={onOpenWorkspace} data-enter="cta">
              {hasHistory ? 'Open Chat' : 'Start Free'}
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
      </div>
    </section>
  );
}
