// Test de charge LOCAL : prépare l'essai de capacité (`capacite.sh`) sur une base qui a déjà les restaurants « charge-* ».
// Ouvre des connexions neuves pour 20 restaurants encore jamais utilisés par un essai (un restaurant déjà chargé a des
// milliers de relevés dans la même journée : ses pages sont plus lourdes et la mesure n'est plus comparable), puis écrit loadtest/restaurants.json et loadtest/actions.json.
// Usage : DATABASE_URL=postgres://…@localhost/altair_c1000 node loadtest/preparer-capacite.mjs [restaurants]
import pg from "pg";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const url = new URL(process.env.DATABASE_URL ?? "");
if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Refusé : base locale seulement.");
const N = Number(process.argv[2] ?? 20);
const db = new pg.Client({ connectionString: url.href });
await db.connect();
const rows = async (sql, p) => (await db.query(sql, p)).rows;

const orgs = await rows(
  `SELECT o.id org, e.id est FROM organizations o JOIN establishments e ON e.organization_id = o.id
   WHERE o.slug ~ '^charge-[0-9]+(-k[0-9]+)?$'
     AND NOT EXISTS (SELECT 1 FROM equipment q WHERE q.establishment_id = e.id AND q.id::text !~ '^.{14}[1-8].{4}[89ab]')
   ORDER BY (SELECT count(*) FROM sessions s WHERE s.organization_id = o.id AND s.user_agent = 'loadtest'),
     length(o.slug), o.slug LIMIT $1`,
  [N],
);
if (!orgs.length) throw new Error("Aucun restaurant « charge-* » : lancer seed-20.ts d'abord.");
const ouvrir = async (user, org) => {
  const token = randomBytes(32).toString("base64url");
  await db.query(
    `INSERT INTO sessions (id, user_id, organization_id, expires_at, ip, user_agent)
     VALUES ($1, $2, $3, now() + interval '7 days', '127.0.0.1', 'loadtest')`,
    [createHash("sha256").update(token).digest("hex"), user, org],
  );
  return token;
};
const out = [];
for (const [n, { org, est }] of orgs.entries()) {
  const [{ user_id: owner }] = await rows(
    "SELECT user_id FROM memberships WHERE organization_id = $1 AND role = 'owner' LIMIT 1",
    [org],
  );
  const emps = await rows(
    `SELECT e.id, e.user_id, (SELECT c.position FROM employee_contracts c WHERE c.employee_id = e.id ORDER BY c.start_date LIMIT 1) poste
     FROM employees e WHERE e.organization_id = $1 AND e.user_id IS NOT NULL ORDER BY e.created_at, e.id`,
    [org],
  );
  const chef = emps.find((e) => e.poste === "Chef de cuisine"),
    salle = emps.find((e) => e.poste === "Maître d'hôtel");
  if (!chef || !salle) throw new Error(`Restaurant ${n + 1} : comptes du chef ou de la salle introuvables.`);
  const autres = emps.filter((e) => e !== chef && e !== salle);
  const sups = await rows(
    `SELECT s.id, (array_agg(o.item_id ORDER BY o.created_at, o.item_id))[1:12] items FROM suppliers s
     JOIN supplier_offers o ON o.supplier_id = s.id AND o.archived_at IS NULL
     WHERE s.organization_id = $1 GROUP BY s.id ORDER BY s.id`,
    [org],
  );
  const eqs = await rows(
    "SELECT id FROM equipment WHERE establishment_id = $1 AND archived_at IS NULL ORDER BY created_at, id",
    [est],
  );
  const staffTokens = [];
  for (const e of autres) staffTokens.push(await ouvrir(e.user_id, org));
  out.push({
    i: n + 1,
    org,
    est,
    owner,
    token: await ouvrir(owner, org),
    chefToken: await ouvrir(chef.user_id, org),
    salleToken: await ouvrir(salle.user_id, org),
    staffTokens,
    emps: [chef, ...autres.slice(0, 7), salle, ...autres.slice(7)].map((e) => e.id),
    eqs: eqs.map((e) => e.id),
    sups,
  });
}
await db.end();
writeFileSync("loadtest/restaurants.json", JSON.stringify(out));

// Identifiants des gestes : ils changent à chaque construction du site.
const NOMS = [
  "kioskPunchAction",
  "submitRoundAction",
  "saveSharedCartAction",
  "submitCartAction",
  "quickSaveShift",
  "requestMyAbsenceAction",
];
const gestes = JSON.parse(readFileSync(".next/server/server-reference-manifest.json", "utf8")).node;
const actions = Object.fromEntries(
  Object.entries(gestes)
    .filter(([, v]) => NOMS.includes(v.exportedName))
    .map(([id, v]) => [v.exportedName, id]),
);
for (const nom of NOMS) if (!actions[nom]) throw new Error(`Geste ${nom} introuvable : refaire « pnpm build ».`);
writeFileSync("loadtest/actions.json", JSON.stringify(actions));
console.log(`${out.length} restaurants prêts, ${out.reduce((n, r) => n + r.staffTokens.length + 3, 0)} connexions.`);
