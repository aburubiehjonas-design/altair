import { describe, expect, it } from "vitest";
import { answerComment, checkPost, frDate, parseProfile, propose, type XhsFacts } from "@/lib/xiaohongshu/rules";
import { frLongDay, parisInstant } from "@/lib/social/rules";
import { applyCardMessage, cardSize, defaultCard, layoutCard, textOps } from "@/lib/reputation/review-card";
import { textWidth } from "@/lib/typo/rules";
import { buildReplyDraft, withoutKeywordSentence } from "@/lib/reputation/rules";
import { DIRECTORY_CATALOG } from "@/lib/seo/directories";

const FACTS: XhsFacts = {
  paris: true,
  french: true,
  address: null,
  hoursZh: null,
  hoursFr: null,
  mains: null,
  menuZh: false,
  alipay: false,
  closedDays: ["2026-12-31"],
};

describe("Xiaohongshu (tour 21)", () => {
  it("un client mécontent n'est jamais remercié pour son compliment", () => {
    for (const c of [
      "我不喜欢这家",
      "不太喜欢",
      "不推荐",
      "没有想象中好吃",
      "没那么好吃",
      "C'est pas bon du tout",
      "Pas super, dommage",
      "Horrible",
      "The food was not good",
      "I didn't like it, thanks",
    ])
      expect(answerComment(c, FACTS, "2026-12-24"), c).toMatchObject({
        careful: true,
        head: expect.stringContaining("mécontent"),
      });
    for (const c of ["很喜欢！", "不错", "太好吃了", "Super, merci", "Not bad, thanks"])
      expect(answerComment(c, FACTS, "2026-12-24")!.head, c).toBe("Compliment");
  });
  it("une annonce ne se programme pas après la soirée, la fermeture ou le menu", () => {
    const p = {
      title: "巴黎",
      body: "来坐坐吧",
      tags: [],
      photos: 1,
      now: new Date("2026-12-24T10:00:00Z"),
      closedDays: FACTS.closedDays,
    };
    const check = (kind: string, day: string, o: { lastDay?: string; eventDay?: string }, code: string) =>
      checkPost({ ...p, kind, at: parisInstant(day, "18:30"), ...o }).find((c) => c.code === code)!;
    expect(check("soiree", "2026-12-30", { lastDay: "2026-12-29" }, "date")).toMatchObject({
      state: "corriger",
      label: "Trop tard : la soirée sera passée (29 décembre)",
    });
    expect(check("soiree", "2026-12-29", { lastDay: "2026-12-29" }, "date").state).toBe("bon");
    expect(check("fermeture", "2027-01-02", { lastDay: "2027-01-01" }, "date").label).toContain("(1er janvier)");
    expect(check("soiree", "2026-12-28", { lastDay: "2026-12-31", eventDay: "2026-12-31" }, "ouverture")).toMatchObject(
      { state: "voir", label: expect.stringContaining("noté fermé le jour de la soirée") },
    );
    expect(check("ambiance", "2026-12-28", {}, "ouverture").state).toBe("bon");
  });
  it("un menu proposé sur une période donne ses dates", () => {
    const menu = { kind: "menu" as const, name: "Menu de Noël", price: "45.00", courses: 3 };
    const p = propose({ ...menu, from: "2026-12-24", to: "2027-01-01" }, FACTS);
    expect(p.body).toContain("供应日期：12月24日至1月1日");
    expect(p.fr).toContain("Proposé du 24 décembre au 1er janvier");
    expect(propose({ ...menu, from: "2026-12-24", to: null }, FACTS).fr).toContain("Proposé à partir du 24 décembre");
    expect(propose({ ...menu, from: null, to: null }, FACTS).body).not.toContain("供应日期");
    expect(propose(menu, FACTS).body).not.toContain("供应日期");
  });
  it("le premier du mois s'écrit « 1er »", () => {
    expect([frDate("2027-01-01"), frDate("2027-01-11"), frDate("2027-01-21")]).toEqual([
      "1er janvier",
      "11 janvier",
      "21 janvier",
    ]);
    expect(frLongDay("2027-01-01", "2026-12-24")).toBe("vendredi 1er janvier 2027");
    expect(frLongDay("2026-12-11", "2026-12-24")).toBe("vendredi 11 décembre");
  });
  it("le texte copié par « Partager » contient le lien du profil", () => {
    expect(parseProfile("我在小红书等你 https://xhslink.com/m/AbCdEf，复制本条信息")).toBe("xhslink.com/m/AbCdEf");
    expect(parseProfile("Mon profil https://www.xiaohongshu.com/user/profile/5f1Ab9?x=1 à voir")).toBe(
      "xiaohongshu.com/user/profile/5f1Ab9",
    );
    expect(parseProfile("voir https://evil.com/user/profile/abcd")).toBeNull();
  });
});

describe("carte d'avis (tour 21)", () => {
  const D = { name: "Chez Exemple", adresse: "" };
  it("une longue adresse de site reste dans la carte", () => {
    for (const site of [
      "restaurant-exemple-de-provence.fr/reservation-en-ligne",
      `${"restaurant-exemple".repeat(4)}.fr`,
    ]) {
      const c = { ...defaultCard(D), infos: { ...defaultCard(D).infos, site: site.slice(0, 80) } };
      const { w } = cardSize(c);
      const ops = textOps(layoutCard(c, "verso", { bleed: 0, qrUrl: null, hasLogo: false }));
      for (const o of ops) expect(o.x + textWidth(o.text, o.size, o.face), o.text).toBeLessThanOrEqual(w - 4);
      expect(ops.map((o) => o.text).join("")).toContain(site.slice(0, 80));
    }
  });
  it("chat : « texte blanc sur fond noir », couleurs accordées, police sans serif", () => {
    const say = (m: string) => applyCardMessage(defaultCard(D), m, D);
    expect(say("Texte blanc sur fond noir").card.colors).toMatchObject({ texte: "#ffffff", fond: "#111111" });
    expect(say("texte noir sur un fond beige").card.colors).toMatchObject({ texte: "#111111", fond: "#e9dcc3" });
    expect(say("Étoiles vertes").card.colors.accent).toBe("#2e7d4f");
    expect(say("étoiles violettes").card.colors.accent).toBe("#5b2a86");
    expect(say("Police sans serif").card.font).toBe("moderne");
    expect(say("Police avec serif").card.font).toBe("elegante");
    expect(say("85 sur 55 mm").card.custom).toEqual({ w: 85, h: 55 });
  });
});

describe("réponses et annuaires (tour 21)", () => {
  it("modèle avec {motcle} mais sans mot-clé : la phrase s'en va, pas de trou", () => {
    const t = "Merci {prenom} ! Venez pour {motcle} ! À bientôt.";
    expect(withoutKeywordSentence(t)).toBe("Merci {prenom} ! À bientôt.");
    expect(withoutKeywordSentence("Notre {motcle}")).toBe("Notre {motcle}");
    const draft = (keywords: string[]) =>
      buildReplyDraft(
        { author: "Paul", text: "", rating: 5 },
        {
          action: "remercier",
          template: t,
          keywords,
          establishment: "Chez Exemple",
          signature: "",
          forbiddenWords: [],
          tone: "chaleureux",
          language: "fr",
        },
      ).text;
    expect(draft([])).toContain("Merci Paul ! À bientôt.");
    expect(draft(["terrasse"])).toContain("Venez pour terrasse !");
  });
  it("aucun conseil ne renvoie vers un module retiré", () => {
    expect(JSON.stringify(DIRECTORY_CATALOG)).not.toMatch(/module Affichage|Canva|Studio/);
  });
});
