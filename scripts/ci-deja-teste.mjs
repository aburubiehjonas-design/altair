/**
 * Mise en ligne plus rapide (v0.6xx) : sur main, ne pas refaire les tests d'un code déjà testé à l'identique.
 *
 * Une fusion « squash » d'une branche à jour donne sur main exactement le même contenu (même arbre git) que la tête de la
 * branche, déjà passée par la CI complète (tests, typage, construction, parcours e2e, accessibilité). Refaire ces 10 minutes
 * sur main ne vérifie rien de plus. Ce script cherche une exécution verte de la CI (pull_request ou lancement manuel) dont le
 * code testé est identique, au fichier près, au commit poussé sur main.
 *
 * Règles strictes (dans le doute : tout est retesté) :
 * - même arbre git (contenu identique de tous les fichiers) que le commit de main ;
 * - exécution « CI et déploiement » terminée en succès, donc verify ET e2e verts ;
 * - pull_request : GitHub teste la fusion de la branche avec main de ce moment-là. On exige en plus que l'ancien main
 *   (avant la fusion) soit un ancêtre de la tête de la branche : la fusion testée avait alors exactement ce contenu ;
 * - lancement manuel (workflow_dispatch) : la tête de la branche elle-même a été testée, l'arbre identique suffit.
 *
 * Usage (CI) : GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA, AVANT (commit de main avant le push), GITHUB_OUTPUT.
 * Écrit « ok=true » (et l'adresse de l'exécution trouvée) ou « ok=false ». Toute erreur réseau ou d'API donne ok=false.
 */
import { appendFileSync } from "node:fs";

const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA, AVANT, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
const API = `https://api.github.com/repos/${GITHUB_REPOSITORY}`;

const sortie = (ok, detail) => {
  console.log(ok ? `Déjà testé : ${detail}` : `À tester : ${detail}`);
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `ok=${ok}\n`);
  if (GITHUB_STEP_SUMMARY)
    appendFileSync(
      GITHUB_STEP_SUMMARY,
      ok
        ? `### Code déjà testé à l'identique\n${detail}\n\nTests et parcours e2e non refaits : construction des images puis mise en ligne.\n`
        : `### Tests complets\n${detail}\n`,
    );
};

const api = async (chemin) => {
  const r = await fetch(`${API}/${chemin}`, {
    headers: { authorization: `Bearer ${GITHUB_TOKEN}`, accept: "application/vnd.github+json" },
  });
  if (!r.ok) throw new Error(`${chemin} : HTTP ${r.status}`);
  return r.json();
};

const arbres = new Map();
const arbre = async (sha) => {
  if (!arbres.has(sha)) arbres.set(sha, (await api(`git/commits/${sha}`)).tree.sha);
  return arbres.get(sha);
};

/** L'ancien main est-il un ancêtre de `sha` (ou identique) ? */
const contientAvant = async (sha) => {
  if (!AVANT || /^0+$/.test(AVANT)) return false;
  const c = await api(`compare/${AVANT}...${sha}`);
  return c.status === "ahead" || c.status === "identical";
};

try {
  if (!GITHUB_TOKEN || !GITHUB_REPOSITORY || !GITHUB_SHA) throw new Error("variables d'environnement manquantes");
  const cible = await arbre(GITHUB_SHA);
  const { workflow_runs: runs } = await api("actions/workflows/ci.yml/runs?status=success&per_page=60");
  let trouve = null;
  for (const run of runs) {
    if (run.event !== "pull_request" && run.event !== "workflow_dispatch") continue;
    if (run.conclusion !== "success" || run.head_sha === GITHUB_SHA) continue;
    if ((await arbre(run.head_sha)) !== cible) continue;
    if (run.event === "pull_request" && !(await contientAvant(run.head_sha))) continue;
    trouve = run;
    break;
  }
  if (trouve)
    sortie(
      true,
      `exécution ${trouve.html_url} (${trouve.event}, commit ${trouve.head_sha.slice(0, 7)}), même contenu que ${GITHUB_SHA.slice(0, 7)}.`,
    );
  else sortie(false, "aucune exécution verte avec exactement le même code : tests complets.");
} catch (e) {
  sortie(false, `vérification impossible (${e.message}) : tests complets.`);
}
