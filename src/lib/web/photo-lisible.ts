import { PHOTO_COUPEE, photoCoupee } from "@/lib/images/photo-coupee";

/**
 * Photos vérifiées dès leur choix, sur le fichier d'origine (audit du 23/12, tour 105). Le navigateur redessine une photo
 * coupée comme une image normale, le bas en gris : une étiquette ou une preuve illisible était gardée sans un mot. Un fichier
 * qui n'est pas une image, mais qui en porte le nom, était annoncé comme « Photo prise ».
 */
const MAX_LU = 60 * 1024 * 1024;

const annoncePhoto = (f: { name: string; type: string }) =>
  f.type ? /^image\/(jpe?g|png|webp)$/i.test(f.type) : /\.(jpe?g|png|webp)$/i.test(f.name);

/** Débuts de fichier connus : JPEG, PNG, WebP, GIF, BMP, TIFF, HEIC ou AVIF ; un PDF mal nommé est lu comme un PDF. */
export function contenuReconnu(b: Uint8Array): boolean {
  const debut = String.fromCharCode(...b.subarray(0, 12));
  return /^(\xff\xd8|\x89PNG|RIFF[^]{4}WEBP|GIF8|BM|II\*\0|MM\0\*|[^]{4}ftyp|%PDF)/.test(debut);
}

const annoncePdf = (f: { name: string; type: string }) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

/**
 * PDF dont la copie s'est interrompue : il a des objets, mais aucune fin (« %%EOF ») ni table (« startxref »). Il s'enregistrait
 * comme les autres et ne s'ouvrait plus le jour du contrôle.
 */
export function pdfCoupe(b: Uint8Array): boolean {
  const texte = (x: Uint8Array) => new TextDecoder("latin1").decode(x);
  const fin = /%%EOF|startxref/;
  if (!texte(b.subarray(0, 1024)).includes("%PDF-") || fin.test(texte(b.subarray(-65536)))) return false;
  const tout = texte(b);
  return / obj\b/.test(tout) && !fin.test(tout);
}

/** Champ réservé aux photos : « Tous les fichiers », sur ordinateur, y laisse quand même choisir un texte ou un PDF. */
export const photosSeulement = (accept: string): boolean =>
  !!accept &&
  accept.split(",").every((x) => /^\s*(image\/|\.(jpe?g|png|webp|gif|avif|bmp|tiff?|hei[cf])\s*$)/i.test(x));

type Defaut = "vide" | "coupee" | "autre" | "pdf" | null;
const defaut = async (f: File, seulement: boolean): Promise<Defaut> => {
  const pdf = !seulement && annoncePdf(f);
  if (!seulement && !pdf && !annoncePhoto(f)) return null;
  // Un PDF vide est déjà annoncé à l'envoi, avec son nom (`envoiRefuse`).
  if (pdf && !f.size) return null;
  if (!f.size) return "vide";
  if (f.size > MAX_LU) return null;
  // Fichier que le navigateur ne peut pas ouvrir maintenant (disque débranché) : laissé aux contrôles habituels.
  const b = await f.arrayBuffer().then(
    (x) => new Uint8Array(x),
    () => null,
  );
  if (!b) return null;
  if (pdf) return pdfCoupe(b) ? "pdf" : null;
  if (seulement && b[0] === 0x25 && b[1] === 0x50) return "autre"; // « %PDF »
  // Dessin SVG d'un logo : du texte, accepté ou refusé par la page elle-même.
  if (/svg/i.test(f.type)) return null;
  return !contenuReconnu(b) ? "autre" : photoCoupee(b) ? "coupee" : null;
};

const MOTIFS = {
  vide: "le fichier est vide. Choisissez une autre photo.",
  coupee: PHOTO_COUPEE,
  pdf: "le document est incomplet (copie interrompue). Déposez à nouveau le fichier d'origine.",
  autre: "ce fichier n'est pas une photo lisible. Choisissez-en une autre.",
};

/** Sépare les fichiers utilisables des photos à refuser ; `message` nomme celles qui ne sont pas gardées. */
export async function trierPhotos(
  files: readonly File[],
  seulement = false,
): Promise<{ bonnes: File[]; message: string | null }> {
  const bonnes: File[] = [],
    refus: { nom: string; motif: keyof typeof MOTIFS }[] = [];
  // Une par une : dix photos lues ensemble rempliraient la mémoire d'un téléphone.
  for (const f of files) {
    const motif = await defaut(f, seulement);
    if (motif) refus.push({ nom: f.name, motif });
    else bonnes.push(f);
  }
  if (!refus.length) return { bonnes, message: null };
  const [un] = refus;
  const message =
    refus.length === 1
      ? `« ${un!.nom} » : ${MOTIFS[un!.motif]}`
      : `${refus.length} fichiers ne sont pas gardés, incomplets ou illisibles : ${refus.map((r) => `« ${r.nom} »`).join(", ")}. Choisissez-les à nouveau.`;
  return { bonnes, message };
}

/** Ce choix contient-il un fichier annoncé comme une photo ou un PDF, ou est-il fait dans un champ réservé aux photos ? */
export const aVerifier = (files: FileList | readonly File[] | null, seulement = false) =>
  Array.from(files ?? []).some((f) => seulement || annoncePhoto(f) || annoncePdf(f));
