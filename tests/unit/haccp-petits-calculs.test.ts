import { describe, expect, it } from "vitest";
import { alertDetail, listeCourte, lotKey } from "@/lib/haccp/alerts";
import { archiveSites, type ArchiveRow } from "@/lib/haccp/archives";
import { nextContractVisit, passageTropAncien } from "@/lib/haccp/contrat-passages";
import {
  checkDeclaredTime,
  correctedDeviceTime,
  entryNote,
  lateAlertNote,
  lateEntryText,
  lateMinutes,
  offlineTime,
} from "@/lib/haccp/offline-time";
import { starterNeeded, starterSteps, stepOpen, type StarterFacts } from "@/lib/haccp/starter";

/** Petits calculs HACCP à chaque limite : retards, archives, alertes, démarrage. Données fictives. */
const NOW = new Date("2026-12-28T12:00:00Z");
const min = (n: number) => new Date(NOW.getTime() + n * 60_000);

describe("heure d'une saisie faite sans réseau", () => {
  it("5 minutes d'avance au plus ; 12 h de retard, 72 h pour un responsable", () => {
    expect(checkDeclaredTime(min(5), NOW)).toEqual(min(5));
    expect(() => checkDeclaredTime(new Date(+min(5) + 1), NOW)).toThrow("Heure dans le futur");
    expect(checkDeclaredTime(min(-720), NOW)).toEqual(min(-720));
    expect(() => checkDeclaredTime(new Date(+min(-720) - 1), NOW)).toThrow("(plus de 12 h) : refaites-la, ou demandez");
    expect(checkDeclaredTime(min(-4320), NOW, true)).toEqual(min(-4320));
    expect(() => checkDeclaredTime(new Date(+min(-4320) - 1), NOW, true)).toThrow("(plus de 72 h) : refaites-la.");
    expect(() => checkDeclaredTime(new Date("x"), NOW)).toThrow("illisible");
    const ref = "3f2b8c1e-1111-4222-8333-444455556666";
    expect(offlineTime({ at: "2026-12-28T10:00:00+01:00", clientRef: ref }, NOW)).toEqual(
      new Date("2026-12-28T09:00:00Z"),
    );
    expect(() => offlineTime({ at: "2026-12-28T09:00:00Z", clientRef: "x" }, NOW)).toThrow();
  });
  it("horloge de l'appareil corrigée au-delà de 2 minutes d'écart", () => {
    const corrige = (saisie: number, envoi: number) =>
      correctedDeviceTime(min(saisie).toISOString(), min(envoi).toISOString(), NOW);
    expect(corrige(-60, 2)).toBe(min(-60).toISOString());
    expect(corrige(-60, -2)).toBe(min(-60).toISOString());
    // Appareil en avance de 30 minutes : saisie 40 minutes avant l'envoi, donc à 11 h 20.
    expect(corrige(-10, 30)).toBe(min(-40).toISOString());
    expect(corrige(10, 10)).toBe(NOW.toISOString());
    expect(corrige(31, 30)).toBe(min(31).toISOString());
    expect(correctedDeviceTime("2026-12-28T09:00:00Z", null, NOW)).toBe("2026-12-28T09:00:00Z");
  });
  it("retard écrit au-delà de 15 minutes, alerte au-delà d'une heure", () => {
    expect([lateMinutes(min(-1), NOW), lateMinutes(NOW, min(-1)), lateMinutes(new Date(+min(-2) + 1), NOW)]).toEqual([
      1, 0, 1,
    ]);
    expect(lateEntryText(min(-15), NOW)).toBeNull();
    expect(lateEntryText(min(-16), NOW)).toBe(
      "saisi en retard : reçu le 28/12/2026 13:00 (16 min après l'heure indiquée)",
    );
    expect(lateEntryText(min(-59), NOW)).toContain("(59 min");
    expect(lateEntryText(min(-60), NOW)).toContain("(1 h 00");
    expect(lateEntryText(min(-125), NOW)).toContain("(2 h 05");
    expect(lateAlertNote(min(-60), NOW)).toBeNull();
    expect(lateAlertNote(min(-61), NOW)).toBe("Mesuré le 28/12/2026 11:59, reçu le 28/12/2026 13:00");
    expect(lateAlertNote(min(-61), NOW, "Contrôlé")).toMatch(/^Contrôlé le/);
    expect(entryNote(NOW, NOW)).toBeNull();
    expect(entryNote(NOW, NOW, true)).toBe("saisi hors ligne");
    expect(entryNote(min(-20), NOW, true)).toMatch(/^saisi hors ligne, saisi en retard/);
  });
});

describe("prochain passage d'un prestataire", () => {
  it("un intervalle après le dernier passage, ou après le début du contrat", () => {
    // 4 passages par an : tous les 91 jours (365 ÷ 4 = 91,25).
    expect(nextContractVisit("2026-01-01", null, 4)).toBe("2026-04-02");
    expect(nextContractVisit(null, "2026-01-01", 12)).toBe("2026-01-31");
    expect(nextContractVisit(null, null, 4)).toBeNull();
    expect(nextContractVisit("2026-01-01", null, null)).toBeNull();
    expect(nextContractVisit("2026-01-01", null, 0)).toBeNull();
  });
  it("échéance avant le début du contrat en cours : comptée depuis ce début", () => {
    expect(nextContractVisit("2026-01-01", "2026-04-02", 4)).toBe("2026-04-02");
    expect(nextContractVisit("2026-01-01", "2026-04-03", 4)).toBe("2026-07-03");
  });
  it("passage avant le registre : refusé, le premier jour compris", () => {
    expect(passageTropAncien("2024-01-01", "2024-01-01")).toBeNull();
    expect(passageTropAncien("2023-12-31", "2024-01-01")).toContain("commence le 01/01/2024");
  });
});

describe("archives d'un restaurant supprimé", () => {
  const dossier = (id: string, periodFrom: string, periodTo: string, o: Partial<ArchiveRow> = {}): ArchiveRow => ({
    id,
    sourceEstablishmentId: "r1",
    establishmentName: "Bistrot Fictif",
    bytes: 10,
    periodFrom,
    periodTo,
    createdAt: NOW,
    ...o,
  });
  it("période la plus large, dossiers dans l'ordre des dates, fichiers sans date à part", () => {
    const [site] = archiveSites([
      dossier("c", "2026-03-01", "2026-03-31"),
      dossier("a", "2026-01-01", "2026-06-30"),
      dossier("b", "2026-02-02", "2026-02-02"),
      dossier("d", "2025-01-01", "2025-01-01", {
        establishmentName: "Bistrot Fictif · fichier importé « vieux.pdf », dates non lues, importé le",
      }),
      dossier("e", "2026-07-01", "2026-07-31", {
        establishmentName: "Bistrot Fictif · fichier importé « été.pdf »",
      }),
    ]);
    expect(site).toMatchObject({ name: "Bistrot Fictif", from: "2026-01-01", to: "2026-07-31" });
    expect(site!.documents.map((d) => [d.id, d.title, d.detail])).toEqual([
      ["d", "vieux.pdf", "Fichier importé le 01/01/2025, dates non lues"],
      ["a", "Du 01/01/2026 au 30/06/2026", "Dossier HACCP complet"],
      ["b", "Le 02/02/2026", "Dossier HACCP complet"],
      ["c", "Du 01/03/2026 au 31/03/2026", "Dossier HACCP complet"],
      ["e", "été.pdf", "Fichier importé · du 01/07/2026 au 31/07/2026"],
    ]);
  });
  it("le site supprimé en dernier d'abord, puis par nom", () => {
    const site = (n: string, createdAt: Date) =>
      dossier(n, "2026-01-01", "2026-01-02", { sourceEstablishmentId: n, establishmentName: n, createdAt });
    expect(archiveSites([site("Zinc", NOW), site("Ancien", min(-1)), site("Étoile", NOW)]).map((s) => s.name)).toEqual([
      "Étoile",
      "Zinc",
      "Ancien",
    ]);
  });
});

describe("alertes sanitaires", () => {
  it("liste coupée sans couper un nom, le reste compté", () => {
    const noms = ["Lot 1", "Lot 2", "Lot 3"];
    expect(listeCourte(noms, 19)).toBe("Lot 1, Lot 2, Lot 3");
    expect(listeCourte([...noms, "Lot 4"], 26)).toBe("Lot 1, Lot 2, Lot 3, Lot 4");
    expect(listeCourte([...noms, "Lot 4"], 25)).toBe("Lot 1, Lot 2 et 2 autres");
    expect(listeCourte(["Lot 1", "Un très long nom de préparation"], 30)).toBe("Lot 1 et 1 autre");
    expect(listeCourte(noms, 5)).toBe("3 au total");
  });
  it("étapes numérotées après ce qui a été trouvé, coupées à la taille du registre", () => {
    expect(alertDetail(["Lait", "", "Lot 12"], ["Isoler", "Prévenir"])).toBe("Lait\nLot 12\n1. Isoler\n2. Prévenir");
    expect(alertDetail(["abcde"], [], 5)).toBe("abcde");
    expect(alertDetail(["abcdef"], [], 5)).toBe("abcd…");
    expect(lotKey(" L 12\tab ")).toBe("l12ab");
  });
});

describe("pour démarrer", () => {
  const rien: StarterFacts = { equipment: 0, cleaningTasks: 0, staff: 0, trained: false, devices: 0, readings: 0 };
  const un: StarterFacts = { equipment: 1, cleaningTasks: 1, staff: 1, trained: true, devices: 1, readings: 1 };
  it("un seul élément suffit à cocher chaque étape", () => {
    expect(starterSteps(rien).map((s) => s.done)).toEqual([false, false, false, false, false, false]);
    expect(starterSteps(un, "?e=1").map((s) => s.done)).toEqual([true, true, true, true, true, true]);
    expect(starterSteps(un, "?e=1").map((s) => s.href)).toContain("/haccp/personnel?e=1#attestation");
    expect(
      starterSteps(un)
        .filter((s) => !s.manager)
        .map((s) => s.key),
    ).toEqual(["releve"]);
  });
  it("affichée tant qu'il manque un frigo, un poste de nettoyage ou un relevé", () => {
    expect(starterNeeded(un)).toBe(false);
    for (const k of ["equipment", "cleaningTasks", "readings"] as const)
      expect(starterNeeded({ ...un, [k]: 0 })).toBe(true);
    expect(starterNeeded({ ...un, staff: 0, devices: 0, trained: false })).toBe(false);
  });
  it("une étape ne s'ouvre que si on peut la faire", () => {
    const ouvertes = (f: StarterFacts, responsable: boolean) =>
      starterSteps(f)
        .filter((s) => stepOpen(s, f, responsable))
        .map((s) => s.key);
    expect(ouvertes(rien, false)).toEqual([]);
    expect(ouvertes(rien, true)).toEqual(["frigos", "nettoyage", "equipe", "formation", "tablette"]);
    expect(ouvertes({ ...rien, equipment: 1 }, false)).toEqual(["releve"]);
    expect(ouvertes(un, true)).toEqual([]);
  });
});
