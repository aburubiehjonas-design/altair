import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { creerGarde, FichiersEnTropError, MAX_PAR_JOUR, RESERVE_DISQUE } from "@/lib/db/garde-fichiers";
import { exitCell, registerCsv } from "@/lib/team/register-csv";

const HEURE = 3_600_000;

describe("Garde-fou des fichiers en base (chantier 13, tour 18)", () => {
  it("arrête un restaurant au plafond du jour, pas les autres, et repart après 24 heures", () => {
    let t = 0;
    const garde = creerGarde({ maintenant: () => t, libre: () => null });
    const paquet = MAX_PAR_JOUR / 4;
    for (let i = 0; i < 4; i++) garde("a", paquet);
    expect(() => garde("a", 1)).toThrow(FichiersEnTropError);
    expect(() => garde("b", paquet)).not.toThrow();
    t = 23 * HEURE;
    expect(() => garde("a", 1)).toThrow(FichiersEnTropError);
    t = 24 * HEURE;
    expect(() => garde("a", paquet)).not.toThrow();
  });

  it("disque presque plein : fichiers refusés à tous, tâches du serveur jamais arrêtées, reprise quand la place revient", () => {
    let t = 0,
      libre: number | null = RESERVE_DISQUE - 1;
    const garde = creerGarde({ maintenant: () => t, libre: () => libre });
    expect(() => garde("a", 10)).toThrow(/manque de place/);
    expect(() => garde(null, MAX_PAR_JOUR * 2)).not.toThrow();
    libre = RESERVE_DISQUE;
    t = 30_000;
    expect(() => garde("a", 10)).not.toThrow();
    // Mesure impossible : jamais un refus.
    libre = null;
    t = 60_000;
    expect(() => garde("a", 10)).not.toThrow();
  });
});

describe("Refus montrés par les écrans (C12-394)", () => {
  // Une liste fermée de classes oublie les refus communs à tous (serveur plein) : ils passaient pour « Erreur technique ».
  const LISTE = /if \(\s*(e instanceof \w+(?:\s*\|\|\s*e instanceof \w+)+)\s*\)\s*\{?\s*return [^;]*?e\.message/g;
  const fermees = (code: string) =>
    [...code.matchAll(LISTE)].filter((m) => m[1]!.includes("PermissionDeniedError") && !/\bDomainError\b/.test(m[1]!));

  it("une action reconnaît un refus par `DomainError`, jamais par une liste de classes", () => {
    expect(
      fermees("if (e instanceof HaccpError || e instanceof PermissionDeniedError) return { message: e.message };"),
    ).toHaveLength(1);
    const fichiers = globSync("src/app/(app)/**/*.{ts,tsx}");
    expect(fichiers.length).toBeGreaterThan(500);
    expect(fichiers.filter((f) => fermees(readFileSync(f, "utf8")).length)).toEqual([]);
  });

  // Un refus plus précis testé APRÈS `DomainError`, sa classe mère, n'est jamais atteint : son message est perdu.
  it("un refus précis est reconnu avant `DomainError`, jamais après", () => {
    const mere = new Map<string, string>();
    for (const f of globSync("src/**/*.{ts,tsx}"))
      for (const m of readFileSync(f, "utf8").matchAll(/class (\w+) extends (\w+)/g)) mere.set(m[1]!, m[2]!);
    const estRefus = (classe: string): boolean => {
      const m = mere.get(classe);
      return m === "DomainError" || (m !== undefined && m !== classe && estRefus(m));
    };
    expect(estRefus("PermissionDeniedError")).toBe(true);
    const perdus = (code: string) => {
      const lignes = code.split("\n");
      return lignes.flatMap((l, i) => {
        const debut = /^(\s*)if \([^&]*\be instanceof DomainError\b[^&]*$/.exec(l);
        if (!debut) return [];
        const trouves: string[] = [];
        for (const suite of lignes.slice(i + 1)) {
          if (suite.trim() && suite.search(/\S/) < debut[1]!.length) break;
          const m = /^(\s*)if \(e instanceof (\w+)/.exec(suite);
          if (m && m[1] === debut[1] && estRefus(m[2]!)) trouves.push(m[2]!);
        }
        return trouves;
      });
    };
    expect(
      perdus(
        '  if (e instanceof DomainError) return e.message;\n  if (e instanceof PermissionDeniedError) return "x";',
      ),
    ).toEqual(["PermissionDeniedError"]);
    const fautes = globSync("src/app/**/*.{ts,tsx}").flatMap((f) =>
      perdus(readFileSync(f, "utf8")).map((c) => `${f} : ${c}`),
    );
    expect(fautes).toEqual([]);
  });
});

describe("Registre du personnel en CSV", () => {
  it("un retour chariot dans un nom ne crée pas de ligne ni de formule", () => {
    const e = {
      registryNumber: 1,
      birthName: "Durand\r=1+1",
      lastName: "Durand\r=1+1",
      firstName: "Lou",
      gender: null,
      birthDate: null,
      nationality: null,
      workPermitType: null,
      workPermitNumber: null,
      workPermitExpiry: null,
    };
    const c = { kind: "cdi", position: "Serveur", level: null, step: null, category: null, endDate: null };
    const steps = [{ ...c, from: "2026-01-01" }];
    const rows = [
      { e, c, steps, establishmentName: "Test", entryDate: "2026-01-01", lastEndDate: null, transfer: null },
    ];
    const csv = registerCsv(rows as unknown as Parameters<typeof registerCsv>[0], false);
    expect(csv).toContain('"Durand\r=1+1"');
  });

  it("le terme d'un CDD en cours est écrit « prévue », une sortie faite ne l'est pas (C02-117)", () => {
    const today = "2027-01-04";
    expect(exitCell({ lastEndDate: "2027-03-05", transfer: null }, today)).toBe("05/03/2027 (prévue)");
    expect(exitCell({ lastEndDate: "2027-01-01", transfer: null }, today)).toBe("01/01/2027");
    expect(exitCell({ lastEndDate: "2026-12-31", transfer: "depart" }, today)).toBe("31/12/2026 (mutation)");
    expect(exitCell({ lastEndDate: "2027-01-31", transfer: "depart" }, today)).toBe("31/01/2027 (mutation prévue)");
    expect(exitCell({ lastEndDate: null, transfer: null }, today)).toBe("");
  });
});
