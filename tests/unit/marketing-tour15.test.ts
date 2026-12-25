import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { personalTouch, reviewFeel } from "@/lib/reputation/personal-touch";
import { buildReplyDraft, themesOf } from "@/lib/reputation/rules";
import { applyCardMessage, defaultCard, type CardDefaults } from "@/lib/reputation/review-card";
import { anonymizeReviewExcerpt, foodEmoji } from "@/lib/google-posts/rules";
import { countHashtags, parseHashtags, withHashtags } from "@/lib/social/rules";
import { adaptCaption, parseUsernames } from "@/lib/social/engagement";
import { MetaError, replyToComment } from "@/lib/social/meta";
import { themeOf } from "@/lib/seo/weekly";
import { draftDescription } from "@/lib/seo/rules";

// Audit 360°, chantier 04 (Marketing), tour 15 : textes écrits tout seuls, parfois publiés sans relecture.
const feel = (text: string, rating: number) => reviewFeel(text, rating);

describe("réponses aux avis : ALTAIR comprend ce que le client a écrit", () => {
  it("« trop salé » parle de la cuisine, jamais de la propreté", () => {
    for (const t of [
      "Le plat était trop salé",
      "Soupe trop salée",
      "plat trop sale",
      "Le plat e\u0301tait trop sale\u0301",
    ]) {
      expect(themesOf(t), t).toEqual(["cuisine"]);
      expect(feel(t, 2), t).toEqual({ praised: [], regretted: ["cuisine"] });
    }
    expect(personalTouch({ rating: 2, text: "Trop salé !" })).not.toMatch(/propreté/);
    expect(themesOf("Toilettes trop sales")).toEqual(["proprete"]);
    expect(themesOf("Tables sales, service correct")).toContain("proprete");
  });

  it("une négation ne suffit pas à faire un reproche dans un bon avis", () => {
    expect(feel("Pas d'attente", 5)).toEqual({ praised: ["attente"], regretted: [] });
    expect(feel("Je n'ai pas attendu", 5).regretted).toEqual([]);
    expect(feel("Je ne peux que recommander ce service", 5).regretted).toEqual([]);
    expect(feel("Jamais déçus par la cuisine", 5)).toEqual({ praised: ["cuisine"], regretted: [] });
    expect(feel("Attente pas trop longue", 4).regretted).toEqual([]);
    expect(feel("Une belle soirée tout au long du repas", 5)).toEqual({ praised: ["cuisine"], regretted: [] });
    // Les vrais reproches d'un bon avis restent entendus.
    expect(feel("Très bon mais un peu trop salé", 4).regretted).toEqual(["cuisine"]);
    expect(feel("Le dessert n'était pas très bon", 4).regretted).toEqual(["cuisine"]);
    expect(feel("Un peu trop cher", 4).regretted).toEqual(["prix"]);
    expect(feel("Pas mal d'attente", 4).regretted).toEqual(["attente"]);
  });

  it("un compliment nié n'est jamais remercié", () => {
    expect(feel("Poisson pas frais et pas bon", 1)).toEqual({ praised: [], regretted: ["cuisine"] });
    expect(feel("Le serveur n'était pas aimable", 2)).toEqual({ praised: [], regretted: ["service"] });
    expect(feel("Service jamais vraiment sympathique", 3).praised).toEqual([]);
  });

  it("remercie pour la rapidité, pas pour « l'attente »", () => {
    const t = personalTouch({ rating: 5, text: "Service rapide" });
    expect(t).toMatch(/le service et la rapidité/);
    expect(t).not.toMatch(/attente/);
  });

  it("« bonne table » n'est pas « la réservation »", () => {
    expect(personalTouch({ rating: 5, text: "Une très bonne table" })).toBe("");
    const o = {
      establishment: "Le Bistrot",
      signature: "L'équipe",
      action: "alerte" as const,
      template: null,
      tone: "chaleureux" as const,
      language: "fr" as const,
      forbiddenWords: [],
    };
    expect(buildReplyDraft({ rating: 1, author: null, text: "Table bancale" }, o).text).not.toMatch(/réservation/);
    expect(buildReplyDraft({ rating: 1, author: null, text: "Réservation perdue" }, o).text).toMatch(/la réservation/);
  });
});

describe("actualités Google", () => {
  it("l'émoji correspond au plat", () => {
    expect(foodEmoji("Boeuf bourguignon")).toBe("🥩");
    expect(foodEmoji("Bœuf bourguignon")).toBe("🥩");
    expect(foodEmoji("Œufs mimosa")).toBe("🍳");
    expect(foodEmoji("Thé vert")).toBe("🫖");
    expect(foodEmoji("The best place")).toBeNull();
    expect(foodEmoji("Verre de vin")).toBe("🍷");
    expect(foodEmoji("Poireaux vinaigrette")).toBeNull();
    expect(foodEmoji("Théâtre")).toBeNull();
  });
  it("retire le nom de l'auteur sans manger les « de » et les « la »", () => {
    expect(anonymizeReviewExcerpt("Marie de la Tour recommande la carte de saison", "Marie de la Tour")).toBe(
      "de la recommande la carte de saison",
    );
    expect(anonymizeReviewExcerpt("Un vrai plaisir, la salle est belle", "Paul de la Roche")).toBe(
      "Un vrai plaisir, la salle est belle",
    );
  });
  it("ne parle plus d'un écran retiré", () => {
    for (const f of ["src/lib/google-posts/rules.ts", "src/lib/reputation/review-card.ts"])
      expect(readFileSync(f, "utf8")).not.toMatch(/dans le Studio/);
  });
});

describe("réseaux sociaux", () => {
  it("garde le « œ » des hashtags", () => {
    expect(parseHashtags("#bœuf #Œufs #crème")).toEqual(["#boeuf", "#Oeufs", "#creme"]);
  });
  it("ne compte pas deux fois un hashtag déjà dans la légende", () => {
    expect(countHashtags(withHashtags("Bonjour #paris11", parseHashtags("#paris11 #bistrot")))).toBe(2);
    expect(readFileSync("src/components/social/caption-field.tsx", "utf8")).toMatch(/countHashtags\(withHashtags\(/);
  });
  it("le nom de la cible n'est pas relu comme la ville d'origine", () => {
    expect(
      adaptCaption(
        "Le Soleil, à Lyon #LeSoleil",
        { name: "Le Soleil", place: "Lyon" },
        { name: "Brasserie de Lyon", place: "Paris" },
      ),
    ).toBe("Brasserie de Lyon, à Paris #BrasseriedeLyon");
  });
  it("lit un lien Instagram partagé, avec ou sans https", () => {
    expect(
      parseUsernames("instagram.com/foo https://www.instagram.com/bar?igsh=abc== m.instagram.com/baz/ @qux", null),
    ).toEqual({ ok: ["foo", "bar", "baz", "qux"], bad: [] });
  });
  it("réponse à un commentaire sans retour de Meta : jamais présentée comme non partie", async () => {
    const conn = { token: "t", pageId: "100200300", igUserId: "17841400000000001" };
    const reply = (f: Parameters<typeof replyToComment>[4]) => replyToComment(conn, "instagram", "1781", "Merci", f);
    await expect(
      reply(async () => {
        throw new Error("socket hang up");
      }),
    ).rejects.toThrow(/peut-être déjà en ligne/);
    await expect(reply(async () => ({ status: 502, text: async () => "<html>" }))).rejects.toThrow(/peut-être déjà/);
    await expect(reply(async () => ({ status: 200, text: async () => "{}" }))).rejects.toThrow(/peut-être déjà/);
    // Rien n'est parti (connexion jamais établie) : message habituel, réessai sans risque.
    const refused = Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    const e = await reply(async () => {
      throw refused;
    }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MetaError);
    expect((e as MetaError).message).toMatch(/injoignable/);
  });
});

describe("référencement", () => {
  it("thèmes écrits avec leurs accents, pluriels et tirets reconnus", () => {
    expect(themeOf("restaurant vegetarien paris")).toBe("végétarien");
    expect(themeOf("petit-déjeuner paris 11")).toBe("petit déjeuner");
    expect(themeOf("terrasses paris")).toBe("terrasse");
    expect(themeOf("plats à emporter")).toBe("à emporter");
    expect(themeOf("matcha latte")).toBeNull();
  });
  it("la description proposée ne dit que ce qui est dans la fiche", () => {
    const d = draftDescription({ name: "Le Bistrot", city: "Paris", cuisines: [], priceRange: null, bookingUrl: null });
    expect(d).not.toMatch(/maison|frais|privatisation|téléphone|cuisine/);
    expect(d.length).toBeGreaterThanOrEqual(120);
    expect(
      draftDescription({ name: "B", city: null, cuisines: ["Italienne"], priceRange: null, bookingUrl: "x" }),
    ).toMatch(/propose une cuisine Italienne|propose une cuisine italienne/);
  });
});

describe("carte d'avis : messages", () => {
  const d = {
    name: "Le Bistrot",
    adresse: "",
    telephone: "",
    site: "",
    reseau: "",
    brand: null,
  } as unknown as CardDefaults;
  it("comprend les nombres à virgule", () => {
    const r = applyCardMessage(defaultCard(d), "8,5 x 5,5 cm", d);
    expect(r.replies).toEqual(["Format 85 × 55 mm."]);
    const q = applyCardMessage(defaultCard(d), "QR 2,5 cm, fond noir", d);
    expect(q.card.qrMm).toBe(25);
    expect(q.card.colors.fond).toBe("#111111");
  });
  it("accorde « ajouté » avec l'information", () => {
    expect(applyCardMessage(defaultCard(d), "ajoute horaires 12h-14h", d).replies[0]).toMatch(
      /^Horaires ajoutés au verso/,
    );
    expect(applyCardMessage(defaultCard(d), "ajoute adresse 1 rue de la Paix", d).replies[0]).toMatch(
      /^Adresse ajoutée/,
    );
  });
});

describe("le restaurant choisi est gardé d'une page à l'autre", () => {
  it("liens et retours portent l'établissement", () => {
    const actions = readFileSync("src/app/(app)/reseaux-sociaux/actions.ts", "utf8");
    expect(actions.match(/redirect\(programmed\(f\)\)/g)).toHaveLength(2);
    expect(actions.match(/rememberSocialChoices\(s\.ctx/g)).toHaveLength(2);
    expect(readFileSync("src/components/social/engagement-views.tsx", "utf8")).toMatch(
      /commentaires\?e=\$\{establishmentId\}/,
    );
    const views = readFileSync("src/components/social/network-views.tsx", "utf8");
    expect(views).not.toMatch(/href="\/(reputation\/photos|instagram\/programmer)"/);
  });
});
