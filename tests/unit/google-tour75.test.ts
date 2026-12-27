/** Audit 360° Google, tour 75 : défauts trouvés en préparant deux millions de réponses d'essai. */
import { describe, expect, it } from "vitest";
import { placerNom } from "@/lib/format/lieu";
import { checkAutoReply, ratingMismatch } from "@/lib/reputation/reply-safety";
import { buildReplyDraft, defaultSignature, type DraftOptions } from "@/lib/reputation/rules";

const options = (establishment: string, template: string | null = null): DraftOptions => ({
  establishment,
  signature: defaultSignature(establishment, "fr"),
  action: "remercier",
  template,
  tone: "chaleureux",
  language: "fr",
  forbiddenWords: [],
});
const silent = { rating: 5, author: null, text: null };

describe("réponses aux avis", () => {
  it.each(["Les Trois Étoiles", "Le 5 Étoiles", "L'AUBERGE DES DEUX ÉTOILES"])(
    "« %s » : le nom du restaurant n'est pas une note, la réponse part (C21-220)",
    (name) => {
      const { text } = buildReplyDraft({ ...silent, rating: 4 }, options(name));
      expect(checkAutoReply({ rating: 4, text: null }, text, name).hold).toEqual([]);
    },
  );

  it("une autre note que celle de l'avis reste refusée, même chez « Les Trois Étoiles »", () => {
    expect(ratingMismatch("Merci pour vos 5 étoiles aux Trois Étoiles", 2, "Les Trois Étoiles")).toEqual([5]);
    expect(ratingMismatch("Merci pour vos 3 étoiles", 5, "Le Bistrot")).toEqual([3]);
    expect(ratingMismatch("Merci pour vos 3 étoiles", 5, "")).toEqual([3]);
  });

  it("avis sans texte : ni grand vide ni espace à la place de {perso} (C21-221)", () => {
    const o = options("Le Bistrot", "Merci {prenom} !\n\n{perso}\n\nÀ bientôt ! {perso}\nL'équipe");
    expect(buildReplyDraft(silent, o).text).toBe("Merci !\n\nÀ bientôt !\nL'équipe");
  });

  it("modèle fait seulement de marqueurs : la réponse habituelle, jamais un texte vide (C21-222)", () => {
    expect(buildReplyDraft(silent, options("Le Bistrot", "{perso} {motcle}")).text).toBe(
      buildReplyDraft(silent, options("Le Bistrot")).text,
    );
    expect(buildReplyDraft(silent, options("Le Bistrot", "🙏")).text).toBe("🙏");
  });

  it("« au {etablissement} » avec « Chez Paul » : jamais « au Chez Paul » (C21-223)", () => {
    const put = (t: string) => placerNom(t, "{etablissement}", "Chez Paul");
    expect(put("À bientôt au {etablissement}, l'équipe du {etablissement}")).toBe(
      "À bientôt chez Paul, l'équipe de Chez Paul",
    );
    expect(put("Au {etablissement}, ce soir")).toBe("Chez Paul, ce soir");
    expect(placerNom("au {etablissement}", "{etablissement}", "La Table")).toBe("à La Table");
    expect(placerNom("du {etablissement}", "{etablissement}", "L'Étoile")).toBe("de L'Étoile");
    expect(placerNom("au {etablissement}", "{etablissement}", "Bistrot du Port")).toBe("au Bistrot du Port");
  });
});
