import { useEffect, type RefObject } from 'react';
import { NOCTURNE_SCROLL_EVENT } from '../../lib/nocturneEvents';

export { NOCTURNE_SCROLL_EVENT };

/**
 * Synchronizes real workspace scrolling (inside AppLayout's scroll container)
 * to both lazily-loaded GSAP ScrollTrigger staggered reveals and the live 3D
 * Nocturne WebGL world via the throttled `draftwork:scroll-progress` event.
 *
 * Performance: GSAP and ScrollTrigger are dynamically imported ONLY when a
 * scrollable container mounts under `prefers-reduced-motion: no-preference`,
 * keeping ~120 kB out of the initial entry bundle.
 */
export function useNocturneScrollChoreography(
  scrollerRef: RefObject<HTMLElement | null>,
  routeKey: string,
): void {
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    let rafPending = false;
    const emitProgress = () => {
      rafPending = false;
      const max = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
      const progress = Math.max(0, Math.min(1, scroller.scrollTop / max));
      window.dispatchEvent(
        new CustomEvent<number>(NOCTURNE_SCROLL_EVENT, { detail: progress }),
      );
    };

    const onScroll = () => {
      if (rafPending) return;
      rafPending = true;
      window.requestAnimationFrame(emitProgress);
    };

    emitProgress();
    scroller.addEventListener('scroll', onScroll, { passive: true });

    let cancelled = false;
    let refreshTimer = 0;
    let revertFn: (() => void) | null = null;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (!prefersReduced) {
      Promise.all([import('gsap'), import('gsap/ScrollTrigger')])
        .then(([gsapMod, stMod]) => {
          if (cancelled) return;
          const gsap = gsapMod.default ?? gsapMod.gsap;
          const ScrollTrigger = stMod.ScrollTrigger ?? stMod.default;
          gsap.registerPlugin(ScrollTrigger);

          const mm = gsap.matchMedia();
          let ctx: ReturnType<typeof gsap.context> | null = null;

          mm.add('(prefers-reduced-motion: no-preference)', () => {
            ctx = gsap.context(() => {
              const targets = scroller.querySelectorAll<HTMLElement>(
                '[data-nocturne-row], main section, main article',
              );
              if (targets.length === 0) return;

              const initialBatch = Array.from(targets).slice(0, 12);
              gsap.fromTo(
                initialBatch,
                { y: 12, opacity: 0.84 },
                {
                  y: 0,
                  opacity: 1,
                  duration: 0.56,
                  ease: 'power3.out',
                  stagger: 0.04,
                  clearProps: 'transform,opacity',
                },
              );

              const scrollTargets = Array.from(targets).slice(2, 24);
              scrollTargets.forEach((el) => {
                ScrollTrigger.create({
                  trigger: el,
                  scroller,
                  start: 'top 94%',
                  once: true,
                  onEnter: () => {
                    gsap.fromTo(
                      el,
                      { y: 14, opacity: 0.82 },
                      {
                        y: 0,
                        opacity: 1,
                        duration: 0.5,
                        ease: 'power2.out',
                        clearProps: 'transform,opacity',
                      },
                    );
                  },
                });
              });

              const parallaxEls = scroller.querySelectorAll<HTMLElement>('[data-nocturne-parallax]');
              parallaxEls.forEach((el) => {
                gsap.to(el, {
                  yPercent: -6,
                  ease: 'none',
                  scrollTrigger: {
                    trigger: el,
                    scroller,
                    start: 'top bottom',
                    end: 'bottom top',
                    scrub: true,
                  },
                });
              });
            }, scroller);
          });

          refreshTimer = window.setTimeout(() => {
            if (cancelled) return;
            ScrollTrigger.refresh();
            emitProgress();
          }, 220);

          revertFn = () => {
            if (ctx) ctx.revert();
            mm.revert();
          };
        })
        .catch(() => {
          // Scroll reveals are progressive enhancement; never block workspace interaction.
        });
    }

    return () => {
      cancelled = true;
      if (refreshTimer) window.clearTimeout(refreshTimer);
      scroller.removeEventListener('scroll', onScroll);
      window.dispatchEvent(new CustomEvent<number>(NOCTURNE_SCROLL_EVENT, { detail: 0 }));
      if (revertFn) revertFn();
    };
  }, [scrollerRef, routeKey]);
}
