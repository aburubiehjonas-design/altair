import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SensReponse } from "@/app/(app)/reputation/sens-reponse";
import { FOREIGN, replyInFrench, type ForeignLanguage, type ReplyKind } from "@/lib/reputation/replies-foreign";
import { REPLY_LANGUAGES } from "@/lib/reputation/review-language";

/** Google, tour 42 (C21-148) : le restaurateur lit en français ce qui part en son nom dans une autre langue. */
const write = (l: ForeignLanguage, k: ReplyKind, est = "Le Patio") =>
  `${FOREIGN[l].hello("Anna")}\n\n${FOREIGN[l].bodies[k](est)}\n\n${FOREIGN[l].signature(est)}`;

describe("sens d'une réponse étrangère", () => {
  it("chaque langue et chaque sorte de réponse a son sens, le bon", () => {
    const says: Record<ReplyKind, RegExp> = {
      negatif: /désolés/,
      retour: /aurait rendu votre visite parfaite/,
      inviter: /un autre plat/,
      remercier: /accueillir à nouveau\.$/,
    };
    for (const l of Object.keys(FOREIGN) as ForeignLanguage[])
      for (const k of Object.keys(says) as ReplyKind[]) {
        const r = replyInFrench(write(l, k));
        expect([l, k, r?.language]).toEqual([l, k, REPLY_LANGUAGES[l]]);
        expect([l, k, r?.meaning]).toEqual([l, k, expect.stringMatching(says[k])]);
      }
  });
  it("un texte modifié n'a pas de sens supposé ; une réponse en français n'affiche rien", () => {
    const es = write("es", "remercier");
    expect(replyInFrench(es.replace("muy pronto.", "muy pronto. Le invitamos a cenar."))).toEqual({
      language: "espagnol",
      meaning: null,
    });
    expect(replyInFrench("Bonjour Anna,\n\nMerci beaucoup pour votre avis.\n\nL'équipe du Patio")).toBeNull();
    expect(replyInFrench(null)).toBeNull();
    expect(replyInFrench("Hello Anna,\n\nThank you so much for your review.\n\nThe team")?.meaning).toBeNull();
  });
  it("à l'écran : la langue, puis le sens", () => {
    const html = renderToStaticMarkup(createElement(SensReponse, { text: write("pl", "negatif"), prepared: true }));
    expect(html).toContain("Réponse préparée en polonais, ce qu&#x27;elle dit :");
    expect(html).toContain("désolés");
    expect(renderToStaticMarkup(createElement(SensReponse, { text: "Merci beaucoup pour votre avis." }))).toBe("");
  });
});
