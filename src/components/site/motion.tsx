"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

/**
 * Mouvements du site public (v0.310), sans bibliothèque d'animation :
 * - `[data-reveal]` : apparition à l'entrée dans l'écran (classe `is-in`, transitions dans site.css) ;
 * - `[data-progress]` : variable CSS `--sp` (0 → 1) selon l'avancée de l'élément dans l'écran (profondeur, parallaxe) ;
 * - `.st-spot` : variables `--mx` / `--my` pour le reflet qui suit la souris.
 * Sous « réduire les animations », rien n'est animé : tout est affiché d'emblée.
 */
export function SiteMotion() {
  const pathname = usePathname();
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const reveals = Array.from(document.querySelectorAll<HTMLElement>("[data-reveal]"));
    if (reduce || !("IntersectionObserver" in window)) {
      reveals.forEach((el) => el.classList.add("is-in"));
      document.documentElement.classList.add("site-js");
      return;
    }
    // v0.563 : la page s'affiche entière dès la réception du HTML, sans attendre ce script (sur téléphone, plusieurs
    // secondes). Au démarrage, ce qui est déjà dans l'écran reste tel quel ; seul ce qui est plus bas sera « apparu ».
    if (!document.documentElement.classList.contains("site-js")) {
      const vh = window.innerHeight;
      for (const el of reveals) {
        const r = el.getBoundingClientRect();
        if (r.top < vh && r.bottom > 0) el.classList.add("is-in");
      }
      document.documentElement.classList.add("site-js");
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting) {
            e.target.classList.add("is-in");
            io.unobserve(e.target);
          }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
    reveals.forEach((el) => io.observe(el));

    // Animations en boucle (lumières, étoiles, défilés) : en pause dès que leur section sort de l'écran. Ce qui est
    // visible ne change pas ; le navigateur n'anime plus ce que personne ne regarde (v0.325).
    const zones = Array.from(document.querySelectorAll<HTMLElement>(".site section, .site footer"));
    const rest = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) e.target.removeAttribute("data-rest");
          else e.target.setAttribute("data-rest", "");
        }
      },
      { rootMargin: "200px 0px" },
    );
    zones.forEach((el) => rest.observe(el));

    const tracked = Array.from(document.querySelectorAll<HTMLElement>("[data-progress]"));
    let frame = 0;
    const update = () => {
      frame = 0;
      const vh = window.innerHeight;
      for (const el of tracked) {
        const r = el.getBoundingClientRect();
        const p = Math.min(1, Math.max(0, (vh - r.top) / (vh * 0.9)));
        el.style.setProperty("--sp", p.toFixed(3));
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    if (tracked.length) {
      update();
      window.addEventListener("scroll", onScroll, { passive: true });
      window.addEventListener("resize", onScroll);
    }

    const onMove = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.<HTMLElement>(".st-spot");
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${e.clientX - r.left}px`);
      el.style.setProperty("--my", `${e.clientY - r.top}px`);
    };
    document.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      io.disconnect();
      rest.disconnect();
      zones.forEach((el) => el.removeAttribute("data-rest"));
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      document.removeEventListener("pointermove", onMove);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [pathname]);
  return null;
}

/**
 * Nombre qui monte jusqu'à sa valeur quand il entre dans l'écran. La valeur finale est toujours la valeur exacte
 * (le rendu serveur et « réduire les animations » l'affichent directement).
 */
export function CountUp({
  value,
  format,
  duration = 1400,
  className,
}: {
  value: number;
  format?: "euros" | "int";
  duration?: number;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(value);
  const last = useRef(value);
  const seen = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(value);
      last.current = value;
      return;
    }
    let raf = 0;
    let started = false;
    const run = () => {
      if (started) return;
      started = true;
      const from = last.current === value ? 0 : last.current;
      const t0 = performance.now();
      const tick = (t: number) => {
        const k = Math.min(1, (t - t0) / duration);
        const eased = 1 - Math.pow(1 - k, 4);
        setShown(Math.round(from + (value - from) * eased));
        if (k < 1) raf = requestAnimationFrame(tick);
        else last.current = value;
      };
      raf = requestAnimationFrame(tick);
    };
    // Déjà vu une fois : un changement de valeur (calculateur) s'anime tout de suite, même hors de l'écran.
    if (seen.current) {
      run();
      return () => cancelAnimationFrame(raf);
    }
    if (last.current !== value) {
      setShown(value);
      last.current = value;
    }
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          seen.current = true;
          run();
          io.disconnect();
        }
      },
      { threshold: 0.3 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [value, duration]);
  const text =
    format === "euros"
      ? `${String(shown).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} €`
      : String(shown).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return (
    <span ref={ref} className={`num ${className ?? ""}`}>
      {text}
    </span>
  );
}
