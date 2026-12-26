/**
 * ALTAÏR PDF : catalogue des outils réellement disponibles (v0.664). Règle pure, partagée par la page et le serveur.
 *
 * Seuls les outils construits, branchés et testés figurent ici : la page n'affiche jamais un bouton sans traitement réel
 * derrière (règle du porteur). Les fonctions prévues mais pas encore construites sont dans la matrice
 * `docs/modules/altair-pdf.md`, avec leur état, jamais à l'écran.
 */

export type ToolCategory = "organiser" | "proteger" | "reparer" | "convertir" | "ocr" | "comparer";

export const TOOL_CATEGORIES: { code: ToolCategory; label: string; icon: string }[] = [
  { code: "organiser", label: "Organiser", icon: "Layers" },
  { code: "convertir", label: "Convertir", icon: "ArrowLeftRight" },
  { code: "ocr", label: "Lire et vérifier", icon: "ScanText" },
  { code: "proteger", label: "Protéger", icon: "Lock" },
  { code: "reparer", label: "Réparer et alléger", icon: "Wrench" },
  { code: "comparer", label: "Comparer", icon: "GitCompare" },
];

/** Une option peut n'avoir de sens que pour un choix précis (« Taille cible » seulement si c'est le niveau choisi). */
export type OptionSpec = (
  | { key: string; label: string; type: "select"; choices: { value: string; label: string }[]; default: string }
  | { key: string; label: string; type: "text"; placeholder?: string; default?: string; max?: number }
  | {
      key: string;
      label: string;
      type: "number";
      min: number;
      max: number;
      default: number;
      unit?: string;
      step?: number;
    }
  | { key: string; label: string; type: "password"; optional?: boolean }
  | { key: string; label: string; type: "checkbox"; default: boolean }
  | { key: string; label: string; type: "pages" }
) & { when?: { key: string; value: string } };

/** Option à montrer avec ces réglages ? */
export const optionShown = (o: OptionSpec, values: Record<string, string>) =>
  !o.when || values[o.when.key] === o.when.value;

export interface ToolDef {
  id: string;
  category: ToolCategory;
  label: string;
  /** Une ligne, quelques mots. */
  hint: string;
  icon: string;
  /** Fichiers acceptés : PDF, images, les deux, ou documents bureautiques (Word, Excel, PowerPoint…). */
  accepts: "pdf" | "image" | "pdf-ou-image" | "office";
  minFiles: number;
  maxFiles: number;
  options: OptionSpec[];
  /** Mots de recherche (synonymes). */
  keywords: string;
  /** La page montre les miniatures et permet le glisser-déposer des pages (ordre). */
  pageOrder?: boolean;
  /** Les pages à choisir s'affichent dès le choix du fichier. */
  pickPages?: boolean;
  /** Images envoyées avec le document (ajoutées ou remplacées dans « Modifier »), en plus de `maxFiles`. */
  extraImages?: number;
  /** Éditeur sur la page (outil « Modifier ») : les ajouts sont posés à la souris ou au doigt. */
  editor?: boolean;
  /** Lecture à l'écran : rien n'est produit. */
  reader?: boolean;
}

const LANGS = [
  { value: "fra", label: "Français" },
  { value: "eng", label: "Anglais" },
  { value: "fra+eng", label: "Français + anglais" },
  { value: "ita", label: "Italien" },
  { value: "spa", label: "Espagnol" },
  { value: "deu", label: "Allemand" },
  { value: "por", label: "Portugais" },
  { value: "ara", label: "Arabe" },
];
const ocrLang: OptionSpec = { key: "lang", label: "Langue", type: "select", choices: LANGS, default: "fra+eng" };
const PDF1 = { accepts: "pdf" as const, minFiles: 1, maxFiles: 1 };
const PDFN = { accepts: "pdf" as const, minFiles: 1, maxFiles: 50 };

export const TOOLS: ToolDef[] = [
  // Organiser
  {
    id: "modifier",
    category: "organiser",
    label: "Modifier",
    hint: "Texte, images, notes, formulaire, signature",
    icon: "Pencil",
    ...PDF1,
    options: [],
    keywords:
      "image photo logo formulaire champ note commentaire éditer editer annoter annotation écrire texte ajouter surligner signer signature dessiner remplir corriger modifier remplacer prix police",
    editor: true,
    extraImages: 20,
  },
  {
    id: "lire",
    category: "ocr",
    label: "Lire un PDF",
    hint: "Ouvrir, faire défiler, agrandir",
    icon: "BookOpen",
    ...PDF1,
    options: [],
    keywords: "ouvrir voir afficher visionner lecteur lecture consulter zoom",
    reader: true,
  },
  {
    id: "fusionner",
    category: "organiser",
    label: "Fusionner",
    hint: "Plusieurs PDF en un",
    icon: "Combine",
    accepts: "pdf",
    minFiles: 2,
    maxFiles: 50,
    options: [],
    keywords: "assembler joindre combiner regrouper merge",
  },
  {
    id: "diviser",
    category: "organiser",
    label: "Diviser",
    hint: "Un PDF en plusieurs",
    icon: "Scissors",
    ...PDF1,
    options: [
      {
        key: "decoupe",
        label: "Découper",
        type: "select",
        choices: [
          { value: "taille", label: "Toutes les N pages" },
          { value: "plages", label: "En morceaux choisis" },
        ],
        default: "taille",
      },
      {
        key: "taille",
        label: "Pages par fichier",
        type: "number",
        min: 1,
        max: 1000,
        default: 1,
        when: { key: "decoupe", value: "taille" },
      },
      {
        key: "plages",
        label: "Morceaux, séparés par ;",
        type: "text",
        placeholder: "1-3 ; 4-8 ; 9-fin",
        max: 400,
        when: { key: "decoupe", value: "plages" },
      },
    ],
    keywords: "séparer couper découper split",
  },
  {
    id: "extraire",
    category: "organiser",
    label: "Extraire des pages",
    hint: "Garder les pages choisies",
    icon: "FileOutput",
    ...PDF1,
    options: [{ key: "pages", label: "Pages", type: "pages" }],
    pickPages: true,
    keywords: "garder sélectionner pages",
  },
  {
    id: "supprimer",
    category: "organiser",
    label: "Supprimer des pages",
    hint: "Retirer les pages choisies",
    icon: "FileMinus",
    ...PDF1,
    options: [
      { key: "pages", label: "Pages à retirer", type: "pages" },
      { key: "blanches", label: "Retirer les pages blanches (scan recto verso)", type: "checkbox", default: false },
    ],
    pickPages: true,
    keywords: "enlever retirer effacer pages blanches vides scan recto verso",
  },
  {
    id: "organiser",
    category: "organiser",
    label: "Réorganiser",
    hint: "Glisser les pages, dupliquer, retirer",
    icon: "LayoutGrid",
    ...PDF1,
    options: [{ key: "ordre", label: "Ordre des pages", type: "pages" }],
    keywords: "ordre déplacer trier dupliquer copier glisser",
    pageOrder: true,
  },
  {
    id: "pivoter",
    category: "organiser",
    label: "Pivoter",
    hint: "Tourner des pages",
    icon: "RotateCw",
    ...PDF1,
    options: [
      {
        key: "angle",
        label: "Sens",
        type: "select",
        choices: [
          { value: "90", label: "¼ de tour à droite" },
          { value: "180", label: "Demi-tour" },
          { value: "270", label: "¼ de tour à gauche" },
        ],
        default: "90",
      },
      { key: "pages", label: "Pages (toutes si vide)", type: "pages" },
    ],
    keywords: "tourner rotation orientation",
  },
  {
    id: "pages-blanches",
    category: "organiser",
    label: "Ajouter des pages blanches",
    hint: "Après les pages choisies",
    icon: "FilePlus",
    ...PDF1,
    options: [{ key: "pages", label: "Après les pages", type: "pages" }],
    keywords: "insérer vide blanche ajouter page",
  },
  {
    id: "numeroter",
    category: "organiser",
    label: "Numéroter les pages",
    hint: "1 / 12 en bas de page",
    icon: "ListOrdered",
    ...PDF1,
    options: [
      {
        key: "position",
        label: "Position",
        type: "select",
        choices: [
          { value: "bas-centre", label: "En bas, au centre" },
          { value: "bas-gauche", label: "En bas, à gauche" },
          { value: "bas-droite", label: "En bas, à droite" },
          { value: "haut-droite", label: "En haut, à droite" },
        ],
        default: "bas-centre",
      },
      {
        key: "format",
        label: "Format",
        type: "select",
        choices: [
          { value: "n/t", label: "1 / 12" },
          { value: "n", label: "1" },
          { value: "page", label: "Page 1 sur 12" },
        ],
        default: "n/t",
      },
      { key: "premier", label: "Premier numéro", type: "number", min: 1, max: 9999, default: 1 },
      { key: "pages", label: "Pages à numéroter (toutes si vide)", type: "pages" },
    ],
    keywords: "numéros pagination pied de page",
  },
  {
    id: "filigrane",
    category: "organiser",
    label: "Filigrane",
    hint: "Texte en travers des pages",
    icon: "Stamp",
    ...PDF1,
    options: [
      { key: "texte", label: "Texte", type: "text", placeholder: "COPIE", default: "COPIE", max: 60 },
      { key: "opacite", label: "Opacité", type: "number", min: 5, max: 60, default: 15, unit: "%" },
      { key: "pages", label: "Pages (toutes si vide)", type: "pages" },
    ],
    keywords: "tampon marque copie confidentiel watermark",
  },
  {
    id: "recadrer",
    category: "organiser",
    label: "Recadrer",
    hint: "Rogner les marges",
    icon: "Crop",
    ...PDF1,
    options: [
      { key: "marge", label: "Marge à rogner", type: "number", min: 1, max: 80, default: 10, unit: "mm", step: 0.5 },
      { key: "pages", label: "Pages (toutes si vide)", type: "pages" },
    ],
    keywords: "rogner marges couper bords crop",
  },
  {
    id: "extraire-images",
    category: "organiser",
    label: "Extraire les images",
    hint: "Toutes les images, telles quelles",
    icon: "Images",
    ...PDF1,
    options: [],
    keywords: "photos images récupérer",
  },
  {
    id: "extraire-pieces-jointes",
    category: "organiser",
    label: "Extraire les pièces jointes",
    hint: "Fichiers intégrés au PDF",
    icon: "Paperclip",
    ...PDF1,
    options: [],
    keywords: "pièce jointe attachement fichier intégré",
  },
  // Convertir
  {
    id: "pdf-vers-image",
    category: "convertir",
    label: "PDF en images",
    hint: "JPG, PNG, WebP ou TIFF",
    icon: "FileImage",
    ...PDF1,
    options: [
      {
        key: "format",
        label: "Format",
        type: "select",
        choices: [
          { value: "jpeg", label: "JPG" },
          { value: "png", label: "PNG" },
          { value: "webp", label: "WebP" },
          { value: "tiff", label: "TIFF" },
        ],
        default: "jpeg",
      },
      {
        key: "dpi",
        label: "Qualité",
        type: "select",
        choices: [
          { value: "96", label: "Écran (96 ppp)" },
          { value: "150", label: "Standard (150 ppp)" },
          { value: "300", label: "Impression (300 ppp)" },
        ],
        default: "150",
      },
      { key: "pages", label: "Pages (toutes si vide)", type: "pages" },
    ],
    keywords: "jpg jpeg png webp tiff image photo convertir",
  },
  {
    id: "images-vers-pdf",
    category: "convertir",
    label: "Images en PDF",
    hint: "Une image par page",
    icon: "FileStack",
    accepts: "image",
    minFiles: 1,
    maxFiles: 50,
    options: [
      {
        key: "page",
        label: "Page",
        type: "select",
        choices: [
          { value: "image", label: "Taille de l'image" },
          { value: "a4", label: "A4, image centrée" },
        ],
        default: "a4",
      },
    ],
    keywords: "jpg png photo image vers pdf convertir scanner",
  },
  {
    id: "pdf-vers-texte",
    category: "convertir",
    label: "PDF en texte",
    hint: "Texte brut, mise en colonnes gardée",
    icon: "FileText",
    ...PDF1,
    options: [],
    keywords: "txt texte extraire copier",
  },
  {
    id: "office-vers-pdf",
    category: "convertir",
    label: "Word, Excel, PowerPoint en PDF",
    hint: "Aussi OpenDocument, RTF, texte, CSV",
    icon: "FileOutput",
    accepts: "office",
    minFiles: 1,
    maxFiles: 20,
    options: [
      {
        key: "feuilles",
        label: "Feuilles Excel trop larges",
        type: "select",
        choices: [
          { value: "page", label: "Ramener à la largeur de la page" },
          { value: "origine", label: "Imprimer comme dans le fichier" },
        ],
        default: "page",
      },
    ],
    keywords: "word excel powerpoint docx xlsx pptx doc xls ppt odt ods odp rtf csv txt convertir pdf libreoffice",
  },
  {
    id: "pdf-vers-word",
    category: "convertir",
    label: "PDF en Word",
    hint: "Textes et tableaux modifiables, scans compris",
    icon: "FileType",
    ...PDF1,
    options: [
      {
        key: "rendu",
        label: "Résultat",
        type: "select",
        choices: [
          { value: "modifiable", label: "Facile à modifier (vrais tableaux)" },
          { value: "identique", label: "Même mise en page (cadres fixes)" },
        ],
        default: "modifiable",
      },
    ],
    keywords: "word docx modifier éditable convertir",
  },
  {
    id: "pdf-vers-excel",
    category: "convertir",
    label: "PDF en Excel",
    hint: "Tableaux, montants et dates",
    icon: "Table",
    ...PDF1,
    options: [
      {
        key: "feuilles",
        label: "Feuilles",
        type: "select",
        choices: [
          { value: "page", label: "Une feuille par page" },
          { value: "une", label: "Tout sur une feuille" },
        ],
        default: "page",
      },
    ],
    keywords: "tableur xlsx tableau colonnes extraire tableaux chiffres csv releve bancaire",
  },
  {
    id: "pdf-vers-powerpoint",
    category: "convertir",
    label: "PDF en PowerPoint",
    hint: "Une diapositive par page",
    icon: "Presentation",
    ...PDF1,
    options: [],
    keywords: "powerpoint pptx diapositive présentation convertir",
  },

  // Lire et vérifier
  {
    id: "ocr-pdf",
    category: "ocr",
    label: "Rendre un scan cherchable",
    hint: "OCR des pages sans texte",
    icon: "ScanText",
    ...PDF1,
    options: [ocrLang],
    keywords: "ocr reconnaissance scan scanné recherchable texte",
  },
  {
    id: "ocr-texte",
    category: "ocr",
    label: "Lire le texte",
    hint: "OCR avec les mots douteux signalés",
    icon: "TextSearch",
    accepts: "pdf-ou-image",
    minFiles: 1,
    maxFiles: 1,
    options: [ocrLang],
    keywords: "ocr lire texte photo reconnaissance",
  },
  {
    id: "verifier-facture",
    category: "ocr",
    label: "Vérifier une facture",
    hint: "Lignes, HT, TVA, TTC, dates",
    icon: "Calculator",
    accepts: "pdf-ou-image",
    minFiles: 1,
    maxFiles: 1,
    options: [ocrLang],
    keywords: "facture ticket bon livraison montants tva calcul vérifier",
  },
  // Protéger
  {
    id: "analyser",
    category: "proteger",
    label: "Analyser",
    hint: "Protection, polices, contenu actif",
    icon: "ShieldQuestion",
    ...PDF1,
    options: [{ key: "password", label: "Mot de passe (s'il y en a un)", type: "password", optional: true }],
    keywords: "analyse diagnostic sécurité chiffrement permissions polices signature",
  },
  {
    id: "proteger",
    category: "proteger",
    label: "Protéger",
    hint: "Mot de passe AES-256",
    icon: "Lock",
    ...PDF1,
    options: [
      { key: "ouverture", label: "Mot de passe d'ouverture", type: "password" },
      { key: "proprietaire", label: "Mot de passe propriétaire (droits)", type: "password", optional: true },
      { key: "impression", label: "Autoriser l'impression", type: "checkbox", default: true },
      { key: "copie", label: "Autoriser la copie du texte", type: "checkbox", default: false },
      { key: "modification", label: "Autoriser la modification", type: "checkbox", default: false },
    ],
    keywords: "chiffrer verrouiller mot de passe sécuriser protéger",
  },
  {
    id: "deverrouiller",
    category: "proteger",
    label: "Déverrouiller",
    hint: "Avec son mot de passe",
    icon: "LockOpen",
    ...PDF1,
    options: [{ key: "password", label: "Mot de passe", type: "password" }],
    keywords: "enlever retirer mot de passe déchiffrer débloquer",
  },
  {
    id: "changer-mot-de-passe",
    category: "proteger",
    label: "Changer le mot de passe",
    hint: "Ancien puis nouveau",
    icon: "KeyRound",
    ...PDF1,
    options: [
      { key: "password", label: "Mot de passe actuel", type: "password" },
      { key: "ouverture", label: "Nouveau mot de passe", type: "password" },
    ],
    keywords: "modifier mot de passe",
  },
  {
    id: "assainir",
    category: "proteger",
    label: "Assainir avant envoi",
    hint: "Scripts, pièces jointes, métadonnées",
    icon: "ShieldCheck",
    ...PDF1,
    options: [{ key: "pieces", label: "Retirer aussi les pièces jointes", type: "checkbox", default: true }],
    keywords: "nettoyer javascript script métadonnées sécurité diffusion rgpd",
  },
  {
    id: "metadonnees",
    category: "proteger",
    label: "Effacer les métadonnées",
    hint: "Auteur, logiciel, dates",
    icon: "EyeOff",
    ...PDF1,
    options: [],
    keywords: "métadonnées auteur confidentialité rgpd",
  },
  {
    id: "caviarder",
    category: "proteger",
    label: "Caviarder",
    hint: "Masquer définitivement un mot",
    icon: "Eraser",
    ...PDF1,
    options: [{ key: "termes", label: "Mots ou nombres à masquer (séparés par ;)", type: "text", max: 400 }],
    keywords: "masquer noircir cacher anonymiser rgpd iban",
  },
  {
    id: "signatures",
    category: "proteger",
    label: "Vérifier les signatures",
    hint: "Document modifié après signature ?",
    icon: "BadgeCheck",
    ...PDF1,
    options: [],
    keywords: "signature numérique certificat intégrité",
  },
  // Réparer et alléger
  {
    id: "reparer",
    category: "reparer",
    label: "Réparer",
    hint: "PDF abîmé ou qui ne s'ouvre pas",
    icon: "Wrench",
    ...PDF1,
    options: [],
    keywords: "corrompu endommagé cassé réparer récupérer",
  },
  {
    id: "compresser",
    category: "reparer",
    label: "Compresser",
    hint: "Poids avant et après",
    icon: "Minimize2",
    ...PDFN,
    maxFiles: 20,
    options: [
      {
        key: "niveau",
        label: "Niveau",
        type: "select",
        choices: [
          { value: "sans-perte", label: "Sans perte" },
          { value: "equilibre", label: "Équilibré (150 ppp)" },
          { value: "maximal", label: "Maximal (96 ppp)" },
          { value: "cible", label: "Taille cible" },
        ],
        default: "equilibre",
      },
      {
        key: "cible",
        label: "Taille cible",
        type: "number",
        min: 0.1,
        step: 0.1,
        max: 100,
        default: 2,
        unit: "Mo",
        when: { key: "niveau", value: "cible" },
      },
    ],
    keywords: "réduire alléger poids taille optimiser compresser",
  },
  // Comparer
  {
    id: "comparer",
    category: "comparer",
    label: "Comparer deux PDF",
    hint: "Textes, prix et pages modifiés",
    icon: "GitCompare",
    accepts: "pdf",
    minFiles: 2,
    maxFiles: 2,
    options: [],
    keywords: "différence comparer version changement prix",
  },
];

export const toolById = (id: string) => TOOLS.find((t) => t.id === id) ?? null;

/** Recherche universelle : libellé, indication, mots-clés, sans accents ni casse. */
export function searchTools(q: string): ToolDef[] {
  const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return TOOLS;
  return TOOLS.filter((t) => {
    const hay = norm(`${t.label} ${t.hint} ${t.keywords}`);
    return words.every((w) => hay.includes(w));
  });
}
