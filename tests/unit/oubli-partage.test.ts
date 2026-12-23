import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { cacheOubliable, oublierPartout, recevoirOubli } from "@/lib/cache/oubli-partage";

// Audit 360° C12-004 : vider un cache dans une copie du serveur laissait l'ancienne valeur dans l'autre.
const send = process.send;
afterEach(() => {
  process.send = send;
});

describe("oubli d'un cache dans toutes les copies du serveur", () => {
  it("oublie ici et prévient les autres copies", () => {
    const oubli = vi.fn();
    cacheOubliable("essai", oubli);
    const envoi = vi.fn();
    process.send = envoi as unknown as typeof process.send;
    oublierPartout("essai", "tomate");
    expect(oubli).toHaveBeenCalledExactlyOnceWith("tomate");
    expect(envoi.mock.calls[0]![0]).toEqual({ altairOubli: { cache: "essai", cle: "tomate" } });
  });

  it("applique le message d'une autre copie, ignore les autres messages", () => {
    const oubli = vi.fn();
    cacheOubliable("essai-2", oubli);
    expect(recevoirOubli({ altairOubli: { cache: "essai-2", cle: null } })).toBe(true);
    expect(oubli).toHaveBeenCalledExactlyOnceWith(null);
    expect(recevoirOubli({ altairSchedulerTick: {} })).toBe(false);
    expect(recevoirOubli({ altairOubli: { cache: 3 } })).toBe(false);
    expect(recevoirOubli(null)).toBe(false);
    expect(recevoirOubli({ altairOubli: { cache: "inconnu" } })).toBe(true);
  });

  it("le processus parent relaie ces messages aux autres copies", () => {
    const src = readFileSync(createRequire(import.meta.url).resolve("../../scripts/cluster-server.cjs"), "utf8");
    expect(src).toContain('"altairOubli" in m');
  });
});
