#!/usr/bin/env node
// Licences des dépendances de production (lot B « rachat », v0.662).
//
//   pnpm licences            vérifie : aucune licence interdite, THIRD_PARTY_LICENSES.md à jour
//   pnpm licences --ecrire   régénère THIRD_PARTY_LICENSES.md (après un ajout ou une mise à jour de dépendance)
//   pnpm licences --sbom f   écrit aussi l'inventaire des composants au format CycloneDX 1.5 dans le fichier f
//
// Source : `pnpm licenses list --prod --json` (licence déclarée par chaque paquet). Une licence absente de
// AUTORISEES fait échouer la CI : GPL, AGPL, SSPL ou licence inconnue obligeraient à publier le code d'ALTAIR
// ou bloqueraient une cession. Une expression « A OR B » passe si l'une des branches est autorisée.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";

const FICHIER = "THIRD_PARTY_LICENSES.md";

// Licences permissives, ou à copyleft faible acceptées telles quelles (bibliothèque liée, non modifiée).
export const AUTORISEES = new Set([
  "MIT",
  "MIT-0",
  "ISC",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "BlueOak-1.0.0",
  "CC0-1.0",
  "CC-BY-4.0",
  "Unlicense",
  "Zlib",
  "Python-2.0",
  // Copyleft faible : acceptable sans modification du composant (à citer dans la notice).
  "LGPL-3.0-or-later",
  "MPL-2.0",
]);

/** Une expression SPDX simple est-elle acceptable ? « A OR B » : une branche suffit ; « A AND B » : toutes. */
export function licenceAcceptee(expr) {
  const e = String(expr ?? "")
    .trim()
    .replace(/^\((.*)\)$/, "$1");
  if (!e) return false;
  if (/\sOR\s/.test(e)) return e.split(/\s+OR\s+/).some((b) => licenceAcceptee(b));
  if (/\sAND\s/.test(e)) return e.split(/\s+AND\s+/).every((b) => licenceAcceptee(b));
  return AUTORISEES.has(e);
}

function lirePaquets() {
  const brut = execFileSync("pnpm", ["licenses", "list", "--prod", "--json"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const parLicence = JSON.parse(brut);
  const paquets = [];
  for (const [licence, liste] of Object.entries(parLicence)) {
    for (const p of liste) {
      for (const version of p.versions ?? []) {
        paquets.push({
          nom: p.name,
          version,
          licence,
          auteur: typeof p.author === "string" ? p.author : "",
          site: p.homepage ?? "",
        });
      }
    }
  }
  paquets.sort((a, b) => a.nom.localeCompare(b.nom) || a.version.localeCompare(b.version));
  return paquets;
}

// Paquets propres à un système (binaires sharp, etc.) : vérifiés mais hors notice, pour qu'elle soit
// identique sous Linux, macOS et Windows.
const PLATEFORME = /-(linux|linuxmusl|darwin|win32|freebsd|android|wasm32)(-|$)/;

function notice(tous) {
  const paquets = tous.filter((p) => !PLATEFORME.test(p.nom));
  const parLicence = new Map();
  for (const p of paquets) parLicence.set(p.licence, (parLicence.get(p.licence) ?? 0) + 1);
  const lignes = [
    "# Licences des composants tiers",
    "",
    "Fichier généré par `pnpm licences --ecrire` (ne pas modifier à la main). La CI vérifie qu'il est à jour",
    "et qu'aucune dépendance de production ne porte une licence interdite (GPL, AGPL, SSPL, inconnue).",
    "Le code d'ALTAIR lui-même est sous licence propriétaire : voir [LICENSE](LICENSE).",
    "",
    "## Résumé",
    "",
    "| Licence | Paquets |",
    "|---|---|",
    ...[...parLicence.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([l, n]) => `| ${l} | ${n} |`),
    "",
    "## Composants",
    "",
    "| Paquet | Version | Licence | Auteur |",
    "|---|---|---|---|",
    ...paquets.map(
      (p) => `| ${p.nom} | ${p.version} | ${p.licence} | ${p.auteur.replace(/\|/g, "/").replace(/\s+/g, " ").trim()} |`,
    ),
    "",
    "Les applications des stores (dossier `mobile/`) utilisent en plus Capacitor (MIT). Les polices d'affichage",
    "ont leurs licences dans `public/fonts/affichage/LICENCES.txt`.",
    "",
  ];
  return lignes.join("\n");
}

function purl(nom, version) {
  const n = nom.startsWith("@") ? `%40${nom.slice(1)}` : nom;
  return `pkg:npm/${n}@${version}`;
}

function sbom(paquets) {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const empreinte = createHash("sha256")
    .update(paquets.map((p) => `${p.nom}@${p.version}`).join("\n"))
    .digest("hex");
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    serialNumber: `urn:uuid:${empreinte.slice(0, 8)}-${empreinte.slice(8, 12)}-5${empreinte.slice(13, 16)}-8${empreinte.slice(17, 20)}-${empreinte.slice(20, 32)}`,
    version: 1,
    metadata: {
      component: {
        type: "application",
        name: pkg.name,
        version: pkg.version,
        licenses: [{ license: { name: "Propriétaire (AJM SAS)" } }],
      },
      supplier: { name: "AJM SAS" },
    },
    components: paquets.map((p) => ({
      type: "library",
      name: p.nom,
      version: p.version,
      purl: purl(p.nom, p.version),
      licenses:
        /\s(OR|AND)\s/.test(p.licence) || p.licence.startsWith("(")
          ? [{ expression: p.licence.replace(/^\((.*)\)$/, "$1") }]
          : [{ license: { id: p.licence } }],
    })),
  };
}

function main() {
  const args = process.argv.slice(2);
  const paquets = lirePaquets();
  const refusees = paquets.filter((p) => !licenceAcceptee(p.licence));
  if (refusees.length) {
    console.error("Licences interdites dans les dépendances de production :");
    for (const p of refusees) console.error(`  ${p.nom}@${p.version} : ${p.licence}`);
    console.error(
      "Retirer la dépendance, ou faire valider la licence avant de l'ajouter à AUTORISEES (scripts/licences.mjs).",
    );
    process.exit(1);
  }
  const attendu = notice(paquets);
  const iSbom = args.indexOf("--sbom");
  if (iSbom >= 0) {
    const cible = args[iSbom + 1];
    if (!cible) throw new Error("--sbom attend un nom de fichier");
    writeFileSync(cible, JSON.stringify(sbom(paquets), null, 2) + "\n");
    console.log(`SBOM CycloneDX : ${cible} (${paquets.length} composants)`);
  }
  if (args.includes("--ecrire")) {
    writeFileSync(FICHIER, attendu);
    console.log(`${FICHIER} régénéré (${paquets.length} composants).`);
    return;
  }
  const actuel = existsSync(FICHIER) ? readFileSync(FICHIER, "utf8") : "";
  if (actuel !== attendu) {
    console.error(`${FICHIER} n'est plus à jour avec les dépendances. Lancer : pnpm licences --ecrire`);
    process.exit(1);
  }
  console.log(`Licences OK : ${paquets.length} composants de production, aucune licence interdite.`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
