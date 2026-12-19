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
  };
}
