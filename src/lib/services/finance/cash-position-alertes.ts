/** Trésorerie : alertes tirées de la prévision. */

import { pluriel } from "@/lib/format/pluriel";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import { addDays } from "@/lib/reservations/rules";
import { frDay } from "@/lib/services/finance/cash-position-commun";
import { cashPosition, type CashPosition } from "@/lib/services/finance/cash-position";

export interface CashAlert {
  severity: "danger" | "warning";
  title: string;
  detail: string;
  href: string;
  date: string | null;
}

/** Alertes de trésorerie d'une position (fonction pure, testée). */
export function cashAlertsOf(p: CashPosition, establishmentId: string): CashAlert[] {
  const out: CashAlert[] = [];
  const href = `/banque?e=${establishmentId}`;
  const eur = (v: string) => `${Money.of(v).round().toFixed().replace(".", ",")} €`;
  if (p.breach) {
    const soon = p.breach.date <= addDays(p.today, 13);
    out.push({
      severity: soon ? "danger" : "warning",
      title: `${p.establishment} : trésorerie sous le seuil le ${frDay(p.breach.date)}`,
      detail: `${eur(p.breach.balance)} prévus pour un seuil de ${eur(p.threshold)}. Avancez un encaissement, décalez un paiement ou prévoyez un financement.`,
      href,
      date: p.breach.date,
    });
  }
  const lateS = p.due.filter((d) => d.kind === "fournisseur" && d.overdue);
  if (lateS.length)
    out.push({
      severity: "warning",
      title: `${p.establishment} : ${pluriel(lateS.length, "facture")} fournisseur en retard de paiement`,
      detail: `${eur(
        Money.sum(lateS.map((d) => Money.of(d.amount)))
          .negate()
          .toFixed(),
      )} à régler selon ${lateS[0]!.source}.`,
      href,
      date: null,
    });
  const lateC = p.due.filter((d) => d.kind === "client" && d.overdue);
  if (lateC.length)
    out.push({
      severity: "warning",
      title: `${p.establishment} : ${pluriel(lateC.length, "facture client non encaissée", "factures client non encaissées")} après l'échéance`,
      detail: `${eur(Money.sum(lateC.map((d) => Money.of(d.amount))).toFixed())} à relancer.`,
      href,
      date: null,
    });
  const vatSoon = p.due.find((d) => d.kind === "tva" && d.date <= addDays(p.today, 10));
  if (vatSoon)
    out.push({
      severity: "warning",
      title: `${p.establishment} : TVA à payer le ${frDay(vatSoon.date)}`,
      detail: `Environ ${eur(Money.of(vatSoon.amount).negate().toFixed())} (estimation ALTAIR, montant officiel dans Pennylane).`,
      href,
      date: vatSoon.date,
    });
  if (p.connected && p.warnings.some((w) => w.startsWith("Dernière lecture")))
    out.push({
      severity: "warning",
      title: `${p.establishment} : Pennylane non relu depuis plus de 3 jours`,
      detail: "Relancez la lecture de Pennylane pour mettre la trésorerie à jour.",
      href: `/banque/pennylane?e=${establishmentId}`,
      date: null,
    });
  const toClassify = p.txStats.total - p.txStats.classified;
  if (toClassify >= 10)
    out.push({
      severity: "warning",
      title: `${p.establishment} : ${pluriel(toClassify, "transaction Pennylane non classée", "transactions Pennylane non classées")}`,
      detail: "Ajoutez une règle (mot du libellé → catégorie) : elle s'appliquera toute seule aux suivantes.",
      href: `/banque/comptes?e=${establishmentId}`,
      date: null,
    });
  return out;
}

/** Alertes de trésorerie des établissements où Pennylane est connecté ou un compte existe. */
export async function treasuryAlerts(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<(CashAlert & { establishmentId: string })[]> {
  if (!hasPermission(ctx, "bank.view") || !establishmentIds.length) return [];
  const [conns, accs] = await Promise.all([
    dbx
      .select({ e: schema.integrationConnections.establishmentId })
      .from(schema.integrationConnections)
      .where(
        and(
          eq(schema.integrationConnections.organizationId, ctx.organizationId),
          eq(schema.integrationConnections.provider, "pennylane"),
          inArray(schema.integrationConnections.establishmentId, establishmentIds),
          sql`${schema.integrationConnections.secretEnc} IS NOT NULL`,
        ),
      ),
    dbx
      .selectDistinct({ e: schema.bankAccounts.establishmentId })
      .from(schema.bankAccounts)
      .where(
        and(
          eq(schema.bankAccounts.organizationId, ctx.organizationId),
          inArray(schema.bankAccounts.establishmentId, establishmentIds),
          isNull(schema.bankAccounts.archivedAt),
        ),
      ),
  ]);
  const ids = [...new Set([...conns.map((c) => c.e), ...accs.map((a) => a.e)].filter((x): x is string => !!x))];
  const out: (CashAlert & { establishmentId: string })[] = [];
  for (const id of ids)
    out.push(
      ...cashAlertsOf(await cashPosition(ctx, id, today, 30, dbx), id).map((a) => ({ ...a, establishmentId: id })),
    );
  return out;
}
