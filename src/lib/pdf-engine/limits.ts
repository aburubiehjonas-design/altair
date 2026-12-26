/**
 * ALTAÏR PDF : limites réelles du moteur documentaire (v0.664). Règle pure, sans base ni système.
 *
 * Le serveur est partagé (Klencio) : un document lourd ne doit jamais ralentir les autres modules. Chaque traitement
 * passe par une file d'attente (un à la fois par copie du serveur), sur un seul cœur, avec un plafond de mémoire, de
 * temps processeur et de durée. Au-delà de ces limites, le traitement est refusé avec un message clair : jamais un
 * fichier tronqué présenté comme réussi.
 */

/** Taille maximale d'un fichier déposé (100 Mo). */
export const PDF_MAX_FILE_BYTES = 100 * 1024 * 1024;
/** Taille totale des fichiers d'un même traitement (200 Mo). */
export const PDF_MAX_TOTAL_BYTES = 200 * 1024 * 1024;
/** Fichiers au plus dans un même traitement (fusion, images vers PDF, lot). */
export const PDF_MAX_FILES = 50;
/** Pages au plus pour les traitements de structure (fusion, découpe, rotation…). */
export const PDF_MAX_PAGES = 5000;
/** Pages au plus pour la reconnaissance de texte (OCR) en une fois (~4 s par page sur un cœur). */
export const OCR_MAX_PAGES_PER_JOB = 60;
/** Pages au plus converties en images en une fois. */
export const RENDER_MAX_PAGES = 300;
/** Poids total des images produites en une fois : elles tiennent dans la mémoire du serveur jusqu'au téléchargement. */
export const IMAGES_MAX_TOTAL_BYTES = 300 * 1024 * 1024;
/** Durée maximale d'un outil externe (qpdf, Ghostscript, Tesseract…). */
export const TOOL_TIMEOUT_MS = 5 * 60 * 1000;
/** Mémoire virtuelle maximale d'un outil externe (3 Go). */
export const TOOL_MAX_MEMORY_BYTES = 3 * 1024 * 1024 * 1024;
/** Fichiers de travail d'un traitement, tous ensemble (4 Go) : la base de données partage le disque du serveur (C13-161). */
export const WORK_MAX_BYTES = 4 * 1024 * 1024 * 1024;
/** Temps processeur maximal d'un outil externe (secondes). */
export const TOOL_MAX_CPU_SECONDS = 300;
/** Traitements en attente au plus par file, pour une entreprise puis pour toutes ; au-delà, refus « réessayez dans une minute ». */
export const MAX_WAITING_JOBS = 6;
export const MAX_WAITING_ALL = 24;
/** Durée maximale d'un traitement entier, en minutes, par file : au-delà, il priverait les autres entreprises (C13-160). */
export const JOB_MAX_MINUTES = { lourd: 30, rapide: 10, court: 5 } as const;
/** Durée de conservation des fichiers produits avant effacement automatique (le serveur ne garde rien au-delà). */
export const RESULT_TTL_MS = 30 * 60 * 1000;
/** Taille maximale d'une image traitée (côté, en pixels) : protège contre les images « bombes ». */
export const IMAGE_MAX_SIDE = 12_000;
/** Nombre maximal de pixels d'une image traitée (80 mégapixels). */
export const IMAGE_MAX_PIXELS = 80_000_000;
/** Côté le plus long d'une page rendue pour être lue ou masquée : une affiche ou un plan reste sous le plafond de pixels. */
export const RENDER_MAX_SIDE = 10_000;
export const RENDER_MAX_PIXELS = 48_000_000;
/**
 * Mots au plus d'un PDF repris un par un dans Word (environ 600 pages ordinaires) ou Excel (environ 1 000). Au-delà,
 * le document est à diviser (C13-202).
 */
export const REBUILT_MAX_WORDS = { word: 300_000, excel: 500_000 } as const;
/** Pages au plus d'une image TIFF (télécopie, scanner). */
export const TIFF_MAX_PAGES = 100;
/** Tentatives au plus d'une compression avec taille cible (évite les boucles). */
export const TARGET_SIZE_MAX_ATTEMPTS = 4;

export function frBytes(n: number): string {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} Ko`;
  return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0).replace(".", ",")} Mo`;
}
