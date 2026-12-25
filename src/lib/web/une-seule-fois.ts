import "server-only";
import { and, eq, gt } from "drizzle-orm";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";
import { db, schema } from "@/lib/db/pool";
import { currentTenant } from "@/lib/db/tenant";
import { siLibre } from "@/lib/db/verrou";
import { DomainError } from "@/lib/errors";
import { CLE_ENVOI } from "@/lib/web/coupure-reseau";
import { ENVOI_GARDE_MS } from "@/lib/web/envoi-garde";

/**
 * Une seule exécution par clé d'envoi (audit du 23/12, chantier 5, tour 7). Le formulaire joint une clé
 * (`sansCoupure(action, { uneFois: true })`) qui reste la même quand la saisie est renvoyée après une coupure de réseau
 * ou envoyée deux fois de suite. La réponse de la première exécution est gardée 15 minutes et rendue au second envoi sans
 * refaire l'écriture (pas de deuxième contact, de deuxième fiche ni de deuxième e-mail).
 *
 * C12-001 (audit 360°) : l'application tourne en deux processus. La clé est donc gardée en base (`envois_uniques`), et un
 * verrou commun fait attendre un second envoi arrivé pendant le premier : la mémoire d'un processus ne voyait que la
 * moitié des envois. Une action qui finit par une redirection a réussi : la redirection est gardée elle aussi.
 */
const ATTENTE_MS = 60_000;

/** Clé valide : un identifiant aléatoire (UUID) ; toute autre valeur est ignorée et l'action s'exécute normalement. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Reponse = { valeur?: unknown; redirection?: string };

/**
 * La réponse gardée est chiffrée (audit 360°, chantier 13, tour 9) : elle peut porter un lien d'invitation ou un code
 * montré une seule fois, que la base (et donc ses sauvegardes) ne garde partout ailleurs que sous forme d'empreinte.
 */
const aGarder = (r: Reponse) => (encryptionAvailable() ? { scelle: seal(JSON.stringify(r)) } : r);
const relue = (r: unknown): Reponse => {
  const scelle = (r as { scelle?: unknown }).scelle;
  return typeof scelle === "string" ? (JSON.parse(open(scelle)) as Reponse) : (r as Reponse);
};

/** Redirection de Next.js (`redirect()` lève une erreur qui porte la destination dans `digest`). */
const redirectionDe = (e: unknown): string | null => {
  const d = (e as { digest?: unknown } | null)?.digest;
  return typeof d === "string" && d.startsWith("NEXT_REDIRECT") ? d : null;
};
function rendre<T>(r: Reponse): T {
  if (r.redirection) throw Object.assign(new Error("NEXT_REDIRECT"), { digest: r.redirection });
  return r.valeur as T;
}

export async function uneSeuleFois<T>(f: FormData, userId: string, run: () => Promise<T>): Promise<T> {
  const cle = f.get(CLE_ENVOI);
  const organizationId = currentTenant();
  if (typeof cle !== "string" || !UUID.test(cle) || !organizationId) return run();
  const E = schema.envoisUniques;
  const limite = Date.now() + ATTENTE_MS;
  for (;;) {
    const r = await siLibre(`envoi:${userId}:${cle.toLowerCase()}`, async (): Promise<Reponse> => {
      const [deja] = await db
        .select({ resultat: E.resultat })
        .from(E)
        .where(and(eq(E.userId, userId), eq(E.cle, cle), gt(E.createdAt, new Date(Date.now() - ENVOI_GARDE_MS))));
      if (deja) return relue(deja.resultat);
      let reponse: Reponse;
      try {
        reponse = { valeur: await run() };
      } catch (e) {
        // Une panne (exception) ne garde rien : un nouvel essai refait l'action.
        const redirection = redirectionDe(e);
        if (!redirection) throw e;
        reponse = { redirection };
      }
      // Un refus n'a rien écrit : la même saisie renvoyée est retentée au lieu de recevoir l'ancien refus.
      if ((reponse.valeur as { status?: string } | null | undefined)?.status === "error") return reponse;
      // L'écriture demandée est faite : ne pas pouvoir garder la réponse ne doit pas la faire passer pour un échec.
      const resultat = aGarder(reponse);
      await db
        .insert(E)
        .values({ cle, userId, organizationId, resultat })
        .onConflictDoUpdate({ target: [E.userId, E.cle], set: { resultat, createdAt: new Date() } })
        .catch((e: unknown) => console.error("[envois] réponse non gardée", e));
      return reponse;
    });
    if (r.pris) return rendre<T>(r.valeur);
    if (Date.now() > limite)
      throw new DomainError("Cet envoi est encore en cours : rechargez la page dans un instant.");
    await new Promise((ok) => setTimeout(ok, 200));
  }
}
