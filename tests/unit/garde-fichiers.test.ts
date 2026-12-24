import { describe, expect, it } from "vitest";
import { creerGarde, FichiersEnTropError, MAX_PAR_JOUR, RESERVE_DISQUE } from "@/lib/db/garde-fichiers";
import { registerCsv } from "@/lib/team/register-csv";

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
    const rows = [{ e, c, establishmentName: "Test", entryDate: "2026-01-01", lastEndDate: null, transfer: null }];
    const csv = registerCsv(rows as unknown as Parameters<typeof registerCsv>[0], false);
    expect(csv).toContain('"Durand\r=1+1"');
  });
});
