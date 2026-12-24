import { describe, expect, it } from "vitest";
import {
  parseReviewsCsv,
  replyDraft,
  reviewFingerprint,
  reviewStats,
  sentimentOf,
  themeStats,
  themesOf,
} from "@/lib/reputation/rules";

const TODAY = "2026-11-29";

describe("réputation : règles", () => {
  it("indicateurs : moyenne exacte, réponses, négatifs en retard, 90 jours", () => {
    const s = reviewStats(
      [
        { rating: 5, reviewedOn: "2026-11-20", repliedAt: new Date(), source: "google" },
        { rating: 4, reviewedOn: "2026-11-10", repliedAt: null, source: "google" },
        { rating: 1, reviewedOn: "2026-11-25", repliedAt: null, source: "tripadvisor" },
        { rating: 2, reviewedOn: "2026-11-28", repliedAt: null, source: "google" },
        { rating: 3, reviewedOn: "2026-07-01", repliedAt: null, source: "google" },
      ],
      TODAY,
    );
    expect(s).toMatchObject({
      count: 5,
      average: "3.0",
      responseRatePct: 20,
      unanswered: 4,
      lateNegative: 1,
      average90: "3.0",
      averagePrevious90: "3.0",
      count90: 4,
    });
    expect(s.distribution.map((d) => d.count)).toEqual([1, 1, 1, 1, 1]);
    expect(s.bySource.find((x) => x.source === "google")).toMatchObject({ count: 4, average: "3.5" });
    expect(reviewStats([], TODAY)).toMatchObject({ average: null, responseRatePct: null });
  });

  it("brouillon de réponse selon la note, prénom seulement", () => {
    expect(sentimentOf(2)).toBe("negatif");
    const neg = replyDraft({ rating: 1, author: "Marie Dupont", text: "Froid" }, "Le Bistrot", "L'équipe du Bistrot");
    expect(neg).toMatch(/^Bonjour Marie,/);
    expect(neg).toMatch(/désolés/);
    expect(replyDraft({ rating: 5, author: null, text: null }, "Le Bistrot", "L'équipe")).toMatch(
      /^Bonjour,\n\nMerci beaucoup/,
    );
  });

  it("import CSV : colonnes à la française, erreurs par ligne, source par défaut", () => {
    const csv =
      "Date;Note;Auteur;Commentaire;Plateforme\n25/11/2026;5;Paul;Excellent;Tripadvisor\n2026-11-26;6;Léa;Trop;\n31/02/2026;4;X;Y;\n2026-11-27;4,0;;Bien;\n";
    const r = parseReviewsCsv(csv, "google", TODAY);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ reviewedOn: "2026-11-25", rating: 5, source: "tripadvisor", author: "Paul" });
    expect(r.rows[1]).toMatchObject({ reviewedOn: "2026-11-27", rating: 4, source: "google", author: null });
    expect(r.errors.map((e) => e.line)).toEqual([3, 4]);
    expect(parseReviewsCsv("auteur;texte\nA;B\n", "google", TODAY).errors[0]!.message).toMatch(/date/);
    expect(reviewFingerprint(r.rows[0]!)).toBe(reviewFingerprint({ ...r.rows[0]!, text: "  excellent " }));
  });
});

describe("thèmes des avis", () => {
  it("repère les thèmes sans tenir compte des accents ni des majuscules", () => {
    expect(themesOf("Service très lent, 45 min d'ATTENTE pour le plat. Trop cher !")).toEqual([
      "service",
      "attente",
      "cuisine",
      "prix",
    ]);
    expect(themesOf("Cadre chaleureux, portions copieuses")).toEqual(["quantite", "ambiance"]);
    expect(themesOf("Toilettes sales")).toEqual(["proprete"]);
    expect(themesOf("Parfait")).toEqual([]);
    expect(themesOf(null)).toEqual([]);
    expect(themesOf("prolongé")).toEqual([]); // « long » seulement en mot entier
  });
  it("compte par thème, les plus critiqués d'abord", () => {
    const t = themeStats([
      { rating: 1, text: "Attente interminable" },
      { rating: 2, text: "Attendu une heure, serveur désagréable" },
      { rating: 5, text: "Serveur adorable" },
      { rating: 5, text: "Service parfait" },
      { rating: 4, text: null },
    ]);
    expect(t.analysed).toBe(4);
    expect(t.themes[0]).toEqual({ code: "attente", label: "Attente", count: 2, negative: 2, positive: 0 });
    expect(t.themes[1]).toMatchObject({ code: "service", count: 3, negative: 1, positive: 2 });
    expect(t.themes).toHaveLength(2);
  });
  it("le brouillon de réponse reprend les thèmes d'un avis négatif", () => {
    expect(replyDraft({ rating: 1, author: null, text: "Très long et trop cher" }, "Le Bistrot", "L'équipe")).toContain(
      "vos remarques sur l'attente et les prix avec l'équipe",
    );
    expect(replyDraft({ rating: 2, author: null, text: "Bof" }, "Le Bistrot", "L'équipe")).toContain(
      "Nous avons partagé vos remarques avec l'équipe.",
    );
  });
});

/* ───────── v0.90 : règles de réponse par note, mots interdits, brouillons, analyse ───────── */
import {
  DEFAULT_LEVELS,
  ReputationPolicyError,
  buildReplyDraft,
  establishmentReviewStats,
  findForbiddenWords,
  monthlyRatings,
  parsePolicyInput,
  reputationPeriod,
  resolvePolicy,
  responseDelayDays,
  type PolicyRow,
} from "@/lib/reputation/rules";
import { averageDaysFigure, percentFigure } from "@/lib/reports/closing";

/** Ancienne fonction (v0.89), recopiée telle quelle pour vérifier la compatibilité octet pour octet. */
function oldReplyDraft(
  r: { rating: number; author: string | null; text: string | null },
  establishment: string,
  signature: string,
): string {
  const P: Record<string, string> = {
    service: "le service",
    attente: "l'attente",
    cuisine: "les plats",
    prix: "les prix",
    quantite: "les portions",
    ambiance: "l'ambiance",
    proprete: "la propreté",
    reservation: "la réservation",
  };
  const joinFr = (xs: string[]) =>
    xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} et ${xs[xs.length - 1]}`;
  const first = r.author?.trim().split(/\s+/)[0];
  const hello = first && !/anonyme|utilisateur|client/i.test(first) ? `Bonjour ${first},` : "Bonjour,";
  const s = sentimentOf(r.rating);
  const themes = themesOf(r.text).map((t) => P[t]!);
  const about = themes.length
    ? `Nous avons partagé vos remarques sur ${joinFr(themes.slice(0, 3))} avec l'équipe.`
    : "Nous avons partagé vos remarques avec l'équipe.";
  const body =
    s === "positif"
      ? `Merci beaucoup pour votre avis et pour ces mots qui font plaisir à toute l'équipe de ${establishment}. Nous serons ravis de vous accueillir à nouveau très bientôt.`
      : s === "neutre"
        ? `Merci d'avoir pris le temps de partager votre expérience à ${establishment}. Vos remarques nous aident à progresser ; nous espérons vous montrer bientôt le meilleur de notre maison.`
        : `Merci d'avoir pris le temps de nous écrire, et nous sommes sincèrement désolés que votre passage à ${establishment} n'ait pas été à la hauteur. ${about} Si vous le souhaitez, contactez-nous directement : nous aimerions en parler avec vous et vous faire revenir dans de meilleures conditions.`;
  return `${hello}\n\n${body}\n\n${signature}`.trim();
}

const row = (p: Partial<PolicyRow>): PolicyRow => ({
  levels: {},
  tone: null,
  language: null,
  forbiddenWords: null,
  emailAlerts: null,
  escalateTo: null,
  ...p,
});
const opts = {
  establishment: "Le Bistrot",
  signature: "L'équipe du Bistrot",
  template: null,
  tone: "chaleureux" as const,
  language: "fr" as const,
  forbiddenWords: [] as string[],
};

describe("règles de réponse : réglage effectif", () => {
  it("établissement > organisation > défaut, origine indiquée ; [] ne veut pas dire hériter", () => {
    const d = resolvePolicy(null, null);
    expect(d).toMatchObject({
      tone: "chaleureux",
      language: "fr",
      forbiddenWords: [],
      emailAlerts: true,
      escalateTo: null,
    });
    expect(d.levels[5]).toEqual({ action: "remercier", template: null, keywords: [], origin: "defaut" });
    expect(d.levels[1].action).toBe("alerte");
    const org = row({
      levels: { "1": { action: "transmettre" }, "4": { action: "remercier" } },
      tone: "formel",
      forbiddenWords: ["gratuit"],
      emailAlerts: false,
    });
    const est = row({
      levels: { "1": { action: "alerte", template: "Désolés {prenom}" } },
      language: "en",
      forbiddenWords: [],
    });
    const p = resolvePolicy(org, est);
    expect(p.levels[1]).toEqual({
      action: "alerte",
      template: "Désolés {prenom}",
      keywords: [],
      origin: "etablissement",
    });
    expect(p.levels[4]).toMatchObject({ action: "remercier", origin: "organisation" });
    expect(p.levels[3]).toMatchObject({ action: "demander_retour", origin: "defaut" });
    expect(p).toMatchObject({ tone: "formel", language: "en", forbiddenWords: [], emailAlerts: false });
    expect(p.origins).toMatchObject({
      tone: "organisation",
      language: "etablissement",
      forbiddenWords: "etablissement",
    });
    expect(resolvePolicy(org, row({})).forbiddenWords).toEqual(["gratuit"]);
  });

  it("validation : messages en français", () => {
    expect(() => parsePolicyInput({ levels: { "2": { action: "ignorer" } } })).toThrow(/action invalide/);
    expect(() => parsePolicyInput({ levels: { "5": { action: "remercier", template: "Merci {nom} !" } } })).toThrow(
      "Marqueur inconnu : {nom}",
    );
    expect(() =>
      parsePolicyInput({ forbiddenWords: Array.from({ length: 51 }, (_, i) => `mot${i}`).join("\n") }),
    ).toThrow(/50 au plus/);
    expect(() => parsePolicyInput({ forbiddenWords: "x" })).toThrow(/2 à 40/);
    expect(() =>
      parsePolicyInput({
        forbiddenWords: "gratuit",
        levels: { "5": { action: "remercier", template: "Café GRATUIT pour vous" } },
      }),
    ).toThrow(ReputationPolicyError);
    expect(() => parsePolicyInput({ tone: "familier" })).toThrow(/Ton invalide/);
    expect(() => parsePolicyInput({ levels: { "3": { action: "", template: "Bonjour" } } })).toThrow(
      /choisissez une action/,
    );
    const ok = parsePolicyInput({
      establishmentId: "",
      levels: { "1": { action: "", template: "" }, "5": { action: "remercier", template: "Merci {prenom} !" } },
      tone: "",
      forbiddenWords: "gratuit, Gratuit\nremboursé ;  pas de chance ",
      emailAlerts: null,
    });
    expect(ok).toMatchObject({
      establishmentId: null,
      levels: { "5": { action: "remercier", template: "Merci {prenom} !" } },
      tone: null,
      forbiddenWords: ["gratuit", "remboursé", "pas de chance"],
    });
    expect(ok.levels["1"]).toBeUndefined();
    expect(parsePolicyInput({}).forbiddenWords).toBeNull();
  });
});

describe("mots interdits", () => {
  it("accents et majuscules ignorés, mot entier, expression de deux mots", () => {
    expect(findForbiddenWords("Un café OFFERT et un rembourSÉ", ["offert", "rembourse"])).toEqual([
      "offert",
      "rembourse",
    ]);
    expect(findForbiddenWords("menu prixfixe", ["prix"])).toEqual([]);
    expect(findForbiddenWords("le prix, enfin", ["prix"])).toEqual(["prix"]);
    // Apostrophe typographique (saisie iOS/macOS) dans un sens comme dans l'autre.
    expect(findForbiddenWords("C’est n’importe quoi", ["n'importe quoi"])).toEqual(["n'importe quoi"]);
    expect(findForbiddenWords("C'est n'importe quoi", ["n’importe quoi"])).toEqual(["n’importe quoi"]);
    expect(findForbiddenWords("Pas  de\nchance ce soir", ["pas de chance"])).toEqual(["pas de chance"]);
    expect(findForbiddenWords("", ["prix"])).toEqual([]);
  });
});

describe("brouillons par modèle (déterministes)", () => {
  it("français chaleureux : identique à l'ancien brouillon (1, 2, 5 ★) ; 3 ★ ajoute la demande de retour", () => {
    for (const r of [
      { rating: 1, author: "Marie Dupont", text: "Très long et trop cher" },
      { rating: 2, author: null, text: "Bof" },
      { rating: 5, author: "Paul", text: null },
      { rating: 2, author: "Nadia B. (démo)", text: "Plat arrivé tiède et serveur débordé samedi soir." },
    ])
      expect(replyDraft(r, "La Table", "L'équipe")).toBe(oldReplyDraft(r, "La Table", "L'équipe"));
    const nadia = replyDraft(
      { rating: 2, author: "Nadia B. (démo)", text: "Plat arrivé tiède et serveur débordé samedi soir." },
      "Brasserie",
      "L'équipe de la Brasserie (démo)",
    );
    expect(nadia).toMatch(
      /^Bonjour Nadia,[\s\S]*désolés[\s\S]*vos remarques sur le service et les plats[\s\S]*L'équipe de la Brasserie \(démo\)$/,
    );
    const three = { rating: 3, author: null, text: "Correct" };
    const old3 = oldReplyDraft(three, "La Table", "L'équipe");
    expect(replyDraft(three, "La Table", "L'équipe")).toBe(
      old3.replace(
        "notre maison.",
        "notre maison. Si vous le souhaitez, dites-nous directement ce qui aurait rendu votre visite parfaite.",
      ),
    );
    // « au Bistrot », jamais « à Le Bistrot ».
    const five = replyDraft({ rating: 5, author: "Paul", text: null }, "Le Bistrot", "L'équipe");
    expect(five).toContain("au Bistrot");
    expect(five).not.toContain("à Le");
    expect(DEFAULT_LEVELS).toEqual({
      5: "remercier",
      4: "remercier_inviter",
      3: "demander_retour",
      2: "transmettre",
      1: "alerte",
    });
  });

  it("4 ★ invite à revenir ; tons et langue", () => {
    expect(replyDraft({ rating: 4, author: "Léa", text: null }, "Le Bistrot", "L'équipe")).toMatch(
      /un autre plat de la carte ou par un autre service/,
    );
    const r = { rating: 1, author: "Marie Dupont", text: "Service lent, attente" };
    const formal = buildReplyDraft({ ...r, author: null }, { ...opts, action: "alerte", tone: "formel" }).text;
    expect(formal).toMatch(/^Madame, Monsieur,\n\n/);
    expect(formal).toMatch(/salutations distinguées\.\n\nL'équipe du Bistrot$/);
    expect(buildReplyDraft(r, { ...opts, action: "alerte", tone: "sobre" }).text).toMatch(
      /^Bonjour,\n\nMerci pour votre retour\./,
    );
    const en = buildReplyDraft(r, { ...opts, action: "transmettre", language: "en" });
    expect(en.text).toMatch(/^Hello Marie,\n\n/);
    expect(en.text).toContain("your comments about the service and the wait with the team");
    expect(
      buildReplyDraft({ ...r, author: null }, { ...opts, action: "remercier", language: "en", tone: "formel" }).text,
    ).toMatch(/^Dear guest,/);
    expect(en.method).toBe("modele");
  });

  it("modèle personnalisé : marqueurs remplacés ; mots interdits signalés ; même entrée, même sortie", () => {
    const o = {
      ...opts,
      action: "alerte" as const,
      template: "Désolés {prenom}, votre avis sur {themes} à {etablissement} est entendu.",
    };
    const d = buildReplyDraft({ rating: 1, author: "Marie Dupont", text: "Plats froids et trop cher" }, o);
    // v0.329 : la réponse écrite par le porteur est publiée telle quelle (ni salutation ni signature ajoutées).
    expect(d.text).toBe("Désolés Marie, votre avis sur les plats et les prix au Bistrot est entendu.");
    expect(buildReplyDraft({ rating: 1, author: null, text: null }, o).text).toContain(
      "Désolés, votre avis sur votre visite",
    );
    const b = buildReplyDraft(
      { rating: 1, author: null, text: null },
      { ...opts, action: "alerte", forbiddenWords: ["désolés", "gratuit"] },
    );
    expect(b.blocked).toEqual(["désolés"]);
    expect(buildReplyDraft({ rating: 1, author: "Marie", text: "Lent" }, o)).toEqual(
      buildReplyDraft({ rating: 1, author: "Marie", text: "Lent" }, o),
    );
  });
});

describe("analyse : courbe mensuelle, délais, comparatif", () => {
  it("12 mois continus, mois vide = null (jamais 0), moyenne décimale exacte", () => {
    const m = monthlyRatings(
      [
        { rating: 5, reviewedOn: "2026-11-02" },
        { rating: 4, reviewedOn: "2026-11-20" },
        { rating: 4, reviewedOn: "2026-09-01" },
        { rating: 5, reviewedOn: "2026-09-02" },
        { rating: 5, reviewedOn: "2025-11-30" },
        { rating: 1, reviewedOn: "2025-10-31" },
      ],
      "2026-11-30",
    );
    expect(m).toHaveLength(12);
    expect(m[0]!.month).toBe("2025-12");
    expect(m[11]).toMatchObject({ month: "2026-11", count: 2, average: "4.5" });
    expect(m.find((x) => x.month === "2026-10")).toMatchObject({ count: 0, average: null });
    expect(m.find((x) => x.month === "2026-09")!.average).toBe("4.5");
    expect(monthlyRatings([{ rating: 4, reviewedOn: "2026-01-15" }], "2026-02-10", 3).map((x) => x.month)).toEqual([
      "2025-12",
      "2026-01",
      "2026-02",
    ]);
  });

  it("délai de réponse : jour de Paris (23 h 30 UTC = lendemain à Paris)", () => {
    expect(responseDelayDays("2026-11-20", new Date("2026-11-20T23:30:00Z"))).toBe(1);
    expect(responseDelayDays("2026-11-20", new Date("2026-11-20T22:30:00Z"))).toBe(0);
    expect(responseDelayDays("2026-07-01", new Date("2026-07-03T21:59:00Z"))).toBe(2);
    expect(responseDelayDays("2026-11-20", new Date("2026-11-19T10:00:00Z"))).toBe(0);
    const st = establishmentReviewStats(
      [
        { rating: 5, reviewedOn: "2026-11-01", repliedAt: new Date("2026-11-03T10:00:00Z") },
        { rating: 2, reviewedOn: "2026-11-05", repliedAt: null },
        { rating: 4, reviewedOn: "2025-01-01", repliedAt: null },
      ],
      { from: "2026-01-01", to: "2026-11-30" },
    );
    expect(st).toEqual({ ratings: [5, 2], count: 2, replied: 1, delays: [2] });
    expect(reputationPeriod("90j", "2026-11-30")).toEqual({ from: "2026-09-02", to: "2026-11-30" });
    expect(reputationPeriod("12m", "2026-11-30")).toEqual({ from: "2025-12-01", to: "2026-11-30" });
    expect(reputationPeriod("annee", "2026-11-30")).toEqual({ from: "2026-01-01", to: "2026-11-30" });
  });

  it("Figures : pourcentage et délai moyen ; dénominateur nul ou liste vide = Donnée manquante avec motif", () => {
    const o = {
      period: { from: "2026-01-01", to: "2026-11-30" },
      formula: "f",
      sources: ["s"],
      missingReason: "Aucun avis sur la période.",
    };
    expect(percentFigure("k", "Taux", 2, 3, o)).toMatchObject({
      value: "66.7",
      unit: "percent",
      status: "real_unvalidated",
    });
    expect(percentFigure("k", "Taux", 0, 0, o)).toMatchObject({
      value: null,
      status: "missing",
      reliability: "none",
      warnings: ["Aucun avis sur la période."],
    });
    expect(averageDaysFigure("k", "Délai (jours)", [1, 2, 2], o)).toMatchObject({ value: "1.7", unit: "count" });
    expect(averageDaysFigure("k", "Délai (jours)", [], o)).toMatchObject({ value: null, status: "missing" });
    expect(() => percentFigure("k", "Taux", 0.5, 1, o)).toThrow(RangeError);
  });
});
