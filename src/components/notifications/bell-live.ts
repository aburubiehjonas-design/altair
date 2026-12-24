import { bellMayAsk, type BellReason } from "@/lib/notifications/bell-refresh";
import { shownOnDevice } from "@/lib/notifications/delivered";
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
  const read = async () => {
    const res = await fetch("/api/notifications/non-lues", { cache: "no-store" });
    return res.ok ? ((await res.json()) as { n: number | null; vide?: boolean }) : { n: null };
  };
  // Tout est lu ou réglé : les alertes encore affichées par le téléphone s'effacent. Une question au serveur seulement s'il en
  // reste ; celles vues avant la réponse seulement, jamais une alerte arrivée entre-temps.
  const tidy = async () => {
    if (!o.shown()) return;
    const device = await shownOnDevice();
    if (device && (await read().catch(() => null))?.vide) device.clear();
  };
  const ask = async (why: BellReason) => {
    const t = Date.now();
    if (!bellMayAsk({ why, now: t, asked, active, visible: !document.hidden && o.shown() })) return;
    asked = t;
    try {
      const { n: v } = await read();
      // Une réponse partie avant la lecture de la page des notifications ne remet pas l'ancien nombre.
      if (typeof v === "number" && asked === t) show(v);
      if (v === 0) void tidy();
    } catch {
      /* réseau coupé : la cloche garde son dernier nombre */
    }
  };
  const back = () => void ask("retour");
  const used = () => {
    active = Date.now();
  };
  const told = (e: Event) => {
    const v = Number((e as CustomEvent<number>).detail) || 0;
    show(v);
    if (!v) void tidy();
  };
  const timer = setInterval(() => void ask("minute"), TICK_MS);
  document.addEventListener("visibilitychange", back);
  window.addEventListener("focus", back);
  window.addEventListener("pointerdown", used, { passive: true });
  window.addEventListener("keydown", used, { passive: true });
  window.addEventListener(UNREAD_EVENT, told);
  // La liste a pu parler pendant le chargement de ce fichier.
  const missed = unreadTold(o.opened);
  if (missed !== null) show(missed);
  void tidy();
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
