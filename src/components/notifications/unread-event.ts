/** La liste des notifications dit à la cloche ce qui reste à lire. */
export const UNREAD_EVENT = "altair:non-lues";

type Told = { at: number; n: number };
const box = () => window as Window & { __altairNonLues?: Told };

export function tellUnread(n: number) {
  box().__altairNonLues = { at: Date.now(), n };
  window.dispatchEvent(new CustomEvent(UNREAD_EVENT, { detail: n }));
}

/** Dernier nombre annoncé depuis cet instant, pour une cloche qui n'écoutait pas encore. */
export function unreadTold(since: number): number | null {
  const t = box().__altairNonLues;
  return t && t.at >= since ? t.n : null;
}
