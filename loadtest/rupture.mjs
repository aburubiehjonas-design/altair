// Test de charge LOCAL : à combien de demandes par seconde ALTAIR sature, et que devient une saisie à ce moment-là.
// Les demandes partent à cadence fixe, que le serveur ait répondu ou non (comme de vrais clients qui ne s'attendent pas).
// Une demande sur sept est un relevé de températures : à la fin, chaque relevé accepté est recherché dans la base.
// Usage : DATABASE_URL=… PORT=… node loadtest/rupture.mjs [paliers par seconde] [secondes par palier]
//   ex. node loadtest/rupture.mjs 20,40,60,80,100 40
// Lancé par « capacite.sh rupture », après preparer-capacite.mjs.
import pg from "pg";
import { readFileSync } from "node:fs";

const PALIERS = (process.argv[2] ?? "20,30,40,50,60,80,100,140").split(",").map(Number);
const DUREE = Number(process.argv[3] ?? 40);
const HOST = `http://127.0.0.1:${process.env.PORT ?? "3000"}`;
/** Au-delà, une personne a abandonné : la demande est comptée comme sans réponse. */
const PATIENCE = 30_000;
const base = new URL(process.env.DATABASE_URL ?? "");
if (!["localhost", "127.0.0.1"].includes(base.hostname)) throw new Error("Refusé : base locale seulement.");
const lire = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url)));
const R = lire("./restaurants.json");
const A = lire("./actions.json");
const auHasard = (a) => a[Math.floor(Math.random() * a.length)];
const attendre = (ms) => new Promise((r) => setTimeout(r, ms));

/** Pages ouvertes et fréquence de chacune, d'après un service simulé par load-20.mjs. */
const PAGES = [
  [20, "/mon-planning", (r) => auHasard(r.staffTokens)],
  [5, "/mon-planning/heures", (r) => auHasard(r.staffTokens)],
  [5, "/mon-planning/absences", (r) => auHasard(r.staffTokens)],
  [5, "/mon-planning/documents", (r) => auHasard(r.staffTokens)],
  [6, "/planning", (r) => r.salleToken],
  [2, "/rh/absences", (r) => r.salleToken],
  [2, "/pointeuse/semaine", (r) => r.salleToken],
  [6, "/pointeuse/borne", (r) => r.token],
  [4, "/haccp", (r) => r.chefToken],
  [4, "/haccp/suivi", (r) => r.chefToken],
  [4, "/haccp/tracabilite", (r) => r.chefToken],
  [4, "/achats/catalogue", (r) => r.chefToken],
  [1, "/", (r) => r.token],
  [1, "/finance/mon-argent", (r) => r.token],
  [1, "/finance/benefice", (r) => r.token],
];
const TIRAGE = PAGES.flatMap(([poids, chemin, jeton]) => Array.from({ length: poids }, () => ({ chemin, jeton })));

/** Chaque relevé envoyé : son repère et ce que le serveur a répondu. */
const releves = [];
let palier;

async function demander(chemin, jeton, init = {}) {
  const t = performance.now();
  const mesure = palier;
  mesure.envoyees++;
  let issue;
  try {
    const res = await fetch(HOST + chemin, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(PATIENCE),
      headers: { Cookie: `__Host-altair_session=${jeton}`, Origin: HOST, ...init.headers },
    });
    const texte = await res.text();
    if (res.status === 429 || res.status === 503) issue = "refus";
    else if (res.status !== 200 || /"ok":false|"status":"error"|Erreur technique/.test(texte)) issue = "erreur";
    else issue = "ok";
    if (issue === "erreur") mesure.motifs.add(`${chemin} ${res.status}`);
  } catch (e) {
    issue = e.name === "TimeoutError" ? "abandon" : "erreur";
    if (issue === "erreur") mesure.motifs.add(`${chemin} ${e.cause?.code ?? e.message}`);
  }
  mesure[issue]++;
  if (issue === "ok") (init.method ? mesure.saisies : mesure.durees).push(performance.now() - t);
  return issue;
}

async function relever(r) {
  const refs = r.eqs.map(() => crypto.randomUUID());
  const issue = await demander("/haccp", r.chefToken, {
    method: "POST",
    headers: {
      "Next-Action": A.submitRoundAction,
      Accept: "text/x-component",
      "Content-Type": "text/plain;charset=UTF-8",
    },
    body: JSON.stringify([
      {
        establishmentId: r.est,
        readAt: new Date().toISOString(),
        entries: r.eqs.map((equipmentId, i) => ({
          equipmentId,
          temperature: i === 3 ? "-19" : "3",
          correctiveAction: "",
          comment: "",
          clientRef: refs[i],
        })),
      },
    ]),
  });
  for (const ref of refs) releves.push({ ref, issue });
}

async function jouer(parSeconde, secondes) {
  palier = { envoyees: 0, ok: 0, refus: 0, erreur: 0, abandon: 0, durees: [], saisies: [], motifs: new Set() };
  const moi = palier;
  const enCours = new Set();
  const debut = performance.now();
  const nombre = Math.round(parSeconde * secondes);
  for (let n = 0; n < nombre; n++) {
    const retard = debut + (n * 1000) / parSeconde - performance.now();
    if (retard > 0) await attendre(retard);
    const r = auHasard(R);
    const page = auHasard(TIRAGE);
    const p = n % 7 === 0 ? relever(r) : demander(page.chemin, page.jeton(r));
    enCours.add(p);
    void p.finally(() => enCours.delete(p));
  }
  const servies = moi.ok;
  await Promise.all(enCours);
  for (const d of [moi.durees, moi.saisies]) d.sort((a, b) => a - b);
  const q = (d, x) => (d.length ? Math.round(d[Math.min(d.length - 1, Math.floor(d.length * x))]) : null);
  const ligne = {
    "demandées/s": parSeconde,
    "servies/s": Number((servies / secondes).toFixed(1)),
    "page, moitié (ms)": q(moi.durees, 0.5),
    "page, 95 % (ms)": q(moi.durees, 0.95),
    "saisie, moitié (ms)": q(moi.saisies, 0.5),
    "saisie, 95 % (ms)": q(moi.saisies, 0.95),
    refus: moi.refus,
    "sans réponse": moi.abandon,
    erreurs: moi.erreur,
  };
  if (moi.motifs.size) console.log("  erreurs :", [...moi.motifs].slice(0, 5).join(" ; "));
  return ligne;
}

const lignes = [];
let limite = null;
for (const p of PALIERS) {
  const l = await jouer(p, DUREE);
  lignes.push(l);
  console.log(JSON.stringify(l));
  if (limite === null && (l["servies/s"] < p * 0.9 || l["page, 95 % (ms)"] > 2000)) limite = p;
  // Deux paliers au-delà de la limite suffisent pour voir comment il se comporte.
  if (limite !== null && PALIERS.indexOf(p) >= PALIERS.indexOf(limite) + 2) break;
}
await attendre(5000);
const retour = await jouer(PALIERS[0], DUREE);
console.log("\nÀ combien de demandes par seconde ALTAIR sature");
console.table(lignes);
console.log("Retour au calme :", JSON.stringify(retour));

// Une saisie acceptée doit être dans la base, une fois et une seule.
const db = new pg.Client({ connectionString: base.href });
await db.connect();
const { rows } = await db.query(
  "SELECT client_ref, count(*)::int n FROM temperature_readings WHERE client_ref = ANY($1::uuid[]) GROUP BY 1",
  [releves.map((r) => r.ref)],
);
await db.end();
const enBase = new Map(rows.map((r) => [r.client_ref, r.n]));
const acceptes = releves.filter((r) => r.issue === "ok");
const perdus = acceptes.filter((r) => !enBase.has(r.ref)).length;
const doubles = [...enBase.values()].filter((n) => n > 1).length;
const autres = releves.length - acceptes.length;
const autresEnBase = releves.filter((r) => r.issue !== "ok" && enBase.has(r.ref)).length;
console.log(
  `Relevés acceptés : ${acceptes.length}, perdus : ${perdus}, en double : ${doubles}. ` +
    `Sans confirmation : ${autres}, dont ${autresEnBase} enregistrés quand même.`,
);
console.log(limite === null ? "Limite non atteinte." : `Saturation à ${limite} demandes par seconde.`);
if (perdus || doubles) process.exitCode = 1;
