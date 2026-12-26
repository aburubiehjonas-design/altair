/**
 * Boissons alcoolisées dans une publication préparée sans personne (C04-217). La loi Évin (code de la santé publique,
 * L3323-4) demande le message sanitaire, sur l'image aussi pour les réseaux sociaux ; Google refuse d'inviter à acheter de
 * l'alcool. ALTAIR ne met donc jamais un alcool en avant de lui-même : une personne relit, puis valide.
 */
export const ALCOHOL_WARNING = "L'abus d'alcool est dangereux pour la santé. À consommer avec modération.";

export const ALCOHOL_HOLD =
  "Boisson alcoolisée dans le texte ou la photo : relisez avant de publier. La loi demande d'écrire « L'abus d'alcool est dangereux pour la santé », aussi sur l'image.";

/** Mots qui disent l'alcool à eux seuls. */
const DRINK = [
  "bi[eè]res?|beers?|pintes?|ipa|stouts?|lagers?|pils(?:ner)?|houblon|vins?|wines?|champagnes?|cr[eé]mants?|proseccos?|cavas?|p[eé]t[- ]?nat",
  "beaujolais|cidres?|poir[eé]s? (?:fermier|brut|bouch[eé])|hydromel|kirs?|sangrias?|vins? chauds?|cocktails?|ap[eé]ros?|ap[eé]ritifs?|digestifs?|dig[eé]os?|happy hours?|coupettes?|shots?|shooters?",
  "mojitos?|spritz|margaritas?|pi[nñ]a coladas?|bloody[- ]mary|mimosas?|negronis?|daiquiris?|ca[iï]pirinhas?|cosmopolitan|moscow mules?|long island|cuba libre|old[- ]fashioned|irish coffees?|punchs?|ti['’ -]?punch|planteurs?|martinis?|bellinis?",
  "gin(?: tonic)?|vodkas?|whisk(?:y|ys|ies|ey)|bourbon|rhums?|tequilas?|mezcals?|piscos?|cacha[cç]a|cognacs?|armagnacs?|calvados|eaux?[- ]de[- ]vie|grappa|schnaps|absinthe|g[eé]n[eé]pi|liqueurs?|limoncellos?|amaretto|sambuca|ouzo|raki|vermouths?|x[eé]r[eè]s|sherry|mad[eè]re|sak[eé]s?|soju|baijiu",
  "pastis|ricard|aperol|campari|get[- ]?(?:27|31)|j[aä]germeister|baileys|chartreuse|cointreau|grand[- ]marnier|suze|picon|lillet",
  "guinness|leffe|heineken|kronenbourg|1664|grimbergen|affligem|chouffe|desperados|pelforth|stella artois|hoegaarden|duvel|tsingtao|asahi|kirin|peroni|carlsberg",
  "m[eé]docs?|pomerol|sauternes|monbazillac|gigondas|vacqueyras|crozes[- ]hermitage|condrieu|muscadets?|pouilly[- ]fum[eé]|pouilly[- ]fuiss[eé]|meursault|pommard|gevrey[- ]chambertin|mercurey|morgon|brouilly|juli[eé]nas|chiroubles|moulin[- ][aà][- ]vent|c[oô]te[- ]r[oô]tie|nuits[- ]saint[- ]georges|vosne[- ]roman[eé]e|(?:\\p{L}+[- ])?montrachet|pessac[- ]l[eé]ognan|saint[- ]v[eé]ran|pic[- ]saint[- ]loup|menetou[- ]salon|brunello|amarone|valpolicella",
  "c[oô]tes?[- ](?:du|de|des)[- ](?:rh[oô]ne|provence|gascogne|bourg|blaye|beaune|nuits|duras|roussillon|brouilly)|vinho verde|chianti|barolo|montepulciano|lambrusco|rioja",
  "riesling|gew[uü]rztraminer|sylvaner|pinots?|chardonnay|sauvignon|merlot|syrah|cabernet|malbec|gamay|viognier|chenin|corbi[eè]res|minervois|juran[cç]on|madiran|picpoul",
  "trinque[rz]?|trinquons|(?:grands?|premiers?|nos|de|des|les) crus|(?:grand|premier) cru|mill[eé]simes?|(?:au|en) verre|au pichet|à la pression|(?:un|du|le|ce|nos|notre|des) ros[eé]s?|un demi",
].join("|");
/** Un contenant, puis une couleur : « pichet de rouge », « verre de rosé », « coupe de bulles ». */
const COLOUR = "rouges?|blancs?|ros[eé]s?|bulles";
const GLASS = "verres?|ballons?|pichets?|carafes?|bouteilles?|coupes?|quarts?|demis?|magnums?|d[eé]gustations?";
/** Villes et régions qui sont aussi des vins : jamais seules, sinon toute publication d'un restaurant de Bordeaux serait retenue. */
const TOWN =
  "bordeaux|bourgogne|alsace|provence|languedoc|loire|touraine|corse|beaune|anjou|chablis|sancerre|saint[- ][eé]milion|margaux|pauillac|saint[- ]est[eè]phe|chinon|saumur|cahors|bandol|vouvray|bourgueil|banyuls|m[aâ]con|bergerac|gaillac|fitou|maury|cassis|porto|saint[- ]joseph|hermitage|cornas|volnay|givry|rully|fronsac|lirac|tavel|rasteau|cairanne|faug[eè]res|saint[- ]chinian|saint[- ]amour|patrimonio|quincy|reuilly|marsannay|ch[aâ]teauneuf(?:[- ]du[- ]pape)?";
const CONTEXT = [
  `(?:${GLASS}) d(?:e |u |es |['’])(?:${COLOUR}|${TOWN})`,
  `(?:un|petit|bon|notre|nos|ce) (?:${TOWN})`,
  // « Le Chablis était délicieux » : une ville ne prend pas d'article ; un pays ou un fruit, si.
  `le (?!languedoc|cassis|anjou)(?:${TOWN})`,
  `(?:${TOWN})(?: sup[eé]rieur)? (?:(?:19|20)\\d\\d|${COLOUR})`,
].join("|");
// Pas de « lookbehind » : ce code va aussi dans le navigateur, et les anciens iPad (iOS 15) ne le lisent pas.
const WORD = new RegExp(`(^|[^\\p{L}\\p{N}])(?:${CONTEXT}|${DRINK})(?![\\p{L}\\p{N}])`, "giu");
/** « Coq au vin », « moules au vin blanc », « baba au rhum », « œufs mimosa », « vanille Bourbon » : un plat, pas un verre. */
const COOKING =
  /(?:au|aux|à la|à l['’]|sauce|vinaigre de|flamb[eé]e?s? au|r[eé]duction de|gel[eé]e de|sorbet|glace|vanille|(?:œ|oe)ufs?|virgin)\s*$/iu;
/** « Place au beaujolais », « soirée au champagne » : là, c'est bien le verre. */
const PARTY = /(?:place|soir[eé]es?|initiation|retour|ode|week-end)\s+(?:au|aux|à la|à l['’])\s*$/iu;
/** « Cocktail de crevettes », « bière sans alcool ». */
const NOT_A_DRINK =
  /^\s*(?:-\s?ardennes?|(?:\p{L}+\s+)?sans alcool|(?:de |d['’]|aux? )(?:crevettes?|crabe|[eé]crevisses?|fruits de mer))/iu;

const plain = (t: string) =>
  ` ${t
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;

/** `house` : boissons de la carte du restaurant (`houseDrinks`), reconnues par leur nom même inventé. */
export function mentionsAlcohol(text: string | null | undefined, house: readonly string[] = []): boolean {
  const t = (text ?? "").normalize("NFC").replace(/#/g, " ");
  for (const m of t.matchAll(WORD)) {
    const before = t.slice(0, m.index + m[1]!.length);
    if (COOKING.test(before) && !PARTY.test(before)) continue;
    if (NOT_A_DRINK.test(t.slice(m.index + m[0].length))) continue;
    return true;
  }
  if (!house.length || !t.trim()) return false;
  const p = plain(t);
  return house.some((h) => p.includes(plain(h)));
}

const SOFT =
  /(?:^| )(?:cafes?|expressos?|espressos?|decas?|noisette|cappuccinos?|lattes?|macchiatos?|thes?|tea|matcha|infusions?|tisanes?|verveine|chocolats?|eaux?|evian|vittel|badoit|perrier|san pellegrino|jus|sodas?|coca|cola|pepsi|orangina|fanta|sprite|schweppes|ice tea|limonades?|citronnades?|sirops?|smoothies?|milk ?shakes?|lait|mocktails?|virgin|kombucha|sans alcool|diabolos?) /;
/**
 * Boissons de la carte à relire avant toute publication sans personne : toutes celles qui ne sont pas clairement sans alcool.
 * Une boisson au nom maison (« Le Fictif », servi au bar) est ainsi relue, faute de savoir ce qu'elle contient.
 */
export const houseDrinks = (names: readonly string[]): string[] =>
  names.filter((n) => plain(n).trim().length >= 4 && !SOFT.test(plain(n)));
