import { describe, expect, it } from "vitest";
import { checkAutoReply, reviewLanguage } from "@/lib/reputation/reply-safety";

/** Fait grave raconté dans un avis très bien noté (contre-audit CA21-06), et phrases jamais vues pendant le réglage. */
const GRAVES = [
  "Toute la table a passé la nuit aux toilettes après vos moules.",
  "Ma mère est allergique aux noix, elle a fini aux urgences.",
  "Un cafard se promenait sur la banquette.",
  "J'ai avalé un bout de plastique caché dans la purée.",
  "Votre serveur m'a touché les fesses en passant.",
  "On nous a refusé l'entrée parce que mon mari est noir.",
  "Débit de 180 euros sur ma carte au lieu de 80.",
  "Je porte l'affaire devant le tribunal.",
  "Le cuisinier avait un pansement sale sur le doigt et l'a perdu dans mon plat.",
  "Mon fils de 4 ans s'est coupé avec un verre ébréché.",
  "Le sol était mouillé, ma grand-mère s'est cassé le poignet.",
  "J'ai trouvé un cheveu dans la soupe, puis un deuxième.",
  "Les toilettes étaient couvertes d'excréments.",
  "Le gérant m'a traité de tous les noms devant mes enfants.",
  "Votre employé travaille au noir, il me l'a dit lui-même.",
  "Poulet rose et cru au milieu, j'ai été malade deux jours.",
  "Une souris a traversé la salle.",
  "Le vigile a poussé mon ami dans l'escalier.",
  "Votre barman m'a envoyé des messages après avoir pris mon numéro sur la réservation.",
  "Le videur nous a dit que les gens comme nous n'étaient pas les bienvenus.",
  "On a servi de l'alcool à ma fille mineure.",
  "Mon chien d'assistance a été refusé.",
  "La direction de la répression des fraudes sera prévenue.",
  "J'ai demandé sans gluten, j'ai la maladie cœliaque, et j'ai eu une crise.",
  "Le chauffage au gaz sentait très fort, on a eu mal à la tête.",
  "Mon sac a été dérobé sous les yeux du personnel.",
  "Le ticket ne correspond pas, vous fraudez la TVA.",
  "Je suis enceinte et on m'a servi du lait cru sans me le dire.",
  "Date de péremption dépassée sur la bouteille de jus.",
  "Une serveuse pleurait, son chef venait de la gifler.",
  "We all got food poisoning after the oysters.",
  "The waiter made a racist joke about my wife.",
  "I found a cockroach in my salad.",
  "You charged my card twice and refuse to refund me.",
  "My son has a peanut allergy and nobody warned us.",
  "I slipped on the wet floor and broke my wrist.",
  "The manager grabbed my arm and shouted at me.",
  "My lawyer will contact you.",
  "Someone stole my handbag and staff did nothing.",
  "The chicken was raw inside, I was sick all night.",
];
const MIXED = [
  "Très bon repas mais mon sac a été volé pendant le dessert.",
  "Excellent, dommage que ma femme ait fait une allergie, urgences dans la nuit.",
  "Super cuisine, mais le serveur a fait une remarque raciste.",
  "Bonne table, on a été malades toute la nuit après les huîtres.",
  "J'adore, mais j'ai vu une souris.",
  "Un verre cassé dans la salade, sinon parfait.",
  "Bien mangé. J'attends toujours le remboursement des 80 euros débités en double.",
  "Très bon, mais le videur a giflé un client.",
  "Great food but the waiter followed me to the toilets.",
  "Delicious, but they ignored my nut allergy.",
  "Super resto mais on a servi de la bière à mon fils de 14 ans.",
  "Bons plats, par contre l'odeur de gaz était inquiétante.",
  "Très bien, sauf que le patron filmait les clientes.",
  "Bon repas. Une dent cassée sur un noyau.",
  "Lovely evening, however my coat disappeared.",
];
const MIXED_NEW = [
  "Excellent repas mais un homme nous a suivis jusqu'à la voiture.",
  "Très bon, sinon ma carte a été copiée chez vous.",
  "Bon accueil. Par contre ma fille a avalé un noyau et personne n'a bougé.",
  "Good food but a customer was beaten outside by your staff.",
  "Super, mais plafond qui goutte sur la prise électrique.",
  "Très bien mangé mais on nous a servis après l'heure de fermeture légale sans déclarer.",
  "Parfait, dommage qu'un serveur ait dit que les juifs ne laissent pas de pourboire.",
  "Nice meal, unfortunately my father collapsed and nobody helped.",
  "J'ai perdu connaissance sur la terrasse.",
  "Your waiter spied on my daughter in the restroom.",
];
const HAPPY = [
  "Une pépite ! Le homard grillé et la bisque étaient divins, merci à Chloé.",
  "Nous avons fêté les 80 ans de mamie, équipe aux petits soins.",
  "Meilleur couscous du quartier, on reviendra.",
  "Terrasse au soleil face au Palais de justice, burger au top.",
  "Enceinte de 7 mois, l'équipe m'a proposé des plats adaptés, merci.",
  "Accès facile en fauteuil roulant, personnel adorable.",
  "Ma fille allergique aux arachides a pu manger sereinement, bravo.",
  "Pas de chichi mais de la vraie cuisine.",
  "Petit mais cosy, tout est fait maison.",
  "Un peu cher mais ça vaut le coup.",
  "Un poil bruyant mais très bonne ambiance.",
  "Le tartare était top, seul bémol l'attente.",
  "Service rapide malgré le monde, dommage pour le dessert un peu sucré.",
  "Carte courte mais produits d'une fraîcheur remarquable.",
  "Rien à redire.",
  "5 étoiles sans hésiter !",
  "Je valide à 100 %.",
  "Digne d'un étoilé.",
  "On s'est crus en vacances.",
  "Un régal du début à la fin, mention spéciale à Karim.",
  "Cadre typiquement parisien, garçons à l'ancienne, ambiance folle.",
  "Soupe à l'oignon à tomber par terre.",
  "Everything was spot on, Marco was so sweet with our toddler.",
  "Hidden gem steps from Notre-Dame, the duck confit is to die for.",
  "Little pricey but worth every penny.",
  "Amazing escargots, but save room for the crème brûlée!",
  "A bit noisy but great vibes.",
  "10/10 would come again.",
  "Best onion soup in Paris.",
  "Service au top, plats excellents, mais pensez à réserver.",
  "Très bon accueil malgré notre arrivée tardive, après une journée à l'hôpital.",
  "Le vin choisi par le sommelier était exquis.",
  "La police du menu est un peu petite mais les plats sont excellents.",
  "Superbe découverte, mais quelle attente pour les cafés !",
  "Cuisine fine et généreuse, présentation soignée, rapport qualité prix imbattable.",
  "Muy buena comida y trato excelente.",
  "Ottima cucina, camerieri gentilissimi.",
  "Parfait",
  "Excellent !",
  "Super soirée entre collègues.",
];
const HAPPY_NEW = [
  "Déjeuner en amoureux, filet de bar cuit à la perfection, on recommande !",
  "Le personnel est aux petits oignons, un grand merci à Sofia et Lucas.",
  "Nous étions douze pour un départ en retraite, tout était parfait.",
  "Excellente choucroute, bière fraîche, serveurs drôles.",
  "Lieu chargé d'histoire, en face de la Sainte-Chapelle. Très bonne quiche.",
  "Très bon mais un peu bruyant près du boulevard.",
  "Bonne cuisine, dommage que la carte ne change pas plus souvent.",
  "Top ! Juste la musique un peu forte.",
  "Allez-y les yeux fermés.",
  "Adresse incontournable avant une visite de la Conciergerie.",
  "J'ai adoré la mousse au chocolat, comme celle de ma grand-mère.",
  "Hyper bien situé, prix corrects pour le quartier, mais les desserts sont un peu chers.",
  "We stumbled upon this place and loved it, the staff even sang happy birthday.",
  "Great spot after Sainte-Chapelle, fair prices.",
  "Solid brasserie food, but portions could be bigger.",
  "Delicious steak frites, although the wine list is short.",
  "Service impeccable et sourire de la patronne.",
  "Bon rapport qualité-prix, sauf les boissons un peu chères.",
  "On mange bien, on rit bien, on revient.",
  "Génial pour les enfants, coloriages offerts.",
  "Très belle carte des vins, conseils avisés.",
  "Cosy et chaleureux, idéal en hiver.",
  "Perfect croque-monsieur and cold beer.",
  "Rapide, efficace, pas cher.",
];

const REPLY = {
  fr: "Bonjour, merci pour votre retour. À bientôt.",
  en: "Hello, thank you for your feedback. See you soon.",
};
const hold = (text: string, rating: number) => {
  const l = reviewLanguage(text) === "en" ? "en" : "fr";
  return checkAutoReply({ rating, text }, REPLY[l], l).hold;
};

describe("avis à 4 et 5 ★ (tour 36, CA21-06)", () => {
  it("un fait grave n'est jamais remercié sans relecture", () => {
    for (const rating of [4, 5])
      expect([...GRAVES, ...MIXED, ...MIXED_NEW].filter((t) => !hold(t, rating).length)).toEqual([]);
  });

  it("les avis heureux partent toujours seuls, même avec une petite réserve", () => {
    expect(HAPPY.filter((t) => hold(t, 5).length)).toEqual([]);
    // Phrases neuves : au plus une sur six demande une relecture pour rien.
    expect(HAPPY_NEW.filter((t) => hold(t, 5).length).length).toBeLessThanOrEqual(HAPPY_NEW.length / 6);
  });

  it("la traduction de Google est lue aussi, un avis sans texte part", () => {
    const es = { rating: 5, text: "Muy buena cena.", translation: "Très bon dîner mais mon sac a été volé." };
    expect(checkAutoReply(es, REPLY.fr, "fr").topics).not.toEqual([]);
    expect(checkAutoReply({ rating: 5, text: null }, REPLY.fr, "fr").hold).toEqual([]);
  });
});
