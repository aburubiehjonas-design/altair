/**
 * package.json des applications des stores, construit depuis mobile/dependances.json (ARC-22, v0.619).
 * Le nom et la version restent fixes : ce sont les dépendances, figées par mobile/lock/, qui comptent pour `npm ci`.
 * La version affichée de l'application est donnée à Capacitor ailleurs (build-app.mjs).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dependances.json");
const deps = JSON.parse(readFileSync(file, "utf8"));

/** Les deux variantes verrouillées : avec ou sans le module de notifications. */
export const VARIANTES = ["sans-notifications", "avec-notifications"];

export const varianteDe = (push) => (push ? "avec-notifications" : "sans-notifications");

export function mobilePackage(push) {
  return {
    name: "altair-app",
    private: true,
    version: "0.0.0",
    dependencies: { ...deps.dependencies, ...(push ? deps.notifications : {}) },
    devDependencies: deps.devDependencies,
    // AP2 (alertes Dependabot du 21/12/2026, v0.733) : css-what < 8.1.0 tiré par @capacitor/assets → node-html-parser 5.4.2
    // → css-select 4.3.0. Depuis C12-132 (25/12/2026), css-select 7 et domutils 4.1.2 remplacent aussi des versions touchées :
    // les cinq applis fabriquées avant et après étaient identiques, fichier par fichier. Outil de construction des icônes seulement (rien n'est embarqué dans les applis).
    overrides: deps.overrides,
  };
}
