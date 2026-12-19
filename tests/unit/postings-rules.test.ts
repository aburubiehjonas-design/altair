import { describe, expect, it } from "vitest";
import { POSTINGS, POSTING_DISCLAIMER, TO_COMPLETE, postingState, renderPostingBody } from "@/lib/compliance/postings";

describe("affichages : règles (v0.94)", () => {
  it("catalogue cohérent : codes uniques, chaque {champ} du corps est déclaré", () => {
    expect(new Set(POSTINGS.map((p) => p.code)).size).toBe(POSTINGS.length);
    for (const p of POSTINGS) {
      const keys = new Set(p.fields.map((f) => f.key));
      for (const line of p.body)
        for (const m of line.matchAll(/\{(\w+)\}/g)) expect(keys.has(m[1]!), `${p.code}.${m[1]}`).toBe(true);
    }
  });
  it("clients : aucun texte de loi, montant, délai ni mot « obligatoire » inventé", () => {
    const all = JSON.stringify(POSTINGS.filter((p) => p.audience === "clients")).toLowerCase();
    expect(all).not.toMatch(/article [lrd]?\d|amende|€|obligatoire|\d+ jours?/);
    expect(POSTING_DISCLAIMER).toMatch(/à valider par un professionnel/);
  });
  it("salariés (v0.409) : chaque affiche a sa base légale officielle ; textes de loi seulement depuis le relevé LEGI", async () => {
    const { EQUAL_PAY_ARTICLES } = await import("@/lib/compliance/legal-texts");
    const staff = POSTINGS.filter((p) => p.audience === "salaries");
    for (const p of staff) {
      expect(p.legal, p.code).toBeTruthy();
      for (const r of p.legal!.refs)
        expect(r.url, p.code).toMatch(
          /^https:\/\/(www\.legifrance\.gouv\.fr|entreprendre\.service-public\.gouv\.fr|www\.service-public\.gouv\.fr|www\.monparcourshandicap\.gouv\.fr|www\.cnil\.fr)\//, // CNIL : autorité officielle (pointeuse, v0.605)
        );
      if (p.legal!.level === "effectif") expect(p.legal!.minHeadcount).toBeGreaterThan(0);
    }
    expect(EQUAL_PAY_ARTICLES.map((a) => a.num)).toEqual([
      "L3221-1",
      "L3221-2",
      "L3221-3",
      "L3221-4",
      "L3221-5",
      "L3221-6",
      "L3221-7",
    ]);
    expect(EQUAL_PAY_ARTICLES.every((a) => /^LEGIARTI\d{12}$/.test(a.id))).toBe(true);
    // Texte du Code pénal jamais recopié : lien officiel seulement.
    const egalite = staff.find((p) => p.code === "egalite")!;
    expect(egalite.body.join(" ")).toContain(
      "Tout employeur assure, pour un même travail ou pour un travail de valeur égale, l'égalité de rémunération entre les femmes et les hommes.",
    );
    expect(
      staff
        .find((p) => p.code === "harcelement")!
        .qr!.map((q) => q.url)
        .every((u) => u.startsWith("https://www.legifrance.gouv.fr/")),
    ).toBe(true);
  });
  it("champ vide → « À compléter » ; facultatif vide → ligne retirée ; états", () => {
    const m = POSTINGS.find((p) => p.code === "mediation")!;
    expect(renderPostingBody(m, { mediateur: "X" })).toEqual(["Médiateur : X", `Coordonnées : ${TO_COMPLETE}`]);
    expect(postingState(m, null)).toBe("a_preparer");
    expect(postingState(m, { values: { mediateur: "X" }, hasPhoto: false, validatedAt: null })).toBe("a_completer");
    expect(postingState(m, { values: { mediateur: "X", coordonnees: "Y" }, hasPhoto: false, validatedAt: null })).toBe(
      "prete",
    );
    expect(postingState(m, { values: {}, hasPhoto: true, validatedAt: null })).toBe("installee");
    expect(postingState(m, { values: {}, hasPhoto: true, validatedAt: new Date() })).toBe("validee");
    // Rempli tout seul, jamais enregistré : prête.
    expect(
      postingState(m, {
        values: { mediateur: "X", coordonnees: "Y" },
        hasPhoto: false,
        validatedAt: null,
        saved: false,
      }),
    ).toBe("prete");
    expect(postingState(m, { values: {}, hasPhoto: false, validatedAt: null, saved: false })).toBe("a_preparer");
    const s = POSTINGS.find((p) => p.code === "secours")!;
    expect(renderPostingBody(s, { numeros: "15" })).toEqual(["15"]);
    expect(postingState(s, { values: { numeros: "15" }, hasPhoto: false, validatedAt: null, saved: false })).toBe(
      "prete",
    );
  });
  it("seuils d'effectif : CSE dès 11, règlement intérieur dès 50, effectif inconnu = concernée", async () => {
    const { postingApplies } = await import("@/lib/compliance/postings");
    const cse = POSTINGS.find((p) => p.code === "cse")!,
      ri = POSTINGS.find((p) => p.code === "reglement_interieur")!;
    expect(postingApplies(cse, 10)).toBe(false);
    expect(postingApplies(cse, 11)).toBe(true);
    expect(postingApplies(ri, 49)).toBe(false);
    expect(postingApplies(ri, null)).toBe(true);
    expect(
      postingApplies(
        POSTINGS.find((p) => p.code === "egalite")!,
        0,
      ),
    ).toBe(true);
  });
  it("horaires collectifs depuis les modèles de shift", async () => {
    const { collectiveHoursText } = await import("@/lib/compliance/postings");
    expect(collectiveHoursText([])).toBeNull();
    expect(
      collectiveHoursText([
        { name: "Midi", startTime: "09:30", endTime: "15:00", breakMinutes: 30 },
        {
          name: "Coupure",
          startTime: "10:00",
          endTime: "14:30",
          breakMinutes: 0,
          resumeStart: "18:30",
          resumeEnd: "23:00",
        },
      ]),
    ).toBe("Midi : 09h30 à 15h00, pause de 30 min\nCoupure : 10h00 à 14h30 puis 18h30 à 23h00");
  });
});

describe("annuaire de l'administration (v0.409)", async () => {
  const { departmentFromPostalCode, parseOffice, findLabourInspection, clearLabourDirectoryCache } =
    await import("@/lib/structure/labour-directory");
  it("département depuis le code postal", () => {
    expect(departmentFromPostalCode("75011")).toBe("75");
    expect(departmentFromPostalCode("20000")).toBe("2A");
    expect(departmentFromPostalCode("20200")).toBe("2B");
    expect(departmentFromPostalCode("97400")).toBe("974");
    expect(departmentFromPostalCode("7501")).toBeNull();
  });
  it("lit les champs en objet ou en texte JSON ; rien d'inventé", () => {
    const rec = {
      nom: "DDETS Exemple",
      adresse: JSON.stringify([
        {
          complement1: "Pôle travail",
          numero_voie: "1 rue Fictive",
          code_postal: "00000",
          nom_commune: "Exempleville",
        },
      ]),
      telephone: [{ valeur: "01 00 00 00 00" }],
    };
    expect(parseOffice(rec)).toEqual({
      name: "DDETS Exemple",
      address: "Pôle travail, 1 rue Fictive, 00000 Exempleville",
      phone: "01 00 00 00 00",
    });
    expect(parseOffice({ nom: "Sans adresse" })).toEqual({ name: "Sans adresse", address: null, phone: null });
    expect(parseOffice({})).toBeNull();
  });
  it("n'envoie que le département ; panne ou réponse vide = null", async () => {
    clearLabourDirectoryCache();
    const urls: string[] = [];
    const ok = await findLabourInspection("13001", async (u) => {
      urls.push(u);
      return { ok: true, status: 200, json: async () => ({ results: [{ nom: "DDETS 13 (exemple)" }] }) };
    });
    expect(ok?.name).toBe("DDETS 13 (exemple)");
    expect(new URL(urls[0]!).searchParams.get("where")).toContain('startswith(code_insee_commune, "13")');
    clearLabourDirectoryCache();
    expect(
      await findLabourInspection("69001", async () => {
        throw new Error("réseau");
      }),
    ).toBeNull();
    expect(
      await findLabourInspection(null, async () => {
        throw new Error("jamais appelé");
      }),
    ).toBeNull();
  });
});

describe("justificatif proposé (v0.96)", async () => {
  const { suggestProof, keywords, categoriesForDomain } = await import("@/lib/compliance/proof-suggest");
  const docs = [
    { id: "1", title: "Vérification extincteurs 2026", category: "controle", dueState: "ok" },
    { id: "2", title: "Contrat de collecte des biodéchets", category: "contrat", dueState: "ok" },
    { id: "3", title: "Registre de sécurité (ancien)", category: "controle", dueState: "expired" },
    { id: "4", title: "Registre de sécurité ERP", category: "controle", dueState: "soon" },
  ];
  it("rapproche par mots communs, ignore les documents échus et les mots trop généraux", () => {
    expect(keywords("Vérifications périodiques (extincteurs)")).toEqual(new Set(["verification", "extincteur"]));
    expect(
      suggestProof(
        {
          code: "SEC-VERIFICATIONS",
          title: "Vérifications périodiques (extincteurs, électricité, gaz, alarmes)",
          domain: "securite",
        },
        docs,
      )?.id,
    ).toBe("1");
    expect(
      suggestProof({ code: "SEC-REGISTRE-ERP", title: "Registre de sécurité ERP", domain: "securite" }, docs)?.id,
    ).toBe("4");
    expect(
      suggestProof(
        { code: "ENV-BIODECHETS", title: "Tri et collecte des biodéchets et huiles usagées", domain: "environnement" },
        docs,
      )?.id,
    ).toBe("2");
    expect(
      suggestProof({ code: "FIS-CFE", title: "Cotisation foncière des entreprises (CFE)", domain: "fiscal" }, docs),
    ).toBeNull();
    expect(categoriesForDomain("securite").has("controle")).toBe(true);
  });
});

describe("carte vers affiches (v0.96)", async () => {
  const { menuAllergensText, menuPricesText } = await import("@/lib/compliance/postings");
  it("rien d'inventé sans fiche vendue ; prix groupés par rubrique ; allergènes non renseignés signalés à vérifier", () => {
    expect(menuPricesText([], String)).toBeNull();
    expect(menuAllergensText([], String)).toBeNull();
    const menu = [{ name: "Soupe", courseLabel: "Entrée", priceTtc: "7", allergens: { contains: [], traces: [] } }];
    expect(menuPricesText(menu, (p) => `${p} €`)).toBe("Entrée\nSoupe : 7 €");
    expect(menuAllergensText(menu, String)).toMatch(/Soupe : allergènes à vérifier/);
  });
});
