import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { produitEtiquete, registreDemande } from "@/lib/ialtair/registres";
import { sansSite, suiteDuRegistre, suiteDuSite } from "@/lib/ialtair/registres-suite";
import { normaliser } from "@/lib/ialtair/texte";

const suite = (avant: string, q: string) => suiteDuRegistre(normaliser(q), normaliser(avant));

describe("IA.LTAIR : la suite d'une question sur un registre HACCP (tour 137)", () => {
  it.each([
    ["Quelles réceptions hier ?", "et jeudi ?", "quelles receptions recues jeudi"],
    ["Quelles réceptions hier ?", "et du 21 au 24 décembre ?", "quelles receptions recues du 21 au 24 decembre"],
    ["Quelles réceptions hier ?", "lesquelles étaient non conformes ?", "quelles livraisons ont ete refusees hier"],
    ["Le nettoyage est-il fait ?", "et hier ?", "qu est ce qu on a nettoye hier"],
    [
      "Combien d'étiquettes imprimées aujourd'hui ?",
      "et la semaine dernière ?",
      "les etiquettes faites la semaine derniere",
    ],
    [
      "Quels refroidissements ont été ratés ?",
      "et le mois dernier ?",
      "quels refroidissements ont ete rates le mois dernier",
    ],
    ["Quels produits périment aujourd'hui ?", "et demain ?", "quels produits periment demain"],
    ["La checklist d'ouverture est faite ?", "et la fermeture ?", "la checklist de fermeture est faite"],
    ["Résultat de la dernière analyse labo", "et la prochaine ?", "quand est la prochaine analyse"],
    ["Quels écarts restent à traiter ?", "comment je les ferme ?", "comment traiter un ecart"],
    ["Quelles livraisons ont été refusées ?", "comment on fait ?", "comment controler une livraison"],
    ["C'est quand la DLC de la crème ?", "et le lot ?", "numero de lot de la creme"],
    ["C'est quand la DLC de la crème ?", "et le beurre ?", "c est quand la dlc de la beurre"],
    ["La crème a été ouverte quand ?", "elle est encore bonne ?", "c est quand la dlc de la creme"],
  ])("%s puis %s", (avant, q, attendu) => {
    expect(suite(avant, q)).toBe(attendu);
    // La question réécrite n'est jamais réécrite une deuxième fois.
    expect(suiteDuRegistre(attendu, normaliser(avant))).toBeNull();
  });
  it("une suite réécrite se lit encore comme un registre : on peut enchaîner", () => {
    for (const avant of ["Quelles réceptions hier ?", "Le nettoyage est-il fait ?", "Les relevés d'hier"])
      expect(registreDemande(suite(avant, "et la semaine dernière ?")!), avant).not.toBeNull();
    expect(produitEtiquete(suite("C'est quand la DLC de la crème ?", "et le lot ?")!)).toEqual({
      nom: "creme",
      quoi: "lot",
    });
  });
  it.each([
    ["Quel est mon CA hier ?", "et jeudi ?"],
    ["Quelles réceptions hier ?", "merci"],
    ["Quelles réceptions hier ?", "quel est mon CA jeudi ?"],
    ["C'est quand la DLC de la crème ?", "pourquoi ?"],
    ["Quels écarts restent à traiter ?", "et jeudi ?"],
  ])("laisse son chemin habituel : %s puis %s", (avant, q) => expect(suite(avant, q)).toBeNull());
  it.each([
    ["Des malades signalés ?", "je fais quoi ?", "que faire si un client est malade"],
    ["Combien de sondes sont muettes ?", "je fais quoi ?", "que faire si une sonde ne repond plus"],
    ["Quel frigo a eu le plus de relevés hors limites ?", "c'est grave ?", "que faire si un frigo est trop chaud"],
    [
      "Quel frigo a eu le plus de relevés hors limites ?",
      "et cette semaine ?",
      "quel frigo a eu le plus de releves hors limites cette semaine",
    ],
    ["Quels écarts viennent des huiles ?", "et des frigos ?", "quels ecarts sur les frigos"],
    ["Quels jours on a oublié les relevés ?", "et le nettoyage ?", "quels jours on a oublie les nettoyage"],
    [
      "Quels jours on a oublié les nettoyages ?",
      "la semaine dernière ?",
      "quels jours on a oublie les nettoyages la semaine derniere",
    ],
    ["Quels produits périment demain ?", "et cette semaine ?", "quels produits periment cette semaine"],
    ["Le dernier écart c'était quoi ?", "et celui d'avant ?", "les ecarts ce mois ci"],
    ["Comment traiter un écart", "et celui d'avant ?", "les ecarts ce mois ci"],
    ["L'huile est à quel taux ?", "faut la changer ?", "quand changer l huile de friteuse"],
    ["L'huile est à quel taux ?", "quand on l'a changée ?", "quand changer l huile de friteuse"],
    ["Quand passe le dératiseur ?", "son numéro ?", "le contrat nuisibles se termine quand"],
    ["Quand passe le dératiseur ?", "et le labo ?", "quand est la prochaine analyse"],
  ])("une suite courte garde son sujet (C01-441 à 443) : %s puis %s", (avant, q, attendu) => {
    expect(suite(avant, q)).toBe(attendu);
    expect(suiteDuRegistre(attendu, normaliser(avant))).toBeNull();
  });
  it.each([
    ["Quelles livraisons ont été refusées ?", "pour quelle raison ?"],
    ["Quelles livraisons ont été refusées ?", "laquelle est la plus récente ?"],
    ["Combien de sondes sont muettes ?", "lesquelles ?"],
    ["Quels nettoyages restent à faire ?", "qui doit les faire ?"],
    ["Le PMS est à jour ?", "qu'est-ce qui a changé ?"],
    ["On est prêt pour l'inspection ?", "par quoi je commence ?"],
    ["Qui est formé à l'hygiène ?", "et qui ne l'est pas ?"],
    ["Les températures d'hier", "lesquelles étaient mauvaises ?"],
  ])("redonne la même liste, avec son détail (C01-442) : %s puis %s", (avant, q) =>
    expect(suite(avant, q)).toBe(normaliser(avant)),
  );
  it("« Et Café Démo ? » garde le registre dans l'autre établissement (C01-446)", () => {
    const noms = ["brasserie demo", "cafe demo"];
    const ailleurs = (avant: string, q: string) => suiteDuSite(normaliser(q), normaliser(avant), noms);
    expect(ailleurs("Quels écarts restent à traiter ?", "et Café Démo ?")).toBe(
      "quels ecarts restent a traiter a cafe demo",
    );
    expect(ailleurs("Quels écarts restent à traiter à Café Démo ?", "et à la Brasserie ?")).toBe(
      "quels ecarts restent a traiter a brasserie demo",
    );
    expect(ailleurs("Quand passe le dératiseur ?", "et Café Démo ?")).toBe("quand passe le deratiseur a cafe demo");
    // « Démo » désigne les deux ; une vente suit son chemin habituel.
    expect(ailleurs("Quels écarts restent à traiter ?", "et démo ?")).toBeNull();
    expect(ailleurs("Quel est mon CA hier ?", "et Café Démo ?")).toBeNull();
    expect(registreDemande(sansSite("les ecarts du mois a cafe demo", noms))).toBe("ecarts");
  });
  it.each([["Quels produits sont rappelés ?", "je fais quoi ?", "que faire d un lot rappele"]])(
    "après un rappel, la consigne (C01-455) : %s puis %s",
    (avant, q, attendu) => expect(suite(avant, q)).toBe(attendu),
  );
  it.each([
    ["Quel est notre taux de conformité ?", "bilan"],
    ["Combien de contrôles non conformes ce mois-ci ?", "bilan"],
    ["Est-ce qu'on est mieux que le mois dernier en hygiène ?", "bilan"],
    ["Quels sont les écarts les plus fréquents ?", "ecarts"],
    ["Combien d'écarts par mois ?", "ecarts"],
    ["Qu'est-ce qu'on a jeté hier ?", "sortis"],
    ["Quels produits sont finis ?", "sortis"],
    ["On a fait combien de relevés hier ?", "releves"],
    ["Quand est-ce qu'on a vérifié la sonde pour la dernière fois ?", "thermometres"],
    ["Quels plats ont été mal cuits ?", "plats"],
    ["Quelle zone n'a pas été nettoyée cette semaine ?", "oublis"],
    ["Quelle zone n'a pas été nettoyée ?", "nettoyage"],
    ["Mes attestations de formation hygiène expirent quand ?", "personnel"],
  ])("tour 117 : « %s » lit le registre %s", (q, registre) => {
    const t = normaliser(q);
    expect(registreDemande(enClair(t, true) ?? t)).toBe(registre);
  });
  it.each([
    "Quel est le taux de TVA ?",
    "Combien d'écarts de caisse par mois ?",
    "Quels plats ont été vendus ?",
    "Combien on a jeté ce mois-ci ?",
  ])("laisse aux autres sujets : %s", (q) => {
    const t = normaliser(q);
    expect(registreDemande(enClair(t, true) ?? t)).toBeNull();
  });

  it("la note et la date du dernier contrôle officiel, puis les produits du week-end (C01-466)", () => {
    const officiel = "quel est notre niveau alim confiance";
    expect(suiteDuRegistre("quelle note", officiel)).toBe(officiel);
    expect(suiteDuRegistre("c etait quand", officiel)).toBe(officiel);
    expect(suiteDuRegistre("et le chiffre d affaires", officiel)).toBeNull();
    expect(suiteDuRegistre("et ce week end", "quels produits periment demain")).toBe(
      "quels produits periment ce week end",
    );
  });
  it("« comment l'améliorer ? » redonne les points à reprendre avant un contrôle (C01-473)", () => {
    const avant = "quel est notre score haccp";
    expect(suiteDuRegistre("comment l ameliorer", avant)).toBe(avant);
  });
});

describe("IA.LTAIR : les suites de cuisine (tour 136, C01-521)", () => {
  it.each([
    ["Quand nettoyer les sols ?", "et la hotte ?", "quand nettoyer la hotte"],
    ["Quand nettoyer les sols ?", "et les frigos ?", "a quelle frequence nettoyer les frigos"],
    ["Le nettoyage est fait ?", "et la hotte ?", "le nettoyage de la hotte est fait"],
    [
      "La température la plus haute du frigo ce mois-ci ?",
      "et la plus basse ?",
      "la temperature la plus basse du frigo ce mois ci",
    ],
    ["Combien d'écarts hier ?", "et avant-hier ?", "les ecarts avant hier"],
    ["Quelles livraisons ont été refusées ?", "par quel fournisseur ?", "quelles livraisons ont ete refusees"],
    ["Le frigo est à 8 degrés", "ça fait 3 heures", "je jette quoi du frigo"],
    ["Le frigo est à 8 degrés", "je jette quoi ?", "je jette quoi du frigo"],
    ["Servir des œufs crus", "et pour une femme enceinte ?", "que faire si une cliente est enceinte"],
    ["Faut-il porter des gants en cuisine ?", "et une charlotte ?", "faut il porter une charlotte"],
    ["Dernier relevé du frigo", "par qui ?", "qui les a faits"],
    ["L'huile de friture", "elle est bonne ?", "quand changer l huile de friteuse"],
    ["Quelles étiquettes hier ?", "je peux les réimprimer ?", "comment imprimer une etiquette"],
  ])("%s puis %s", (avant, q, attendu) => expect(suite(avant, q)).toBe(attendu));
  it.each([
    ["Plats témoins", "combien de jours ?"],
    ["Le lave-vaisselle est à quelle température ?", "et le rinçage ?"],
    ["Une livraison à 9 degrés", "et si c'est du surgelé ?"],
    ["Prêt pour un contrôle ?", "c'est quoi le plus urgent ?"],
    ["Combien d'écarts ouverts ?", "depuis quand ?"],
    ["Quels thermomètres sont à vérifier ?", "tous ?"],
  ])("la réponse d'avant porte déjà le détail : %s puis %s", (avant, q) =>
    expect(suite(avant, q)).toBe(normaliser(avant)),
  );
  it.each([
    ["Quel est mon CA hier ?", "ça fait 3 heures"],
    ["Quel est mon CA hier ?", "par qui ?"],
    ["Le frigo est à 8 degrés", "et mon CA ?"],
  ])("ne prend pas une autre question : %s puis %s", (avant, q) => expect(suite(avant, q)).toBeNull());
});
