/**
 * Arrêt d'urgence des automatisations : l'état lu avant tout envoi automatique. Fichier à part, pour que les modules
 * (avis, réseaux…) le lisent sans charger les règles d'automatisation, qui chargent elles-mêmes ces modules.
 */
import { parAffichage } from "@/lib/cache/par-affichage";
import { eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";

export async function automationState(organizationId: string, dbx: DB = defaultDb) {
  const s = await parAffichage(dbx, ["automatisations", organizationId], async () => {
    const [ligne] = await dbx
      .select()
      .from(schema.automationSettings)
      .where(eq(schema.automationSettings.organizationId, organizationId));
    return ligne;
  });
  return s ?? { organizationId, paused: false, pausedReason: null, pausedBy: null, pausedAt: null };
}
