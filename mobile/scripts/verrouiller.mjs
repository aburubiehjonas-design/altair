/**
 * Fige les dépendances des applications des stores (audit d'architecture ARC-22, v0.619).
 *
 * Les versions directes sont dans mobile/dependances.json ; ce script écrit un package-lock.json par variante
 * (avec ou sans le module de notifications) dans mobile/lock/. build-app.mjs les recopie et installe avec `npm ci` :
 * deux compilations du même commit embarquent exactement les mêmes paquets, dépendances indirectes comprises.
 *
 * Après une modification de mobile/dependances.json : node mobile/scripts/verrouiller.mjs, puis committer mobile/lock/.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mobilePackage, VARIANTES } from "./dependances.mjs";

const mobile = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const variante of VARIANTES) {
  const dir = mkdtempSync(path.join(tmpdir(), "altair-lock-"));
  try {
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify(mobilePackage(variante === "avec-notifications"), null, 2),
    );
    execFileSync("npm", ["install", "--package-lock-only", "--no-audit", "--no-fund", "--loglevel=error"], {
      cwd: dir,
      stdio: "inherit",
    });
    const out = path.join(mobile, "lock", variante);
    mkdirSync(out, { recursive: true });
    copyFileSync(path.join(dir, "package-lock.json"), path.join(out, "package-lock.json"));
    console.log(`mobile/lock/${variante}/package-lock.json écrit`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
