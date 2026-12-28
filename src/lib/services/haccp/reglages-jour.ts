/** Réglages de la journée HACCP d'un restaurant, lus une seule fois par page (C12-318). */
import { eq } from "drizzle-orm";
import { parAffichage } from "@/lib/cache/par-affichage";
import { schema, type DB } from "@/lib/db/pool";

/**
 * Ligne enregistrée, null si rien n'est réglé. Droits déjà vérifiés par l'appelant. L'accueil et les pages HACCP la demandaient
 * jusqu'à cinq fois, chacune pour une colonne différente. Le résultat est partagé dans la page : ne pas le modifier.
 */
export function reglagesJour(dbx: DB, establishmentId: string) {
  const S = schema.haccpDaySettings;
  return parAffichage(dbx, ["réglages HACCP", establishmentId], async () => {
    const [ligne] = await dbx.select().from(S).where(eq(S.establishmentId, establishmentId));
    return ligne ?? null;
  });
}
