/**
 * Toutes les façons de nommer quelqu'un, lues par toutes les règles d'urgence (audit 360°, CA15-204) : une liste unique, pour
 * qu'un signe grave soit reconnu quel que soit le mot choisi. Sans « il », « elle » ni « je », ajoutés là où ils ont un sens.
 */
export const FAMILLE = "freres?|soeurs?|oncles?|tantes?|cousine?s?|neveux?|nieces?|beau frere|belle soeur";
export const UNE_PERSONNE =
  FAMILLE +
  "|clients?|clientes?|convives?|dames?|monsieur|messieurs|madame|femmes?|hommes?|mari|epouse|mamies?|papis?|papys?|grands? meres?|grands? peres?|meres?|peres?|maman|papa|vieux|vieille|ancien|gars|types?|mecs?|nanas?|filles?|fils|garcons?|enfants?|petits?|petites?|gosses?|gamine?s?|momes?|bebes?|nourrisson|ados?|jeunes?|personnes?|quelqu un|gens|passante?s?|visiteurs?|visiteuses?|voisine?s?|touristes?|serveu\\w*|cuisini\\w*|cuistots?|commis|plongeu\\w*|barman|barmaid|chef|cheffe|second|patron|patronne|manager|gerante?|apprentie?s?|stagiaires?|extras?|livreurs?|livreuses?|facteur|equipiere?s?|salariee?s?|employee?s?|collegues?|copain|copine|amie?s?";
