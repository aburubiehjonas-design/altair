/**
 * Audit RH RHP-05 (v0.597) : un mot de passe fixé par le responsable est connu de lui. Tant que le salarié n'en a pas
 * choisi un à lui (Mon espace › Moi › Mot de passe), sa signature d'un clic (planning, contrat) est refusée : sinon le
 * responsable pourrait signer à sa place. Le code reçu par e-mail reste possible (il prouve la boîte du salarié).
 */
import { eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";

export const OWN_PASSWORD_REQUIRED =
  "Choisissez d'abord votre propre mot de passe (Mon espace › Moi › Mot de passe) : celui donné par votre responsable ne suffit pas pour signer.";

export async function mustChangePassword(userId: string, dbx: DB = defaultDb): Promise<boolean> {
  const [u] = await dbx
    .select({ m: schema.users.passwordMustChange })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  return !!u?.m;
}
