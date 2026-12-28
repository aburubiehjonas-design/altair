/**
 * ALTAÏR PDF : les outils (v0.664). Serveur seulement, appelés par `run.ts` dans un dossier de travail isolé.
 *
 * Moteurs (tous libres, sans clé ni service extérieur, licences vérifiées dans INTEGRATION_REGISTRY.md) :
 * - qpdf (Apache-2.0) : fusion, découpe, extraction, ordre, rotation, chiffrement AES-256, déchiffrement, réparation,
 *   compression sans perte, pièces jointes ;
 * - Poppler (GPL, appelé comme programme séparé) : rendu des pages, texte natif, images incorporées, positions des mots ;
 * - Ghostscript (AGPL, programme séparé non modifié, `-dSAFER`) : compression avec rééchantillonnage, réparation de secours ;
 * - Tesseract 5 (Apache-2.0) : OCR, couche de texte invisible posée sur la page d'origine (qualité d'image inchangée) ;
 * - pdf-lib (MIT) : pages blanches, numéros, filigrane, recadrage, assainissement, métadonnées, images vers PDF ;
 * - @napi-rs/canvas (MIT) : images ; U²-Netp (Apache-2.0, déjà dans ALTAIR) : détourage des photos produits.
 *
 * Chaque fichier produit passe par le contrôle qualité (`qc.ts`) avant d'être proposé.
 */
import { type Opts, type ToolRun } from "./helpers";
import { caviarder } from "./redact";
import { type InputFile } from "./prepare";
import { OFFICE_RUNNERS } from "./office";
import { pdfVersExcel } from "./excel";
import { fusionner, diviser, extraire, supprimer, organiser, pivoter, pagesBlanches } from "./tools-pages";
import { numeroter, filigrane, recadrer } from "./tools-marks";
import { modifier } from "./tools-edit";
import { extraireImages, extrairePiecesJointes, pdfVersImage, imagesVersPdf } from "./tools-images";
import { pdfVersTexte, ocrPdf, ocrTexte, verifierFacture } from "./tools-read";
import {
  analyser,
  proteger,
  deverrouiller,
  changerMotDePasse,
  assainir,
  metadonnees,
  signatures,
} from "./tools-security";
import { reparer } from "./tools-repair";
import { compresser } from "./tools-compress";
import { comparer } from "./tools-compare";

export const TOOL_RUNNERS: Record<string, (dir: string, inputs: InputFile[], o: Opts) => Promise<ToolRun>> = {
  ...OFFICE_RUNNERS,
  fusionner,
  diviser,
  extraire,
  supprimer,
  organiser,
  pivoter,
  "pages-blanches": pagesBlanches,
  numeroter,
  filigrane,
  modifier,
  recadrer,
  "extraire-images": extraireImages,
  "extraire-pieces-jointes": extrairePiecesJointes,
  "pdf-vers-image": pdfVersImage,
  "images-vers-pdf": imagesVersPdf,
  "pdf-vers-texte": pdfVersTexte,
  "ocr-pdf": ocrPdf,
  "ocr-texte": ocrTexte,
  "verifier-facture": verifierFacture,
  analyser,
  proteger,
  deverrouiller,
  "changer-mot-de-passe": changerMotDePasse,
  assainir,
  metadonnees,
  caviarder,
  signatures,
  reparer,
  compresser,
  comparer,
  "pdf-vers-excel": pdfVersExcel,
};
