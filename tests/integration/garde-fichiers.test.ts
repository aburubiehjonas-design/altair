import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { creerGarde, FichiersEnTropError, MAX_PAR_JOUR } from "@/lib/db/garde-fichiers";
import { surFichierEcrit } from "@/lib/db/schema/colonnes";
import { currentTenant, withTenant, withoutTenant } from "@/lib/db/tenant";
import { submitFeedback } from "@/lib/services/core/feedback";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
let A: Awaited<ReturnType<typeof makeTenant>>;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fichiers");
});
afterAll(async () => {
  await pool.end();
});

describe("Garde-fou des fichiers, posé sur la colonne (chantier 13, tour 18)", () => {
  it("chaque fichier écrit est compté une fois ; au plafond, le refus est lisible et rien n'est écrit", async () => {
    const vus: number[] = [];
    const garde = creerGarde({ maintenant: () => 0, libre: () => null });
    surFichierEcrit((n) => {
      vus.push(n);
      garde(currentTenant(), n);
    });
    const envoyer = (title: string) => submitFeedback(A.ctx, { kind: "probleme", title }, new Uint8Array(PNG));
    await withTenant(A.org.id, () => envoyer("Première capture"));
    expect(vus).toEqual([PNG.length]);

    garde(A.org.id, MAX_PAR_JOUR - PNG.length);
    await expect(withTenant(A.org.id, () => envoyer("Capture de trop"))).rejects.toBeInstanceOf(FichiersEnTropError);
    // Sans fichier, le restaurant continue de travailler ; une tâche du serveur aussi.
    await withTenant(A.org.id, () => submitFeedback(A.ctx, { kind: "probleme", title: "Sans capture" }, null));
    await withoutTenant(() => envoyer("Tâche du serveur"));
    const titres = (await db.select({ t: schema.feedbackItems.title }).from(schema.feedbackItems)).map((x) => x.t);
    expect(titres.sort()).toEqual(["Première capture", "Sans capture", "Tâche du serveur"]);
  });
});
