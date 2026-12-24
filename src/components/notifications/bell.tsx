"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell } from "lucide-react";
import { pluriel } from "@/lib/format/pluriel";

type LiveBell = { page: () => void; stop: () => void };

/**
 * Cloche de l'en-tête (audit 360°, chantier 16). Avant la v0.901, son nombre était celui de l'ouverture du site : une alerte
 * arrivée ensuite restait invisible, et le nombre ne baissait pas après lecture, jusqu'au rechargement complet.
 * Elle se remet à jour en changeant de page, en revenant sur l'onglet, et chaque minute tant que la personne se sert du
 * site (jamais sur un écran laissé ouvert : la déconnexion automatique doit rester possible).
 */
export function NotificationBell({ initial, href = "/notifications" }: { initial: number; href?: string }) {
  const path = usePathname();
  // Un nouveau rendu du serveur (autre société, action) l'emporte sur la dernière valeur lue ici.
  const [seen, setSeen] = useState(initial);
  const [live, setLive] = useState<number | null>(null);
  if (seen !== initial) {
    setSeen(initial);
    setLive(null);
  }
  const n = live ?? initial;
  const [news, setNews] = useState("");
  const link = useRef<HTMLAnchorElement>(null);
  const bell = useRef<LiveBell | null>(null);
  const last = useRef({ n, path });
  useEffect(() => {
    last.current.n = n;
  }, [n]);

  // La partie vivante se charge une fois la page affichée : l'ouverture du site n'attend pas son code.
  useEffect(() => {
    let gone = false;
    const opened = Date.now();
    void import("./bell-live").then(
      ({ startBell }) => {
        if (gone) return;
        bell.current = startBell({
          opened,
          // Mon espace a deux cloches (bandeau du téléphone, menu de gauche) : seule celle qu'on voit interroge le serveur.
          shown: () => !!link.current?.getClientRects().length,
          show: (v) => {
            const more = v - last.current.n;
            if (more > 0) setNews(pluriel(more, "nouvelle notification", "nouvelles notifications"));
            setLive(v);
          },
        });
      },
      () => undefined, // réseau coupé : la cloche garde son nombre
    );
    return () => {
      gone = true;
      bell.current?.stop();
      bell.current = null;
    };
  }, []);

  useEffect(() => {
    if (last.current.path === path) return;
    last.current.path = path;
    bell.current?.page();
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
        {/* En rem : la cloche et son compteur grandissent ensemble. Compteur calé sur l'icône, en haut à droite : posé sur
            le bouton, « 99+ » la recouvrait presque en entier. */}
        <span className="relative">
          <Bell className="h-[1.125rem] w-[1.125rem]" aria-hidden />
          {n > 0 && (
            <span
              aria-hidden
              className="absolute -top-2 left-1/2 grid h-4 min-w-4 place-items-center whitespace-nowrap rounded-full bg-aube px-0.5 text-xs font-bold leading-none text-white"
            >
              {n > 99 ? "99+" : n}
            </span>
          )}
        </span>
      </Link>
      <span className="sr-only" role="status">
        {news}
      </span>
    </>
  );
}
