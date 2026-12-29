/**
 * Photos et signatures de pointage dans un dossier du serveur plutôt que dans la base (C12-010). Avec 1 000 restaurants, elles
 * font l'essentiel du poids des fichiers. ÉTEINT par défaut : tout reste dans la base.
 *
 * - ALTAIR_FILE_STORAGE=dossier et ALTAIR_FILE_DIR=<dossier> : les nouvelles preuves vont dans le dossier, les anciennes suivent
 *   la nuit. La ligne reste en base avec un contenu vide, qui veut dire « dans le dossier ».
 * - Retour arrière : ALTAIR_FILE_STORAGE=base en gardant ALTAIR_FILE_DIR ; tout revient dans la base, la nuit aussi.
 * - Un fichier n'est effacé d'un côté qu'une fois relu et identique de l'autre.
 */
import { pluriel } from "@/lib/format/pluriel";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { parisDate } from "@/lib/team/clock";
import { fileFolder, folderFileStore, writesToFolder, type FileStore } from "@/lib/storage/file-store";

export type SortePreuve = "signature" | "photo";
const TABLES = { signature: schema.clockEventSignatures, photo: schema.clockEventPhotos } as const;
const SORTES = Object.keys(TABLES) as SortePreuve[];
const RACINE = "pointage";
const cle = (sorte: SortePreuve, organizationId: string, eventId: string) =>
  `${RACINE}/${sorte}/${organizationId}/${eventId}`;
/** Fichier ou dossier absent : le repli. Toute autre erreur (disque, droits) remonte. */
const siAbsent =
  <T>(repli: T) =>
  (e: NodeJS.ErrnoException): T => {
    if (e.code === "ENOENT") return repli;
    throw e;
  };
const VIDE = Buffer.alloc(0);

/** Sorte de preuve gardée par cette table, null pour toute autre table. */
export const preuveDeTable = (table: string): SortePreuve | null =>
  table === "clock_event_signatures" ? "signature" : table === "clock_event_photos" ? "photo" : null;

/**
 * Range une preuve avant d'écrire sa ligne : rend ce qu'il faut mettre en base (contenu vide si elle est dans le dossier).
 * Dossier plein ou refusé : elle reste dans la base et la nuit la déplacera. Un salarié peut toujours pointer (C12-349).
 */
export async function rangerPreuve<P extends { data: Buffer; mime: string }>(
  sorte: SortePreuve,
  organizationId: string,
  eventId: string,
  preuve: P,
): Promise<P> {
  if (!writesToFolder()) return preuve;
  try {
    await folderFileStore(fileFolder()!).put(cle(sorte, organizationId, eventId), preuve.data, preuve.mime);
    return { ...preuve, data: VIDE };
  } catch (e) {
    console.error(`[preuves de pointage] ${sorte} gardée dans la base : dossier refusé`, e);
    return preuve;
  }
}

/** Contenu d'une preuve, où qu'elle soit. null (et une erreur au journal) si le fichier manque : jamais une image inventée. */
export async function lirePreuve(
  sorte: SortePreuve,
  organizationId: string,
  eventId: string,
  enBase: Buffer,
): Promise<Buffer | null> {
  if (enBase.length) return enBase;
  const dossier = fileFolder();
  const lu = dossier ? await folderFileStore(dossier).get(cle(sorte, organizationId, eventId)) : null;
  if (!lu) console.error(`[preuves de pointage] ${sorte} absente du dossier`, eventId);
  return lu && Buffer.from(lu);
}

/** Un seul fichier abîmé arrêtait toute la passe, chaque nuit : le reste ne revenait plus en base (C12-349). */
const lireSansArret = (magasin: FileStore, k: string) =>
  magasin.get(k).catch((e: unknown) => {
    console.error("[preuves de pointage] fichier illisible", k, e);
    return null;
  });

const LOT = 200;
/** Au plus ce nombre par nuit : la passe des tâches planifiées reste courte. */
export const DEPLACEMENTS_PAR_NUIT = 20_000;

/** Met chaque preuve du côté voulu par le réglage. Toutes organisations : traitement technique, sans session. */
export async function deplacerPreuves(dbx: DB = defaultDb, max = DEPLACEMENTS_PAR_NUIT): Promise<number> {
  const dossier = fileFolder();
  if (!dossier) return 0;
  const magasin = folderFileStore(dossier);
  const versDossier = writesToFolder();
  return withoutTenant(async () => {
    let faits = 0;
    let illisibles = 0;
    for (const sorte of SORTES) {
      const T = TABLES[sorte];
      let apres = "00000000-0000-0000-0000-000000000000";
      while (faits < max) {
        const lignes = await dbx
          .select({ id: T.eventId, org: T.organizationId, data: T.data, mime: T.mime })
          .from(T)
          .where(
            and(
              sql`${T.eventId} > ${apres}::uuid`,
              versDossier ? sql`octet_length(${T.data}) > 0` : sql`octet_length(${T.data}) = 0`,
            ),
          )
          .orderBy(T.eventId)
          .limit(LOT);
        if (!lignes.length) break;
        apres = lignes.at(-1)!.id;
        for (const l of lignes) {
          const k = cle(sorte, l.org, l.id);
          if (versDossier) {
            await magasin.put(k, l.data, l.mime);
            const relu = await lireSansArret(magasin, k);
            if (!relu || !l.data.equals(relu)) {
              // Mal écrite : la base garde la sienne.
              illisibles++;
              continue;
            }
            await dbx.update(T).set({ data: VIDE }).where(eq(T.eventId, l.id));
          } else {
            const data = await lireSansArret(magasin, k);
            if (!data) {
              illisibles++;
              continue;
            }
            await dbx
              .update(T)
              .set({ data: Buffer.from(data) })
              .where(eq(T.eventId, l.id));
            // Le fichier reste encore AGE_MIN_MS : la sauvegarde de la base de la nuit peut encore le désigner.
            const maintenant = new Date();
            await utimes(join(dossier, k), maintenant, maintenant);
          }
          faits++;
        }
      }
    }
    if (illisibles)
      console.error(
        `[preuves de pointage] ${pluriel(illisibles, "fichier absent ou abîmé", "fichiers absents ou abîmés")}, non déplacés`,
      );
    return faits;
  });
}

/** Un fichier plus récent peut attendre l'écriture de sa ligne ; une sauvegarde de la nuit peut encore en avoir besoin. */
const AGE_MIN_MS = 36 * 3600_000;

/**
 * Efface du dossier les fichiers que la base ne désigne plus : preuve de plus de 31 jours, salarié ou restaurant supprimé,
 * pointage refusé, retour dans la base.
 */
export async function nettoyerDossierPreuves(now: Date = new Date(), dbx: DB = defaultDb): Promise<number> {
  const dossier = fileFolder();
  if (!dossier) return 0;
  const magasin = folderFileStore(dossier);
  const lister = (...p: string[]) => readdir(join(dossier, RACINE, ...p)).catch(siAbsent<string[]>([]));
  return withoutTenant(async () => {
    let effaces = 0;
    for (const sorte of SORTES) {
      const T = TABLES[sorte];
      for (const org of await lister(sorte)) {
        const noms = await lister(sorte, org);
        for (let i = 0; i < noms.length; i += 1000) {
          const vieux: string[] = [];
          for (const n of noms.slice(i, i + 1000)) {
            const s = await stat(join(dossier, RACINE, sorte, org, n)).catch(siAbsent(null));
            if (s && now.getTime() - s.mtimeMs > AGE_MIN_MS) vieux.push(n);
          }
          const ids = vieux.filter((n) => /^[0-9a-f-]{36}$/.test(n));
          const gardes = new Set(
            ids.length
              ? (
                  await dbx
                    .select({ id: T.eventId })
                    .from(T)
                    .where(and(inArray(T.eventId, ids), sql`octet_length(${T.data}) = 0`))
                ).map((r) => r.id)
              : [],
          );
          for (const n of vieux) {
            if (gardes.has(n)) continue;
            await magasin.remove(`${RACINE}/${sorte}/${org}/${n}`);
            effaces++;
          }
        }
      }
    }
    return effaces;
  });
}

const HEURE_MIN = 4;

/**
 * Déplacement et ménage, une fois par jour à partir de 4 h (heure de Paris). Le jour fait est noté dans le dossier : les deux
 * copies du serveur le voient, et un échec se reprend à la passe suivante. null : rien à faire maintenant.
 */
export async function entretenirDossierPreuves(
  now: Date,
  { hour }: { hour: number },
  dbx: DB = defaultDb,
): Promise<{ deplaces: number; effaces: number } | null> {
  const dossier = fileFolder();
  // Jamais utilisé et éteint : la base n'est pas parcourue.
  if (!dossier || (!writesToFolder() && !existsSync(join(dossier, RACINE)))) return null;
  if (hour < HEURE_MIN) return null;
  const jour = parisDate(now);
  const trace = join(dossier, ".entretien-pointage");
  if ((await readFile(trace, "utf8").catch(siAbsent(""))) === jour) return null;
  // Le ménage d'abord : un déplacement en panne ne garde pas des photos au-delà de leurs 31 jours, et la place se libère.
  const effaces = await nettoyerDossierPreuves(now, dbx);
  const deplaces = await deplacerPreuves(dbx);
  await mkdir(dossier, { recursive: true });
  await writeFile(trace, jour);
  return { deplaces, effaces };
}
