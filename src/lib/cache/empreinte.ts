/**
 * Lecture gardée en mémoire tant que ses lignes n'ont pas changé (audit vitesse 360°, chantier 10, lot 6). Bénéfice, Mon
 * argent et le Pré-bilan relisaient à chaque ouverture une année de shifts, de pointages et d'achats. L'empreinte (nombre de
 * lignes et somme des `xmin`, le numéro de transaction que PostgreSQL change à chaque ajout ou modification) est relue à
 * CHAQUE demande : une ligne ajoutée, modifiée ou supprimée la change, et la lecture est refaite, donc aucun chiffre ancien.
 * Une lecture gardée depuis un jour est refaite de toute façon. L'empreinte doit couvrir TOUTES les tables lues par `load`, et `key` tout ce qui filtre.
 *
 * Jamais dans une transaction : deux modifications y portent le même numéro. Le résultat est partagé entre les pages : il
 * est figé (`Object.freeze` sur les tableaux et leurs lignes), un appelant ne peut pas le modifier.
 */
import { and, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { db, schema, type DB } from "@/lib/db/pool";
import { anyUuid } from "@/lib/db/uuid-list";
import { currentTenant, withTenant } from "@/lib/db/tenant";

/** Âge maximal d'une lecture gardée ; les témoins de modification vivent deux fois plus longtemps. */
const MAX_AGE_MS = 86_400_000;

/**
 * Place partagée par toutes les lectures gardées d'un processus, en lignes (C10-118). Chaque mémoire a sa place garantie
 * (`max`) ; au-delà, elle emprunte ce que les autres n'utilisent pas. Avec un plafond fixe chacune, 20 restaurants qui
 * ouvraient Bénéfice dépassaient d'un rien celui des livraisons : chacun effaçait la lecture du suivant et tout était
 * recalculé (0,1 → 0,5 s), alors que les autres mémoires étaient presque vides.
 */
export class PlacePartagee {
  private readonly membres = new Set<{ total: number; max: number; sortir: () => void }>();
  constructor(private readonly lignes: number) {}

  inscrire(m: { total: number; max: number; sortir: () => void }) {
    this.membres.add(m);
  }

  /** Trop de lignes en tout : la mémoire qui dépasse le plus sa place garantie rend ses plus anciennes lectures. */
  ajuster() {
    let total = 0;
    for (const m of this.membres) total += m.total;
    while (total > this.lignes) {
      let pire: { total: number; max: number; sortir: () => void } | null = null;
      for (const m of this.membres) if (m.total > m.max && (!pire || m.total - m.max > pire.total - pire.max)) pire = m;
      if (!pire) return;
      const avant = pire.total;
      pire.sortir();
      total -= avant - pire.total;
    }
  }
}
const PLACE = new PlacePartagee(500_000);

export class LectureGardee<V extends object> {
  private readonly map = new Map<string, { print: string; value: V; weight: number; at: number }>();
  /** Lignes gardées en ce moment. */
  total = 0;
  /**
   * `poids` : nombre de lignes d'un résultat. `max` : place garantie ; au-delà, et seulement quand la place partagée est
   * pleine, les lectures les plus anciennement servies sortent.
   */
  constructor(
    private readonly poids: (v: V) => number,
    readonly max: number,
    private readonly place: PlacePartagee = PLACE,
  ) {
    place.inscrire(this);
  }

  async lire(key: string, empreinte: () => Promise<string>, load: () => Promise<V>): Promise<V> {
    // Lue AVANT les données : un changement entre les deux sera vu à la demande suivante.
    const at = Date.now();
    const print = await empreinte();
    const hit = this.map.get(key);
    if (hit?.print === print && Date.now() - hit.at < MAX_AGE_MS) {
      this.map.delete(key);
      this.map.set(key, hit);
      return hit.value;
    }
    const value = figer(await load());
    this.retirer(key);
    const weight = this.poids(value) + 1;
    this.map.set(key, { print, value, weight, at });
    this.total += weight;
    this.place.ajuster();
    return value;
  }

  /** Retire la lecture la plus anciennement servie. */
  sortir() {
    for (const k of this.map.keys()) return this.retirer(k);
  }

  get size(): number {
    return this.map.size;
  }

  private retirer(key: string) {
    this.total -= this.map.get(key)?.weight ?? 0;
    this.map.delete(key);
  }
}

/** Fige le résultat, ses tableaux et leurs lignes (trois niveaux : assez pour des lignes à plat). */
export function figer<V>(v: V, depth = 0): V {
  if (!v || typeof v !== "object" || depth > 2) return v;
  for (const x of Object.values(v)) figer(x, depth + 1);
  return Object.freeze(v);
}

/**
 * Grosses tables suivies par des témoins de modification (`change_marks`, migration 0321) : la base note chaque écriture, il
 * n'y a plus d'historique à relire pour savoir s'il a changé. Portée du témoin : le salarié ou l'établissement touché, ou
 * toute l'organisation (`null`). Une table ajoutée ici doit avoir ses trois déclencheurs (un test le vérifie).
 */
export const TABLES_SUIVIES = {
  shifts: "salarié",
  clock_events: "salarié",
  planning_absences: "salarié",
  sales_entries: "établissement",
  purchase_orders: "établissement",
  purchase_order_lines: null,
  purchase_invoices: null,
  purchase_invoice_lines: null,
  suppliers: null,
} as const;
export type TableSuivie = keyof typeof TABLES_SUIVIES;

type Source =
  | { table: PgTable; where: SQL | undefined }
  /**
   * `scopes` : salariés ou établissements lus ; absent = toute l'organisation. `jours` : premier et dernier jour lus, une
   * écriture sans jour compte toujours. `recues` : commandes reçues seulement (les autres n'ont pas de jour).
   */
  | {
      suivie: TableSuivie;
      org: string;
      scopes?: readonly string[];
      jours?: { from: string; to: string };
      recues?: boolean;
    };

/**
 * Empreinte d'une table suivie : nombre et somme des numéros de ses témoins. Un témoin effacé a plus de deux jours et une
 * lecture est gardée un jour au plus : un nouveau témoin porte toujours un numéro plus grand que ceux qui ont pu partir.
 */
const temoins = ({ suivie, org, scopes, jours, recues }: Extract<Source, { suivie: TableSuivie }>) => {
  const m = schema.changeMarks;
  return sql`(select count(*) || ':' || coalesce(sum(${m.id}), 0) from ${m} where ${and(
    eq(m.organizationId, org),
    eq(m.source, suivie),
    scopes ? anyUuid(m.scope, [...scopes]) : undefined,
    jours ? or(isNull(m.dayFrom), and(lte(m.dayFrom, jours.to), gte(m.dayTo, jours.from))) : undefined,
    recues ? isNotNull(m.dayFrom) : undefined,
  )})`;
};

const printOf = (sources: readonly Source[]) =>
  sql.join(
    sources.map((x) =>
      "suivie" in x
        ? temoins(x)
        : sql`(select count(*) || ':' || coalesce(sum(${x.table}.xmin::text::bigint), 0) from ${x.table} where ${and(x.where)})`,
    ),
    sql` || '|' || `,
  );

type Demande = { part: SQL; ok: (print: string) => void; ko: (e: unknown) => void };
/** Demandes du même instant, par organisation liée : jamais deux organisations dans la même requête. */
const ATTENTE = new Map<string, Demande[]>();

async function envoyer(lot: readonly Demande[]) {
  try {
    const r = await db.execute<{ prints: string[] }>(
      sql`select array[${sql.join(
        lot.map((x) => sql`(${x.part})`),
        sql`, `,
      )}] as prints`,
    );
    lot.forEach((x, i) => x.ok(r.rows[0]!.prints[i]!));
  } catch (e) {
    for (const x of lot) x.ko(e);
  }
}

/**
 * Empreinte de plusieurs lectures en une seule requête. Hors transaction, les empreintes demandées au même instant par les
 * parties d'une page partent ensemble : l'accueil en envoyait vingt-quatre, une par une (C10-062). Chacune est toujours lue
 * après sa demande et avant ses données.
 */
export async function empreinteDe(dbx: DB, sources: readonly Source[]) {
  const part = printOf(sources);
  if (dbx !== db) return (await dbx.execute<{ print: string }>(sql`select ${part} as print`)).rows[0]!.print;
  const tenant = currentTenant() ?? "";
  return new Promise<string>((ok, ko) => {
    const lot = ATTENTE.get(tenant);
    if (lot) return void lot.push({ part, ok, ko });
    const neuf: Demande[] = [{ part, ok, ko }];
    ATTENTE.set(tenant, neuf);
    process.nextTick(() => {
      ATTENTE.delete(tenant);
      void (tenant ? withTenant(tenant, () => envoyer(neuf)) : envoyer(neuf));
    });
  });
}

/** Témoins d'une ou plusieurs tables, par salarié ou établissement : `portée → empreinte` (une portée sans témoin est absente). */
export async function empreintesPar(dbx: DB, org: string, tables: readonly TableSuivie[], scopes: readonly string[]) {
  const m = schema.changeMarks;
  const rows = await dbx
    .select({ scope: m.scope, print: sql<string>`count(*) || ':' || sum(${m.id})` })
    .from(m)
    .where(and(eq(m.organizationId, org), inArray(m.source, [...tables]), anyUuid(m.scope, [...scopes])))
    .groupBy(m.scope);
  return new Map(rows.map((r) => [r.scope!, r.print]));
}

/** Fiche et contrats de chaque salarié : un départ écarte ses services restés au planning (`expectedShift`, C02-179). */
async function fichesPar(dbx: DB, org: string, ids: readonly string[]) {
  const e = schema.employees,
    k = schema.employeeContracts;
  const rows = await dbx
    .select({
      id: e.id,
      print: sql<string>`${e}.xmin::text || ':' || (select count(*) || ':' || coalesce(sum(k.xmin::text::bigint), 0)
        from ${k} k where k.employee_id = ${e}.id)`,
    })
    .from(e)
    .where(and(eq(e.organizationId, org), anyUuid(e.id, [...ids])));
  return new Map(rows.map((r) => [r.id, r.print]));
}

/**
 * Un résultat par salarié (ou par établissement), gardé tant qu'aucun témoin de ses tables n'a bougé : seuls ceux dont une
 * ligne a changé sont relus. `load` doit rendre une valeur pour CHAQUE identifiant demandé.
 */
export class LectureParPortee<V> {
  private readonly map = new Map<string, { print: string; value: V; at: number }>();
  constructor(
    private readonly tables: readonly TableSuivie[],
    private readonly max: number,
    /** Vrai quand la lecture écarte les services d'un salarié parti (`expectedShift`) : sa fiche et ses contrats comptent. */
    private readonly fiches = false,
  ) {}

  async lire(
    dbx: DB,
    org: string,
    /** Tout ce qui filtre la lecture, hors organisation et identifiant (dates…). */
    filtre: string,
    ids: readonly string[],
    load: (ids: string[]) => Promise<ReadonlyMap<string, V>>,
  ): Promise<Map<string, V>> {
    // Dans une transaction, un changement annulé ensuite resterait en mémoire : calcul direct.
    if (dbx !== db || !ids.length) return new Map(await load([...ids]));
    // Lue AVANT les données : un changement entre les deux sera vu à la demande suivante.
    const at = Date.now();
    const [marks, people] = await Promise.all([
      empreintesPar(dbx, org, this.tables, ids),
      this.fiches ? fichesPar(dbx, org, ids) : undefined,
    ]);
    const prints = new Map(ids.map((id) => [id, `${marks.get(id) ?? "-"}|${people?.get(id) ?? "-"}`]));
    const out = new Map<string, V>(),
      stale: string[] = [];
    for (const id of ids) {
      const hit = this.map.get(`${org}|${filtre}|${id}`);
      if (hit && hit.print === prints.get(id) && at - hit.at < MAX_AGE_MS) out.set(id, hit.value);
      else stale.push(id);
    }
    if (!stale.length) return out;
    const fresh = await load(stale);
    if (this.map.size + stale.length > this.max) this.map.clear();
    for (const id of stale) {
      const value = figer(fresh.get(id)!);
      this.map.set(`${org}|${filtre}|${id}`, { print: prints.get(id)!, value, at });
      out.set(id, value);
    }
    return out;
  }
}

/** Efface les témoins de plus de deux jours : aucune lecture gardée n'est aussi vieille ({@link MAX_AGE_MS}). */
export async function purgeOldMarks(now: Date = new Date(), dbx: DB = db): Promise<number> {
  const m = schema.changeMarks;
  const r = await dbx.delete(m).where(lt(m.createdAt, new Date(now.getTime() - 2 * MAX_AGE_MS)));
  return r.rowCount ?? 0;
}
