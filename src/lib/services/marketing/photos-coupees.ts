/**
 * Photos arrivées incomplètes : elles s'affichaient « Photo illisible » mais restaient proposées à la publication
 * (C04-465), et Xiaohongshu en préparait une sans la regarder (C04-466). Lecture seule, dans l'organisation donnée.
 */
import { and, eq, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { anyUuid } from "@/lib/db/uuid-list";
import { photoCoupee } from "@/lib/images/photo-coupee";

const M = schema.mediaAssets;
/** L'image d'une photo ne change jamais : chacune n'est regardée qu'une fois. */
const connues = new Map<string, boolean>();
const MEMOIRE = 20_000;

/**
 * Fin de fichier normale, lue par la base sans charger l'image : fin FFD9 d'un JPEG, bloc IEND d'un PNG, taille écrite dans
 * l'en-tête d'un WebP. Les autres sont relues en entier (une « photo animée » d'Android finit autrement et reste bonne).
 */
const finNormale = sql<boolean>`CASE
  WHEN substring(${M.data} from 1 for 2) = '\\xffd8'::bytea THEN substring(${M.data} from length(${M.data}) - 1) = '\\xffd9'::bytea
  WHEN substring(${M.data} from 1 for 4) = '\\x89504e47'::bytea THEN substring(${M.data} from greatest(length(${M.data}) - 7, 1) for 4) = '\\x49454e44'::bytea
  WHEN substring(${M.data} from 1 for 4) = '\\x52494646'::bytea AND length(${M.data}) >= 12 THEN
    get_byte(${M.data}, 4) + get_byte(${M.data}, 5) * 256 + get_byte(${M.data}, 6) * 65536 + get_byte(${M.data}, 7)::bigint * 16777216 + 8 <= length(${M.data})
  ELSE false END`;

export async function photosCoupees(organizationId: string, ids: readonly string[], dbx: DB): Promise<Set<string>> {
  const nouvelles = ids.filter((id) => !connues.has(id));
  if (nouvelles.length) {
    if (connues.size + nouvelles.length > MEMOIRE) connues.clear();
    const rows = await dbx
      .select({ id: M.id, ok: finNormale })
      .from(M)
      .where(and(eq(M.organizationId, organizationId), anyUuid(M.id, nouvelles)));
    for (const r of rows) if (r.ok) connues.set(r.id, false);
    const doutes = rows.filter((r) => !r.ok).map((r) => r.id);
    // Une à la fois : jamais plusieurs grosses photos en mémoire.
    for (const id of doutes) {
      const [m] = await dbx
        .select({ data: M.data })
        .from(M)
        .where(and(eq(M.organizationId, organizationId), eq(M.id, id)));
      if (m) connues.set(id, photoCoupee(m.data));
    }
  }
  return new Set(ids.filter((id) => connues.get(id)));
}
