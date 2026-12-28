import { describe, expect, it } from "vitest";
import {
  anonymizeReviewExcerpt,
  closuresToAnnounce,
  easterDay,
  factLines,
  isDay,
  parseAiSuggestion,
  pickSource,
  postProblems,
  postStatus,
  seasonalMoments,
  slotsFor,
  spreadWeekdays,
  templateDraft,
  type PostFacts,
} from "@/lib/google-posts/rules";

const est = { name: "Le Bistrot", city: "Lyon", today: "2026-12-01" };

describe("Actualités Google : créneaux", () => {
  it("jours précis à l'heure de Paris (hiver UTC+1)", () => {
    const s = slotsFor({ scheduleMode: "weekdays", weekdays: [2, 5], perWeek: 2, postTime: "10:00" }, "2026-11-30", 7); // lundi 30/11
    expect(s.map((d) => d.toISOString())).toEqual(["2026-12-01T09:00:00.000Z", "2026-12-04T09:00:00.000Z"]);
  });
  it("N par semaine : jours répartis, déterministes", () => {
    expect(spreadWeekdays(1)).toEqual([4]);
    expect(spreadWeekdays(2)).toEqual([2, 6]);
    expect(spreadWeekdays(3)).toEqual([2, 4, 6]);
    expect(spreadWeekdays(7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    for (let n = 1; n <= 7; n++) expect(spreadWeekdays(n)).toHaveLength(n);
    const s = slotsFor({ scheduleMode: "per_week", weekdays: [], perWeek: 3, postTime: "18:30" }, "2026-11-30", 14);
    expect(s).toHaveLength(6);
    expect(s[0]!.toISOString()).toBe("2026-12-01T17:30:00.000Z");
  });
  it("passages à l'heure d'été et d'hiver", () => {
    const summer = slotsFor(
      { scheduleMode: "weekdays", weekdays: [7], perWeek: 1, postTime: "10:00" },
      "2026-03-23",
      14,
    ); // dimanches 29/03 (passage) et 05/04
    expect(summer.map((d) => d.toISOString())).toEqual(["2026-03-29T08:00:00.000Z", "2026-04-05T08:00:00.000Z"]);
    const winter = slotsFor(
      { scheduleMode: "weekdays", weekdays: [7], perWeek: 1, postTime: "10:00" },
      "2026-10-19",
      14,
    ); // 25/10 : passage à l'heure d'hiver
    expect(winter.map((d) => d.toISOString())).toEqual(["2026-10-25T09:00:00.000Z", "2026-11-01T09:00:00.000Z"]);
  });
  it("heure invalide : aucun créneau", () => {
    expect(
      slotsFor({ scheduleMode: "weekdays", weekdays: [1], perWeek: 1, postTime: "25:00" }, "2026-11-30", 7),
    ).toEqual([]);
  });
});

describe("Actualités Google : contrôle", () => {
  const ok = { topicType: "STANDARD", summary: "Un texte assez long pour Google." };
  it("texte, type, bouton", () => {
    expect(postProblems(ok)).toEqual([]);
    expect(postProblems({ ...ok, summary: "court" }).join()).toMatch(/trop court/);
    expect(postProblems({ ...ok, summary: "x".repeat(1501) }).join()).toMatch(/1500|1 500/);
    expect(postProblems({ ...ok, topicType: "AUTRE" }).join()).toMatch(/Type/);
    expect(postProblems({ ...ok, ctaType: "BOOK", ctaUrl: "http://pas-https.test" }).join()).toMatch(/https/);
    expect(postProblems({ ...ok, ctaType: "BOOK", ctaUrl: "https://ok.test" })).toEqual([]);
    expect(postProblems({ ...ok, ctaType: "CALL", ctaUrl: "https://x.test" }).join()).toMatch(/Appeler/);
    expect(postProblems({ ...ok, ctaType: "CALL" })).toEqual([]);
    expect(postProblems({ ...ok, ctaType: "FAX" }).join()).toMatch(/Bouton/);
  });
  it("événement et offre : titre, dates, fin après début", () => {
    expect(postProblems({ ...ok, topicType: "EVENT" }).join()).toMatch(/Titre.*obligatoire/);
    const ev = {
      ...ok,
      topicType: "EVENT",
      eventTitle: "Soirée jazz",
      eventStartDate: "2026-12-05",
      eventEndDate: "2026-12-05",
    };
    expect(postProblems(ev)).toEqual([]);
    expect(postProblems({ ...ev, eventStartTime: "20:00", eventEndTime: "19:00" }).join()).toMatch(
      /fin doit être après/,
    );
    expect(postProblems({ ...ev, eventEndDate: "2026-12-04" }).join()).toMatch(/fin doit être après/);
    expect(postProblems({ ...ev, topicType: "OFFER", offerUrl: "ftp://x" }).join()).toMatch(/offre invalide/);
  });
});

describe("Actualités Google : brouillons par modèle", () => {
  const facts: PostFacts[] = [
    {
      source: "menu_du_jour",
      key: "v1:2026-12-01",
      day: "2026-12-01",
      dishes: ["Blanquette", "Tarte fine"],
      offers: ["Formule (18 €)"],
      visualId: "v1",
    },
    { source: "evenement", key: "v2", title: "Soirée jazz", when: "Vendredi 20 h", description: null, visualId: "v2" },
    { source: "horaires", key: "x1", day: "2026-12-24", closed: true, note: null },
    { source: "meilleures_ventes", key: "semaine-2026-11-30", items: ["Burger", "Frites maison", "Tiramisu"] },
    {
      source: "saison",
      key: "fetes-2026",
      moment: {
        code: "fetes-2026",
        label: "les fêtes de fin d'année",
        day: "2026-12-24",
        hint: "Repas de fin d'année.",
      },
    },
    { source: "avis", key: "r1", rating: 5, excerpt: "Accueil adorable et plats délicieux" },
  ];
  it("déterministe, 1 500 caractères au plus, jamais vide", () => {
    for (const f of facts) {
      const a = templateDraft(f, est),
        b = templateDraft(f, est);
      expect(a).toEqual(b);
      expect(a.summary.length).toBeGreaterThan(10);
      expect(a.summary.length).toBeLessThanOrEqual(1500);
      expect(postProblems({ topicType: a.topicType, summary: a.summary })).toEqual([]);
    }
    expect(templateDraft(facts[0]!, est).summary).toMatch(/aujourd'hui[\s\S]*Blanquette\n🍰 Tarte fine/);
    expect(templateDraft(facts[2]!, est).summary).toMatch(/fermeture exceptionnelle le jeudi 24 décembre/);
    const long = templateDraft(
      { ...facts[3]!, items: Array.from({ length: 400 }, (_, i) => `Plat ${i}`) } as PostFacts,
      est,
    );
    expect(long.summary.length).toBeLessThanOrEqual(1500);
  });
  it("extrait d'avis : sans nom d'auteur, sans contact, 200 caractères au plus", () => {
    const e = anonymizeReviewExcerpt(
      "Marie et moi avons adoré, Dupont recommande ! Écrivez à marie.dupont@mail.fr ou 06 12 34 56 78. " +
        "Super ".repeat(60),
      "Marie Dupont",
    );
    expect(e).not.toMatch(/Marie|Dupont|@|06 12/);
    expect(e.length).toBeLessThanOrEqual(200);
    expect(anonymizeReviewExcerpt("Très bon accueil", null)).toBe("Très bon accueil");
    expect(
      templateDraft(
        {
          source: "avis",
          key: "r",
          rating: 5,
          excerpt: anonymizeReviewExcerpt("Merci Paul pour ce repas", "Paul Martin"),
        },
        est,
      ).summary,
    ).not.toMatch(/Paul/);
  });
  it("rotation : fermeture d'abord, puis la source la moins récente", () => {
    expect(pickSource(facts, [])!.source).toBe("horaires");
    const noUrgent = facts.filter((f) => f.source !== "horaires" && f.source !== "evenement");
    expect(pickSource(noUrgent, [])!.source).toBe("menu_du_jour");
    expect(pickSource(noUrgent, ["menu_du_jour"])!.source).toBe("meilleures_ventes");
    expect(pickSource(noUrgent, ["meilleures_ventes", "menu_du_jour", "avis"])!.source).toBe("saison");
    expect(pickSource([], [])).toBeNull();
  });
  it("lecture de la suggestion de l'IA", () => {
    expect(parseAiSuggestion({ texte: "Un beau texte pour Google.", raison: "Parce que." })).toEqual({
      summary: "Un beau texte pour Google.",
      rationale: "Parce que.",
    });
    expect(parseAiSuggestion({ texte: "" })).toBeNull();
    expect(parseAiSuggestion({ texte: "x".repeat(1501) })).toBeNull();
    expect(parseAiSuggestion(null)).toBeNull();
  });
});

describe("Actualités Google : moments de l'année", () => {
  it("Pâques et fenêtres d'annonce", () => {
    expect(easterDay(2026)).toBe("2026-04-05");
    expect(easterDay(2027)).toBe("2027-03-28");
    expect(seasonalMoments("2026-02-05").map((m) => m.code)).toContain("saint-valentin-2026");
    expect(seasonalMoments("2026-02-15").map((m) => m.code)).not.toContain("saint-valentin-2026");
    expect(seasonalMoments("2026-12-01").map((m) => m.code)).toContain("fetes-2026");
    expect(seasonalMoments("2026-12-28").map((m) => m.code)).toContain("nouvel-an-2026");
    expect(seasonalMoments("2026-12-30").map((m) => m.code)).toContain("epiphanie-2027");
    expect(seasonalMoments("2026-05-25").map((m) => m.code)).toContain("fete-des-meres-2026"); // dernier dimanche de mai : 31/05
    expect(seasonalMoments("2026-10-10")).toEqual([]);
  });
});

describe("audit 360°, lot 8 : dates et textes justes", () => {
  const est = { name: "Le Bistrot", city: "Lyon", today: "2027-02-01" };
  const row = (id: string, day: string, serviceId: string | null = null) => ({
    id,
    day,
    serviceId,
    service: serviceId ? "Midi" : null,
  });

  it("date impossible refusée", () => {
    for (const d of ["2026-02-31", "2026-13-01", "2026-04-31", "2027-02-29", "2026-00-10", "2026-01-00", "2026-01-32"])
      expect(isDay(d), d).toBe(false);
    expect(isDay("2028-02-29")).toBe(true);
    expect(isDay("2026-12-31")).toBe(true);
  });

  it("fermeture de plusieurs jours : une seule annonce, par service, jamais redite", () => {
    const rows = [row("b", "2026-08-11"), row("a", "2026-08-10"), row("c", "2026-08-12"), row("m", "2026-08-11", "s1")];
    const g = closuresToAnnounce(rows, new Set());
    expect(g).toHaveLength(2);
    expect(g[0]).toMatchObject({ ids: ["a", "b", "c"], from: "2026-08-10", to: "2026-08-12", serviceId: null });
    expect(closuresToAnnounce(rows, new Set(["b"])).map((x) => x.ids)).toEqual([["m"]]);
    expect(closuresToAnnounce([row("a", "2026-08-10"), row("d", "2026-08-12")], new Set())).toHaveLength(2);
    // Déjà annoncée par sa date (congé noté hors des réservations), puis recopiée dans le calendrier (C04-371).
    expect(closuresToAnnounce([row("a", "2026-08-10")], new Set(["2026-08-10"]))).toEqual([]);
    expect(closuresToAnnounce([row("a", "2026-08-10")], new Set(["2026-08-11"]))).toHaveLength(1);
  });

  it("textes de fermeture : période, service nommé, raison interne jamais publiée", () => {
    const f = { source: "horaires" as const, key: "a", day: "2027-02-10", closed: true, note: "dégât des eaux" };
    expect(templateDraft({ ...f, until: "2027-02-14" }, est).summary).toMatch(
      /fermeture exceptionnelle du mercredi 10 février au dimanche 14 février/,
    );
    const lunch = templateDraft({ ...f, closed: false, service: "Midi" }, est).summary;
    expect(lunch).toMatch(/service « Midi » sera exceptionnellement fermé le mercredi 10 février/);
    for (const x of [f, { ...f, closed: false }]) {
      expect(templateDraft(x, est).summary).not.toMatch(/dégât/i);
      expect(factLines(x, est).join()).not.toMatch(/dégât/i);
    }
  });

  it("fête : « c'est aujourd'hui » si l'actualité paraît le jour même, « approche » avant", () => {
    const f = {
      source: "saison" as const,
      key: "chandeleur-2027",
      moment: { code: "chandeleur-2027", label: "la Chandeleur", day: "2027-02-02", hint: "Crêpes." },
    };
    expect(templateDraft(f, { ...est, publishDay: "2027-02-02" }).summary).toMatch(/Chandeleur, c'est aujourd'hui/);
    expect(templateDraft(f, est).summary).toMatch(/approche/);
  });

  it("fête des mères : repoussée en juin quand le dernier dimanche de mai est la Pentecôte", () => {
    const day = (from: string) => seasonalMoments(from).find((m) => m.code.startsWith("fete-des-meres"))?.day;
    expect(day("2026-05-25")).toBe("2026-05-31");
    expect(day("2034-05-25")).toBe("2034-06-04");
  });
});

it("actualité retirée directement chez Google : plus jamais dite « Publiée » (C04-384)", () => {
  expect(postStatus({ status: "publie", googleState: "LIVE" }).label).toBe("Publiée");
  expect(postStatus({ status: "publie", googleState: "DELETED" }).label).toBe("Plus sur Google");
  expect(postStatus({ status: "retire", googleState: "DELETED" }).label).toBe("Retirée de Google");
});
