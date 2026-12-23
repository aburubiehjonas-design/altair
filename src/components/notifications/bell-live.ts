import { bellMayAsk, type BellReason } from "@/lib/notifications/bell-refresh";
import { UNREAD_EVENT, unreadTold } from "./unread-event";

const TICK_MS = 60_000;

/** Partie vivante de la cloche, chargée après l'affichage de la page : quand demander le nombre, et l'écoute de la liste. */
export function startBell(o: { opened: number; shown: () => boolean; show: (n: number) => void }) {
  let asked = o.opened;
  let active = o.opened;
  const show = (v: number) => {
    asked = Date.now();
    o.show(v);
  };
  const ask = async (why: BellReason) => {
    const t = Date.now();
    if (!bellMayAsk({ why, now: t, asked, active, visible: !document.hidden && o.shown() })) return;
    asked = t;
    try {
      const res = await fetch("/api/notifications/non-lues", { cache: "no-store" });
      const v = res.ok ? ((await res.json()) as { n: number | null }).n : null;
      // Une réponse partie avant la lecture de la page des notifications ne remet pas l'ancien nombre.
      if (typeof v === "number" && asked === t) show(v);
    } catch {
      /* réseau coupé : la cloche garde son dernier nombre */
    }
  };
  const back = () => void ask("retour");
  const used = () => {
    active = Date.now();
  };
  const told = (e: Event) => show(Number((e as CustomEvent<number>).detail) || 0);
  const timer = setInterval(() => void ask("minute"), TICK_MS);
  document.addEventListener("visibilitychange", back);
  window.addEventListener("focus", back);
  window.addEventListener("pointerdown", used, { passive: true });
  window.addEventListener("keydown", used, { passive: true });
  window.addEventListener(UNREAD_EVENT, told);
  // La liste a pu parler pendant le chargement de ce fichier.
  const missed = unreadTold(o.opened);
  if (missed !== null) show(missed);
  return {
    page: () => void ask("page"),
    stop: () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
      window.removeEventListener("pointerdown", used);
      window.removeEventListener("keydown", used);
      window.removeEventListener(UNREAD_EVENT, told);
    },
  };
}
