/**
 * Haut de l'écran dans l'iPhone et le téléphone Android simulés (C11-197, demande de Jonas du 29/12/2026) : lit la capture de la
 * page de connexion et refuse une bande beige ou sombre derrière l'heure, ou un trait ou un bandeau posé entre l'heure et la page.
 * La page est centrée en hauteur : l'espace au-dessus du logo n'est donc pas un défaut et n'est pas jugé ici.
 * Usage : node tests/mobile/haut-ecran.mjs <capture.png> <dossier avec sharp> [nom] [pixels pour un point]
 * Les mesures sortent aussi en annotation (« notice »), lisibles sans télécharger la capture.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** `px(x, y)` rend [r, v, b] ; `k` = pixels de l'image pour un point. */
export function mesurerHaut({ hauteur, px, k }) {
  const loin = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
  // Au bord gauche, rien d'autre que des fonds : gris de l'en-tête sous l'heure, puis fond de la page.
  const couleurs = [{ y: 0, c: px(2, 1) }];
  for (let y = 2; y < Math.min(hauteur, 200 * k); y++) {
    const c = px(2, y);
    if (loin(c, couleurs.at(-1).c) >= 3) couleurs.push({ y: Math.round(y / k), c });
  }
  const [r, , b] = couleurs[0].c;
  return { couleurs, sombre: Math.min(...couleurs[0].c) < 200, beige: r - b > 6, enTrop: couleurs.length > 2 };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , capture, dossier, nom = "iPhone", echelle = "3"] = process.argv;
  const sharp = createRequire(path.join(path.resolve(dossier), "package.json"))("sharp");
  const { data, info } = await sharp(capture).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const px = (x, y) => {
    const i = (y * info.width + x) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const m = mesurerHaut({ hauteur: info.height, px, k: Number(echelle) });
  const suite = m.couleurs.map(({ y, c }) => `${y} pt ${c.join("/")}`).join(", ");
  console.log(`::notice title=Haut de l'écran ${nom}::${info.width}x${info.height}, ${suite}`);
  if (m.sombre) throw new Error("La bande de l'heure est sombre : l'heure, écrite en noir, ne se lit plus.");
  if (m.beige) throw new Error("La bande de l'heure est beige, pas du gris de l'en-tête.");
  if (m.enTrop) throw new Error(`Un trait ou un bandeau est posé entre l'heure et la page : ${suite}.`);
  console.log("✓ rien entre l'heure et la page");
}
