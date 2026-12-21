

export const QUOTE_STATUSES = [
  { code: "brouillon", label: "Brouillon", tone: "neutral" },
  { code: "envoye", label: "Envoyé", tone: "info" },
  { code: "accepte", label: "Accepté", tone: "success" },
  { code: "refuse", label: "Refusé", tone: "danger" },
  { code: "annule", label: "Annulé", tone: "neutral" },
] as const;
export const quoteStatusLabel = (s: string, expired = false) =>
  expired ? "Expiré" : (QUOTE_STATUSES.find((x) => x.code === s)?.label ?? s);

export const EVENT_KINDS = [
  { code: "privatisation", label: "Privatisation" },
  { code: "groupe", label: "Repas de groupe" },
  { code: "seminaire", label: "Séminaire / repas d'affaires" },
  { code: "mariage", label: "Mariage / fête familiale" },
  { code: "traiteur", label: "Traiteur / à emporter" },
  { code: "autre", label: "Autre" },
] as const;
export const eventKindLabel = (c: string | null) => EVENT_KINDS.find((x) => x.code === c)?.label ?? "Événement";
