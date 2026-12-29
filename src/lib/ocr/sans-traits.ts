/**
 * Photo ou page scannée remise au propre avant une seconde lecture (audit 360° Achats, tour 15, C03-156).
 *
 * Tesseract prend les traits d'un tableau pour des lettres et perd les chiffres des cases : sur un bon aux cases tracées, un
 * produit sur deux manquait. Ici l'encre est séparée du papier zone par zone (ombre, papier gris), puis les traits longs et
 * fins sont effacés. Aucun service externe, aucune IA. Fonction pure sur une image en gris ; de 0,2 à 0,8 s par photo : ces
 * calculs s'écrivent par étapes (`yield` toutes les quelques lignes), pour que les pages des autres personnes répondent pendant
 * ce temps (C10-154). `sansTraits` et `auNet` font tout d'un trait, pour les essais.
 */
import { dUnTrait, type Etapes } from "@/lib/imports/par-etapes";

export interface Gris {
  width: number;
  height: number;
  /** Un octet par point : 0 noir, 255 blanc. */
  data: Uint8Array;
}

/** Lignes de l'image traitées entre deux pauses possibles : quelques millisecondes. */
const LIGNES = 32;

/** `faire(de, a)` sur `total` lignes, par petits paquets. */
function* parPaquets(total: number, faire: (de: number, a: number) => void): Etapes<void> {
  for (let de = 0; de < total; de += LIGNES) {
    faire(de, Math.min(total, de + LIGNES));
    yield;
  }
}

/** Un point est de l'encre s'il est nettement plus sombre que la moyenne de son voisinage. */
function* encre({ width: w, height: h, data }: Gris): Etapes<Uint8Array> {
  const rayon = Math.max(8, Math.round(Math.max(w, h) / 80));
  const l = w + 1;
  // Sommes cumulées modulo 2^32 : les différences restent justes, la fenêtre est petite.
  const somme = new Uint32Array(l * (h + 1));
  yield* parPaquets(h, (de, a) => {
    for (let y = de; y < a; y++) {
      let ligne = 0;
      for (let x = 0; x < w; x++) {
        ligne += data[y * w + x]!;
        somme[(y + 1) * l + x + 1] = somme[y * l + x + 1]! + ligne;
      }
    }
  });
  const out = new Uint8Array(w * h);
  yield* parPaquets(h, (de, a) => {
    for (let y = de; y < a; y++) {
      const y0 = Math.max(0, y - rayon) * l,
        y1 = Math.min(h, y + rayon + 1) * l;
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - rayon),
          x1 = Math.min(w, x + rayon + 1);
        const total = (somme[y1 + x1]! - somme[y0 + x1]! - somme[y1 + x0]! + somme[y0 + x0]!) >>> 0;
        const points = ((y1 - y0) / l) * (x1 - x0);
        if (data[y * w + x]! * points * 100 < total * 85) out[y * w + x] = 1;
      }
    }
  });
  return out;
}

/** Pente des lignes (tangente), entre −5° et 5° : celle qui range le mieux l'encre en lignes bien séparées. */
function* pente({ width: w, height: h }: Gris, noir: Uint8Array): Etapes<number> {
  const xs: number[] = [],
    ys: number[] = [];
  const pas = Math.max(1, Math.round(Math.max(w, h) / 1000));
  for (let y = 0; y < h; y += pas)
    for (let x = 0; x < w; x += pas)
      if (noir[y * w + x]) {
        xs.push(x);
        ys.push(y);
      }
  const marge = Math.ceil(w * 0.1);
  const note = (t: number) => {
    const rangs = new Uint32Array(Math.ceil((h + 2 * marge) / pas) + 2);
    for (let i = 0; i < xs.length; i++) rangs[Math.round((ys[i]! - xs[i]! * t + marge) / pas)]!++;
    let n = 0;
    for (let i = 1; i < rangs.length; i++) n += (rangs[i]! - rangs[i - 1]!) ** 2;
    return n;
  };
  let mieux = 0,
    meilleure = note(0) * 1.05; // une page déjà droite n'est pas touchée pour un gain infime
  for (let k = -35; k <= 35; k++) {
    yield;
    const n = note(k * 0.0025);
    if (n > meilleure) {
      meilleure = n;
      mieux = k * 0.0025;
    }
  }
  return mieux;
}

/** Page redressée d'une pente donnée (jusqu'à 5°), en deux glissements avec interpolation : le texte reste net. */
export function* redresser(image: Gris, t: number): Etapes<Gris> {
  if (!t) return image;
  const { width: w, height: h } = image;
  function* glisse(src: Uint8Array, taille: number, lignes: number, pas: number, saut: number, p: number) {
    const out = new Uint8Array(src.length).fill(255);
    yield* parPaquets(lignes, (debut, fin) => {
      for (let o = debut; o < fin; o++) {
        const d = o * p;
        for (let a = 0; a < taille; a++) {
          const de = a + d,
            i = Math.floor(de);
          if (i < 0 || i + 1 >= taille) continue;
          const u = src[o * saut + i * pas]!;
          out[o * saut + a * pas] = Math.round(u + (src[o * saut + (i + 1) * pas]! - u) * (de - i));
        }
      }
    });
    return out;
  }
  const droit = yield* glisse(image.data, h, w, w, 1, t);
  return { width: w, height: h, data: yield* glisse(droit, w, h, 1, w, -t) };
}

/** Image en noir et blanc, redressée, sans les traits longs et fins (cases de tableau, soulignements). */
export function* etapesSansTraits(photo: Gris): Etapes<Gris> {
  const penchee = yield* encre(photo);
  const t = yield* pente(photo, penchee);
  const image = yield* redresser(photo, t);
  const { width: w, height: h } = image;
  const noir = t ? yield* encre(image) : penchee;
  const cote = Math.max(w, h);
  // Plus long qu'une lettre, plus fin qu'un aplat : un trait. Une photo un peu penchée le coupe en morceaux, encore longs.
  const long = Math.round(cote / 30),
    fin = Math.max(4, Math.round(cote / 250));
  const efface = new Uint8Array(w * h);
  function* parcourir(taille: number, lignes: number, pas: number, saut: number) {
    yield* parPaquets(lignes, (debut, jusque) => {
      for (let o = debut; o < jusque; o++) {
        let a = 0;
        while (a < taille) {
          let b = a;
          while (b < taille && noir[o * saut + b * pas]) b++;
          if (b - a >= long)
            for (let k = a; k < b; k++) {
              const i = o * saut + k * pas;
              let epais = 1;
              for (let d = 1; d <= fin && o - d >= 0 && noir[i - d * saut]; d++) epais++;
              for (let d = 1; d <= fin && o + d < lignes && noir[i + d * saut]; d++) epais++;
              if (epais > fin) continue;
              for (let d = -2; d <= 2; d++) if (o + d >= 0 && o + d < lignes) efface[i + d * saut] = 1;
            }
          a = b + 1;
        }
      }
    });
  }
  yield* parcourir(w, h, 1, w);
  yield* parcourir(h, w, w, 1);
  const data = new Uint8Array(w * h);
  yield* parPaquets(h, (de, a) => {
    for (let i = de * w; i < a * w; i++) data[i] = noir[i] && !efface[i] ? 0 : 255;
  });
  return { width: w, height: h, data };
}

/** Fichier PGM (gris, sans compression), lu directement par Tesseract. */
export const versPgm = ({ width, height, data }: Gris): Buffer =>
  Buffer.concat([Buffer.from(`P5\n${width} ${height}\n255\n`, "latin1"), data]);

/** Moyenne glissante de chaque ligne (ou colonne) sur 2 × rayon + 1 points, bords prolongés. */
function* moyenne(src: Uint8Array, w: number, h: number, rayon: number, enColonnes: boolean): Etapes<Uint8Array> {
  const out = new Uint8Array(src.length);
  const [suites, longueur, pas, saut] = enColonnes ? [w, h, w, 1] : [h, w, 1, w];
  const large = 2 * rayon + 1,
    demi = large >> 1;
  yield* parPaquets(suites, (de, a) => {
    for (let s = de; s < a; s++) {
      const debut = s * saut,
        fin = debut + (longueur - 1) * pas;
      let somme = src[debut]! * (rayon + 1);
      for (let i = 1; i <= rayon; i++) somme += src[Math.min(fin, debut + i * pas)]!;
      for (let i = 0; i < longueur; i++) {
        const ici = debut + i * pas;
        out[ici] = ((somme + demi) / large) | 0;
        somme += src[Math.min(fin, ici + (rayon + 1) * pas)]! - src[Math.max(debut, ici - rayon * pas)]!;
      }
    }
  });
  return out;
}

/**
 * Photo un peu floue ou pâle remise au net (appli Commande, tour 78) : chaque point est écarté de la moyenne de son voisinage.
 * Les virgules et les chiffres serrés d'un bon photographié à la main redeviennent lisibles.
 */
export function* etapesAuNet({ width: w, height: h, data }: Gris, rayon: number): Etapes<Gris> {
  let flou = data;
  for (let tour = 0; tour < 2; tour++) {
    flou = yield* moyenne(flou, w, h, rayon, false);
    flou = yield* moyenne(flou, w, h, rayon, true);
  }
  const out = new Uint8Array(data.length);
  yield* parPaquets(h, (de, a) => {
    for (let i = de * w; i < a * w; i++) out[i] = Math.max(0, Math.min(255, 4 * data[i]! - 3 * flou[i]!));
  });
  return { width: w, height: h, data: out };
}

export const sansTraits = (photo: Gris): Gris => dUnTrait(etapesSansTraits(photo));
export const redresse = (image: Gris, t: number): Gris => dUnTrait(redresser(image, t));
export const auNet = (photo: Gris, rayon: number): Gris => dUnTrait(etapesAuNet(photo, rayon));
