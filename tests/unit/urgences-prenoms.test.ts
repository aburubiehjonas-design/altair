/** Une urgence dite avec un prénom, de l'équipe ou non (CA15-214, CA15-215) : chaque signe croisé avec chaque façon de nommer. */
import { describe, expect, it } from "vitest";
import { normaliser } from "@/lib/ialtair/texte";
import { dangerDit } from "@/lib/ialtair/urgences";

const lire = (q: string) => dangerDit(normaliser(q));
const NOMS =
  "Karim,Emma,Sofiane,Li,Jean-Paul,Karim Benali,Noël,Rose,Mamadou,Mme Dupont,M. Martin,Zoé,Xiao Ming,Pierre,Olive,Nguyen,Vite Karim,En cuisine Emma,Au secours Lou,Mon frère,Fatou,Chloé et Hugo".split(
    ",",
  );
const GRAVES =
  "ne bouge plus|bouge plus|ne répond plus|ne parle plus|ne se relève pas|ne réagit plus|ne respire plus|respire mal|est tombé raide|s'est effondré|s'est écroulé|est par terre|est au sol|fait une crise|fait une crise d'épilepsie|convulse|tremble de partout|est tombé|vient de tomber|est inconscient|a perdu connaissance|s'est évanoui|a fait un malaise|suffoque|s'étouffe|saigne beaucoup|a le souffle coupé|a mal à la poitrine|se sent mal|ne va pas bien du tout|a la bouche tordue|est paralysé d'un côté|menace de se tuer|veut mourir|n'arrive plus à respirer|est tout bleu|ne tient plus debout|gonfle du visage|délire|a reçu un coup sur la tête|s'est coupé|s'est brûlé|s'est blessé".split(
    "|",
  );

describe("une urgence dite avec un prénom", () => {
  it.each(GRAVES)("« … %s »", (signe) => {
    expect(NOMS.filter((nom) => !/le 15|18 ou le 112/.test(lire(`${nom} ${signe}`)?.texte ?? ""))).toEqual([]);
  });

  it("donne les gestes d'une brûlure", () => {
    expect(lire("Karim s'est brûlé")?.titre).toBe("Une brûlure");
  });

  it.each(
    "Le CA s'est effondré|CA s'est effondré|Le frigo ne répond plus|Frigo ne répond plus|Le wifi ne répond plus|Pennylane ne répond plus|La caisse ne bouge plus|Mes ventes sont tombées|Marge s'est effondrée|Tout est par terre|Rien ne bouge plus|La terrine s'est effondrée|La pâte est tombée|La clientèle ne bouge plus|Samedi s'est effondré|Noël est tombé un vendredi|Karim est absent demain|Karim est en retard|Karim est tombé malade|Karim ne vient pas|Karim veut une prime|Karim fait une pause|Emma ne répond plus à mes messages|Emma ne répond plus au téléphone|Karim ne parle plus à Emma|Karim ne parle pas français|Karim s'est coupé les cheveux|Karim est tombé d'accord|Karim est tombé amoureux|Karim est tombé de fatigue|Karim menace de démissionner|Un serveur menace de partir|Karim est coincé dans les bouchons".split(
      "|",
    ),
  )("« %s » n'est pas une urgence", (q) => expect(lire(q)).toBeNull());
});
