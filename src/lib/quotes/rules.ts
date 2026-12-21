export const EVENT_KINDS = [
  { code: "privatisation", label: "Privatisation" },
  { code: "groupe", label: "Repas de groupe" },
  { code: "seminaire", label: "Séminaire / repas d'affaires" },
  { code: "mariage", label: "Mariage / fête familiale" },
  { code: "traiteur", label: "Traiteur / à emporter" },
  { code: "autre", label: "Autre" },
] as const;
export const eventKindLabel = (c: string | null) => EVENT_KINDS.find((x) => x.code === c)?.label ?? "Événement";
