/**
 * Trésorerie dans « À faire » (audit 360°, chantier 08, C08-170). La cloche prévenait d'un passage sous le seuil, de la TVA
 * proche et des factures client à relancer ; l'accueil n'en disait rien. Mêmes règles et mêmes délais que la cloche
 * (`treasuryAlertsToSend`), avec le montant en plus : la page est ouverte par la personne, pas affichée sur un téléphone
 * verrouillé. Les factures fournisseur en retard ont déjà leur tâche. Module pur.
 */
import { Money } from "@/lib/finance";
import { treasuryAlertsToSend } from "@/lib/finance/treasury-reminders";
import { pluriel } from "@/lib/format/pluriel";
import { wholeEuros } from "@/lib/home/figures";
import type { TodoTask } from "@/lib/home/todo";
import { addDays } from "@/lib/team/planning";

export interface TreasuryView {
  today: string;
  threshold: string;
  breach: { date: string; balance: string } | null;
  due: readonly { kind: string; date: string; overdue: boolean; ref: string | null; amount: string }[];
}

const fr = (iso: string) => iso.split("-").reverse().join("/");

export function fromTreasury(p: TreasuryView, o: { establishmentId: string; place: string | null }): TodoTask[] {
  const task = (
    topic: string,
    t: Pick<TodoTask, "level" | "title" | "date" | "minutes" | "action"> & { detail: string; anchor?: string },
  ): TodoTask => {
    const { anchor = "", ...fields } = t;
    return {
      ...fields,
      key: `finance-${topic}-${o.establishmentId}`,
      module: "finance",
      detail: [t.detail, o.place].filter(Boolean).join(" · "),
      amount: null,
      href: `/banque?e=${o.establishmentId}${anchor}`,
      ...(o.place ? { place: o.place } : {}),
    };
  };
  return treasuryAlertsToSend(p, []).flatMap((a) => {
    if (a.topic === "seuil" && p.breach) {
      // Aucun seuil réglé : ALTAIR prévient quand le compte passerait sous zéro.
      const zero = Money.of(p.threshold).isZero();
      return task("seuil", {
        level: "urgent",
        title: zero ? "Trésorerie bientôt négative" : "Trésorerie bientôt sous votre seuil",
        detail: `${wholeEuros(p.breach.balance)} prévus le ${fr(p.breach.date)}${zero ? "" : `, seuil ${wholeEuros(p.threshold)}`}`,
        date: p.breach.date,
        minutes: 10,
        action: "Voir",
      });
    }
    if (a.topic === "tva") {
      const vat = p.due.find((d) => d.kind === "tva" && d.date === a.refs[0])!;
      return task("tva", {
        level: vat.date <= addDays(p.today, 2) ? "urgent" : "semaine",
        title: "TVA à payer",
        // Montant estimé par ALTAIR : le montant officiel est dans Pennylane.
        detail: `le ${fr(vat.date)} · environ ${wholeEuros(Money.of(vat.amount).negate().toFixed())}, montant exact dans Pennylane`,
        date: vat.date,
        minutes: 10,
        action: "Voir",
        anchor: "#echeancier",
      });
    }
    if (a.topic === "client") {
      const late = p.due.filter((d) => d.kind === "client" && d.overdue && a.refs.includes(d.ref ?? d.date));
      return task("client", {
        level: "semaine",
        title: `${pluriel(late.length, "facture")} client à relancer`,
        detail: `${wholeEuros(Money.sum(late.map((d) => Money.of(d.amount))).toFixed())} non encaissés`,
        date: late.map((d) => d.date).sort()[0]!,
        minutes: Math.min(5 * late.length, 30),
        action: "Relancer",
        anchor: "#echeancier",
      });
    }
    return [];
  });
}
