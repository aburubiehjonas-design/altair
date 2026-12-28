import { describe, expect, it } from "vitest";
import { namesParty, quotesNumber } from "@/lib/bank/names";
import { whyFor } from "@/lib/haccp/why";
import {
  FAMILY_IMAGE_MAX_BYTES,
  cleanFamilyName,
  missingCategoryPresets,
  moveFamily,
  orderFamilies,
  type FamilySettings,
} from "@/lib/purchasing/family-settings";
import { newProductPrice } from "@/lib/purchasing/file-unit";
import { mailHref, tooLongForMailLink } from "@/lib/purchasing/mail-link";
import { familyKey } from "@/lib/purchasing/product-images";
import { itemOrdersText, supplierArchiveWarning } from "@/lib/purchasing/supplier-archive-warning";
import {
  availabilityChanges,
  changedAvailability,
  readShownAvailability,
  shownAvailability,
} from "@/lib/team/availability";
import { dismissalProtection } from "@/lib/team/dismissal-protection";
import {
  checkGeofence,
  distanceMeters,
  formatDistance,
  offlinePunchBlocked,
  parseCoordinate,
  validLatLng,
} from "@/lib/team/geofence";
import { contractEndedBefore, formatIban, isActiveOn, mask, normalizeIban, normalizeNir } from "@/lib/team/hr";
import { addDays } from "@/lib/team/planning";
import { rankReplacements, type ReplacementCandidate } from "@/lib/team/replacement";
import { monthEndOf, monthShort, nextMonth, parseSignedHours } from "@/lib/team/rh";

/** Petites règles de l'équipe et des achats, à chaque limite. Données fictives, attendus écrits à la main. */
describe("disponibilités sur deux écrans", () => {
  const j = (weekday: number, status = "disponible", fromTime = "", toTime = "", note = "") => ({
    weekday,
    status,
    fromTime,
    toTime,
    note,
  });
  it("ce qui a changé : heure de début, heure de fin ou remarque ; les secondes ne comptent pas", () => {
    const vu = [j(1, "partiel", "18:00:00", "23:00:00"), j(2)];
    const change = (d: ReturnType<typeof j>) => changedAvailability([d], vu).length === 1;
    expect([
      change(j(1, "partiel", "18:00", "23:00")),
      change(j(1, "partiel", "18:01", "23:00")),
      change(j(1, "partiel", "18:00", "23:01")),
      change(j(2, "disponible", "09:00", "10:00")),
      change(j(2, "disponible", "", "", " ")),
      change(j(2, "disponible", "", "", "école")),
      change(j(2, "indisponible")),
      change(j(3)),
    ]).toEqual([false, true, true, false, false, true, true, true]);
    expect(changedAvailability(vu, null)).toEqual(vu);
  });
  it("texte des changements, sans la remarque", () => {
    const jours = ["Lundi", "Mardi", "Mercredi"];
    const apres = [j(1, "partiel", "18:00:00", "23:00"), j(2, "indisponible"), j(3, "disponible", "", "", "perso")];
    expect(availabilityChanges([], apres, jours)).toBe("lundi : 18:00 à 23:00, mardi : indisponible");
    expect(availabilityChanges(apres, apres, jours)).toBe("");
  });
  it("jours affichés, relus ; illisibles : null", () => {
    const l = [j(1, "partiel", "18:00", "23:00", "x")];
    expect(readShownAvailability(shownAvailability(l))).toEqual(l);
    expect(readShownAvailability("[]")).toEqual([]);
    for (const x of ["", "{", "{}", '[["1","a"]]', 3, null, `[${" ".repeat(5000)}]`])
      expect(readShownAvailability(x), String(x).slice(0, 20)).toBeNull();
  });
});

describe("protection contre le licenciement", () => {
  const a = (kind: string, from: string, n = 1, part = "journee") =>
    Array.from({ length: n }, (_, i) => ({ date: addDays(from, i), kind, part }));
  const p = (today: string, ...l: ReturnType<typeof a>[]) => dismissalProtection(l.flat(), today);
  it("accident du travail : le jour même seulement", () => {
    const l = a("accident_travail", "2026-03-10");
    expect([p("2026-03-10", l)?.slice(0, 30), p("2026-03-11", l), p("2026-03-09", l)]).toEqual([
      "Arrêt pour accident du travail",
      null,
      null,
    ]);
    expect(p("2026-03-10", a("accident_travail", "2026-03-10", 1, "matin"))).toBeNull();
  });
  it("maternité : pendant, congés payés accolés, puis 70 jours", () => {
    // Congé du 1er au 10 mars, repos le 11, congés payés le 12 : 70 jours après le 12 mars = 21 mai.
    const l = [a("conge_maternite", "2026-03-01", 10), a("repos_hebdo", "2026-03-11"), a("conge_paye", "2026-03-12")];
    expect(p("2026-03-10", ...l)).toContain("en cours");
    expect([p("2026-03-11", ...l), p("2026-03-12", ...l)].every((x) => x?.includes("juste après"))).toBe(true);
    expect([p("2026-03-13", ...l), p("2026-05-21", ...l)].every((x) => x?.includes("jusqu'au 21/05/2026"))).toBe(true);
    expect(p("2026-05-22", ...l)).toBeNull();
    // Repos sans congé payé derrière : les 70 jours partent du 10 mars, fin le 19 mai.
    expect(p("2026-03-11", ...l.slice(0, 2))).toContain("jusqu'au 19/05/2026");
    expect(p("2026-02-28", ...l)).toBeNull();
  });
  it("présence parentale et naissance : 70 jours, dernier jour compris", () => {
    const pp = a("presence_parentale", "2026-03-10");
    expect([p("2026-03-10", pp), p("2026-05-19", pp)].every((x) => x?.includes("19/05/2026 au moins"))).toBe(true);
    expect([p("2026-05-20", pp), p("2026-03-09", pp)]).toEqual([null, null]);
    const n = a("conge_naissance", "2026-03-10", 3);
    expect([p("2026-03-10", n), p("2026-05-19", n)].every((x) => x?.includes("jusqu'au 19/05/2026 environ"))).toBe(
      true,
    );
    expect([p("2026-05-22", n), p("2026-03-09", n)]).toEqual([null, null]);
  });
});

describe("zone de pointage", () => {
  const zone = { lat: 48, lng: 2, radiusM: 150 };
  // Un millième de degré de latitude vaut 111 m.
  const pos = (milli: number, accuracy = 0) => ({ lat: 48 + milli / 1000, lng: 2, accuracy });
  const v = (milli: number, accuracy = 0) => {
    const r = checkGeofence(zone, pos(milli, accuracy));
    return r.ok ? `ok ${r.distanceM}` : r.reason;
  };
  it("distances", () => {
    expect([
      distanceMeters(zone, pos(1)),
      distanceMeters(zone, pos(0)),
      distanceMeters(zone, { lat: 49, lng: 2 }),
    ]).toEqual([111, 0, 111_195]);
    // À 60° de latitude, un degré de longitude est deux fois plus court qu'à l'équateur.
    expect(distanceMeters({ lat: 0, lng: 2 }, { lat: 0, lng: 3 })).toBe(111_195);
    expect(Math.abs(distanceMeters({ lat: 60, lng: 2 }, { lat: 60, lng: 3 }) - 55_597)).toBeLessThan(5);
    expect([999, 1000, 1049, 1050, 12_345].map(formatDistance)).toEqual(["999 m", "1 km", "1 km", "1,1 km", "12,3 km"]);
  });
  it("rayon, imprécision accordée jusqu'à 100 m, position trop floue", () => {
    expect([v(1), v(2), v(2, 72), v(2, 71)]).toEqual(["ok 111", "outside", "ok 222", "outside"]);
    // 250 m au plus quelle que soit l'imprécision : 2,248 millièmes = 250 m, 2,257 = 251 m.
    expect([v(2.248, 500), v(2.257, 500)]).toEqual(["ok 250", "outside"]);
    expect([v(0, 500), v(0, 501), v(0, -1), v(0, NaN)]).toEqual(["ok 0", "imprecise", "no_position", "no_position"]);
    expect(checkGeofence(zone, null)).toMatchObject({ ok: false, reason: "no_position" });
    expect([
      validLatLng({ lat: 0, lng: 0 }),
      validLatLng({ lat: 0, lng: 1 }),
      validLatLng({ lat: 90, lng: -180 }),
    ]).toEqual([false, true, true]);
    expect([validLatLng({ lat: 90.1, lng: 1 }), validLatLng({ lat: 1, lng: 180.1 })]).toEqual([false, false]);
  });
  it("sans réseau et coordonnées tapées", () => {
    expect([
      offlinePunchBlocked(null, null),
      offlinePunchBlocked(150, pos(0)),
      offlinePunchBlocked(0, null) === null,
    ]).toEqual([null, null, false]);
    expect(["48,85", " -2.3 ", "90", "90.1", "x", ""].map((s) => parseCoordinate(s, "lat"))).toEqual([
      48.85,
      -2.3,
      90,
      null,
      null,
      null,
    ]);
    expect([parseCoordinate("180", "lng"), parseCoordinate("181", "lng"), parseCoordinate(null, "lng")]).toEqual([
      180,
      null,
      null,
    ]);
  });
});

describe("remplaçant d'un service", () => {
  const s = (id: string, employeeId: string | null, date = "2026-12-15", startTime = "10:00", endTime = "15:00") =>
    ({ id, employeeId, date, startTime, endTime, breakMinutes: 0 }) as unknown as Parameters<
      typeof rankReplacements
    >[0];
  const c = (id: string, team = "salle", loanFrom: string | null = null) =>
    ({ id, name: id, team, loanFrom, opts: {} }) as unknown as ReplacementCandidate;
  const cible = s("x", "absent");
  const rang = (cands: ReplacementCandidate[], shifts = [cible], abs: object[] = [], limit?: number) =>
    rankReplacements({ ...cible, team: "salle" } as typeof cible, "2026-12-14", cands, shifts, abs as never, limit);
  it("sans alerte, même équipe, maison d'abord, moins d'heures, puis nom", () => {
    const shifts = [
      cible,
      s("1", "charge", "2026-12-16"),
      s("2", "avant", "2026-12-13"),
      s("3", "apres", "2026-12-21"),
    ];
    const r = rang(
      [
        c("cuisine", "cuisine"),
        c("prete", "salle", "Autre"),
        c("charge"),
        c("b"),
        c("a"),
        c("absent"),
        c("avant"),
        c("apres"),
      ],
      shifts,
      [],
      9,
    );
    expect(r.map((x) => [x.id, x.weekMinutes])).toEqual([
      ["a", 0],
      ["apres", 0],
      ["avant", 0],
      ["b", 0],
      ["charge", 300],
      ["prete", 0],
      ["cuisine", 0],
    ]);
  });
  it("déjà pris au même moment : signalé et classé après ; absent ce jour : écarté ; cinq au plus", () => {
    const r = rang([c("a"), c("b", "cuisine")], [cible, s("1", "a", "2026-12-15", "12:00", "16:00")]);
    expect(r.map((x) => [x.id, x.level === "ok", x.added.length > 0])).toEqual([
      ["b", true, false],
      ["a", false, true],
    ]);
    expect(
      rang([c("a")], [cible], [{ employeeId: "a", date: "2026-12-15", kind: "maladie", part: "journee" }]),
    ).toEqual([]);
    expect(
      rang([c("a")], [cible], [{ employeeId: "a", date: "2026-12-16", kind: "maladie", part: "journee" }]),
    ).toHaveLength(1);
    expect(rang("abcdefg".split("").map((x) => c(x)))).toHaveLength(5);
  });
});

describe("numéros, IBAN, contrats, heures signées", () => {
  it("numéro de sécurité sociale et IBAN fictifs : clé vérifiée", () => {
    // Exemples publics de documentation. 97 − (2690549588157 mod 97) = 80.
    expect([
      normalizeNir("2 69 05 49 588 157 80"),
      normalizeNir("269054958815781"),
      normalizeNir("5 69 05 49 588 157 80"),
    ]).toEqual(["269054958815780", null, null]);
    const corse = (dep: string, chiffres: string) => {
      const cle = 97 - Number(BigInt(`19001${chiffres}001001`) % 97n);
      return normalizeNir(`19001${dep}001001${String(cle).padStart(2, "0")}`) !== null;
    };
    expect([corse("2A", "19"), corse("2B", "18"), corse("2A", "18")]).toEqual([true, true, false]);
    expect(normalizeIban("IBAN : FR14 2004 1010 0505 0001 3M02 606")).toBe("FR1420041010050500013M02606");
    expect([normalizeIban("FR1520041010050500013M02606"), normalizeIban("FR14")]).toEqual([null, null]);
    expect([mask("123456"), mask("12345"), mask("1234"), mask("12")]).toEqual(["••3456", "•2345", "1234", "12"]);
    expect(formatIban("FR142004101005")).toBe("FR14 2004 1010 05");
  });
  it("contrat en cours, bornes comprises", () => {
    const k = { startDate: "2026-01-02", endDate: "2026-03-04", endReason: null };
    expect(["2026-01-01", "2026-01-02", "2026-03-04", "2026-03-05"].map((d) => isActiveOn(k, d))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect([contractEndedBefore([k], "2026-03-04"), contractEndedBefore([k], "2026-03-05")]).toEqual([
      null,
      "2026-03-04",
    ]);
  });
  it("heures signées", () => {
    const l: [string, number | null][] = [
      ["+3", 180],
      ["-1h30", -90],
      ["−1:05", -65],
      ["1,5", 90],
      ["0.25", 15],
      ["1,05", 63],
      ["2 h", 120],
      ["1h59", 119],
      ["1h60", null],
      ["0", null],
      ["abc", null],
      ["12345", null],
    ];
    for (const [t, m] of l) expect(parseSignedHours(t), t).toBe(m);
    expect([
      monthEndOf("2028-02"),
      monthEndOf("2026-12"),
      nextMonth("2026-12"),
      nextMonth("2026-01", -1),
      nextMonth("2026-01", 0),
    ]).toEqual(["2028-02-29", "2026-12-31", "2027-01", "2025-12", "2026-01"]);
    expect([monthShort("2026-01"), monthShort("2026-12")]).toEqual(["janv.", "déc."]);
  });
});

describe("libellé de banque", () => {
  it("fournisseur nommé en entier, jamais par un mot courant ni sur une paie", () => {
    const l: [string, string, boolean][] = [
      ["PRLV METRO 12", "Metro France", true],
      ["PRLVMETRO", "Metro", true],
      ["LOYER PARIS", "Primeurs de Paris", false],
      ["PARIS DISTRIBUTION", "Paris Distribution", true],
      ["PARIS", "Paris Distribution", false],
      ["PARIS", "Paris", false],
      ["CHALLES", "Halles SAS Zorglub", false],
      ["BIOCOOP", "Bio", false],
      ["VIR BIO", "Bio", true],
      ["XBIO", "Bio", false],
      ["PRLVBIO", "Bio", false],
      ["SALAIRE MARTIN", "Boucherie Martin", false],
      ["VIR MARTIN", "Boucherie Martin", true],
      ["AB", "AB", false],
    ];
    for (const [label, tiers, dit] of l) expect(namesParty(label, tiers), `${label} / ${tiers}`).toBe(dit);
    expect([namesParty(null, "Metro"), namesParty("METRO", null)]).toEqual([false, false]);
  });
  it("numéro de facture entier, annoncé s'il est court, jamais une carte ni une date", () => {
    const l: [string, string, boolean][] = [
      ["CB 1234", "12", false],
      ["FACT 12", "12", true],
      ["N° 12", "12", true],
      ["VIR 12", "12", false],
      ["FACT 123", "123", true],
      ["VIR 1234", "1234", true],
      ["CB 1234", "1234", false],
      ["CARTE X1234", "1234", false],
      ["2026-12-15", "2026-12", false],
      ["VIR 2026-12", "2026-12", true],
      ["VIR 2026-12.", "2026-12", true],
      ["15-1234", "1234", false],
      ["VIR FA 2026 0012", "FA-2026-0012", true],
      ["VIR FA 2026 00123", "FA-2026-0012", false],
      ["VIR FA 1 2", "FA-12", false],
      ["12 FACT 12", "12", true],
      ["VIR", "", false],
    ];
    for (const [label, n, dit] of l) expect(quotesNumber(label, n), `${label} / ${n}`).toBe(dit);
  });
});

describe("achats", () => {
  it("catégories : rangées d'abord, « Autres » à la fin, déplacées sans dépasser le bord", () => {
    const pos = Object.fromEntries(
      [
        ["Vins", 0],
        ["Desserts", 1],
      ].map(([f, position]) => [familyKey(String(f)), { position }]),
    ) as unknown as FamilySettings;
    expect(orderFamilies(["Autres", "Épicerie", "Desserts", "Vins", "Boissons"], pos)).toEqual([
      "Vins",
      "Desserts",
      "Boissons",
      "Épicerie",
      "Autres",
    ]);
    const l = ["a", "b", "c"];
    expect(
      [moveFamily(l, 0, 1), moveFamily(l, 2, -1), moveFamily(l, 0, -1), moveFamily(l, 2, 1), moveFamily(l, 3, -1)].map(
        (x) => x.join(""),
      ),
    ).toEqual(["bac", "acb", "abc", "abc", "abc"]);
    expect([
      cleanFamilyName("  épices  douces "),
      cleanFamilyName(" "),
      cleanFamilyName("x".repeat(61))?.length,
    ]).toEqual(["Épices douces", null, 60]);
    expect(missingCategoryPresets(["Vins et champagnes", "consommable"])).not.toContain("Consommables");
    expect(missingCategoryPresets(["Vins et champagnes"])).toHaveLength(12);
    expect(FAMILY_IMAGE_MAX_BYTES).toBe(204_800);
  });
  it("prix d'un nouveau produit, à l'unité lue dans le fichier", () => {
    const p = (prix: string, lu: string | null, unite = "kg") => {
      const r = newProductPrice(prix, lu, unite);
      return `${r.price} / ${r.unit}`;
    };
    expect([
      p("12", "100 g"),
      p("12", "10x1kg"),
      p("12", "Carton de 24"),
      p("12", "kg"),
      p("12", null),
      p("12", "-"),
    ]).toEqual(["120 / kg", "1.2 / kg", "0.5 / pièce", "12 / kg", "12 / kg", "12 / kg"]);
    expect([
      p("12", "6x75cl", "bouteille"),
      p("12", "bouteille 75 cl", "bouteille"),
      p("3", "50 cl"),
      p("7", "Palette"),
    ]).toEqual(["2 / bouteille", "12 / bouteille", "6 / L", "7 / colis"]);
  });
  it("lien d'e-mail trop long sous Windows seulement", () => {
    const m = (n: number) => ({ to: ["a@b.test"], subject: "s", body: "x".repeat(n) });
    const fixe = mailHref(m(0)).length + "&body=".length;
    expect(mailHref(m(0))).toBe("mailto:a@b.test?subject=s");
    expect([
      tooLongForMailLink(m(2000 - fixe), "Windows NT"),
      tooLongForMailLink(m(2001 - fixe), "Windows NT"),
    ]).toEqual([false, true]);
    expect(tooLongForMailLink(m(5000), "Macintosh")).toBe(false);
  });
  it("archiver un fournisseur ou un produit : singulier, pluriel, rien", () => {
    const u = (pending: number, drafts: number, recurring: number, onlyHere: number) =>
      supplierArchiveWarning("Zorglub", { pending, drafts, recurring, onlyHere });
    expect(u(0, 0, 0, 0)).toBeNull();
    expect(u(1, 0, 0, 0)).toContain("encore 1 commande attendue (elle pourra encore être reçue). Vous");
    expect(u(2, 1, 1, 1)).toContain(
      "2 commandes attendues (elles pourront encore être reçues), 1 brouillon qui ne pourra plus partir, 1 commande récurrente qui ne sera plus préparée et 1 produit que",
    );
    expect(u(0, 2, 2, 0)).toContain(
      "2 brouillons qui ne pourront plus partir et 2 commandes récurrentes qui ne seront plus préparées.",
    );
    expect([
      itemOrdersText({ pending: 0, drafts: 0 }),
      itemOrdersText({ pending: 1, drafts: 1 }),
      itemOrdersText({ pending: 0, drafts: 2 }),
    ]).toEqual([
      null,
      "Il est encore sur 1 commande attendue et 1 brouillon (il partira sans lui).",
      "Il est encore sur 2 brouillons (ils partiront sans lui).",
    ]);
  });
  it("consigne HACCP selon les appareils : une seule famille, sinon la consigne commune", () => {
    const w = (...k: string[]) => whyFor("releve", k);
    const [froid, gel, chaud, mixte] = [w("vitrine"), w("congelateur"), w("maintien_chaud"), w()];
    expect(new Set([froid, gel, chaud, mixte]).size).toBe(4);
    expect([w("vitrine", "cellule"), w("congelateur", "chambre_negative")]).toEqual([froid, gel]);
    expect([w("vitrine", "congelateur"), w("congelateur", "maintien_chaud"), w("autre")]).toEqual([
      mixte,
      mixte,
      mixte,
    ]);
    expect(new Set([whyFor("nettoyage"), whyFor("liste"), whyFor("reception"), mixte]).size).toBe(4);
  });
});
