/**
 * Prénoms et noms de famille courants, sans accent. Les guides s'en servent dans leurs exemples (« Mme Martin ne vient plus ») :
 * chercher la personne montrait trois guides sans rapport (C08-199). Les noms qui sont aussi des mots (petit, rose, Noël)
 * n'y sont pas.
 */
const NAMES = new Set(
  "adam ahmed alain alexandre alice aminata andre anna antoine arthur aurelie baptiste benjamin bernard bertrand blanchard bonnet boyer brigitte brunet bruno camille catherine celine charlotte chloe christine christophe claire clement colas daniel david denis didier dubois dufour dumas dumont dupond dupont durand duval elise emilie emma eric ethan fatou faure fernandez florian francois francoise frederic gabriel garcia garnier gauthier gautier gerard girard guerin guillaume henry hugo ines isabelle jacques jade joly jules julia julie juliette karim kevin lambert laura laurent lea lefebvre legrand leila leo leroux leroy lina lopez lou louis louise lucas manon margaux marion martin martine martinez mathieu mathilde maxime mehdi meyer michel mila mohamed monique moreau morel morin muller nadia nathalie nathan nguyen nicolas noa olivier pascal patrick paul pauline perez perrin petitjean philippe pierre quentin raphael richard robert robin roger romain rousseau roussel roux samir sanchez sandrine sarah schmitt sebastien simon sofia sophie stephane sylvie theo thierry thomas tom valerie veronique vincent yanis zoe".split(
    " ",
  ),
);

/** La recherche ne contient-elle que des noms de personne ? Attend un texte passé par `searchKey`. */
export const onlyNames = (key: string): boolean => {
  const words = key.split(" ").filter(Boolean);
  return words.length > 0 && words.every((w) => NAMES.has(w));
};
