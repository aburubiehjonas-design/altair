/** Alertes de trésorerie qui méritent une notification (C16-114). Module pur : aucun montant, le texte s'affiche sur un téléphone verrouillé. */
import { addDays } from "@/lib/team/planning";
import { aLieu } from "@/lib/format/lieu";
import { pluriel } from "@/lib/format/pluriel";

export type TreasuryTopic = "seuil" | "tva" | "fournisseur" | "client";
export interface TreasuryAlert {
  topic: TreasuryTopic;
  /** Ce qui rend l'alerte nouvelle : une facture, une échéance de TVA ; vide pour le passage sous le seuil. */
  refs: string[];
  text: string;
}

/** Passage sous le seuil annoncé deux semaines avant : plus loin, la prévision bouge trop pour déranger. */
export const BREACH_DAYS = 13;
export const VAT_DAYS = 7;
/** Un paiement met quelques jours à apparaître dans Pennylane : pas d'alerte le lendemain de l'échéance. */
export const LATE_DAYS = 3;
/** Même sujet : jamais deux fois en moins de… */
export const QUIET_DAYS: Record<TreasuryTopic, number> = { seuil: 30, tva: 0, fournisseur: 7, client: 7 };

const day = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export function treasuryAlertsToSend(
  p: {
    today: string;
    breach: { date: string } | null;
    due: readonly { kind: string; date: string; overdue: boolean; ref: string | null }[];
  },
  lateSuppliers: readonly { id: string; daysLate: number }[],
): TreasuryAlert[] {
  const out: TreasuryAlert[] = [];
  if (p.breach && p.breach.date <= addDays(p.today, BREACH_DAYS))
    out.push({ topic: "seuil", refs: [""], text: `Trésorerie prévue sous votre seuil le ${day(p.breach.date)}` });
  const vat = p.due.find((d) => d.kind === "tva" && d.date >= p.today && d.date <= addDays(p.today, VAT_DAYS));
  if (vat) out.push({ topic: "tva", refs: [vat.date], text: `TVA à payer le ${day(vat.date)}` });
  const suppliers = lateSuppliers.filter((x) => x.daysLate >= LATE_DAYS);
  if (suppliers.length)
    out.push({
      topic: "fournisseur",
      refs: suppliers.map((x) => x.id),
      text: `${pluriel(suppliers.length, "facture")} fournisseur en retard de paiement`,
    });
  const clients = p.due.filter((d) => d.kind === "client" && d.overdue && d.date <= addDays(p.today, -LATE_DAYS));
  if (clients.length)
    out.push({
      topic: "client",
      refs: clients.map((d) => d.ref ?? d.date),
      text: `${pluriel(clients.length, "facture")} client à relancer`,
    });
  return out;
}

export interface SentTopic {
  topic: string;
  refs: string[];
  at: Date;
}

/** Une alerte repart si elle porte sur une nouvelle facture ou échéance, et après le délai de silence de son sujet. */
export function isFresh(a: TreasuryAlert, sent: readonly SentTopic[], now: Date): boolean {
  const mine = sent.filter((s) => s.topic === a.topic);
  if (mine.some((s) => now.getTime() - s.at.getTime() < QUIET_DAYS[a.topic] * 86_400_000)) return false;
  return a.topic === "seuil" || a.refs.some((r) => !mine.some((s) => s.refs.includes(r)));
}

export function treasuryText(alerts: readonly TreasuryAlert[], place: string): { title: string; body: string } {
  if (alerts.length === 1) return { title: alerts[0]!.text, body: "Le détail est dans Finance › Trésorerie." };
  return {
    title: `Trésorerie : ${alerts.length} points à voir ${aLieu(place)}`,
    body: alerts.map((a) => a.text).join(" · "),
  };
}
