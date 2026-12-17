export const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "neutral" | "info"> = {
  brouillon: "neutral",
  envoye: "info",
  accepte: "success",
  refuse: "danger",
  annule: "neutral",
  expire: "warning",
};
export const frDay = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("fr-FR", {
        timeZone: "UTC",
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(new Date(`${iso}T12:00:00Z`))
    : "—";
