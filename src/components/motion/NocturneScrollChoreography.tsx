import { useEffect, type RefObject } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

export const NOCTURNE_SCROLL_EVENT = 'draftwork:scroll-progress';

/**
 * Synchronizes real workspace scrolling (inside AppLayout's scroll container)
 * to both GSAP ScrollTrigger staggered editorial reveals and the live 3D
 * Nocturne WebGL world via the throttled `draftwork:scroll-progress` event.
 *
 * Accessibility: Respects `prefers-reduced-motion` and never leaves content hidden.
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

    const mm = gsap.matchMedia();
    let ctx: gsap.Context | null = null;

    mm.add('(prefers-reduced-motion: no-preference)', () => {
      ctx = gsap.context(() => {
        const targets = scroller.querySelectorAll<HTMLElement>(
          '[data-nocturne-row], main section, main article',
        );
        if (targets.length === 0) return;

        // Subtle weighted upward settle on below-the-fold sections while keeping
        // everything legible from frame zero (never locks elements at opacity 0).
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

    const refreshTimer = window.setTimeout(() => {
      ScrollTrigger.refresh();
      emitProgress();
    }, 220);

    return () => {
      window.clearTimeout(refreshTimer);
      scroller.removeEventListener('scroll', onScroll);
      window.dispatchEvent(new CustomEvent<number>(NOCTURNE_SCROLL_EVENT, { detail: 0 }));
      if (ctx) ctx.revert();
      mm.revert();
    };
  }, [scrollerRef, routeKey]);
}
