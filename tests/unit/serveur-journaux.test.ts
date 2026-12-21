import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/** Audit serveur du 21/12 : chaque conteneur qui tourne en continu a un journal borné, la mesure des requêtes est chargée. */
const prod = readFileSync("deploy/docker-compose.prod.yml", "utf8");
const shared = readFileSync("deploy/docker-compose.shared.yml", "utf8");

/** Bloc d'un service (de « ␣␣nom: » au service suivant). */
function block(yml: string, name: string): string {
  const start = yml.indexOf(`\n  ${name}:\n`);
  expect(start, `service ${name}`).toBeGreaterThanOrEqual(0);
  const rest = yml.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n|\n[a-z]/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

describe("serveur : journaux et mesures", () => {
  it.each(["db", "app", "worker", "caddy"])("le service %s garde un journal borné", (name) => {
    const b = block(prod, name);
    expect(b).toContain("driver: json-file");
    expect(b).toMatch(/max-size: "10m"/);
    expect(b).toMatch(/max-file: "\d"/);
  });

  it("le relais local du mode partagé garde un journal borné", () => {
    expect(block(shared, "edge")).toMatch(/max-size: "10m"/);
  });

  it("la base charge la mesure des requêtes, créée par les migrations seulement si elle est chargée", () => {
    expect(block(prod, "db")).toContain("shared_preload_libraries=pg_stat_statements");
    const migrate = readFileSync("scripts/migrate.ts", "utf8");
    expect(migrate).toContain("CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
    expect(migrate).toContain("shared_preload_libraries");
  });
});
