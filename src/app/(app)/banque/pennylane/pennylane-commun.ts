/** Page Pennylane : libellés, dates et montants communs aux encadrés (voir `page.tsx`). */
import { Money, formatEUR } from "@/lib/finance";
import { pennylaneOverview, type Comparison } from "@/lib/services/finance/pennylane-apercu";
import { TOKEN_WARN_DAYS } from "@/lib/services/finance/pennylane-synchro";

/** Tout ce que la page affiche, lu une seule fois. */
export type PennylaneOverview = Awaited<ReturnType<typeof pennylaneOverview>>;

export const STATUS: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  connected: { label: "Connecté", tone: "success" },
  pending_verification: { label: "À vérifier", tone: "warning" },
  error: { label: "En erreur", tone: "danger" },
  not_configured: { label: "Non connecté", tone: "neutral" },
  disabled: { label: "Déconnecté", tone: "neutral" },
};
export const CMP: Record<Comparison, { label: string; tone: "success" | "warning" | "danger" }> = {
  ok: { label: "Concorde", tone: "success" },
  missing_in_altair: { label: "Absente d'ALTAIR", tone: "success" },
  paid_in_pennylane: { label: "Payée dans Pennylane", tone: "warning" },
  amount_differs: { label: "Montant différent", tone: "danger" },
};
export const PAY: Record<string, string> = {
  paid: "Payée",
  unpaid: "À payer",
  partial: "Partiellement payée",
  unknown: "Statut inconnu",
};
export const d = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");
export const eur = (v: string | null) => (v ? formatEUR(Money.of(v)) : "—");
export const when = (x: Date) =>
  x.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
/** Jeton enregistré il y a plus de 335 jours : s'il a été créé pour 12 mois, il s'arrête dans moins d'un mois (F-24). */
export const tokenEnding = (savedAt: string | null, today: string) =>
  !!savedAt && Date.parse(today) - Date.parse(savedAt) > TOKEN_WARN_DAYS * 86_400_000;
export const small =
  "h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2 lg:h-10";
