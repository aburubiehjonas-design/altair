import { eq, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";

/**
 * Les avis de paiement repartent après un arrêt (module masqué, accès arrêté ou suspendu). Ce qui a été payé entre-temps est
 * classé sans e-mail à la première passe, comme à l'activation : sinon les fournisseurs recevaient d'un coup des avis vieux de
 * plusieurs mois (C07-184, C07-185).
 */
export async function reprendreAvisPaiement(tx: Pick<DB, "update">, organizationId: string): Promise<void> {
  const T = schema.supplierPaymentNoticeSettings;
  await tx.update(T).set({ baselineEstablishments: [] }).where(eq(T.organizationId, organizationId));
}

/**
 * Pennylane relié ou délié pour un restaurant : ses factures reviennent sous un autre identifiant, et celles déjà payées
 * passaient pour des paiements du jour. Les fournisseurs recevaient d'un coup l'avis de six mois de factures (C07-211).
 * L'historique du restaurant est rangé de nouveau, sans e-mail, une fois ses factures relues.
 */
export async function reclasserAvisPaiement(
  tx: Pick<DB, "update">,
  organizationId: string,
  establishmentId: string,
): Promise<void> {
  const T = schema.supplierPaymentNoticeSettings;
  await tx
    .update(T)
    .set({ baselineEstablishments: sql`array_remove(${T.baselineEstablishments}, ${establishmentId}::uuid)` })
    .where(eq(T.organizationId, organizationId));
}

/** Au-delà de ce silence de Pennylane, on ne sait plus quel jour les factures ont été payées. */
export const LECTURE_ANCIENNE_JOURS = 7;
export const lectureTropAncienne = (at: Date, now: Date) =>
  now.getTime() - at.getTime() > LECTURE_ANCIENNE_JOURS * 86_400_000;
