import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { databaseName, demoSeedEnvRefusal } from "@/lib/demo/seed-guard";

describe("seed de démonstration : refus en production", () => {
  it("refuse ALTAIR_ENV ou NODE_ENV « production »", () => {
    expect(demoSeedEnvRefusal({ ALTAIR_ENV: "production" })).toMatch(/interdit en production/);
    expect(demoSeedEnvRefusal({ NODE_ENV: "production", ALTAIR_ENV: "development" })).toMatch(/interdit en production/);
  });
  it("refuse une base de production (nom contenant « prod », ex. altair_prod du VPS)", () => {
    expect(demoSeedEnvRefusal({ ALTAIR_ENV: "development", DATABASE_URL: "postgres://altair:x@db:5432/altair_prod" })).toMatch(/base de production.*altair_prod/);
    expect(demoSeedEnvRefusal({ DATABASE_URL: "postgres://u:p@localhost/PROD_copy" })).not.toBeNull();
  });
  it("accepte le développement et les tests", () => {
    expect(demoSeedEnvRefusal({ ALTAIR_ENV: "development", DATABASE_URL: "postgres://altair:x@localhost:5432/altair" })).toBeNull();
    expect(demoSeedEnvRefusal({ ALTAIR_ENV: "test", DATABASE_URL: "postgres://altair:x@localhost:5432/altair_test" })).toBeNull();
  });
  it("lit le nom de la base", () => {
    expect(databaseName("postgres://a:b@h:5432/altair_prod?sslmode=require")).toBe("altair_prod");
    expect(databaseName("pas une url")).toBeNull();
    expect(databaseName(undefined)).toBeNull();
  });
  it("scripts/seed-demo.ts appelle le garde-fou avant toute écriture", () => {
    const src = readFileSync("scripts/seed-demo.ts", "utf8");
    const guard = src.indexOf("await assertDemoSeedAllowed(process.env, db)");
    expect(guard).toBeGreaterThan(0);
    for (const write of [".insert(", "createUser(", "populateDemoOrganization("]) {
      const first = src.indexOf(write, src.indexOf("async function main"));
      expect(first, write).toBeGreaterThan(guard);
    }
    expect(src).toContain("isDemo: true");
  });

  it("bouton « Démonstration » : super-administrateur vérifié avant toute écriture, organisation is_demo", () => {
    const src = readFileSync("src/lib/demo/demo-mode.ts", "utf8");
    const body = src.slice(src.indexOf("async function ensureDemoOrganizationUnscoped"));
    const guard = body.indexOf("if (!user.platformAdmin) throw");
    expect(guard).toBeGreaterThan(0);
    for (const write of [".insert(", "retireDemoOrganization(", "populateDemoOrganization("]) expect(body.indexOf(write), write).toBeGreaterThan(guard);
    expect(body).toContain("isDemo: true");
  });
});
