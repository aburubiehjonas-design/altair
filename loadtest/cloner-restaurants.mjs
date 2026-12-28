// Test de charge LOCAL : recopie en SQL les restaurants fictifs « charge-* » (seed-20.ts) jusqu'au nombre voulu, pour
// mesurer la base et le planificateur à 100 ou 1 000 restaurants sans passer des heures à les créer un par un.
// Usage : node loadtest/cloner-restaurants.mjs <nombre total de restaurants>   (base DATABASE_URL locale, jamais en production)
// Limites : les fichiers (photos, signatures) sont réduits à quelques octets ; les journaux copiés gardent les empreintes
// de l'original (la vérification de la chaîne les signale : normal ici).
import pg from "pg";
import { readFileSync } from "node:fs";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split("\n")
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);
const url = new URL(process.env.DATABASE_URL ?? env.DATABASE_URL);
if (env.ALTAIR_ENV === "production" || !["localhost", "127.0.0.1"].includes(url.hostname))
  throw new Error("Refusé : base locale seulement.");
const target = Number(process.argv[2] ?? 100);
const db = new pg.Client({ connectionString: url.href });
await db.connect();
const rows = async (sql, p) => (await db.query(sql, p)).rows;

const src = await rows("SELECT id FROM organizations WHERE slug ~ '^charge-[0-9]+$' ORDER BY slug");
if (!src.length) throw new Error("Aucun restaurant « charge-* » : lancer seed-20.ts d'abord.");
const [{ n: already }] = await rows("SELECT count(*)::int n FROM organizations WHERE slug LIKE 'charge-%'");
const first = already / src.length,
  last = Math.ceil(target / src.length);

const cols = await rows(`SELECT c.relname t, a.attname c, format_type(a.atttypid, a.atttypmod) ty,
    (SELECT f.confrelid::regclass::text FROM pg_constraint f WHERE f.contype = 'f' AND f.conrelid = c.oid AND a.attnum = ANY(f.conkey) LIMIT 1) ref
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' AND a.attidentity = ''
  ORDER BY c.relname, a.attnum`);
const tables = Map.groupBy(cols, (c) => c.t);
const byOrg = new Set([...tables].filter(([, cs]) => cs.some((c) => c.c === "organization_id")).map(([t]) => t));
// Tables rattachées à un restaurant par un compte ou un accès, sans colonne organization_id.
const where = {
  organizations: "id = ANY($1)",
  users: "id IN (SELECT user_id FROM memberships WHERE organization_id = ANY($1))",
  membership_establishments: "membership_id IN (SELECT id FROM memberships WHERE organization_id = ANY($1))",
};
const copied = new Set([...byOrg, ...Object.keys(where)]);
// Colonnes texte uniques à elles seules, ou avec d'autres textes seulement : suffixées pour rester uniques.
const uniqueText = new Set(
  (
    await rows(`SELECT i.indrelid::regclass::text t, array_agg(a.attname::text) cs, bool_or(a.atttypid = 'uuid'::regtype) has_uuid
    FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
    WHERE i.indisunique GROUP BY i.indexrelid, i.indrelid`)
  )
    .filter((u) => !u.has_uuid)
    .flatMap((u) => u.cs.map((c) => `${u.t}.${c}`)),
);

await db.query("SET session_replication_role = replica; SET synchronous_commit = off");
// Identifiant de la forme attendue par ALTAIR (version 4, variante « a ») : les gestes refusent un autre uuid.
const map = (e, k) => `overlay(overlay(md5(${e}::text || ':${k}') placing '4' from 13) placing 'a' from 17)::uuid`;
let total = 0;
for (let k = first; k < last; k++) {
  await db.query("BEGIN");
  for (const [t, cs] of tables) {
    if (!copied.has(t) || t === "sessions") continue;
    const value = ({ c, ty, ref }) => {
      const q = `"${c}"`;
      if (ty === "uuid") return ref && !copied.has(ref) ? q : `CASE WHEN ${q} IS NULL THEN NULL ELSE ${map(q, k)} END`;
      if (ty === "bytea") return `substring(${q} from 1 for 64)`;
      if (t === "audit_log" && c === "chain_key") return map('"organization_id"', k) + "::text";
      if (t === "users" && c === "email") return `'k${k}.' || ${q}`;
      if (ty === "text" && uniqueText.has(`${t}.${c}`)) return `${q} || '-k${k}'`;
      return q;
    };
    const r = await db
      .query(
        `INSERT INTO "${t}" (${cs.map((c) => `"${c.c}"`).join(",")}) SELECT ${cs.map(value).join(",")} FROM "${t}" WHERE ${where[t] ?? "organization_id = ANY($1)"}`,
        [src.map((s) => s.id)],
      )
      .catch((e) => {
        throw new Error(`${t} : ${e.message} ${e.detail ?? ""}`);
      });
    total += r.rowCount;
  }
  await db.query("COMMIT");
}
await db.query("ANALYZE");
const [s] = await rows(
  "SELECT (SELECT count(*)::int FROM organizations) organisations, pg_size_pretty(pg_database_size(current_database())) taille",
);
console.log(`${total} lignes copiées ; ${s.organisations} organisations ; base ${s.taille}`);
await db.end();
