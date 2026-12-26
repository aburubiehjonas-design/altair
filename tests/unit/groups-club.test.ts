/** Groupes du Club des restaurants : montants, dates, heures, différences entre deux lectures, couverts du planning. Exemples fictifs. */
import { describe, expect, it } from "vitest";
import {
  clubGroupSchema,
  changeText,
  computedTotal,
  coversByDay,
  diffGroups,
  groupAlert,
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
  CLUB_PDF_ABSENT,
  clubPdfBytes,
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
  it("fiche PDF : demandée comme le site du Club, jamais si le Club n'en a pas, échec signalé", async () => {
    const accepts: string[] = [];
    const res = (status: number, body: unknown, bytes?: Uint8Array) => ({
      status,
      headers: { get: () => null },
      json: async () => body,
      arrayBuffer: async () => (bytes ?? new Uint8Array()).buffer as ArrayBuffer,
    });
    const fake =
      (download: (accept: string) => ReturnType<typeof res>): ClubFetch =>
      async (url, init) => {
        const u = new URL(url);
        if (u.pathname === "/api/utilisateur/login") return res(200, { token: "jeton" });
        if (u.pathname === "/api/reservations")
          return res(200, {
            reservations:
              u.searchParams.get("typeReservation") === "planning"
                ? [
                    { ...row, pdf: true },
                    { ...row, idReservation: 9004, pdf: false },
                  ]
                : [],
          });
        accepts.push(`${u.searchParams.get("idReservation")} ${init.headers.Accept}`);
        return download(init.headers.Accept ?? "");
      };
    // Un serveur qui refuse « application/json » seul pour un PDF (code 406) : la fiche est quand même reçue.
    const strict = fake((a) =>
      a.includes("application/pdf") ? res(200, null, new TextEncoder().encode("%PDF-1.7 x")) : res(406, {}),
    );
    const r = await liveClubReader(strict, { wantPdf: () => true }).read({ login: "a", password: "b" });
    expect(r.pdfs.map((p) => p.externalRef)).toEqual(["9001"]);
    expect(accepts).toHaveLength(1);
    expect(accepts[0]).toMatch(/^9001 application\/pdf/);
    const ko = await liveClubReader(
      fake(() => res(500, {})),
      { wantPdf: () => true },
    ).read({ login: "a", password: "b" });
    expect(ko.pdfs).toEqual([]);
    expect(ko.skipped).toEqual([{ ref: "9001", reason: "Fiche PDF refusée par le Club (code 500)" }]);
    expect(ko.pdfMissing).toEqual({
      "9001": "Fiche PDF refusée par le Club (code 500)",
      "9004": CLUB_PDF_ABSENT,
    });
    expect(r.pdfMissing).toEqual({ "9004": CLUB_PDF_ABSENT });
  });
  it("octets de la fiche : brut, précédé d'octets, ou en base64 dans un JSON", () => {
    const pdf = new TextEncoder().encode("%PDF-1.7 fiche");
    expect(clubPdfBytes(pdf)).toEqual(pdf);
    expect(clubPdfBytes(new Uint8Array([0xef, 0xbb, 0xbf, ...pdf]))).toEqual(pdf);
    const b64 = Buffer.from(pdf).toString("base64");
    expect(clubPdfBytes(new TextEncoder().encode(JSON.stringify({ file: b64 })))).toEqual(pdf);
    expect(clubPdfBytes(new TextEncoder().encode(`"${b64}"`))).toEqual(pdf);
    expect(clubPdfBytes(new TextEncoder().encode('{"message":"erreur"}'))).toBeNull();
    expect(clubPdfBytes(new Uint8Array())).toBeNull();
  });
});

describe("C04-250 et C04-251 : mouvement annoncé à l'équipe, historique lisible", () => {
  const plain = (s: string | undefined) => s?.replace(/\s/g, " ");
  const g = clubGroupSchema.parse({ ...base, day: "2027-01-21", time: "19:30", pax: 46, freePax: 0 });
  const ev = (
    kind: "creation" | "modification" | "annulation" | "reprise",
    group = g,
    changes = diffGroups(base, base),
  ) => ({
    id: "id-1",
    kind,
    group,
    changes,
  });
  it("une annulation dit le jour, les personnes et le planning", () => {
    const a = groupAlert([ev("annulation")], "2026-12-26")!;
    expect(plain(a.title)).toBe("Groupe annulé : jeu. 21 janv., 46 personnes");
    expect(a.body).toBe("Agence Exemple · Groupe Alpha. Il n'est plus compté au planning.");
    expect(a.groupId).toBe("id-1");
  });
  it("une modification dit l'ancien et le nouveau ; un prix seul ne dérange personne et n'est jamais cité", () => {
    const moved = { ...g, day: "2027-01-22", pax: 40, totalTtc: "1530.00" };
    const a = groupAlert([ev("modification", moved, diffGroups(g, moved))], "2026-12-26")!;
    expect(plain(a.body)).toContain(
      "Date : ven. 22 janv. 2027 au lieu de jeu. 21 janv. 2027 ; Personnes : 40 au lieu de 46.",
    );
    expect(a.body).not.toContain("530");
    const price = { ...g, totalTtc: "1530.00" };
    expect(groupAlert([ev("modification", price, diffGroups(g, price))], "2026-12-26")).toBeNull();
  });
  it("plusieurs groupes : une seule alerte ; groupe passé ou reçu déjà annulé : silence", () => {
    const a = groupAlert(
      [ev("creation"), ev("annulation"), ev("creation"), ev("reprise"), ev("creation")],
      "2026-12-26",
    )!;
    expect(a.title).toBe("5 groupes du Club à regarder");
    expect(plain(a.body)).toMatch(/^Nouveau : jeu. 21 janv., 46 personnes ; .* ; et 2 autres$/);
    expect(a.groupId).toBeNull();
    expect(groupAlert([ev("annulation")], "2027-01-22")).toBeNull();
    expect(groupAlert([ev("creation", { ...g, state: "annulee" })], "2026-12-26")).toBeNull();
  });
  it("un groupe avancé à une date passée ou repoussé reste annoncé", () => {
    const past = { ...g, day: "2026-12-20" };
    expect(groupAlert([ev("modification", past, diffGroups(g, past))], "2026-12-26")).not.toBeNull();
  });
  it("historique : date, heure, montants et arrivées en français", () => {
    expect(plain(changeText("totalTtc", "1428.00"))).toBe("1 428,00 €");
    expect(plain(changeText("day", "2026-12-16"))).toBe("mer. 16 déc. 2026");
    expect(changeText("time", "11:45")).toBe("11 h 45");
    expect(changeText("arrivals", "24 pers. 11:45→13:15")).toBe("24 pers. 11 h 45 à 13 h 15");
    expect(changeText("pax", null)).toBe("—");
    expect(changeText("menu", "Tarte")).toBe("Tarte");
  });
});
