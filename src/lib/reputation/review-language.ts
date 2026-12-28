import { connu } from "@/lib/format/dictionnaire";

/**
 * Langue d'un avis, reconnue sans service extérieur (demande de Jonas du 25/12/2026 : répondre dans la langue du client).
 * Alphabet d'abord (japonais, coréen, chinois, arabe, russe), puis mots courants pour l'alphabet latin. Un mot partagé par
 * plusieurs langues compte moins qu'un mot propre à une seule. Dans le doute : null, et la réponse reste en français.
 */
export const REPLY_LANGUAGES = {
  fr: "français",
  en: "anglais",
  es: "espagnol",
  it: "italien",
  de: "allemand",
  pt: "portugais",
  nl: "néerlandais",
  pl: "polonais",
  ru: "russe",
  zh: "chinois",
  "zh-Hant": "chinois traditionnel",
  ja: "japonais",
  ko: "coréen",
  ar: "arabe",
} as const;
export type ReplyLanguage = keyof typeof REPLY_LANGUAGES;

/**
 * Mots courants, sans accents. Les langues du second groupe ne sont pas proposées en réponse : elles évitent de prendre du
 * catalan pour de l'espagnol ou du suédois pour de l'allemand.
 */
const WORDS: Record<string, string> = {
  fr: `le la les l un une des du de d et est tres pas pour avec nous vous il elle mais tout toute tous bien bon bonne tres plat plats service etait etaient sont plus que qu qui dans au aux ce c cette j ai on ne n en sur par se s son sa ses notre nos mon ma mes je sans chez aussi trop fait cuisine accueil equipe serveur serveurs serveuse merci personnel cadre endroit adresse rapport qualite prix agreable delicieux excellent parfait super recommande top repas carte rien dire toujours nous avons ete deux fois peu si quel quelle vraiment bonjour bravo restaurant resto genial correct sympa decu vers heure heures arrive arrives servi servis terrasse ile nuit jour soir midi adore adoree adorons aime staff must resto burger tuerie copieux gourmand impeccable magnifique excellente excellents excellentes froid froide horrible local propre genereux deguster regal`,
  en: `rip ripoff told don people serve the and was is very not for with we you it but all good great food service were are more than that which in of this s i ve my they had nice friendly amazing awesome lovely delicious tasty loved love perfect excellent recommended recommend highly wonderful staff place really our to a an on at so would will be have has from there here best restaurant what when just really even though wine well back again thank thanks waiter waitress beautiful fantastic atmosphere super everything experience terrible awful horrible average location must visit rude overpriced no complaints complaint whatsoever nothing everyone never avoid trap tourist disappoints disappoint disappointed disappointing found her his she daughter husband wife nobody away into their them after before every worth wait waited waiting slow clean dirty cheap expensive price prices drinks dinner lunch breakfast value money time friends kids spot cozy vibe vibes worst ever meal superb small big huge tiny flavours flavour flavors flavor hidden gem gems stars must try cute outstanding overrated underrated fresh ingredients kind yummy attentive server servers coffee evening fair quick cooked portions loud noisy busy crowded enjoyed`,
  es: `el la los las un una unos y es muy no para con nosotros pero todo todos bueno buena buenos buenas comida servicio estaba estaban son mas que en de del al lo se nos me mi su por sin tambien como fue hemos gracias trato camarero camareros camarera sitio lugar precio precios cerca encantador calidad excelente rico rica riquisimo recomendable recomiendo volveremos atencion ambiente amable amables todo bien encanto encantado genial personal restaurante he ha donde cuando mejor hay perfecto delicioso buenisimo espectacular atendido fria frio lento mala malo caro mesa esta este nada hemos ido sopa cebolla increible dos veces cobraron comer mientras noche encontre muchas carne raciones pequenas platos postre postres esperamos mucho ruido mesas juntas demasiado patatas pelo novia habia ese decepcion sabor sin trampa turistas evitadlo minutos cuenta local pero tardaron pesimo pesima probar hijos hijo dejaron ninguna alguna avise`,
  it: `il lo la i gli le un uno una e molto non per con noi ma tutto tutti buono buona buoni buone ottimo ottima ottimi cibo servizio era erano sono piu che in di del della dei al alla nel nella si ci mi da anche come stato stata abbiamo grazie cameriere camerieri posto locale prezzo prezzi qualita eccellente consigliato consiglio torneremo gentile gentili gentilissimi personale ristorante ho ha dove quando meglio perfetto delizioso buonissimo squisito accoglienza bello bellissimo piatti cucina mangiato siamo stati male freddo fredda freddi lento cameriera attesa sempre molta poco proprio questo questa consigliatissimo consigliatissima zuppa cipolle troppo caro cara nostro nostra mia mio porzioni piccole carne dopo hanno notte cena pancia zuppe dolci tavolo abbiamo patatine fredde tavoli rumore senza proprietario davanti clienti vino caldo pane duro trappola turisti evitate minuti conto senza ne vale pena scotta insipida petto pollo chiesto acqua volte ordinato aspettato pessimo pessima provare`,
  de: `der die das den dem ein eine einen und ist sehr nicht fur mit wir sie es aber alles gut gutes guter gute essen service war waren sind mehr als dass in im von zu zum auf an auch wie hat haben hatten wurde danke kellner bedienung ort preis preise qualitat ausgezeichnet empfehlen empfehlenswert empfehlung wieder gerne freundlich freundlicher freundliche personal restaurant ich man wo wenn besser perfekt lecker leckeres kostlich super schon schoner schone ambiente uns unser toll tolles hervorragend kalt lange warten leider zu teuer schlecht schlechter schlechtes schlechte wirklich hier nach dem wieder kommen mein meine mann frau hatte touristenfalle lieber vollig geschmacklos minuten rechnung wein brot unsere tochter sohn jahre alt begeistert nettes nette nett wunderbar klasse`,
  pt: `o a os as um uma e muito nao para com nos mas tudo todos bom boa bons boas comida servico estava estavam sao mais que em de do da dos das ao no na se me meu seu por sem tambem como foi fomos obrigado obrigada atendimento empregado garcom sitio lugar preco qualidade excelente recomendo recomendado voltaremos voltarei ambiente simpatico simpaticos simpatia pessoal funcionarios restaurante tem onde quando melhor perfeito delicioso deliciosa otimo otima adoramos adorei maravilhoso fria demorado mesa esta este nao muita conta pratos prato tudo gostei lento caro cara servico minha meu nossa sopa altos precos antipatico normal bonito jantar noite carne fomos sobremesa sobremesas batatas frias bife barulho mesas havia sabor armadilha turistas evitem demasiado minutos espera marido vinho pao pessimo pessima avisei trouxeram mesma ninguem`,
  nl: `de het een en is zeer erg heel niet voor met wij we jullie maar alles goed goede lekker lekkere eten service bediening was waren zijn meer dan dat in van te op aan ook als heeft hebben hadden bedankt ober plek prijs prijzen kwaliteit uitstekend aanrader zeker terug vriendelijk vriendelijke personeel restaurant ik men waar wanneer beter heerlijk heerlijke geweldig sfeer mooi mooie ons onze gegeten koud lang wachten duur slecht echt hier na leuk leuke te prima mijn ze om er onze soep koude hoge zat uur nooit werd werden tafel gerechten zonder smaak friet lawaai tafels mannen omdat toeristenval ergens anders wijn brood minuten rekening geen man vrouw kipfilet droog smaakloos`,
  pl: `i jest bardzo nie dla z ze my ale wszystko dobre dobra dobry jedzenie obsluga bylo byla byly sa wiecej niz w na do od jak tez dziekuje dziekujemy kelner miejsce cena ceny jakosc doskonale doskonala polecam goraco mila mily przemila personel restauracja gdzie kiedy lepiej idealnie pyszne pysznie smaczne super swietne swietna atmosfera klimat to sie tylko bez smaku frytki zimne razy prosilismy czekalismy zamowilismy wode godzine zupa zimna obiad kolacja`,
  // Reconnues pour ne pas être confondues, sans réponse écrite dans la langue.
  ca: `el la els les un una i es molt no per amb pero tot bo bona menjar servei estava mes que en de del al amable cambrer lloc preu qualitat recomanable recomano gracies hem ens`,
  ro: `si este foarte nu pentru cu dar tot bun buna mancare mancarea servire serviciu era sunt mai ca in de la multumim ospatar locul pret calitate recomand excelent personalul`,
  sv: `och ar mycket inte for med vi men allt bra god gott mat maten service var som i av till pa det den en ett tack personal personalen trevlig trevligt rekommenderar mysig mycket restaurang utmarkt underbar fantastisk nara kommer`,
  da: `og er meget ikke for med vi men alt god godt mad maden service var som i af til pa det den en et tak personale personalet venlig venligt hyggelig anbefales kan rigtig laekker dejligt dejlig sted kommer igen`,
  tr: `ve cok bir bu icin ile ama her sey guzel iyi yemek yemekler servis garson mekan fiyat kalite tavsiye ederim tesekkurler lezzetli harika personel restoran manzara biraz yuksek fiyatlar`,
  cs: `a je velmi ne pro s ale vse dobre dobry jidlo obsluha bylo byla byli jsou vice nez v na do od jak take dekujeme misto cena kvalita vyborne doporucuji skvele personal restaurace`,
  hu: `a az es nagyon nem de minden jo finom etel kiszolgalas volt hogy egy kedves szemelyzet hely ar minoseg ajanlom koszonjuk etterem`,
  fi: `ja on oli erittain hyva hyvaa todella ei mutta ruoka ruokaa palvelu ravintola paikka kiitos suosittelen ystavallinen herkullista herkullinen maukasta hieno`,
  hr: `i je vrlo jako nije za ali sve odlicna odlicno odlican dobra dobro hrana usluga osoblje bilo su ljubazno preporucujem hvala mjesto cijena ukusno restoran`,
  sk: `a je velmi nie pre ale vsetko dobre jedlo polievka obsluha bolo boli su prijemny vyborna vyborne odporucam dakujem miesto personal restauracia`,
  id: `dan yang sangat tidak untuk dengan tapi semua enak makanan pelayanan ramah tempat harga bagus rekomendasi terima kasih restoran`,
};
const SETS = Object.entries(WORDS).map(([lang, w]) => [lang, new Set(w.split(/\s+/))] as const);
const SHARED = new Map<string, number>();
for (const [, set] of SETS) for (const w of set) SHARED.set(w, (SHARED.get(w) ?? 0) + 1);

/** Lettres propres à une langue : un mot de plus en sa faveur. */
const MARKS: [string, RegExp][] = [
  ["es", /[ñ¿¡]|ía(?!\p{L})/iu],
  ["pt", /[ãõ]|péssim/i],
  ["de", /[ß]|[äü]\p{L}/iu],
  ["pl", /[łżźśćęą]/i],
  ["fr", /[çœêù]|\bl['’]|\ble best\b/i],
  ["ro", /[șță]/i],
  ["sv", /å/i],
  ["da", /[åæø]/i],
  ["tr", /[ışğ]/],
  ["cs", /[řěů]/i],
  ["hu", /[őű]/i],
  ["fi", /ää|yö|äy|öä/i],
];

/** Lieux et tournures françaises cités par des clients du monde entier : ils ne disent rien de la langue. */
const FRENCH_NAMES =
  /\bnotre[- ]dame(?: de paris)?\b|\bsainte?[- ]\p{L}+|\b(?:cr[eè]me br[uû]l[eé]e|croque[- ]m(?:onsieur|adame)|foie gras|fish (?:and|&) chips)\b/giu;
const plain = (s: string) =>
  s
    .replace(FRENCH_NAMES, " ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ł/g, "l")
    .replace(/œ/g, "oe")
    .replace(/ß/g, "ss");

/** Alphabet dominant, quand il désigne une langue. `false` : alphabet latin, à départager par les mots. */
function byScript(text: string): ReplyLanguage | null | false {
  const n = (re: RegExp) => (text.match(re) ?? []).length;
  const latin = n(/\p{Script=Latin}/gu),
    kana = n(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu),
    hangul = n(/\p{Script=Hangul}/gu),
    han = n(/\p{Script=Han}/gu),
    arabic = n(/\p{Script=Arabic}/gu),
    cyrillic = n(/\p{Script=Cyrillic}/gu),
    other = n(
      /[\p{Script=Greek}\p{Script=Hebrew}\p{Script=Thai}\p{Script=Devanagari}\p{Script=Armenian}\p{Script=Georgian}]/gu,
    );
  // Un idéogramme vaut environ deux lettres : « 服务很好 Le Soleil d'Or » reste du chinois.
  const asian = 2 * (kana + hangul + han);
  if (Math.max(asian, arabic, cyrillic, other) <= latin) return false;
  if (asian >= Math.max(arabic, cyrillic, other)) {
    if (hangul >= kana && hangul > 0 && hangul * 2 >= han) return "ko";
    if (kana) return "ja";
    return /[們這來個說對時會務廳點餐廳價錢還過為嗎裡麵飯館強讚闆員們氣]/u.test(text) &&
      !/[们这来个说对时会务厅点价钱还过为吗饭馆强赞员气]/u.test(text)
      ? "zh-Hant"
      : "zh";
  }
  if (arabic >= Math.max(cyrillic, other)) return /[پچژگٹڈےںیک]/u.test(text) ? null : "ar"; // persan, ourdou
  // Ukrainien, bulgare, serbe : jamais une réponse en russe.
  if (cyrillic >= other)
    return !/[іїєґђћљњџј]/iu.test(text) &&
      /[ыэё]|(?:^|[^\p{L}])(?:и|ничего|нормально|слишком|дорого|еда|худший|лучший|официант|повар|они|цены|средняя|красивое|вкусная|не|очень|всё|все|спасибо|вкусно|что|был|была|было|были|после|меня|нам|мы|хорошо|обслуживание|просили|ждали|долго|раза|медленно)(?=$|[^\p{L}])/iu.test(
        text,
      ) &&
      !/(?:^|[^\p{L}])(?:много|беше|храна|храната|обслужване)(?=$|[^\p{L}])/iu.test(text)
      ? "ru"
      : null;
  return null;
}

/** Lettres du vietnamien : aucune autre langue de l'alphabet latin ne les porte. */
const VIETNAMESE = /[ơưđạảấầẩậắằẳặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/iu;

/** Points de chaque langue de l'alphabet latin, et le minimum pour en être sûr. */
function byWords(text: string) {
  const words = plain(text).match(/[a-z]+/g) ?? [];
  const scores = SETS.map(([lang, set]) => {
    let s = 0;
    for (const w of new Set(words)) if (set.has(w)) s += 1 / SHARED.get(w)!;
    for (const [l, re] of MARKS) if (l === lang && re.test(text)) s += 1;
    return [lang, s] as const;
  }).sort((a, b) => b[1] - a[1]);
  // Deux ou trois mots : un seul mot propre à la langue suffit (« Sehr gut »). Texte plus long : il en faut davantage.
  return { scores, enough: words.length <= 3 ? 0.5 : words.length <= 8 ? 0.9 : 1.4 };
}

/** Langue du texte écrit par le client (sans la traduction de Google), ou null si elle n'est pas sûre. */
export function detectReviewLanguage(text: string | null | undefined): ReplyLanguage | null {
  if (!text?.trim()) return null;
  const script = byScript(text);
  if (script !== false) return script;
  if (VIETNAMESE.test(text)) return null;
  const { scores, enough } = byWords(text);
  const [best, second] = [scores[0]!, scores[1]!];
  if (best[1] < enough || best[1] < second[1] * 1.3) return null;
  return connu(REPLY_LANGUAGES, best[0]) ? (best[0] as ReplyLanguage) : null;
}

/**
 * Vrai si l'avis est sûrement écrit dans une langue étrangère sans textes de réponse (suédois, turc, grec, ukrainien,
 * hébreu…), ou dans une langue étrangère qu'on ne sait pas départager : il reçoit alors une réponse en anglais, plutôt que le modèle français. Dans le doute : faux.
 */
export function isOtherLanguage(text: string | null | undefined): boolean {
  if (!text?.trim()) return false;
  const script = byScript(text);
  if (script !== false) return script === null;
  if (VIETNAMESE.test(text)) return true;
  const { scores, enough } = byWords(text);
  // Le danois et le norvégien se ressemblent : peu importe laquelle, si elle devance nettement les langues de réponse.
  const other = scores.find(([l]) => !connu(REPLY_LANGUAGES, l))![1];
  const known = scores.find(([l]) => connu(REPLY_LANGUAGES, l))![1];
  if (other >= enough && other >= known * 1.3) return true;
  // « Excelente comida » : espagnol ou portugais, on ne sait pas, mais sûrement pas français (C21-224).
  const french = scores.find(([l]) => l === "fr")![1];
  // Un mot seul peut être une faute de frappe (« Excelente ») : il en faut deux.
  const several = (plain(text).match(/[a-z]+/g) ?? []).length > 1;
  return several && known >= enough && french === 0 && detectReviewLanguage(text) === null;
}
