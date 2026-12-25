/**
 * Nom d'un fichier reçu, rendu à quelqu'un d'autre (C13-154). Le contenu est vérifié à l'arrivée, mais le nom est choisi par
 * celui qui envoie : l'appareil ouvre le fichier d'après son extension, elle doit donc dire le vrai type. Appelé à la remise,
 * et non au dépôt seulement : les fichiers déjà gardés sont couverts aussi.
 */
const EXTENSIONS: Record<string, readonly [string, ...string[]]> = {
  "application/pdf": ["pdf"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/webp": ["webp"],
  "text/csv": ["csv", "txt"],
  "text/plain": ["txt", "csv"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["xlsx"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["docx"],
  "application/vnd.ms-excel": ["xls", "csv"],
  "application/zip": ["zip"],
};
const CONNUES = new Set(Object.values(EXTENSIONS).flat());

const extensionDe = (nom: string) => /\.([a-z0-9]{1,5})$/i.exec(nom)?.[1]?.toLowerCase() ?? null;

/**
 * Extension à donner au fichier, point compris : celle du nom si elle va avec le type, sinon celle du type. Type inconnu :
 * celle du nom si c'est un document ordinaire, sinon rien.
 */
export function extensionSure(nom: string | null | undefined, mime?: string | null): string {
  const ext = extensionDe(nom ?? "");
  const permises = EXTENSIONS[mime?.toLowerCase().split(";")[0]!.trim() ?? ""];
  if (permises) return `.${ext && permises.includes(ext) ? ext : permises[0]}`;
  return ext && CONNUES.has(ext) ? `.${ext}` : "";
}

/** Nom de fichier sûr : ni caractère invisible (ils peuvent retourner le sens de lecture du nom), ni extension trompeuse. */
export function nomSur(nom: string | null | undefined, mime: string | null, secours = "document"): string {
  const propre = (nom ?? "")
    .slice(0, 500)
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  const ext = extensionDe(propre);
  const voulue = extensionSure(propre, mime) || ".bin";
  if (ext && voulue === `.${ext}`) return propre;
  // « photo.png » en fait en JPEG : l'extension est remplacée. « facture.v2 » : elle est ajoutée.
  const base = ext && CONNUES.has(ext) ? propre.slice(0, -ext.length - 1) : propre;
  return `${base || secours}${voulue}`;
}
