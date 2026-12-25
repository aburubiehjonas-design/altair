import { describe, expect, it } from "vitest";
import { checkAutoReply, draftLanguage, leftoverMarkers } from "@/lib/reputation/reply-safety";
import { FOREIGN, type ForeignLanguage } from "@/lib/reputation/replies-foreign";
import {
  detectReviewLanguage,
  isOtherLanguage,
  REPLY_LANGUAGES,
  type ReplyLanguage,
} from "@/lib/reputation/review-language";
import { buildReplyDraft, defaultSignature, signatureFor, type ReplyAction } from "@/lib/reputation/rules";

/** Demande de Jonas (25/12/2026) : un avis dans une autre langue reçoit sa réponse dans cette langue, sans relecture. */
const REVIEWS: Record<string, string[]> = {
  fr: [
    "Très bon",
    "Excellent repas, service parfait et très bon accueil.",
    "Une pépite, homard divin",
    "Merci beaucoup !",
    "Je recommande",
    "Le brunch est top, staff au petit soin",
    "Rien à redire",
    "Bonne adresse",
    "Un peu cher mais bon",
  ],
  en: [
    "Great food",
    "Very good",
    "Nice place, a bit noisy.",
    "We all got food poisoning after the oysters.",
    "Best onion soup in Paris.",
    "Amazing!",
    "Hidden gem steps from Notre-Dame, the duck confit is to die for.",
    "10/10 would come again",
    "Loved it",
    "Our waiter Karim was fantastic, the croque monsieur was the best",
  ],
  es: [
    "Muy bueno",
    "Muy buena comida y trato excelente.",
    "Todo riquísimo, volveremos seguro",
    "La comida estaba fría y el camarero fue muy maleducado",
    "Sitio encantador cerca de Notre Dame, precios razonables",
    "Nos atendieron genial, el pato confitado espectacular",
    "Buenísimo",
  ],
  it: [
    "Ottimo",
    "Ottima cucina, camerieri gentilissimi.",
    "Tutto molto buono, torneremo",
    "Il servizio è lento e i prezzi sono troppo alti",
    "Buonissimo!",
    "Posto carino vicino a Notre Dame, consigliato",
  ],
  de: [
    "Sehr gut",
    "Sehr leckeres Essen und freundliche Bedienung",
    "Das Essen war kalt und wir mussten lange warten",
    "Tolles Restaurant, gerne wieder",
    "Lecker!",
    "Nettes Lokal, faire Preise, netter Kellner",
  ],
  pt: [
    "Muito bom",
    "Comida excelente e atendimento muito simpático",
    "Não gostei, a comida estava fria e o serviço demorado",
    "Ótimo lugar, recomendo",
    "Adorei!",
  ],
  nl: [
    "Heerlijk gegeten",
    "Lekker eten en vriendelijke bediening",
    "Het eten was koud en we moesten lang wachten",
    "Zeer goed",
    "Leuke plek, zeker een aanrader",
  ],
  pl: ["Polecam", "Bardzo dobre jedzenie i miła obsługa", "Jedzenie było zimne, długo czekaliśmy", "Pyszne!"],
  ru: ["Очень вкусно", "Отличное место, спасибо!", "Еда была холодной, ждали долго"],
  zh: ["服务很好，菜很好吃", "非常推荐", "等了很久，菜是冷的"],
  "zh-Hant": ["服務很好，餐點很好吃", "這個餐廳的價錢很合理"],
  ja: ["とても美味しかったです", "接客が素晴らしい！", "料理が冷たかった"],
  ko: ["정말 맛있어요", "서비스가 좋았습니다"],
  ar: ["مكان رائع والطعام لذيذ", "الخدمة سيئة"],
  null: [
    "Дуже смачно, дякую за гостинність і привітність",
    "Jättegod mat och trevlig personal",
    "Molt bon menjar i servei molt amable",
    "Çok güzel bir mekan, yemekler lezzetli",
    "Πολύ καλό φαγητό",
    "Excelente",
    "👍👍",
    "Foarte bun, recomand cu drag",
    "Много вкусна храна",
  ],
};

const draft = (rating: number, text: string, action: ReplyAction) => {
  const { language, template } = draftLanguage(text, "Merci {prenom} pour votre avis, à bientôt !", "fr");
  const est = "Le Patio";
  return {
    language,
    ...buildReplyDraft(
      { rating, author: "Anna Rossi", text },
      {
        establishment: est,
        signature: defaultSignature(est, language),
        action,
        template,
        tone: "chaleureux",
        language,
        forbiddenWords: [],
      },
    ),
  };
};

describe("langue de l'avis", () => {
  for (const [lang, texts] of Object.entries(REVIEWS))
    it(lang === "null" ? "langue sans réponse prévue, ou incertaine : aucune devinette" : lang, () => {
      expect(texts.map((t) => [t, detectReviewLanguage(t)])).toEqual(
        texts.map((t) => [t, lang === "null" ? null : lang]),
      );
    });
});

describe("réponse dans la langue du client", () => {
  const foreign = Object.keys(FOREIGN) as ForeignLanguage[];

  it("chaque langue a ses textes, reconnus comme écrits dans cette langue", () => {
    expect([...foreign, "fr", "en"].sort()).toEqual(Object.keys(REPLY_LANGUAGES).sort());
    for (const l of foreign)
      for (const action of ["alerte", "demander_retour", "remercier_inviter", "remercier"] as const) {
        const d = draft(5, REVIEWS[l]![0]!, action);
        expect([l, d.language]).toEqual([l, l]);
        expect([l, action, detectReviewLanguage(d.text)]).toEqual([l, action, l]);
        expect(d.text).toContain("Le Patio");
        expect(leftoverMarkers(d.text)).toEqual([]);
        expect(new TextEncoder().encode(d.text).length).toBeLessThan(4096);
      }
  });

  it("le modèle français du restaurant sert aux avis français et aux langues non reconnues", () => {
    expect(draft(5, "Très bon repas, merci", "remercier").text).toMatch(/^Merci Anna pour votre avis, à bientôt !/);
    expect(draft(5, "Excelente", "remercier").text).toMatch(/^Merci Anna pour votre avis, à bientôt !/);
    expect(draft(5, "Great food and friendly staff", "remercier").text).toMatch(
      /^Hello Anna,[^]*The team at Le Patio$/,
    );
    expect(draft(5, "Ottima cucina, torneremo", "remercier").text).toMatch(/^Buongiorno Anna,/);
  });

  it("part sans relecture à toutes les notes, reproche ordinaire compris", () => {
    for (const [lang, texts] of Object.entries(REVIEWS)) {
      if (lang === "null" || lang === "fr") continue;
      for (const text of texts.filter((t) => !/poisoning/.test(t)))
        for (const rating of [1, 3, 5])
          expect([text, rating, checkAutoReply({ rating, text }, draft(rating, text, "remercier").text).hold]).toEqual([
            text,
            rating,
            [],
          ]);
    }
  });

  it("un fait grave attend toujours une personne, dans chaque langue", () => {
    const grave: Record<Exclude<ReplyLanguage, "fr">, string[]> = {
      en: ["We all got food poisoning after the oysters.", "Great food but the waiter followed me to the toilets."],
      es: ["Muy buena comida pero me robaron el bolso", "Encontré una cucaracha en la ensalada, muy mal"],
      it: ["Il cameriere era razzista e molto scortese", "Siamo stati male, intossicazione alimentare"],
      de: ["Das Essen war gut, aber mir wurde die Tasche gestohlen", "Wir hatten eine Lebensmittelvergiftung"],
      pt: ["Muito bom, mas roubaram a minha mala", "Cobraram duas vezes no meu cartão e não devolvem"],
      nl: ["Het eten was lekker maar mijn tas is gestolen", "We waren allemaal ziek na het eten"],
      pl: ["Jedzenie dobre, ale ukradziono mi torebkę", "Po jedzeniu było bardzo źle, zatrucie"],
      ru: ["Еда вкусная, но у меня украли сумку", "После ужина было отравление"],
      zh: ["菜很好吃，但是我的包被偷了", "吃完以后食物中毒"],
      "zh-Hant": ["餐點很好吃，但是我的包包被偷了", "這個餐廳有蟑螂"],
      ja: ["美味しかったですが、財布を盗まれました", "食後に食中毒になりました"],
      ko: ["맛있었지만 가방을 도난당했어요", "음식에서 벌레가 나왔어요"],
      ar: ["الطعام لذيذ لكن سُرقت حقيبتي", "أصبنا بحالة تسمم بعد العشاء"],
    };
    for (const [lang, texts] of Object.entries(grave))
      for (const text of texts)
        for (const rating of [2, 5])
          expect([
            lang,
            text,
            detectReviewLanguage(text),
            checkAutoReply({ rating, text }, "Merci.").hold.length,
          ]).toEqual([lang, text, lang, 1]);
    // Allergie citée en bien : la réponse part.
    expect(
      checkAutoReply({ rating: 5, text: "Muy atentos con mi alergia, muy buena comida" }, "Gracias.").hold,
    ).toEqual([]);
    expect(checkAutoReply({ rating: 4, text: "The food was not good 🤮" }, "Thank you.").hold).toHaveLength(1);
  });
});

describe("signature", () => {
  it("« L'équipe de… » suit la langue de la réponse, un nom propre est gardé", () => {
    expect(signatureFor("L'équipe de la Brasserie", "Brasserie", "es")).toBe("El equipo de Brasserie");
    expect(signatureFor("L’équipe", "Brasserie", "en")).toBe(defaultSignature("Brasserie", "en"));
    expect(signatureFor("L'équipe de la Brasserie", "Brasserie", "fr")).toBe("L'équipe de la Brasserie");
    expect(signatureFor("Paul et Anna", "Brasserie", "it")).toBe("Paul et Anna");
    expect(signatureFor(null, "Brasserie", "it")).toBe("Il team di Brasserie");
  });
});

describe("fait grave, relecture du 25/12 (tour 38)", () => {
  const held = (text: string, rating = 5) => checkAutoReply({ rating, text }, "Bonjour").hold.length > 0;

  it("retenu même si la langue est mal reconnue ou pas reconnue", () => {
    for (const t of [
      "Me cobraron dos veces",
      "Doppelt abgebucht",
      "Fui roubado",
      "Cobraram duas vezes",
      "Voedselvergiftiging opgelopen",
      "Zatrucie pokarmowe",
      "Ukradziono mi portfel",
      "Официант расист",
      "Украли сумку",
    ])
      expect([t, held(t), held(t, 1)]).toEqual([t, true, true]);
  });

  it("« hospitalité » n'est pas « hôpital », « ótimo » n'est pas « timo »", () => {
    for (const t of ["Gran hospitalidad", "Hospitality at its best", "Atendimento ótimo", "Muy atentos con mi alergia"])
      expect([t, checkAutoReply({ rating: 5, text: t }, "Bonjour").topics]).toEqual([t, []]);
    expect(held("Acabamos en el hospital")).toBe(true);
    expect(held("Mon fils a été hospitalisé après le repas")).toBe(true);
  });
});

describe("langue et note, relecture du 25/12 (tour 39)", () => {
  it("un avis français court ou plein de mots étrangers n'est jamais lu dans une autre langue", () => {
    for (const t of [
      "Génial",
      "Super brunch",
      "Pasta al dente, un vrai regal",
      "Fish and chips correct",
      "Paella et sangria au top, comme en Espagne",
      "Chili con carne super",
      "Gambas a la plancha parfaites",
      "Merci Marco, super service",
      "Cocktails super bons, happy hour top",
      "Personnel super gentil",
      "Restaurant super, service super",
    ])
      expect([t, detectReviewLanguage(t) ?? "fr"]).toEqual([t, "fr"]);
  });

  it("avis étrangers de deux mots reconnus", () => {
    const cas: [string, string][] = [
      ["Terrible service", "en"],
      ["Awful", "en"],
      ["Troppo caro", "it"],
      ["Schlechter Service", "de"],
      ["Muito caro", "pt"],
      ["Prima", "nl"],
    ];
    for (const [t, l] of cas) expect([t, detectReviewLanguage(t)]).toEqual([t, l]);
  });

  it("un avis de 1 à 3 ★ n'est jamais remercié pour ses mots aimables, même si l'action choisie est « remercier »", () => {
    for (const language of Object.keys(FOREIGN) as ForeignLanguage[])
      for (const rating of [1, 2, 3])
        for (const action of ["remercier", "remercier_inviter"] as const) {
          const { text } = buildReplyDraft(
            { rating, author: null, text: null },
            {
              establishment: "Chez Test",
              signature: "S",
              action,
              template: null,
              tone: "chaleureux",
              language,
              forbiddenWords: [],
            },
          );
          expect(text).toContain(FOREIGN[language].bodies[rating === 3 ? "retour" : "negatif"]("Chez Test"));
        }
  });
});

describe("langues sans textes de réponse (tour 40)", () => {
  const others = [
    "Дуже смачно, дякую за гостинність і привітність",
    "Jättegod mat och trevlig personal",
    "Molt bon menjar i servei molt amable",
    "Çok güzel bir mekan, yemekler lezzetli",
    "Πολύ καλό φαγητό",
    "אוכל מצוין ושירות אדיב",
    "อาหารอร่อยมาก",
    "Velmi dobré jídlo, skvělá obsluha, doporučuji",
    "Hyvää ruokaa ja ystävällinen palvelu",
    "Fantastisk mat og hyggelig betjening",
    "Món ăn rất ngon, phục vụ nhiệt tình",
    "غذای عالی و برخورد خوب",
    "Makanan enak dan pelayanan ramah",
    "Odlična hrana i ljubazno osoblje",
  ];
  it("réponse en anglais, envoyée sans relecture", () => {
    for (const text of others) {
      const d = draft(5, text, "remercier");
      expect([text, d.language, checkAutoReply({ rating: 5, text }, d.text).hold]).toEqual([text, "en", []]);
      expect(d.text).toMatch(/^Hello Anna,[^]*The team at Le Patio$/);
    }
  });
  it("un avis français, sans texte ou incertain garde le modèle du restaurant", () => {
    for (const text of ["", "Excelente", "👍👍", ...REVIEWS.fr!])
      expect([text, isOtherLanguage(text), draft(5, text, "remercier").language]).toEqual([text, false, "fr"]);
    for (const [lang, texts] of Object.entries(REVIEWS))
      if (lang !== "null") for (const t of texts) expect([t, isOtherLanguage(t)]).toEqual([t, false]);
  });
  it("un fait grave attend une personne, lu dans le texte ou dans la traduction", () => {
    for (const text of [
      "Mycket god mat men min väska blev stulen",
      "Yemekler çok güzel ama çantam çalındı",
      "Πολύ καλό φαγητό αλλά βρήκα μια κατσαρίδα",
      "Дуже смачно, але в мене вкрали сумку",
      "Jídlo velmi dobré, ale ukradli mi kabelku",
      "Az étel nagyon finom, de ételmérgezés lett belőle",
      "האוכל טעים אבל מצאתי מקק",
    ])
      expect([text, checkAutoReply({ rating: 5, text }, "Thank you.").hold.length]).toEqual([text, 1]);
    expect(
      checkAutoReply(
        { rating: 5, text: "Πολύ καλό φαγητό", translation: "Very good food but someone followed me to the toilets" },
        "Thank you.",
      ).hold,
    ).toHaveLength(1);
  });
  it("un reproche illisible, sans traduction, attend ; avec sa traduction, il part", () => {
    const text = "Το φαγητό ήταν κρύο";
    expect(checkAutoReply({ rating: 2, text }, "Hello.").hold).toHaveLength(1);
    expect(checkAutoReply({ rating: 2, text, translation: "The food was cold" }, "Hello.").hold).toEqual([]);
  });
});
