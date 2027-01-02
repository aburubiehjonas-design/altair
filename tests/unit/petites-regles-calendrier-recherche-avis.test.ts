/**
 * Petites règles que nul essai ne tenait (tour 202, deuxième tirage) : dates, recherche, avis, notifications, réponses
 * abîmées des services externes. Chaque résultat attendu est calculé à la main ou vient d'une source publique citée.
 */
import { describe, expect, it, vi } from "vitest";
import webpush from "web-push";
import { sameStop } from "@/lib/admin/accidents";
import { depreciationSchedule } from "@/lib/admin/assets";
import { RETENTION_RULES, buildDeadlines, deadlinesToIcs } from "@/lib/admin/calendar";
import { proposedNextDue } from "@/lib/admin/registers";
import { siretStillFits } from "@/lib/administratif/directory";
import { divide, minus, plus } from "@/lib/administratif/objectives";
import { keyId } from "@/lib/auth/secret-box";
import { base32Encode } from "@/lib/auth/totp";
import { DOC_CATEGORIES, docCategoryLabel } from "@/lib/business-docs/rules";
import { aDemenage } from "@/lib/compliance/demenagement";
import { easterSunday } from "@/lib/forecast/calendar";
import { dueAlready, yearTooFar } from "@/lib/format/echeance-loin";
import { displayName } from "@/lib/format/lieu";
import { montantsDuFichier } from "@/lib/format/milliers";
import { easterDay } from "@/lib/google-posts/rules";
import { getLocalPost, listLocalPosts, type GoogleFetcher } from "@/lib/google/business";
import { mapFicheEdit } from "@/lib/google/fiche-edit";
import { fromAllergens } from "@/lib/home/todo-suivi";
import { extractPriceRows, isNewer } from "@/lib/imports/price-list";
import { RecipeFileError, readRecipeFile } from "@/lib/imports/recipe-file";
import { articlesFromProducts, articlesFromReferences } from "@/lib/imports/supplier-file";
import { sendPush } from "@/lib/notify/push";
import { pennylaneList } from "@/lib/pennylane/client";
import { parseDiagnostic } from "@/lib/pennylane/diagnostic";
import { privacyNoticeTemplate, type TemplateFacts } from "@/lib/privacy/templates";
import { parseParisEvents } from "@/lib/public-data/paris-events";
import { periodLabel } from "@/lib/reports/period";
import { combinedRating, ratingFromApi } from "@/lib/reputation/platforms";
import { citedRatings } from "@/lib/reputation/reply-safety";
import { themeStats } from "@/lib/reputation/rules";
import { channelProof } from "@/lib/reservations/consent-proof";
import { BOOKING_PARTNERS, isBookingPartner } from "@/lib/reservations/partners";
import { editDistance } from "@/lib/search/suggest";
import { openingHours } from "@/lib/seo/rules";
import { inspectMp4 } from "@/lib/social/mp4";
import { parisInstant } from "@/lib/social/rules";
import { findOccupationalHealth } from "@/lib/structure/labour-directory";
import { tinyMp4 } from "../fixtures/mp4";

describe("Dates et échéances", () => {
  it("Pâques : les dates publiées, dans la prévision comme dans les actualités", () => {
    // Années choisies pour couvrir les deux mois et les cas rares du calcul (1954, 1981, 2049).
    const dates = {
      1954: "04-18",
      1981: "04-19",
      2024: "03-31",
      2025: "04-20",
      2026: "04-05",
      2027: "03-28",
      2028: "04-16",
      2029: "04-01",
      2030: "04-21",
      2031: "04-13",
      2032: "03-28",
      2035: "03-25",
      2038: "04-25",
      2049: "04-18",
    };
    for (const [an, jour] of Object.entries(dates)) {
      expect(easterSunday(Number(an))).toBe(`${an}-${jour}`);
      expect(easterDay(Number(an))).toBe(`${an}-${jour}`);
    }
  });

  it("heure de Paris le jour du changement d'heure", () => {
    const utc = (jour: string, heure: string) => parisInstant(jour, heure).toISOString().slice(0, 16);
    expect(utc("2027-01-14", "12:00")).toBe("2027-01-14T11:00");
    expect(utc("2027-07-14", "12:00")).toBe("2027-07-14T10:00");
    // Le 28 mars 2027, 2 h devient 3 h.
    expect(utc("2027-03-28", "01:30")).toBe("2027-03-28T00:30");
    expect(utc("2027-03-28", "03:30")).toBe("2027-03-28T01:30");
    expect(utc("2027-10-31", "04:00")).toBe("2027-10-31T03:00");
  });

  it("deux arrêts forment un seul accident quand trois jours au plus les séparent, dans les deux sens", () => {
    const a = { from: "2026-03-02", to: "2026-03-07" };
    const le = (d: string) => ({ from: d, to: d });
    expect([sameStop(a, le("2026-03-11")), sameStop(le("2026-03-11"), a)]).toEqual([true, true]);
    expect([sameStop(a, le("2026-03-12")), sameStop(le("2026-03-12"), a)]).toEqual([false, false]);
    expect([sameStop(a, le("2026-02-26")), sameStop(a, le("2026-02-25"))]).toEqual([true, false]);
  });

  it("bien vendu après la fin de l'amortissement : le tableau s'arrête à la fin prévue", () => {
    const bien = { acquiredOn: "2026-01-01", amountHt: "3600", usefulLifeMonths: 36 };
    const attendu = depreciationSchedule(bien);
    expect(attendu.map((l) => l.netBookValue)).toEqual(["2400.00", "1200.00", "0.00"]);
    expect(depreciationSchedule({ ...bien, disposedOn: "2031-05-01" })).toEqual(attendu);
  });

  it("calendrier exporté : une échéance dure un jour ; la liasse dit la bonne règle", () => {
    const pour = (fiscalYearEndMonth: number) =>
      buildDeadlines(
        [
          {
            id: "c1",
            name: "Soleil SAS",
            settings: { fiscalYearEndMonth, corporateTax: true, dsnDay: null },
            headcount: 0,
            employed: 0,
            establishments: [],
          },
        ],
        "2026-12-01",
        "2027-11-30",
      ).deadlines;
    const liasse = (m: number) => pour(m).find((d) => d.kind === "liasse")!.detail;
    expect(liasse(12)).toContain("fixée chaque année");
    expect(liasse(6)).toBe("Dans les 3 mois qui suivent la clôture.");
    const cfe = pour(12).filter((d) => d.kind === "cfe");
    const ics = deadlinesToIcs([{ ...cfe[0]!, date: "2026-12-31" }], new Date("2026-12-30T10:00:00Z"));
    expect(ics).toContain("DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101\r\n");
  });

  it("durées de conservation : le nombre calculé est celui qui est écrit", () => {
    const ecrites = RETENTION_RULES.filter((r) => r.years && /^\d+ ans/.test(r.duration));
    expect(ecrites.length).toBeGreaterThan(4);
    for (const r of ecrites) expect([r.code, `${r.years} ans`]).toEqual([r.code, /^\d+ ans/.exec(r.duration)![0]]);
  });

  it("extincteurs : manipulation proposée un an plus tard", () => {
    expect(proposedNextDue("exercice_incendie", "manipulation_extincteurs", "2026-01-10")).toBe("2027-01-10");
  });

  it("année tapée de travers : dite au-delà de la durée admise, jamais avant", () => {
    expect(yearTooFar("2026-12-30", "2027-12-30", 1)).toBeNull();
    expect(yearTooFar("2026-12-30", "2027-12-31", 1)).toContain("31/12/2027 est trop loin (un an au plus)");
    expect(yearTooFar("2026-12-30", "2062-01-15", 5)).toContain("15/01/2062 est trop loin (5 ans au plus)");
    expect(dueAlready([null, undefined, "2027-01-01"], "2026-12-30")).toBe("");
    expect(dueAlready(["2025-03-02", null, "2024-05-06"], "2026-12-30")).toContain("déjà passée (06/05/2024)");
  });

  it("période écrite : un jour, un mois entier, un intervalle", () => {
    const p = (from: string, to: string) => periodLabel({ from, to });
    expect(p("2026-12-30", "2026-12-30")).toBe("le 30/12/2026");
    expect(p("2026-12-01", "2026-12-31")).toMatch(/^décembre 2026$/i);
    expect(p("2026-12-01", "2026-12-30")).toBe("du 01/12/2026 au 30/12/2026");
  });
});

describe("Noms, nombres et recherche", () => {
  it("fautes de frappe : distance entre deux mots", () => {
    const d = (a: string, b: string, max = 9) => editDistance(a, b, max);
    expect([d("tarte", "tarte"), d("tarte", "trate"), d("tarte", "tarde"), d("metro", "metr")]).toEqual([0, 1, 1, 1]);
    expect([d("chat", "chien"), d("a", "abcd"), d("ab", "ba"), d("abc", "cab")]).toEqual([3, 3, 1, 2]);
    // Au-delà du maximum, « trop loin » suffit.
    expect([d("a", "abcd", 2), d("chat", "chien", 1), d("a", "abc", 2)]).toEqual([3, 2, 2]);
  });

  it("nom écrit tout en capitales : majuscule après l'apostrophe", () => {
    expect(displayName("L'ATELIER D'OSCAR")).toBe("L'Atelier d'Oscar");
    expect(displayName("AUBERGE DE L'ORME")).toBe("Auberge de l'Orme");
  });

  it("point des milliers dans un fichier qui écrit ses centimes avec une virgule", () => {
    const lire = montantsDuFichier(["1.234,50", "12,00"]);
    expect(["1.500", "12", "12,50"].map(lire)).toEqual(["1500", "12", "12,50"]);
  });

  it("société trouvée par SIRET : même nom ou nom contenu dans l'autre", () => {
    expect(siretStillFits("Boulangerie Paul", "Paul")).toBe(true);
    expect(siretStillFits("Paul", "Boulangerie Paul")).toBe(true);
    expect(siretStillFits("Paul", "Martin")).toBe(false);
  });

  it("adresse corrigée ou locaux changés", () => {
    const lieu = (addressLine: string, postalCode = "75018", city = "Paris") => ({ addressLine, postalCode, city });
    expect(aDemenage(lieu("12 rue Lepic"), lieu("12 rue Lepik"))).toBe(false);
    expect(aDemenage(lieu("12 rue Lepic"), lieu("12 bis rue Lepic"))).toBe(false);
    expect(aDemenage(lieu("12 rue Lepic"), lieu("45 rue Lepic"))).toBe(true);
    expect(aDemenage(lieu("12 rue Lepic"), lieu("12 rue Damrémont"))).toBe(true);
    expect(aDemenage(lieu("12 rue Lepic"), lieu("12 rue Lepic", "69001", "Lyon"))).toBe(true);
  });

  it("écarts et parts : une valeur absente reste absente, on ne divise pas par zéro", () => {
    expect([minus("10", "2.5"), minus(null, "1"), minus("1", null)]).toEqual(["7.50", null, null]);
    expect([plus("10", "2.5"), plus(null, "1"), plus("1", null)]).toEqual(["12.50", "1", "1"]);
    expect([divide("10", "4"), divide("10", 0), divide(null, 4), divide("10", null)]).toEqual([
      "2.50",
      null,
      null,
      null,
    ]);
  });

  it("chaque sorte de document garde son nom ; un code inconnu s'affiche tel quel", () => {
    for (const c of DOC_CATEGORIES) expect(docCategoryLabel(c.code)).toBe(c.label);
    expect(docCategoryLabel("autre-chose")).toBe("autre-chose");
  });

  it("codes et empreintes : valeurs de référence publiques", () => {
    // RFC 4648, section 10 (sans signe « = »).
    expect(["f", "fo", "foo", "foob", "fooba", "foobar"].map((t) => base32Encode(Buffer.from(t)))).toEqual([
      "MY",
      "MZXQ",
      "MZXW6",
      "MZXW6YQ",
      "MZXW6YTB",
      "MZXW6YTBOI",
    ]);
    // SHA-256 de 32 octets à zéro : 66687aadf862bd77…
    expect(keyId(Buffer.alloc(32))).toBe("66687aad");
  });

  it("allergènes à compléter : trois minutes par plat, une demi-heure au plus", () => {
    const plats = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Plat ${i}`, undeclared: ["Farine"] }));
    expect([1, 3, 12].map((n) => fromAllergens(plats(n))[0]!.minutes)).toEqual([3, 9, 30]);
  });
});

describe("Tarifs et fiches importés", () => {
  it("deux colonnes de prix : la période la plus récente l'emporte", () => {
    const plusRecent = [
      ["Prix 01/01/2027", "Tarif 2026"],
      ["Tarif 2026", "Tarif 2025"],
      ["Prix 15/12/2026", "Prix 01/12/2026"],
      ["Prix janvier", "Prix décembre"],
      ["Prix S2", "Prix S51"],
    ] as const;
    for (const [neuf, ancien] of plusRecent) {
      expect([neuf, isNewer(neuf, ancien)]).toEqual([neuf, true]);
      expect([ancien, isNewer(ancien, neuf)]).toEqual([ancien, false]);
    }
  });

  it("« Article | Description » : un code n'est pas un nom, un vrai nom le reste", () => {
    const lire = (a: string, b: string) => {
      const [r] = extractPriceRows([
        ["Article", "Description", "Prix HT"],
        [a, "Sac de 5 kg", "2,00"],
        [b, "Boîte", "3,00"],
      ]).rows;
      return [r!.ref, r!.name];
    };
    expect(lire("100234", "100235")).toEqual(["100234", "Sac de 5 kg"]);
    expect(lire("Farine", "Sucre")[1]).toBe("Farine");
  });

  it("export « produits » : ligne incomplète laissée de côté, TVA de la bonne ligne", () => {
    const lus = articlesFromProducts([
      ["Fournisseur", "Produit", "Conditionnement", "Prix HT", "TVA"],
      ["Maison A", "Farine", "kg", "2,00", "5,5 %"],
      ["", "Sucre", "kg", "3,00", "5,5 %"],
      ["Maison A", "Sel", "kg", "", "5,5 %"],
      ["Maison A", "Vin rouge", "Bouteille · 75 cl", "8,00", "20 %"],
    ]);
    expect(lus.map((l) => [l.name, l.unitPriceHt, Number(l.vat)])).toEqual([
      ["Farine", "2.000000", 0.055],
      ["Vin rouge", "8.000000", 0.2],
    ]);
    expect(articlesFromReferences([["Produit", "Prix HT"]])).toEqual([]);
  });

  it("fichier de recettes illisible : le refus est dit dans les mots des recettes", () => {
    expect(() => readRecipeFile("recettes.xlsx", new Uint8Array([1, 2, 3]))).toThrow(RecipeFileError);
  });
});

describe("Avis, réservations et services externes", () => {
  it("note reçue d'une plateforme : de 1 à 5 compris, sinon absente", () => {
    expect([1, 4.26, 5, 0.9, 5.1, Number.NaN].map(ratingFromApi)).toEqual(["1.0", "4.3", "5.0", null, null, null]);
  });

  it("note moyenne : pondérée par le nombre d'avis", () => {
    expect(
      combinedRating([
        { rating: "4.0", count: 1 },
        { rating: "4.0", count: 1 },
        { rating: null, count: 9 },
      ]),
    ).toEqual({ rating: "4.0", count: 2, platforms: 2 });
    // (5 × 3 + 3 × 1) ÷ 4 = 4,5.
    expect(
      combinedRating([
        { rating: "5.0", count: 3 },
        { rating: "3.0", count: 1 },
      ])?.rating,
    ).toBe("4.5");
  });

  it("notes citées en lettres, en français et en anglais", () => {
    expect(citedRatings("Merci pour vos cinq étoiles")).toEqual([5]);
    expect(citedRatings("Thank you for the five stars")).toEqual([5]);
    expect(citedRatings("Only three stars")).toEqual([3]);
  });

  it("thèmes des avis : un seul avis suffit, un thème absent n'apparaît pas", () => {
    const s = themeStats([
      { rating: 1, text: "Service très lent." },
      { rating: 5, text: " " },
    ]);
    expect(s.analysed).toBe(1);
    expect(s.themes.length).toBeGreaterThan(0);
    expect(s.themes.every((t) => t.count === 1 && t.negative === 1 && t.positive === 0)).toBe(true);
  });

  it("preuve d'accord : chaque canal rend la sienne", () => {
    const [a, b, c] = [1, 2, 3].map((j) => new Date(`2026-12-0${j}T10:00:00Z`)) as [Date, Date, Date];
    const client = {
      consentEmailAt: a,
      consentEmailSource: null,
      consentSmsAt: b,
      consentSmsSource: null,
      consentWhatsappAt: c,
      consentWhatsappSource: null,
    };
    expect((["email", "sms", "whatsapp"] as const).map((x) => channelProof(client, x).at)).toEqual([a, b, c]);
  });

  it("plateformes de réservation reconnues", () => {
    for (const p of BOOKING_PARTNERS) expect(isBookingPartner(p.code)).toBe(true);
    expect(isBookingPartner("inconnue")).toBe(false);
  });

  it("horaires d'une soirée qui finit après minuit : réunis avec le service qui la chevauche", () => {
    const s = (firstTime: string, lastTime: string, durationMinutes: number) =>
      ({ weekdays: [5], firstTime, lastTime, durationMinutes }) as never;
    expect(openingHours([s("18:00", "22:00", 60), s("19:00", "00:30", 90)])).toEqual([
      { day: 5, opens: "18:00", closes: "02:00" },
    ]);
    expect(openingHours([s("12:00", "14:00", 60), s("19:00", "22:00", 60)])).toHaveLength(2);
  });

  it("date d'ouverture en janvier lue sur Google, date impossible ignorée", () => {
    const lue = (openingDate: object) =>
      mapFicheEdit({ title: "T", openInfo: { status: "OPEN", openingDate } }).openingDate;
    expect(lue({ year: 2021, month: 1 })).toBe("2021-01");
    expect(lue({ year: 2021, month: 1, day: 31 })).toBe("2021-01-31");
    expect(lue({ year: 2021, month: 2, day: 30 })).toBe("");
  });

  it("actualités Google : identifiant vérifié avant tout appel, cinq pages au plus", async () => {
    let appels = 0;
    const f: GoogleFetcher = async () => {
      appels++;
      return { status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ nextPageToken: "x" }) };
    };
    await expect(getLocalPost("t", "n'importe quoi", f)).rejects.toThrow("Actualité Google invalide.");
    expect(appels).toBe(0);
    await listLocalPosts("t", "accounts/1/locations/2", f);
    expect(appels).toBe(5);
  });

  it("Pennylane : un élément vide dans une liste est ignoré", async () => {
    const f = async () => ({
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify({ items: [null, { id: 1 }, "x"], has_more: false }),
    });
    expect(await pennylaneList("jeton", "/suppliers", f as never)).toEqual({ items: [{ id: 1 }], truncated: false });
    const ok = { code: "a", status: "ok" };
    expect(parseDiagnostic({ at: "2026-12-30", checks: [null, ok, { code: "b" }] })?.checks).toEqual([ok]);
  });

  it("événement proche : le nom du lieu est gardé en entier", () => {
    const evenement = {
      id: 1,
      title: "Concert",
      date_start: "2027-01-08T18:00:00Z",
      date_end: "2027-01-08T21:00:00Z",
      address_name: "Salle Exemple",
      lat_lon: { lat: 48.86, lon: 2.35 },
    };
    const lus = parseParisEvents(
      { results: [evenement, { ...evenement, lat_lon: { lat: 48.88, lon: 2.35 } }] },
      48.86,
      2.35,
    );
    expect(lus.map((e) => [e.venue, e.distanceM])).toEqual([["Salle Exemple", 0]]);
  });

  it("service de santé au travail : rien n'est demandé sans code postal ou avec un nom trop court", async () => {
    const jamais = vi.fn();
    expect(await findOccupationalHealth("ab", "75018", jamais)).toBeNull();
    expect(await findOccupationalHealth("Santé Paris", null, jamais)).toBeNull();
    expect(jamais).not.toHaveBeenCalled();
  });

  it("vidéo dont l'index ne dit pas la durée : le problème est dit", () => {
    const b = tinyMp4(5, true);
    const mvhd = Buffer.from(b).indexOf("mvhd");
    // Unité de temps à zéro : 12 octets après le début du contenu.
    b.fill(0, mvhd + 4 + 12, mvhd + 4 + 16);
    expect(inspectMp4(b)).toMatchObject({ ok: false, problem: "Durée de la vidéo illisible." });
  });

  it("notice d'information : le désabonnement est dit aux clients seulement", () => {
    const f = { organization: "Test", establishments: [], generatedOn: "2026-12-30" } as unknown as TemplateFacts;
    expect(privacyNoticeTemplate(f, "client")).toContain("lien de désabonnement");
    expect(privacyNoticeTemplate(f, "salarie")).not.toContain("lien de désabonnement");
  });

  it("abonnement aux alertes disparu (404 ou 410) : à retirer ; une panne : à garder", async () => {
    vi.stubEnv("ALTAIR_PUSH_TRANSPORT", "");
    const envoi = vi.spyOn(webpush, "sendNotification");
    const cible = { endpoint: "https://fcm.googleapis.com/fcm/send/x", p256dh: "a", auth: "b" };
    const essai = async (statusCode: number) => {
      envoi.mockRejectedValueOnce(Object.assign(new Error("refus"), { statusCode }));
      const r = await sendPush(
        cible as never,
        {} as never,
        { publicKey: "", privateKey: "" },
        "mailto:essai@exemple.fr",
      );
      return r.ok ? null : r.gone;
    };
    expect([await essai(404), await essai(410), await essai(500), await essai(429)]).toEqual([
      true,
      true,
      false,
      false,
    ]);
    envoi.mockRestore();
    vi.unstubAllEnvs();
  });
});
