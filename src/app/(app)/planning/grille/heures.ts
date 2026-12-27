/** Heures et dates écrites dans la grille. */

/** Jour de Paris (AAAA-MM-JJ), côté navigateur : le serveur refait le contrôle. */
export const todayParis = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

export const longDate = (iso: string, year = false) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(year ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });

export const pad2 = (n: number) => String(n).padStart(2, "0");

export const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export const toHHMM = (m: number) => {
  const x = ((m % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(x / 60))}:${pad2(x % 60)}`;
};

export const hmLabel = (t: string) => `${Number(t.slice(0, 2))}h${t.slice(3, 5)}`;

export const durLabel = (m: number) => `${Math.floor(Math.max(0, m) / 60)}h${pad2(Math.max(0, m) % 60)}`;
