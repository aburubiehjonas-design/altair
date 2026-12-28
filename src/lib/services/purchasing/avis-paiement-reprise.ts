import { eq } from "drizzle-orm";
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
