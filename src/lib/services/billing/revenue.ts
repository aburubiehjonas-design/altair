/**
 * Revenus d'ALTAIR pour les Chiffres clés de l'Admin (C14-021) : abonnements en cours, essais, et douze mois de factures.
 * Les mois viennent des factures, gardées dix ans : un client supprimé depuis y reste compté. Suivi de gestion : la
 * comptabilité officielle reste Pennylane.
 */
import { and, eq, gte, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { monthEnd, monthStart, parisDay, parisMidnight } from "@/lib/billing/calendar";
import { groupEligible, monthQuote, quoteCents } from "@/lib/billing/pricing";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";
import { billingOpen, liveOn } from "./accounts";

const B = schema.billingAccounts;
const S = schema.billingSubscriptions;
const I = schema.billingInvoices;
const O = schema.organizations;
const MONTHS = 12;

type InvoiceFacts = Pick<
  typeof I.$inferSelect,
  "subscriptionId" | "kind" | "status" | "issuedOn" | "periodStart" | "periodEnd" | "htCents" | "ttcCents" | "paidAt"
>;
export type RevenueMonth = {
  /** « 2027-05 » */
  month: string;
  /** Factures moins avoirs émis dans le mois, hors taxes, en centimes. */
  billedHt: number;
  /** Argent reçu dans le mois, TTC, en centimes ; une facture annulée depuis n'y est plus. */
  receivedTtc: number;
  /** Restaurants dont ce mois est facturé, et mouvements depuis le mois d'avant. */
  places: number;
  joined: number;
  left: number;
};

/** Douze mois terminés par celui de `today`. */
export function revenueByMonth(invoices: readonly InvoiceFacts[], today: string): RevenueMonth[] {
  const covered = (from: string) =>
    new Set(
      invoices.flatMap((i) =>
        i.kind === "facture" &&
        i.status !== "annulee" &&
        i.subscriptionId &&
        i.periodStart <= monthEnd(from) &&
        i.periodEnd >= from
          ? [i.subscriptionId]
          : [],
      ),
    );
  let before = covered(monthStart(today, -MONTHS));
  return Array.from({ length: MONTHS }, (_, k) => {
    const from = monthStart(today, k + 1 - MONTHS);
    const to = monthEnd(from);
    const inMonth = (day: string) => day >= from && day <= to;
    const now = covered(from);
    const row: RevenueMonth = {
      month: from.slice(0, 7),
      billedHt: invoices.reduce((n, i) => n + (inMonth(i.issuedOn) ? i.htCents : 0), 0),
      receivedTtc: invoices.reduce(
        (n, i) =>
          n +
          (i.kind === "facture" && i.status === "payee" && i.paidAt && inMonth(parisDay(i.paidAt)) ? i.ttcCents : 0),
        0,
      ),
      places: now.size,
      joined: [...now].filter((id) => !before.has(id)).length,
      left: [...before].filter((id) => !now.has(id)).length,
    };
    before = now;
    return row;
  });
}

export type Revenue = {
  open: boolean;
  /** Abonnements dont la période payante a commencé : restaurants et montant mensuel hors taxes, remises comprises. */
  paying: { places: number; ht: number };
  /** Signés, mais encore dans leur période gratuite. */
  upcoming: { places: number; ht: number };
  /** Comptes encore ouverts : essai en cours sans abonnement, abonnés un jour, essai fini sans abonnement. */
  trials: { running: number; subscribed: number; ended: number; rate: number | null };
  months: RevenueMonth[];
};

export async function billingRevenue(adminUserId: string, dbx: DB = defaultDb, now = new Date()): Promise<Revenue> {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const today = parisDay(now);
    const real = and(isNull(O.deletedAt), eq(O.isDemo, false), eq(O.isTest, false));
    // Un an et le mois d'avant, pour compter les arrivées du premier ; une facture ne couvre jamais plus de deux mois.
    const since = monthStart(today, -MONTHS - 2);
    const [open, accounts, ever, live, issued, paid] = await Promise.all([
      billingOpen(dbx),
      dbx
        .select({ id: B.organizationId, freeUntil: B.freeUntil })
        .from(B)
        .innerJoin(O, eq(O.id, B.organizationId))
        .where(real),
      dbx.selectDistinct({ org: S.organizationId }).from(S),
      dbx
        .select({ org: S.organizationId, startsOn: S.startsOn, priceCents: S.priceCents })
        .from(S)
        .innerJoin(O, eq(O.id, S.organizationId))
        // Un compte suspendu n'est pas facturé.
        .where(and(real, isNull(O.suspendedAt), liveOn(today))),
      dbx.select().from(I).where(gte(I.issuedOn, since)),
      dbx
        .select()
        .from(I)
        .where(gte(I.paidAt, parisMidnight(monthStart(today, 1 - MONTHS)))),
    ]);
    const invoices = [...new Map([...issued, ...paid].map((i) => [i.id, i])).values()];

    const perOrg = new Map<string, number>();
    for (const s of live) perOrg.set(s.org, (perOrg.get(s.org) ?? 0) + 1);
    const sum = (rows: typeof live) => ({
      places: rows.length,
      ht: rows.reduce((n, s) => n + quoteCents(monthQuote(groupEligible(perOrg.get(s.org)!), s.priceCents)).ht, 0),
    });

    const subscribers = new Set(ever.map((e) => e.org));
    const subscribed = accounts.filter((a) => subscribers.has(a.id)).length;
    const others = accounts.filter((a) => !subscribers.has(a.id));
    const running = others.filter((a) => a.freeUntil > now).length;
    const ended = others.length - running;
    return {
      open,
      paying: sum(live.filter((s) => s.startsOn <= today)),
      upcoming: sum(live.filter((s) => s.startsOn > today)),
      // Abonnements fermés : personne ne peut encore s'abonner, un taux de 0 % serait faux.
      trials: {
        running,
        subscribed,
        ended,
        rate: open && subscribed + ended ? Math.round((subscribed / (subscribed + ended)) * 100) : null,
      },
      months: revenueByMonth(invoices, today),
    };
  });
}

export const euros = (cents: number) => `${cents < 0 ? "-" : ""}${euroParts(Math.abs(cents))}`;
const euroParts = (cents: number) => `${Math.trunc(cents / 100)},${String(cents % 100).padStart(2, "0")}`;

/** Suite du fichier CSV des chiffres clés. */
export function revenueCsv(r: Revenue): string {
  const rows = [
    "",
    "Abonnements ALTAIR;Valeur",
    `Restaurants abonnés, période payante commencée;${r.paying.places}`,
    `Revenu mensuel récurrent HT (€);${euros(r.paying.ht)}`,
    `Revenu annuel récurrent HT (€);${euros(r.paying.ht * 12)}`,
    `Restaurants signés, encore gratuits;${r.upcoming.places}`,
    `Leur futur montant mensuel HT (€);${euros(r.upcoming.ht)}`,
    `Comptes en période gratuite, sans abonnement;${r.trials.running}`,
    `Comptes abonnés après l'essai (%);${r.trials.rate ?? "Donnée manquante"}`,
    "",
    "Mois;Facturé HT (€);Reçu TTC (€);Restaurants facturés;Arrivées;Départs",
    ...r.months.map(
      (m, k) =>
        `${m.month}${k === r.months.length - 1 ? " (en cours)" : ""};${euros(m.billedHt)};${euros(m.receivedTtc)};${m.places};${m.joined};${m.left}`,
    ),
  ];
  return rows.join("\r\n") + "\r\n";
}
