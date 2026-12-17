/** Groupes du Club des restaurants : montants, dates, heures, différences entre deux lectures, couverts du planning. Exemples fictifs. */
import { describe, expect, it } from "vitest";
import {
  clubGroupSchema,
  computedTotal,
  coversByDay,
  diffGroups,
  parseClubAmount,
  parseClubDate,
  parseClubService,
  parseClubTime,
  planGroup,
  totalMismatch,
} from "@/lib/groups/club";
import {
  CLUB_API,
  assertAllowedClubUrl,
  clubTime,
  liveClubReader,
  mapClubReservation,
  type ClubFetch,
} from "@/lib/integrations/club-groupes";

const base = clubGroupSchema.parse({
  externalRef: "EX-1",
  day: "2026-12-16",
  time: "11:45",
  service: "dejeuner",
  state: "confirmee",
  pax: 44,
  freePax: 2,
  agency: "Agence Exemple",
  groupName: "Groupe Alpha",
  menu: "Entrée · Plat · Dessert",
  pricePerPax: "34.00",
  totalTtc: "1428.00",
  arrivals: [
    { pax: 24, arrival: "11:45", departure: "13:15" },
    { pax: 20, arrival: "12:15", departure: "13:30" },
  ],
});

describe("lecture des valeurs du Club", () => {
  it("montants français et anglais, sans flottant", () => {
    expect(parseClubAmount("1 428,00 €")).toBe("1428.00");
    expect(parseClubAmount("1,428.00 €")).toBe("1428.00");
    expect(parseClubAmount("34.00 €")).toBe("34.00");
    expect(parseClubAmount("21 467,30 €")).toBe("21467.30");
    expect(parseClubAmount("0.00 €")).toBe("0.00");
    expect(parseClubAmount("999")).toBe("999.00");
    expect(parseClubAmount("")).toBeNull();
    expect(parseClubAmount("abc")).toBeNull();
  });
  it("dates du planning, de la fiche et des mises à jour", () => {
    expect(parseClubDate("16-Dec-2026 – Mer")).toBe("2026-12-16");
    expect(parseClubDate("04-Fev-2027")).toBe("2027-02-04");
    expect(parseClubDate("28-Avr-2027")).toBe("2027-04-28");
    expect(parseClubDate("MAJ le 15/12/26")).toBe("2026-12-15");
    expect(parseClubDate("mercredi 16 décembre 2026")).toBe("2026-12-16");
    expect(parseClubDate("31-Fev-2027")).toBeNull();
  });
  it("heures et service", () => {
    expect(parseClubTime("11H45")).toBe("11:45");
    expect(parseClubTime("19H00")).toBe("19:00");
    expect(parseClubTime("12h")).toBe("12:00");
    expect(parseClubTime("25H00")).toBeNull();
    expect(parseClubService("DEJEUNER", "11:45")).toBe("dejeuner");
    expect(parseClubService("DINER", "19:00")).toBe("diner");
    expect(parseClubService(null, "20:00")).toBe("diner");
  });
});

describe("total et différences", () => {
  it("recalcule le total des personnes facturées et repère un écart", () => {
    expect(computedTotal(base)?.toFixed()).toBe("1428.00");
    expect(totalMismatch(base)).toBe(false);
    expect(totalMismatch({ ...base, totalTtc: "1400.00" })).toBe(true);
    expect(computedTotal({ ...base, pricePerPax: null })).toBeNull();
  });
  it("note seulement ce qui change, montants comparés en décimal", () => {
    expect(diffGroups(base, { ...base, pricePerPax: "34.0000" })).toEqual([]);
    const ch = diffGroups(base, { ...base, pax: 46, menu: "Entrée · Plat · Dessert · Café" });
    expect(ch.map((c) => c.field)).toEqual(["pax", "menu"]);
    expect(ch[0]).toMatchObject({ label: "Personnes", before: "44", after: "46" });
  });
  it("création, modification, annulation, reprise, rien", () => {
    expect(planGroup(null, base).kind).toBe("create");
    expect(planGroup(base, base).kind).toBe("unchanged");
    expect(planGroup(base, { ...base, time: "12:00" }).kind).toBe("update");
    expect(planGroup(base, { ...base, state: "annulee" }).kind).toBe("cancel");
    expect(planGroup({ ...base, state: "annulee" }, base).kind).toBe("restore");
  });
  it("couverts par jour et service, annulés exclus", () => {
    const m = coversByDay([
      base,
      { ...base, service: "diner", pax: 10, childPax: 2 },
      { ...base, state: "annulee", pax: 99 },
      { ...base, day: "2026-12-17", pax: 6 },
    ]);
    expect(m.get("2026-12-16")).toEqual({ midi: 44, soir: 12, groups: 2 });
    expect(m.get("2026-12-17")).toEqual({ midi: 6, soir: 0, groups: 1 });
  });
  it("refuse une ligne mal formée", () => {
    expect(clubGroupSchema.safeParse({ ...base, time: "25:00" }).success).toBe(false);
    expect(clubGroupSchema.safeParse({ ...base, pricePerPax: "34,5" }).success).toBe(false);
  });
});

describe("lecture du compte du Club (faux serveur, réponses fictives)", () => {
  const row = {
    idReservation: 9001,
    dateReservation: "2027-01-19T00:00:00",
    heureReservation: "1970-01-01T12:00:00",
    service: "DEJEUNER",
    agence: "VOYAGES EXEMPLE",
    reference: "GRP BETA",
    pax: 37,
    free: 1,
    statut: "RESERVATION",
    dateMaj: "2026-12-15",
    montant: 1278,
    confirmation: false,
  };
  it("traduit une réservation du Club", () => {
    expect(mapClubReservation(row)).toEqual({
      group: expect.objectContaining({
        externalRef: "9001",
        day: "2027-01-19",
        time: "12:00",
        service: "dejeuner",
        state: "confirmee",
        toValidate: true,
        pax: 37,
        freePax: 1,
        agency: "VOYAGES EXEMPLE",
        groupName: "GRP BETA",
        totalTtc: "1278.00",
        sourceUpdatedOn: "2026-12-15",
      }),
    });
    expect(mapClubReservation({ ...row, montant: 1501.5, statut: "OPTION" })).toEqual({
      group: expect.objectContaining({ totalTtc: "1501.50", state: "option" }),
    });
    expect(mapClubReservation({ ...row, statut: "MODIFICATION" })).toEqual({
      group: expect.objectContaining({ state: "confirmee", changeNote: expect.any(String) }),
    });
    expect(mapClubReservation({ ...row }, true)).toEqual({
      group: expect.objectContaining({ state: "annulee", toValidate: true }),
    });
    expect(mapClubReservation({ ...row, confirmation: true }, true)).toEqual({
      group: expect.objectContaining({ state: "annulee", toValidate: false }),
    });
    expect(mapClubReservation({ ...row, heureReservation: null })).toEqual({ ref: "9001", reason: "Heure illisible" });
  });
  it("heures et dates avec fuseau ramenées à Paris", () => {
    expect(clubTime("11:45:00")).toBe("11:45");
    expect(clubTime("2026-12-16T10:45:00Z")).toBe("11:45");
    expect(mapClubReservation({ ...row, dateReservation: "2027-01-18T23:00:00.000Z" })).toEqual({
      group: expect.objectContaining({ day: "2027-01-19" }),
    });
  });
  it("n'appelle que les trois adresses de lecture, jamais la validation", () => {
    expect(() => assertAllowedClubUrl(`${CLUB_API}/api/reservation/9001/confirm`)).toThrow("non permise");
    expect(() => assertAllowedClubUrl(`${CLUB_API}/api/reservation/9001/pointage`)).toThrow("non permise");
    expect(() => assertAllowedClubUrl("https://ailleurs.example/api/reservations")).toThrow("non permise");
    expect(() => assertAllowedClubUrl(`${CLUB_API}/api/reservations?typeReservation=planning`)).not.toThrow();
  });
  it("connexion, planning, annulations, fiche PDF", async () => {
    const calls: string[] = [];
    const res = (status: number, body: unknown, bytes?: Uint8Array) => ({
      status,
      headers: { get: () => null },
      json: async () => body,
      arrayBuffer: async () => (bytes ?? new Uint8Array()).buffer as ArrayBuffer,
    });
    const fake: ClubFetch = async (url, init) => {
      const u = new URL(url);
      calls.push(
        `${init.method} ${u.pathname}${u.searchParams.get("typeReservation") ? `:${u.searchParams.get("typeReservation")}` : ""}`,
      );
      if (u.pathname === "/api/utilisateur/login")
        return JSON.parse(init.body!).pwd === "bon" ? res(200, { token: "jeton" }) : res(401, {});
      if (init.headers.Authorization !== "Bearer jeton") return res(401, {});
      if (u.pathname === "/api/reservations")
        return res(200, {
          blocs: [],
          reservations:
            u.searchParams.get("typeReservation") === "planning"
              ? [row, { ...row, idReservation: 9002 }, { idReservation: 9003 }]
              : [{ ...row, idReservation: 9002, statut: "ANNULATION" }],
        });
      if (u.pathname === "/api/reservation/download")
        return res(200, null, new TextEncoder().encode("%PDF-1.4 exemple"));
      return res(404, {});
    };
    const r = await liveClubReader(fake, { wantPdf: (ref) => ref === "9001" }).read({
      login: "resto@exemple.fr",
      password: "bon",
    });
    expect(r.groups.map((g) => [g.externalRef, g.state])).toEqual([
      ["9001", "confirmee"],
      ["9002", "annulee"],
    ]);
    expect(r.skipped).toEqual([{ ref: "9003", reason: "Date illisible" }]);
    expect(r.pdfs.map((p) => p.externalRef)).toEqual(["9001"]);
    expect(calls).toEqual([
      "POST /api/utilisateur/login",
      "GET /api/reservations:planning",
      "GET /api/reservations:annulations",
      "GET /api/reservation/download",
    ]);
    await expect(liveClubReader(fake).read({ login: "x", password: "mauvais" })).rejects.toThrow(
      "refuse l'identifiant",
    );
  });
});
