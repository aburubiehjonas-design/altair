/**
 * Poids d'un envoi (audit du 23/12/2026) : au-delà de 6 Mo, le serveur refuse la requête avant de la lire. La page tombait
 * alors en erreur et tout le formulaire était perdu, sur une quinzaine d'écrans (PDF scanné, photo de téléphone).
 */
export const MAX_ENVOI_OCTETS = 5.7 * 1024 * 1024;

const mo = (n: number) => `${(n / 1024 / 1024).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Mo`;

/** Message si un fichier est vide, illisible (HEIC) ou si les fichiers dépassent la limite, sinon `null`. */
export function envoiRefuse(files: readonly { name: string; size: number }[]): string | null {
  // Champ laissé vide : nom vide. Fichier choisi mais de 0 octet : jamais « enregistré » alors que rien n'est arrivé.
  const vide = files.find((f) => f.name && !f.size);
  if (vide)
    return `« ${vide.name} » est vide : choisissez un autre fichier. Rien n'est envoyé, votre saisie est gardée.`;
  // Photo d'iPhone que l'appareil n'a pas su convertir (`preparePhotos`) : le serveur ne la lirait pas non plus.
  const heic = files.find((f) => /\.(heic|heif)$/i.test(f.name));
  if (heic)
    return `« ${heic.name} » est au format HEIC, que cet appareil ne sait pas convertir. Envoyez-la depuis l'iPhone, ou enregistrez-la en JPEG. Rien n'est envoyé, votre saisie est gardée.`;
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total <= MAX_ENVOI_OCTETS) return null;
  const gros = [...files].sort((a, b) => b.size - a.size)[0]!;
  return files.length === 1 || gros.size > MAX_ENVOI_OCTETS
    ? `« ${gros.name} » est trop lourd : ${mo(gros.size)}, 5 Mo au plus. Rien n'est envoyé, votre saisie est gardée.`
    : `Ces ${files.length} fichiers font ${mo(total)} ensemble, 5 Mo au plus par envoi. Envoyez-les en plusieurs fois.`;
}

/** Même contrôle sur un envoi préparé par la page (photo réduite, fichier ajouté à la main). */
export const formulaireRefuse = (f: FormData): string | null =>
  envoiRefuse([...f.values()].filter((v): v is File => typeof v !== "string"));
