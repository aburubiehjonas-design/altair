"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell } from "lucide-react";
import { pluriel } from "@/lib/format/pluriel";
import { bellMayAsk } from "@/lib/notifications/bell-refresh";

const EVENT = "altair:non-lues";
const TICK_MS = 60_000;

/** Posé par la page des notifications : la cloche affiche tout de suite ce qui reste à lire, sans attendre. */
export function BellCount({ n }: { n: number }) {
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(EVENT, { detail: n }));
  }, [n]);
  return null;
}

/**
 * Cloche de l'en-tête (audit 360°, chantier 16). Avant la v0.899, son nombre était celui de l'ouverture du site : une alerte
 * arrivée ensuite restait invisible, et le nombre ne baissait pas après lecture, jusqu'au rechargement complet.
 * Elle se remet à jour en changeant de page, en revenant sur l'onglet, et chaque minute tant que la personne se sert du
 * site (jamais sur un écran laissé ouvert : la déconnexion automatique doit rester possible).
 */
export function NotificationBell({ initial, href = "/notifications" }: { initial: number; href?: string }) {
  const path = usePathname();
  // Un nouveau rendu du serveur (autre société, action) l'emporte sur la dernière valeur lue ici.
  const [live, setLive] = useState<{ base: number; n: number } | null>(null);
  const n = live && live.base === initial ? live.n : initial;
  const [news, setNews] = useState("");
  const now = useRef({ base: initial, n, asked: 0, active: 0, path });
  const link = useRef<HTMLAnchorElement>(null);
  const askNow = useRef<(() => void) | null>(null);
  useEffect(() => {
    now.current.base = initial;
    now.current.n = n;
  }, [initial, n]);

  useEffect(() => {
    const r = now.current;
    r.asked = r.active = Date.now();
    // Mon espace a deux cloches (bandeau du téléphone, menu de gauche) : seule celle qu'on voit interroge le serveur.
    const shown = () => !!link.current?.getClientRects().length;
    const show = (v: number) => {
      if (v > r.n) setNews(pluriel(v - r.n, "nouvelle notification", "nouvelles notifications"));
      setLive({ base: r.base, n: v });
      r.asked = Date.now();
    };
    const ask = async (why: "page" | "retour" | "minute") => {
      const t = Date.now();
      if (!bellMayAsk({ why, now: t, asked: r.asked, active: r.active, visible: !document.hidden && shown() })) return;
      r.asked = t;
      try {
        const res = await fetch("/api/notifications/non-lues", { cache: "no-store" });
        const v = res.ok ? ((await res.json()) as { n: number | null }).n : null;
        // Une réponse partie avant la lecture de la page des notifications ne remet pas l'ancien nombre.
        if (typeof v === "number" && r.asked === t) show(v);
      } catch {
        /* réseau coupé : la cloche garde son dernier nombre */
      }
    };
    askNow.current = () => void ask("page");
    const back = () => void ask("retour");
    const used = () => {
      r.active = Date.now();
    };
    const told = (e: Event) => show(Number((e as CustomEvent<number>).detail) || 0);
    const timer = setInterval(() => void ask("minute"), TICK_MS);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    window.addEventListener("pointerdown", used, { passive: true });
    window.addEventListener("keydown", used, { passive: true });
    window.addEventListener(EVENT, told);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
      window.removeEventListener("pointerdown", used);
      window.removeEventListener("keydown", used);
      window.removeEventListener(EVENT, told);
    };
  }, []);

  useEffect(() => {
    if (now.current.path === path) return;
    now.current.path = path;
    askNow.current?.();
  }, [path]);

  // Icône installée (site sur l'écran d'accueil) : le même nombre sur l'icône, quand le système le permet.
  useEffect(() => {
    const nav = navigator as Navigator & {
      setAppBadge?: (n: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    void (n > 0 ? nav.setAppBadge?.(n) : nav.clearAppBadge?.())?.catch(() => undefined);
  }, [n]);

  return (
    <>
      <Link
        ref={link}
        href={href}
        className="relative grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-surface/70 hover:text-fg pointer-coarse:h-11 pointer-coarse:w-11"
        title="Notifications"
        aria-label={n ? `Notifications : ${pluriel(n, "non lue", "non lues")}` : "Notifications"}
        data-bell={n}
      >
        <Bell className="h-[18px] w-[18px]" aria-hidden />
        {n > 0 && (
          <span
            aria-hidden
            className="absolute right-0.5 top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-aube px-1 text-xs font-bold text-white"
          >
            {n > 99 ? "99+" : n}
          </span>
        )}
      </Link>
      <span className="sr-only" role="status">
        {news}
      </span>
    </>
  );
}
