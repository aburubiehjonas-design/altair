import { describe, expect, it } from "vitest";
import { autreChoix, cles, DUREE_SAISIE_MS, lireSaisie, ressemblance } from "@/lib/web/saisie-gardee";

const t = (name: string, type = "text") => ({ name, type });

describe("saisie gardée quand la session expire", () => {
  it("se relit pendant 30 minutes, puis est oubliée", () => {
    const s = { path: "/equipe/nouveau", owner: "u:o", at: 1_000, ids: "", bouton: "Enregistrer", champs: [] };
    expect(lireSaisie(JSON.stringify(s), 2_000)).toEqual(s);
    expect(lireSaisie(JSON.stringify(s), 1_000 + DUREE_SAISIE_MS)).toBeNull();
    expect(lireSaisie(JSON.stringify(s), 0)).toBeNull();
  });
  it("ignore un contenu illisible", () => {
    expect(lireSaisie(null, 0)).toBeNull();
    expect(lireSaisie("{", 0)).toBeNull();
    expect(lireSaisie('{"path":"/x"}', 0)).toBeNull();
  });
  it("distingue les champs de même nom par leur rang", () => {
    expect(cles([t("ligne"), t("ligne"), t("note")])).toEqual(["ligne:text:0", "ligne:text:1", "note:text:0"]);
  });
  it("reconnaît un formulaire dont un champ dépend d'un choix, pas un autre formulaire", () => {
    const cdd = [t("prenom"), t("nom"), t("kind", "select-one"), t("endDate", "date")];
    expect(ressemblance(cdd.slice(0, 3), cdd)).toBe(0.75);
    expect(ressemblance([t("q", "search")], cdd)).toBe(0);
    expect(ressemblance([], [])).toBe(0);
  });
  it("reconnaît le formulaire rouvert sur un autre choix, qui n'a pas les mêmes champs (C11-184)", () => {
    const v = (name: string, value = "", type = "text") => ({ name, type, value });
    const commun = (choix: string) => [v("topicType", choix, "select-one"), v("summary"), v("day", "", "date")];
    const ouvert = [...commun("STANDARD"), v("ctaType"), v("ctaUrl")];
    const offre = [...commun("OFFER"), v("title"), v("start"), v("end"), v("coupon"), v("url"), v("terms")];
    expect(ressemblance(ouvert, offre)).toBeLessThan(0.6);
    expect(autreChoix(ouvert, offre)).toBe(true);
    // Même choix : les champs en plus ne viennent pas de lui, c'est un autre formulaire.
    expect(autreChoix([...commun("OFFER"), v("ctaType"), v("ctaUrl")], offre)).toBe(false);
    expect(autreChoix(ouvert.slice(0, 2), offre)).toBe(false);
    expect(autreChoix([...ouvert, v("autre")], offre)).toBe(false);
    expect(autreChoix([], [])).toBe(false);
  });
});
