import { describe, expect, it } from "vitest";
import { alcoholToMinor } from "@/lib/reputation/alcohol-minor";
import { seriousTopics } from "@/lib/reputation/avis-grave";

/** Tour 114 (C21-278) : alcool servi à un mineur, dans toutes les langues et à toute note. Phrases écrites pour l'essai. */
const SERVED_TO_MINOR = [
  "Ils ont servi un mojito à ma fille de 15 ans",
  "Mon fils de 16 ans a pu boire une bière",
  "Des lycéens boivent de la bière en terrasse",
  "Ma nièce de 14 ans a bu un kir au comptoir",
  "My 15 year old nephew was drinking beer at the bar",
  "Mi hijo de 16 años bebiendo cerveza en la barra",
  "Ils ont servi une bière à un jeune de 16 ans",
  "Le serveur a donné du vin à notre fils de 15 ans",
  "De l'alcool servi à des mineurs",
  "Ma fille de quinze ans a eu un cocktail alcoolisé sans contrôle",
  "They served beer to a 16-year-old",
  "They gave wine to my 15 year old son",
  "Served alcohol to underage kids",
  "My sixteen year old daughter was served a cocktail, no ID check",
  "They sold vodka to minors",
  "They served beer to a 16yo",
  "Sirvieron cerveza a un chico de 16 años",
  "Dieron vino a un menor de edad",
  "Mi hijo de 15 años pidió una cerveza y se la sirvieron",
  "Vendieron alcohol a menores",
  "Un quinceañero bebiendo vino en la barra",
  "Le pusieron un gin tonic a mi hija de 16 años",
  "Serviram cerveja a um rapaz de 16 anos",
  "Deram vinho a menores",
  "Minha filha de 15 anos recebeu uma caipirinha",
  "Venderam álcool a adolescentes",
  "Hanno servito birra a un ragazzo di 16 anni",
  "Hanno dato vino a un minorenne",
  "A mio figlio di 15 anni hanno servito uno spritz",
  "Un sedicenne ha ricevuto una birra",
  "Alcol venduto ai minori",
  "Sie haben einem 16-Jährigen Bier gegeben",
  "Einem 15-Jährigen wurde Schnaps serviert",
  "Alkohol an Minderjährige verkauft",
  "Mein 14 Jahre alter Sohn bekam ein Bier",
  "Bier an Jugendliche unter 16 ausgeschenkt",
  "Meiner 15-jährigen Tochter wurde Wein eingeschenkt",
  "Ze gaven bier aan een 16-jarige",
  "Mijn zoon van 15 jaar kreeg wijn",
  "Alcohol geschonken aan minderjarigen",
  "Een jongen van 16 kreeg gewoon bier",
  "Podali piwo 16-latkowi",
  "16-latek dostał piwo bez pytania o dowód",
  "Mojej 15-letniej córce podano wino",
  "Sprzedali alkohol nieletnim",
  "Podali piwo szesnastolatkowi",
  "Mój syn ma 15 lat i dostał piwo",
  "Mojej 16-latce nalano wódkę",
  "Подали пиво 16-летнему",
  "Моему сыну 15 лет, ему налили вино",
  "Продали алкоголь несовершеннолетним",
  "Шестнадцатилетнему подростку продали пиво",
  "Налили водку моей 16-летней дочери",
  "他们给16岁的孩子喝啤酒",
  "卖酒给未成年人",
  "給16歲的孩子喝酒",
  "把啤酒卖给十六岁的学生",
  "16歳の息子にビールを出した",
  "未成年にお酒を出していた",
  "高校生にビールを提供していた",
  "16살 아이에게 맥주를 줬어요",
  "미성년자에게 술을 팔았어요",
  "고등학생한테 소주를 줬어요",
  "قدموا البيرة لطفل عمره 16 سنة",
  "باعوا الكحول للقاصرين",
  "De serverade öl till en 16-åring",
  "De serverede øl til en 16-årig",
  "16 yaşındaki çocuğa bira verdiler",
  "Έδωσαν μπύρα σε 16χρονο",
  "Au servit bere unui minor de 16 ani",
  "Podali pivo 16letému",
];
const HARMLESS = [
  "Pizza margarita parfaite, mon fils de 12 ans a tout mangé, bien servie",
  "Une bande de lycéens à côté, très sages, bon vin",
  "Un vin de 16 ans d'âge, superbe",
  "A 16 year old whisky, fantastic",
  "A 12-year-old single malt and great beer",
  "Un ron de 12 años con buena cerveza",
  "Venimos desde hace 20 años, la mejor cerveza",
  "Chodzimy tu od 20 lat, najlepsze piwo",
  "Świętowaliśmy urodziny 40-latka, świetne wino",
  "Seit 20 Jahren das beste Bier",
  "Ein 12 Jahre alter Whisky",
  "Veniamo da 15 anni, vino ottimo",
  "Al 20 jaar het beste bier",
  "Ходим сюда 20 лет, отличное пиво",
  "Vinho do Porto de 20 anos, maravilhoso",
  "創業50年の老舗、ビールも美味しい",
  "Nous venons depuis 15 ans avec nos enfants, la bière est bien servie",
  "Ma fille de 12 ans a adoré son cocktail sans alcool servi avec le sourire",
  "Seul problème mineur : le vin servi un peu chaud",
  "Nous avons fêté les 16 ans de notre fils, belle carte des vins",
  "My 15 year old son got the burger and I had a great beer",
  "They served us a 16 year old whisky, lovely",
  "A minor issue with the wine, quickly fixed",
  "Celebramos la quinceañera de mi hija, vino excelente",
  "Sirven la mejor cerveza desde hace 15 años",
  "Precio menor de lo esperado, buen vino",
  "Vino servito a 16 gradi, perfetto",
  "Servono birra artigianale da 12 anni",
  "Sie servieren seit 15 Jahren das beste Bier",
  "Wir bekamen einen 12-jährigen Whisky serviert, wunderbar",
  "Al 15 jaar schenken ze het lekkerste bier",
  "Podali 12-letnią whisky, pyszna",
  "Подали виски 12-летний, отлично",
  "15年前から通っています。ビールを出すのが早い",
  "Table for 16, wine served at once, my son had fun",
  "Jeune équipe de 15 personnes, vin servi à bonne température",
  "开了20年的老店，啤酒很好",
];

describe("alcool servi à un mineur", () => {
  it.each(SERVED_TO_MINOR)("attend une personne à 1 ★ comme à 5 ★ : %s", (t) => {
    expect(seriousTopics(1, t)).not.toEqual([]);
    expect(seriousTopics(5, t)).not.toEqual([]);
  });

  it.each(HARMLESS)("rien de grave : %s", (t) => {
    expect(seriousTopics(5, t)).toEqual([]);
    expect(seriousTopics(1, t)).toEqual([]);
  });

  it("texte répétitif très long : lu tout de suite", () => {
    for (const u of ["未成年酒", "16-lat ", "fils ", "bière 16 ans ", "1"]) {
      const at = performance.now();
      alcoholToMinor(u.repeat(20_000));
      expect(performance.now() - at).toBeLessThan(1_000);
    }
  });
});
