/**
 * Nationalités (v0.283, demande du porteur du 08/12 : « Nationalité : mettre directement les pays et à sélectionner pour
 * pas d'erreur »). Le salarié choisit un pays ; la fiche garde la nationalité au féminin, telle que l'écrivent les contrats
 * (« de nationalité française »). France en premier, puis ordre alphabétique des pays.
 */
export const NATIONALITIES: readonly (readonly [country: string, nationality: string])[] = [
  ["France", "française"],
  ["Afghanistan", "afghane"], ["Afrique du Sud", "sud-africaine"], ["Albanie", "albanaise"], ["Algérie", "algérienne"],
  ["Allemagne", "allemande"], ["Andorre", "andorrane"], ["Angola", "angolaise"], ["Arabie saoudite", "saoudienne"],
  ["Argentine", "argentine"], ["Arménie", "arménienne"], ["Australie", "australienne"], ["Autriche", "autrichienne"],
  ["Azerbaïdjan", "azerbaïdjanaise"], ["Bahreïn", "bahreïnienne"], ["Bangladesh", "bangladaise"], ["Belgique", "belge"],
  ["Bénin", "béninoise"], ["Biélorussie", "biélorusse"], ["Bolivie", "bolivienne"], ["Bosnie-Herzégovine", "bosnienne"],
  ["Brésil", "brésilienne"], ["Bulgarie", "bulgare"], ["Burkina Faso", "burkinabè"], ["Burundi", "burundaise"],
  ["Cambodge", "cambodgienne"], ["Cameroun", "camerounaise"], ["Canada", "canadienne"], ["Cap-Vert", "cap-verdienne"],
  ["Centrafrique", "centrafricaine"], ["Chili", "chilienne"], ["Chine", "chinoise"], ["Chypre", "chypriote"],
  ["Colombie", "colombienne"], ["Comores", "comorienne"], ["Congo", "congolaise"], ["Congo (RDC)", "congolaise (RDC)"],
  ["Corée du Sud", "sud-coréenne"], ["Costa Rica", "costaricienne"], ["Côte d'Ivoire", "ivoirienne"], ["Croatie", "croate"],
  ["Cuba", "cubaine"], ["Danemark", "danoise"], ["Djibouti", "djiboutienne"], ["Égypte", "égyptienne"],
  ["Émirats arabes unis", "émirienne"], ["Équateur", "équatorienne"], ["Érythrée", "érythréenne"], ["Espagne", "espagnole"],
  ["Estonie", "estonienne"], ["États-Unis", "américaine"], ["Éthiopie", "éthiopienne"], ["Finlande", "finlandaise"],
  ["Gabon", "gabonaise"], ["Gambie", "gambienne"], ["Géorgie", "géorgienne"], ["Ghana", "ghanéenne"], ["Grèce", "grecque"],
  ["Guatemala", "guatémaltèque"], ["Guinée", "guinéenne"], ["Guinée-Bissau", "bissau-guinéenne"], ["Guinée équatoriale", "équato-guinéenne"],
  ["Haïti", "haïtienne"], ["Honduras", "hondurienne"], ["Hongrie", "hongroise"], ["Inde", "indienne"], ["Indonésie", "indonésienne"],
  ["Irak", "irakienne"], ["Iran", "iranienne"], ["Irlande", "irlandaise"], ["Islande", "islandaise"], ["Israël", "israélienne"],
  ["Italie", "italienne"], ["Jamaïque", "jamaïcaine"], ["Japon", "japonaise"], ["Jordanie", "jordanienne"],
  ["Kazakhstan", "kazakhe"], ["Kenya", "kényane"], ["Kosovo", "kosovare"], ["Koweït", "koweïtienne"], ["Laos", "laotienne"],
  ["Lettonie", "lettone"], ["Liban", "libanaise"], ["Liberia", "libérienne"], ["Libye", "libyenne"], ["Liechtenstein", "liechtensteinoise"],
  ["Lituanie", "lituanienne"], ["Luxembourg", "luxembourgeoise"], ["Macédoine du Nord", "macédonienne"], ["Madagascar", "malgache"],
  ["Malaisie", "malaisienne"], ["Mali", "malienne"], ["Malte", "maltaise"], ["Maroc", "marocaine"], ["Maurice", "mauricienne"],
  ["Mauritanie", "mauritanienne"], ["Mexique", "mexicaine"], ["Moldavie", "moldave"], ["Monaco", "monégasque"], ["Mongolie", "mongole"],
  ["Monténégro", "monténégrine"], ["Mozambique", "mozambicaine"], ["Népal", "népalaise"], ["Nicaragua", "nicaraguayenne"],
  ["Niger", "nigérienne"], ["Nigeria", "nigériane"], ["Norvège", "norvégienne"], ["Nouvelle-Zélande", "néo-zélandaise"],
  ["Oman", "omanaise"], ["Ouganda", "ougandaise"], ["Ouzbékistan", "ouzbèke"], ["Pakistan", "pakistanaise"], ["Palestine", "palestinienne"],
  ["Panama", "panaméenne"], ["Paraguay", "paraguayenne"], ["Pays-Bas", "néerlandaise"], ["Pérou", "péruvienne"], ["Philippines", "philippine"],
  ["Pologne", "polonaise"], ["Portugal", "portugaise"], ["Qatar", "qatarienne"], ["République dominicaine", "dominicaine"],
  ["République tchèque", "tchèque"], ["Roumanie", "roumaine"], ["Royaume-Uni", "britannique"], ["Russie", "russe"], ["Rwanda", "rwandaise"],
  ["Salvador", "salvadorienne"], ["Sénégal", "sénégalaise"], ["Serbie", "serbe"], ["Sierra Leone", "sierra-léonaise"],
  ["Singapour", "singapourienne"], ["Slovaquie", "slovaque"], ["Slovénie", "slovène"], ["Somalie", "somalienne"], ["Soudan", "soudanaise"],
  ["Sri Lanka", "sri-lankaise"], ["Suède", "suédoise"], ["Suisse", "suisse"], ["Syrie", "syrienne"], ["Tadjikistan", "tadjike"],
  ["Taïwan", "taïwanaise"], ["Tanzanie", "tanzanienne"], ["Tchad", "tchadienne"], ["Thaïlande", "thaïlandaise"], ["Togo", "togolaise"],
  ["Tunisie", "tunisienne"], ["Turquie", "turque"], ["Ukraine", "ukrainienne"], ["Uruguay", "uruguayenne"], ["Venezuela", "vénézuélienne"],
  ["Vietnam", "vietnamienne"], ["Yémen", "yéménite"], ["Zambie", "zambienne"], ["Zimbabwe", "zimbabwéenne"],
  ["Apatride", "apatride"],
];

const key = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
const BY_KEY = new Map<string, string>();
for (const [country, nat] of NATIONALITIES) { BY_KEY.set(key(nat), nat); BY_KEY.set(key(country), nat); }

/** Nationalité de la liste correspondant à la saisie (nationalité ou pays, sans tenir compte des accents ni des majuscules). */
export function canonicalNationality(v: string | null | undefined): string | null {
  return v ? BY_KEY.get(key(v)) ?? null : null;
}
