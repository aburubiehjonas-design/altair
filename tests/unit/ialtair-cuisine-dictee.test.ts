import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { produitEtiquete, registreDemande } from "@/lib/ialtair/registres";
import { normaliser } from "@/lib/ialtair/texte";

const clair = (q: string) => enClair(normaliser(q), q.includes("?"));

describe("IA.LTAIR : questions dictées ou mal tapées en cuisine (tour 139)", () => {
  it.each([
    ["kel produit je doi jeté", "entames"],
    ["ya quoi a jeter", "entames"],
    ["montre moi les truc perimé", "entames"],
    ["combien decart", "ecarts"],
    ["les ecarts a faire", "ecarts"],
    ["kesskil reste a netoyer", "nettoyage"],
    ["refroidisement en cours", "refroidissements"],
    ["la livraison de ce matin etait conforme", "refusees"],
    ["le labo passe quand", "analyses"],
    ["étiquettes d'hier", "etiquettes"],
  ])("%s", (q, registre) => {
    const c = clair(q)!;
    expect(registreDemande(c), c).toBe(registre);
    expect(enClair(c, true)).toBeNull();
  });
  it.each(["dlc creme", "la crème est bonne jusqu'à quand", "quand on a décongelé la crème"])(
    "le produit nommé : %s",
    (q) => expect(produitEtiquete(clair(q)!)?.nom).toBe("creme"),
  );
  it("un rappel : la question lit le registre, la nouvelle garde sa consigne", () => {
    expect(clair("le lot L-T33 est rappelé ?")).toBe("quels lots sont rappeles");
    expect(clair("y a un rappel sur la crème ?")).toBe("quels lots sont rappeles");
    expect(clair("le lot L-T33 est rappelé")).toBeNull();
    expect(clair("y a un rappel sur la crème")).toBeNull();
  });
  it.each([
    "dlc dépassée",
    "dlc secondaire",
    "Quel est mon CA hier ?",
    "combien fait le midi",
    "il reste quoi en stock",
    "combien de clients hier",
  ])("ne touche pas : %s", (q) => expect(clair(q)).toBeNull());
  it("les contrôles de plats, sans prendre les règles", () => {
    expect(registreDemande(normaliser("les contrôles de plats d'aujourd'hui"))).toBe("plats");
    expect(registreDemande(normaliser("quelle température pour une remise en température"))).toBeNull();
    expect(registreDemande(normaliser("combien de temps pour une remise en température"))).toBeNull();
  });
});
