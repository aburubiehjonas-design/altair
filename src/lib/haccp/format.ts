/** Date et heure à Paris : « 28/11/2026 09:42 ». */
export const fmtDateTime = (d: Date | string) =>
  new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
    .format(new Date(d))
    .replace(",", "");
export const fmtTime = (d: Date | string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(
    new Date(d),
  );
