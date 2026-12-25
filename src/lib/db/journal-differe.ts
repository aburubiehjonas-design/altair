import type { InferInsertModel } from "drizzle-orm";
import type { DB } from "./pool";
import { auditLog } from "./schema";

/**
 * Lignes de journal écrites à la fin de la transaction (C12-105). La base chaîne le journal : dès la première ligne, elle le
 * réserve à cette transaction jusqu'à sa fin. Écrite au milieu, elle faisait attendre tous les autres enregistrements de
 * l'entreprise, et deux gestes qui se partageaient une fiche se bloquaient l'un l'autre. Gardées ici puis écrites juste avant la
 * validation, elles restent dans la même transaction : tout est enregistré, ou rien.
 */
export type LigneJournal = InferInsertModel<typeof auditLog>;
type Transaction = DB["transaction"];

/** Une seule file pour toutes les copies de ce module : Next.js en compile une par page et par route (ARC-07). */
const PARTAGE = Symbol.for("altair.journal.differe");
const enAttente = ((globalThis as unknown as Record<symbol, WeakMap<object, LigneJournal[]> | undefined>)[PARTAGE] ??=
  new WeakMap<object, LigneJournal[]>());
/** PostgreSQL refuse plus de 65 535 valeurs par requête. */
const PAQUET = 500;

const copie = (v: unknown): unknown => (v == null ? v : JSON.parse(JSON.stringify(v)));

/** Garde la ligne si `dbx` est une transaction ouverte ; sinon l'écrit tout de suite. */
export async function ecrireJournal(dbx: DB, ligne: LigneJournal): Promise<void> {
  const file = enAttente.get(dbx);
  // Copie de ce que la base garderait : la fiche décrite peut encore changer d'ici la fin du geste.
  if (file) file.push({ ...ligne, before: copie(ligne.before), after: copie(ligne.after) });
  else await dbx.insert(auditLog).values(ligne);
}

/** Une entreprise après l'autre, toujours dans le même ordre : deux gestes sur deux entreprises ne s'attendent pas l'un l'autre. */
async function viderJournal(tx: DB, file: LigneJournal[]): Promise<void> {
  const cle = (l: LigneJournal) => l.organizationId ?? "plateforme";
  file.sort((a, b) => (cle(a) < cle(b) ? -1 : cle(a) > cle(b) ? 1 : 0));
  while (file.length) await tx.insert(auditLog).values(file.splice(0, PAQUET));
}

/** Les transactions de `base`, imbriquées comprises, gardent leurs lignes de journal pour la fin. */
export function differerJournal(base: DB, parent?: LigneJournal[]): void {
  const ouvrir = base.transaction.bind(base) as Transaction;
  base.transaction = ((geste, config) =>
    ouvrir(async (tx) => {
      const file: LigneJournal[] = [];
      enAttente.set(tx, file);
      differerJournal(tx, file);
      try {
        const resultat = await geste(tx);
        // Point de reprise annulé : ses lignes partent avec lui. Réussi : elles attendent la fin de la transaction entière.
        if (parent) parent.push(...file);
        else await viderJournal(tx, file);
        return resultat;
      } finally {
        enAttente.delete(tx);
      }
    }, config)) as Transaction;
}
