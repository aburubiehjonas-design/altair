/**
 * Petites règles que nul essai ne tenait (tour 202) : accidents, calendrier fiscal, échéances, mots de passe, commandes
 * proposées, groupes, recettes, Google, référencement, réseaux sociaux. Chaque résultat attendu est calculé à la main.
 */
import { describe, expect, it } from "vitest";
import { accidentStopsOf } from "@/lib/admin/accidents";
import { buildDeadlines } from "@/lib/admin/calendar";
import { euros } from "@/lib/administratif/objectives";
import { reminderText } from "@/lib/administratif/echeances";
import { isTooCommon } from "@/lib/auth/mot-de-passe-facile";
import { reorderAmount } from "@/lib/automations/rules";
import { dueLabel } from "@/lib/business-docs/rules";
import { duerpChanges } from "@/lib/compliance/duerp";
import { changedFields } from "@/lib/compliance/journal-labels";
import { postingApplies, type PostingModel } from "@/lib/compliance/postings";
import { D } from "@/lib/finance";
import { MAX_RECIPE_DEPTH, type GraphRecipe } from "@/lib/finance/recipe-graph";
import { apercu } from "@/lib/format/apercu";
import { refusEnFrancais } from "@/lib/format/refus-saisie";
import { photoSubject, postProblems } from "@/lib/google-posts/rules";
import { GoogleError, peutEtreFait } from "@/lib/google/business";
import { buildFichePatch, mapFicheEdit } from "@/lib/google/fiche-edit";
import { clubGroupSchema, parseClubDate, vatSummary } from "@/lib/groups/club";
import { fromMySignatures } from "@/lib/home/todo-waiting";
import { groupRequestedMail } from "@/lib/mail/messages";
import { NUTRIENTS, computeNutrition } from "@/lib/public-data/ciqual";
import { archiveWarning } from "@/lib/recipes/archive-warning";
import { planFrom } from "@/lib/recipes/last-plan";
import { recipeNutrition } from "@/lib/recipes/nutrition";
import { doneOf } from "@/lib/recipes/sheet-progress";
import { sameYearsBack } from "@/lib/reports/period";
import { pickQrPlatform } from "@/lib/reputation/platforms";
import { parsePolicyInput } from "@/lib/reputation/rules";
import { periodGroup } from "@/lib/search/days";
import { detectListings } from "@/lib/seo/directories";
import { keywordPlan } from "@/lib/seo/keyword-plan";
import { openingHours } from "@/lib/seo/rules";
import { discoverAccount, type MetaFetcher } from "@/lib/social/meta";
import { reelAdvice } from "@/lib/social/mp4";
import { geocodeAddress } from "@/lib/structure/address-directory";
import { parseDirectoryResponse } from "@/lib/structure/company-directory";
import { mp4Track } from "../fixtures/mp4";

describe("Administratif et société", () => {
  it("jours d'arrêt réunis : trois jours d'écart au plus, chaque salarié et chaque sorte d'accident à part", () => {
    const jour = (employeeId: string, date: string, kind = "accident_travail", h = 10) => ({
      employeeId,
      kind: kind as "accident_travail" | "accident_trajet",
      date,
      notedAt: new Date(`${date}T${h}:00:00Z`),
    });
    const arrets = accidentStopsOf([
      jour("a", "2026-03-12"),
      jour("a", "2026-03-02"),
      jour("b", "2026-03-03"),
      jour("a", "2026-03-03"),
      jour("a", "2026-03-07"),
      jour("a", "2026-03-08", "accident_trajet"),
    ]);
    expect(arrets.map((s) => [s.employeeId, s.kind, s.from, s.to])).toEqual([
      ["a", "accident_travail", "2026-03-02", "2026-03-07"],
      ["b", "accident_travail", "2026-03-03", "2026-03-03"],
      ["a", "accident_trajet", "2026-03-08", "2026-03-08"],
      ["a", "accident_travail", "2026-03-12", "2026-03-12"],
    ]);
  });

  it("exercice clos le 30 juin : solde de l'impôt le 15 octobre, liasse dans les trois mois", () => {
    const { deadlines } = buildDeadlines(
      [
        {
          id: "c1",
          name: "Soleil SAS",
          settings: { fiscalYearEndMonth: 6, corporateTax: true, dsnDay: null },
          headcount: 0,
          employed: 0,
          establishments: [],
        },
      ],
      "2026-07-01",
      "2027-06-30",
    );
    const le = (debut: string) => deadlines.filter((d) => d.title.startsWith(debut)).map((d) => d.date);
    expect(le("Solde de l'impôt")).toEqual(["2026-10-15"]);
    expect(le("Acompte n°")).toEqual(["2026-09-15", "2026-12-15", "2027-03-15", "2027-06-15"]);
    expect(deadlines.filter((d) => d.kind === "liasse").map((d) => d.date)).toEqual(["2026-09-30"]);
  });

  it("exercice clos le 31 décembre : solde le 15 mai suivant, au nom du bon exercice", () => {
    const { deadlines } = buildDeadlines(
      [
        {
          id: "c1",
          name: "Soleil SAS",
          settings: { fiscalYearEndMonth: 12, corporateTax: true, dsnDay: null },
          headcount: 0,
          employed: 0,
          establishments: [],
        },
      ],
      "2027-01-01",
      "2027-12-31",
    );
    expect(deadlines.filter((d) => d.title.startsWith("Solde")).map((d) => [d.date, d.title])).toEqual([
      ["2027-05-15", "Solde de l'impôt sur les sociétés (exercice clos le 31 décembre 2026)"],
    ]);
  });

  it("journal : une écriture technique n'est pas une information changée", () => {
    const avant = { id: "1", organizationId: "o", createdAt: "a", updatedAt: "a", updatedBy: "x", name: "Avant" };
    const apres = { id: "2", organizationId: "p", createdAt: "b", updatedAt: "b", updatedBy: "y", name: "Avant" };
    expect(changedFields(avant, apres)).toEqual({ names: [], more: 0 });
    expect(changedFields(avant, { ...apres, name: "Après" }).names).toHaveLength(1);
  });

  it("le jour même du préavis, il est encore temps de l'envoyer", () => {
    const on = "2027-01-12";
    expect(reminderText({ kind: "preavis", days: 0, on })).toBe("préavis à envoyer au plus tard le 12/01/2027");
    expect(reminderText({ kind: "preavis", days: -1, on })).toBe("date de préavis passée le 12/01/2027");
    expect(reminderText({ kind: "echeance", days: 0, on })).toBe("expire aujourd'hui");
    expect(reminderText({ kind: "echeance", days: -1, on })).toBe("expiré depuis le 12/01/2027");
  });

  it("montant à l'euro : zéro reste zéro, un négatif garde son signe, une absence est dite", () => {
    expect([null, "0", "0.40", "1.00", "-1234.5", "118600.49"].map(euros)).toEqual([
      "Donnée manquante",
      "0\u00a0€",
      "0\u00a0€",
      "1\u00a0€",
      "−1\u202f235\u00a0€",
      "118\u202f600\u00a0€",
    ]);
  });

  it("échéance : singulier et pluriel", () => {
    expect([-2, -1, 0, 1, 2].map((d) => dueLabel("soon", d))).toEqual([
      "Échue depuis 2 jours",
      "Échue depuis 1 jour",
      "Échéance aujourd'hui",
      "Échéance dans 1 jour",
      "Échéance dans 2 jours",
    ]);
  });

  it("unité du DUERP renommée : retrouvée par ses risques, pas retirée puis ajoutée", () => {
    const risque = (situation: string) => ({
      hazard: "chute",
      situation,
      existingMeasures: null,
      gravity: 2,
      probability: 2,
      plannedAction: null,
      actionOwner: null,
      actionDue: null,
      actionStatus: null,
    });
    const unite = (name: string, situation: string) => ({
      name,
      description: null,
      headcount: null,
      risks: [risque(situation)],
    });
    expect(
      duerpChanges(
        [unite("Salle", "Sol mouillé"), unite("Cuisine", "Friteuse")],
        [unite("Salle", "Sol mouillé"), unite("Cuisine chaude", "Friteuse")],
      ),
    ).toEqual([{ kind: "modification", what: "Unité Cuisine chaude", points: ["renommée, avant « Cuisine »"] }]);
  });

  it("affiche liée à l'effectif : due au seuil et quand l'effectif est inconnu", () => {
    const affiche = (level: string, minHeadcount?: number) => ({ legal: { level, minHeadcount } }) as PostingModel;
    const cse = affiche("effectif", 11);
    expect([10, 11, null].map((n) => postingApplies(cse, n))).toEqual([false, true, true]);
    expect(postingApplies(affiche("effectif"), 1)).toBe(true);
    expect(postingApplies(affiche("obligatoire", 11), 1)).toBe(true);
  });

  it("annuaire des sociétés sans SIREN : les neuf premiers chiffres du SIRET", () => {
    const siret = "12345678900012";
    const lu = parseDirectoryResponse({ results: [{ siege: { siret } }] }, siret, "2026-12-30");
    expect(lu?.siren).toBe("123456789");
  });

  it("adresse très longue : seul le début part, dès le premier caractère", async () => {
    let demande = "";
    const repond = async (url: string) => {
      demande = new URL(url).searchParams.get("q")!;
      return { ok: true, status: 200, json: async () => ({ features: [] }) };
    };
    expect(await geocodeAddress(`12 rue de Rivoli ${"x".repeat(300)}`, repond as never)).toBeNull();
    expect(demande).toHaveLength(200);
    expect(demande.startsWith("12 rue de Rivoli x")).toBe(true);
  });

  it("documents à signer : trois minutes chacun", () => {
    expect(fromMySignatures([{ title: "A" }, { title: "B" }, { title: "C" }])[0]).toMatchObject({
      minutes: 9,
      title: "3 documents à signer pour vous",
    });
    expect(fromMySignatures([])).toEqual([]);
  });
});

describe("Saisie et textes", () => {
  it("mot de passe tapé colonne par colonne : refusé sur un clavier AZERTY comme sur un QWERTY", () => {
    expect(isTooCommon("aqwzsxedcrfv")).toBe(true);
    // Suite d'un clavier QWERTY seulement : le « m » est ailleurs sur un AZERTY.
    expect(isTooCommon("yhnujmikolp")).toBe(true);
    expect(isTooCommon("trefle-valise-orage")).toBe(false);
  });

  it("aperçu coupé entre deux mots, au caractère si le dernier mot est très long", () => {
    expect(apercu("Un bon petit plat", 14)).toBe("Un bon petit…");
    expect(apercu("a bcdefghijkl mno", 10)).toBe("a bcdefghi…");
    expect(apercu("Un bon petit plat", 17)).toBe("Un bon petit plat");
  });

  it("liste trop courte : le nombre à choisir est dit", () => {
    const refus = (minimum: number) => refusEnFrancais({ code: "too_small", origin: "array", minimum, input: [] });
    expect(refus(2)).toContain("Choisissez au moins 2 éléments.");
    expect(refus(1)).toContain("Choisissez au moins un élément.");
  });

  it("demande de groupe : une personne au singulier", () => {
    const texte = (guests: number) =>
      groupRequestedMail({ name: "Léa", restaurant: "Test", kind: "Privatisation", guests, day: null, sender: "S" })
        .text;
    expect(texte(1)).toContain("- 1 personne\n");
    expect(texte(2)).toContain("- 2 personnes\n");
  });

  it("année d'avant : le 29 février d'une année bissextile, 2100 comprise", () => {
    const recul = (n: number) => sameYearsBack({ from: "2104-02-29", to: "2104-03-05" }, n).from;
    expect([1, 4, 8].map(recul)).toEqual(["2103-02-28", "2100-02-28", "2096-02-29"]);
  });

  it("recherche d'une période : pas de résultat financier sans les deux droits, ni pour une période à venir", () => {
    const liens = (phrase: string, droits: string[]) =>
      JSON.stringify(periodGroup(phrase, "2026-12-30", (p) => droits.includes(p)) ?? {}).includes(
        "/finance/mon-argent",
      );
    const deux = ["finance.view", "sales.view"];
    expect(liens("ventes semaine dernière", deux)).toBe(true);
    expect(liens("ventes semaine dernière", ["finance.view"])).toBe(false);
    expect(liens("ventes semaine dernière", ["sales.view"])).toBe(false);
    expect(liens("ventes semaine prochaine", deux)).toBe(false);
  });
});

describe("Achats, groupes et recettes", () => {
  it("commande proposée en colis entiers, jusqu'au stock cible", () => {
    const r = reorderAmount({ quantity: new D(2), minStock: new D(5), targetStock: new D(15), packSize: "6" });
    // Il manque 13 unités : trois colis de 6, soit 18.
    expect([r.units?.toFixed(), r.amount?.toFixed(), r.inPacks]).toEqual(["18", "3", true]);
  });

  it("TVA d'un groupe sans enfant payant, même si un prix enfant est écrit", () => {
    const g = {
      pax: 22,
      freePax: 2,
      childPax: 0,
      childFreePax: 0,
      childPrice: "15",
      vat10PerPax: "22.00",
      vat20PerPax: "6.00",
      divers10: null,
      divers20: null,
    };
    const s = vatSummary(g)!;
    // 20 personnes payantes : 440 € à 10 % (400 HT) et 120 € à 20 % (100 HT).
    expect([s.ttc10, s.ttc20, s.ht, s.vat].map((m) => m.toFixed())).toEqual(["440.00", "120.00", "500.00", "60.00"]);
    expect(vatSummary({ ...g, childPax: 1 })).toBeNull();
  });

  it("groupe : le nombre d'enfants est gardé, un nombre négatif refusé", () => {
    const g = {
      externalRef: "EX-1",
      day: "2027-01-19",
      time: "12:00",
      service: "dejeuner",
      state: "confirmee",
      pax: 30,
    };
    expect(clubGroupSchema.parse({ ...g, childPax: 3 }).childPax).toBe(3);
    expect(clubGroupSchema.parse(g).childPax).toBe(0);
    expect(clubGroupSchema.safeParse({ ...g, childPax: -1 }).success).toBe(false);
  });

  it("archiver un produit utilisé dans une ou deux fiches : accords", () => {
    expect(archiveWarning("Beurre", ["Tarte"])).toMatch(
      /^Archiver « Beurre » \? Utilisé dans 1 fiche technique : « Tarte »\. /,
    );
    expect(archiveWarning("Beurre", ["Tarte", "Sauce"])).toContain("dans 2 fiches techniques : « Tarte », « Sauce ».");
    expect(archiveWarning("Beurre", [])).toBeNull();
  });

  it("date d'un groupe : les douze mois en toutes lettres", () => {
    const mois = "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split(" ");
    expect(mois.map((m) => parseClubDate(`14 ${m} 2027`))).toEqual(
      mois.map((_, i) => `2027-${String(i + 1).padStart(2, "0")}-14`),
    );
  });

  it("couverts prévus : de 1 à 5 000, nombres entiers seulement", () => {
    const lus = planFrom([
      ["q_a", "5000"],
      ["q_b", "5001"],
      ["q_c", "0"],
      ["q_d", "2.5"],
      ["q_e", ["1", "9"]],
      ["page", "3"],
    ]);
    expect(lus).toEqual([
      { recipeId: "a", servings: 5000 },
      { recipeId: "e", servings: 1 },
    ]);
  });

  it("avancement gardé sur l'appareil : un contenu abîmé repart de zéro sans erreur", () => {
    for (const abime of [null, "null", "3", '"x"', "[]", "{", '{"f":null}', '{"f":{"at":"hier","done":[]}}'])
      expect(doneOf(abime, "f", 1000)).toEqual([]);
    expect(doneOf('{"f":{"at":900,"done":["a",2]}}', "f", 1000)).toEqual(["a"]);
  });

  it("valeurs nutritionnelles : sous-recettes jusqu'à la profondeur admise ; un poids nul ne se divise pas", () => {
    const valeurs = Object.fromEntries(NUTRIENTS.map((n) => [n, n === "kcal" ? "200" : "1"])) as never;
    const nul = computeNutrition([{ grams: "0", per100g: valeurs }], "2");
    expect(nul.per100g).toBeNull();
    expect(nul.perPortion?.kcal).toBe("0");

    const chaine = (n: number) => {
      const fiches = new Map<string, GraphRecipe>();
      for (let i = 1; i <= n; i++)
        fiches.set(`r${i}`, {
          id: `r${i}`,
          portions: "1",
          lines: [
            i === n
              ? { itemId: "i", quantity: "100", unit: "g" }
              : { subRecipeId: `r${i + 1}`, quantity: "1", unit: "portion" },
          ],
        } as never);
      return recipeNutrition("r1", fiches, new Map([["i", { unit: "kg", per100g: valeurs }]]));
    };
    expect(chaine(MAX_RECIPE_DEPTH)?.perPortion?.kcal).toBe("200");
    expect(chaine(MAX_RECIPE_DEPTH + 1)).toBeNull();
  });
});

describe("Google, référencement et réseaux sociaux", () => {
  const fiche = mapFicheEdit({
    title: "Le Bistrot",
    categories: { primaryCategory: { name: "categories/gcid:bistro", displayName: "Bistrot" } },
    labels: ["a"],
  });

  it("catégorie ou libellés changés : envoyés ; pareils : rien ne part", () => {
    expect(buildFichePatch(fiche, { labels: ["a", " a "] })).toBeNull();
    expect(buildFichePatch(fiche, { labels: ["a", " b"] })).toEqual({
      body: { labels: ["a", "b"] },
      updateMask: ["labels"],
    });
    const categories = { primary: "categories/gcid:restaurant", additional: ["categories/gcid:bar"] };
    expect(buildFichePatch(fiche, { categories })).toEqual({
      body: {
        categories: {
          primaryCategory: { name: "categories/gcid:restaurant" },
          additionalCategories: [{ name: "categories/gcid:bar" }],
        },
      },
      updateMask: ["categories"],
    });
  });

  it("panne de Google pendant une écriture : peut-être faite ; refus net : non", () => {
    expect(peutEtreFait(new GoogleError("coupure", null, true))).toBe(true);
    expect(peutEtreFait(new GoogleError("panne", 500, true))).toBe(true);
    expect(peutEtreFait(new GoogleError("panne", 503, true))).toBe(true);
    // Trop de demandes : Google n'a rien fait, un nouvel essai suffit.
    expect(peutEtreFait(new GoogleError("quota", 429, true))).toBe(false);
    expect(peutEtreFait(new GoogleError("refus", 500, false))).toBe(false);
    expect(peutEtreFait(new Error("autre"))).toBe(false);
  });

  it("titre d'un événement : 58 caractères passent, 59 sont refusés", () => {
    const problemes = (n: number) =>
      postProblems({
        topicType: "EVENT",
        summary: "Soirée musicale vendredi.",
        eventTitle: "a".repeat(n),
        eventStartDate: "2027-01-08",
        eventEndDate: "2027-01-08",
      } as never);
    expect(problemes(58)).toEqual([]);
    expect(problemes(59)).toEqual(["Titre de l'événement trop long (58 caractères au plus)."]);
  });

  it("titre de photo : ni trop court, ni trop long", () => {
    expect(photoSubject("Burger maison.jpg")).toBe("Burger maison");
    expect(photoSubject("Ab")).toBeNull();
    expect(photoSubject("Plat ".repeat(16).trim())).not.toBeNull();
    expect(photoSubject("Plat ".repeat(17).trim())).toBeNull();
  });

  it("QR des avis : un nombre inconnu compte pour zéro et passe avant un seul avis", () => {
    const c = (code: "google" | "tripadvisor", count: number | null, rating: string) => ({
      code,
      reviewUrl: "https://exemple.fr",
      inQr: true,
      count,
      rating,
    });
    expect(pickQrPlatform([c("google", 1, "3.0"), c("tripadvisor", null, "4.5")])?.code).toBe("tripadvisor");
    expect(pickQrPlatform([c("google", null, "4.5"), c("tripadvisor", 1, "3.0")])?.code).toBe("google");
    expect(pickQrPlatform([c("google", 1, "3.0"), c("tripadvisor", 1, "4.5")])?.code).toBe("google");
  });

  it("signature des réponses : refusée seulement avec un mot interdit", () => {
    expect(parsePolicyInput({ signature: "L'équipe", forbiddenWords: ["gratuit"] }).signature).toBe("L'équipe");
    expect(parsePolicyInput({ signature: " ", forbiddenWords: ["gratuit"] }).signature).toBeNull();
    expect(() => parsePolicyInput({ signature: "Café gratuit", forbiddenWords: ["gratuit"] })).toThrow(/signature/);
  });

  it("présence sur un site : le premier lien trouvé reste, une preuve sans lien le reçoit", () => {
    const base = {
      links: {},
      booking: { thefork: null, opentable: null, zenchef: null },
      reviewSources: [],
      googleLocation: null,
      metaConnected: false,
    };
    const thefork = "https://exemple.fr/reserver";
    expect(
      detectListings({ ...base, links: { thefork: "https://exemple.fr/fiche" }, booking: { ...base.booking, thefork } })
        .thefork?.url,
    ).toBe("https://exemple.fr/fiche");
    expect(detectListings({ ...base, booking: { ...base.booking, thefork } }).thefork?.url).toBe(thefork);
  });

  it("horaires : un jour qui n'existe pas n'est jamais publié", () => {
    expect(
      openingHours([{ weekdays: [0, 1, 7, 8], firstTime: "12:00", lastTime: "14:00", durationMinutes: 90 } as never]),
    ).toEqual([
      { day: 1, opens: "12:00", closes: "15:30" },
      { day: 7, opens: "12:00", closes: "15:30" },
    ]);
  });

  it("mots-clés proposés : quatre lettres suffisent, trois non", () => {
    const plan = keywordPlan({
      name: "Test",
      city: null,
      postalCode: null,
      cuisines: [],
      googleCategories: ["Thaï", "Thé"],
      dishes: [],
      goodReviews: [],
      history: [],
      chosen: [],
      description: null,
      recentPosts: [],
    });
    const texte = JSON.stringify(plan).toLowerCase();
    expect(texte).toContain('"thaï"');
    expect(texte).not.toContain('"thé"');
  });

  it("compte Instagram voisin : douze publications au plus", async () => {
    const data = Array.from({ length: 15 }, (_, i) => ({
      timestamp: `2026-12-${10 + i}T10:00:00+0000`,
      like_count: i,
    }));
    const repond: MetaFetcher = async () => ({
      status: 200,
      text: async () => JSON.stringify({ business_discovery: { username: "voisin", media: { data } } }),
    });
    const a = await discoverAccount({ token: "t", pageId: "1", igUserId: "2" }, "voisin", repond);
    expect(a.media.map((m) => m.likes)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("vidéo à 22 images par seconde : la marge d'une image est laissée, en dessous le réglage est dit", () => {
    const conseil = (fps: number) => reelAdvice(mp4Track({ w: 1920, h: 1080, fps, seconds: 10 }));
    expect([23, 22].map(conseil)).toEqual([null, null]);
    expect(conseil(21.5)).toContain("moins de 23");
  });
});
