/**
 * Police du site : Inter (SIL Open Font License), servie par l'application elle-même (aucun appel à un tiers à l'affichage).
 *
 * C10-153 (vitesse en réseau faible) : les lettres latines, seules demandées par une page en français, pesaient 48 Ko et
 * retardaient la première image. Le fichier est réduit aux graisses utilisées (400 à 800) et sans les variantes jamais
 * demandées (fractions, chiffres proportionnels) : 33 Ko, mêmes lettres. Une nouvelle graisse demande de refaire le fichier.
 * Les autres alphabets (noms propres) gardent leur fichier entier, téléchargé seulement si la page en contient.
 *
 * « optional » (audit vitesse 360°) : la police est attendue un court instant au premier affichage, puis plus rien ne bouge. Avec
 * « swap », le texte se réécrivait sous les yeux à la première visite (décalage de 0,19 sur les pages légales pour 0,05 visé).
 * Une police arrivée trop tard sert dès la page suivante rechargée ; d'ici là, la police de secours aux mêmes proportions.
 */
import localFont from "next/font/local";
import "./polices.css";

const latin = localFont({
  src: "./polices/inter-latin.woff2",
  weight: "400 800",
  style: "normal",
  display: "optional",
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+??, U+131, U+152-153, U+2BB-2BC, U+2C6, U+2DA, U+2DC, U+304, U+308, U+329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
    },
  ],
});
const latinEtendu = localFont({
  src: "./polices/inter-latin-etendu.woff2",
  weight: "100 900",
  style: "normal",
  display: "optional",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+100-2BA, U+2BD-2C5, U+2C7-2CC, U+2CE-2D7, U+2DD-2FF, U+304, U+308, U+329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF",
    },
  ],
});
const cyrillique = localFont({
  src: "./polices/inter-cyrillique.woff2",
  weight: "100 900",
  style: "normal",
  display: "optional",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value: "U+301, U+400-45F, U+490-491, U+4B0-4B1, U+2116",
    },
  ],
});
const cyrilliqueEtendu = localFont({
  src: "./polices/inter-cyrillique-etendu.woff2",
  weight: "100 900",
  style: "normal",
  display: "optional",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value: "U+460-52F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F",
    },
  ],
});
const grec = localFont({
  src: "./polices/inter-grec.woff2",
  weight: "100 900",
  style: "normal",
  display: "optional",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value: "U+370-377, U+37A-37F, U+384-38A, U+38C, U+38E-3A1, U+3A3-3FF",
    },
  ],
});
const grecEtendu = localFont({
  src: "./polices/inter-grec-etendu.woff2",
  weight: "100 900",
  style: "normal",
  display: "optional",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value: "U+1F??",
    },
  ],
});
const vietnamien = localFont({
  src: "./polices/inter-vietnamien.woff2",
  weight: "100 900",
  style: "normal",
  display: "optional",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+102-103, U+110-111, U+128-129, U+168-169, U+1A0-1A1, U+1AF-1B0, U+300-301, U+303-304, U+308-309, U+323, U+329, U+1EA0-1EF9, U+20AB",
    },
  ],
});

/**
 * Valeur de `--font-inter`, posée sur <html>. La police de secours (polices.css) vient après tous les alphabets, sinon « Ł »
 * s'écrivait avec elle. Celle que next/font calcule depuis le fichier réduit n'a pas les bonnes largeurs.
 */
export const FAMILLES_INTER = [
  ...[latin, latinEtendu, cyrillique, cyrilliqueEtendu, grec, grecEtendu, vietnamien].map((p) => p.style.fontFamily),
  '"Inter Secours"',
].join(", ");
