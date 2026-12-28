import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gardeSiCachee, gardeSiQuittee, lireFormulaire, trouverFormulaire } from "@/lib/web/saisie-gardee";

/** Faux éléments : la suite tourne sans navigateur ; le parcours réel est essayé à la main dans l'appli. */
class Input {}
class Textarea {
  type = "textarea";
  name = "caption";
  constructor(public value: string) {}
  getAttribute = () => null;
  hasAttribute = () => false;
  matches = () => false;
}
const photo = (id: string, rang?: number) => ({
  dataset: { choix: id, ...(rang === undefined ? {} : { rang: String(rang) }) },
  textContent: "Jamais publiée",
  getAttribute: () => String(rang !== undefined),
});
const formulaire = (photos: ReturnType<typeof photo>[], legende: string) =>
  ({
    elements: [new Textarea(legende)],
    querySelectorAll: (s: string) => (s.includes("aria-pressed") ? photos : []),
    querySelector: () => ({ textContent: "Programmer" }),
  }) as unknown as HTMLFormElement;

describe("Appli MARKETING : un texte commencé n'est plus perdu (tour 13)", () => {
  beforeEach(() => {
    vi.stubGlobal("HTMLInputElement", Input);
    vi.stubGlobal("HTMLTextAreaElement", Textarea);
    vi.stubGlobal("HTMLSelectElement", class {});
  });
  afterEach(() => vi.unstubAllGlobals());

  it("garde la saisie quand le téléphone ferme la page ou qu'un autre onglet est touché", () => {
    for (const p of ["/instagram/programmer", "/facebook/commentaires", "/reputation/actualites/nouvelle"]) {
      expect(gardeSiCachee(p)).toBe(true);
      expect(gardeSiQuittee(p)).toBe(true);
    }
    expect(gardeSiCachee("/haccp/nettoyage")).toBe(true);
    expect(gardeSiQuittee("/haccp/nettoyage")).toBe(false);
    expect(gardeSiCachee("/equipe/planning")).toBe(false);
    // Appli Planning, tour 33 : photo du justificatif de transport, message d'une demande d'absence.
    expect(gardeSiCachee("/mon-planning/transport")).toBe(true);
    expect(gardeSiQuittee("/mon-planning/absences")).toBe(false);
    expect(gardeSiCachee("/instagrammable")).toBe(false);
  });

  it("retient les photos par leur identifiant, dans l'ordre des touchers", () => {
    const lu = lireFormulaire(formulaire([photo("a", 1), photo("b"), photo("c", 0)], "Ma légende"));
    expect(lu.appuis).toEqual(["c", "a"]);
    expect(lu.champs[0]?.value).toBe("Ma légende");
  });

  it("retrouve le formulaire vide de la même page", () => {
    const lu = lireFormulaire(formulaire([photo("a", 0)], "Ma légende"));
    const vide = formulaire([photo("a"), photo("b")], "");
    expect(trouverFormulaire(lu, { forms: [vide] } as unknown as Document)).toBe(vide);
  });

  it("ne met jamais le texte d'un restaurant dans le formulaire d'un autre (tour 15)", () => {
    class Select {
      name = "establishmentId";
      type = "select-one";
      multiple = false;
      constructor(
        public value: string,
        public options: { value: string }[],
      ) {}
      getAttribute = () => null;
      matches = () => false;
    }
    vi.stubGlobal("HTMLSelectElement", Select);
    const page = (value: string, ...ids: string[]) => {
      const f = formulaire([], "Ma légende");
      (f.elements as unknown as unknown[]).push(
        new Select(
          value,
          ids.map((v) => ({ value: v })),
        ),
      );
      return f;
    };
    const lu = lireFormulaire(page("a", "a", "b"));
    const deux = page("b", "a", "b");
    expect(trouverFormulaire(lu, { forms: [deux] } as unknown as Document)).toBe(deux);
    expect(trouverFormulaire(lu, { forms: [page("b", "b")] } as unknown as Document)).toBeNull();
  });

  it("deux affiches aux mêmes champs : le texte revient à la bonne, ou à aucune (C11-185)", () => {
    const affiche = (code: string, texte: string) =>
      ({
        ...formulaire([], texte),
        querySelectorAll: (s: string) =>
          s.includes("hidden")
            ? [
                { name: "establishmentId", value: "r1" },
                { name: "code", value: code },
                { name: "token", value: "secret" },
              ]
            : [],
      }) as unknown as HTMLFormElement;
    const lu = lireFormulaire(affiche("eau", "Ma légende"));
    expect(lu.cible).toBe("code=eau");
    const [cse, eau] = [affiche("cse", ""), affiche("eau", "")];
    expect(trouverFormulaire(lu, { forms: [cse, eau] } as unknown as Document)).toBe(eau);
    expect(trouverFormulaire(lu, { forms: [cse, affiche("prix", "")] } as unknown as Document)).toBeNull();
  });
});
