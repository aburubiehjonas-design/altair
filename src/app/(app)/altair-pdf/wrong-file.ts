/** AltairPDF : fichier d'un autre type que celui attendu, dit dès le choix et non après l'envoi. Règle pure. */
import type { ToolDef } from "@/lib/pdf-engine/catalog";

const IMAGE = /\.(jpe?g|png|webp|gif|avif|bmp|tiff?|hei[cf])$/i;
const OFFICE = /\.(docx?|docm|odt|rtf|txt|md|html?|xlsx?|xlsm|ods|csv|pptx?|pptm|odp)$/i;
const OTHER = /\.(zip|rar|7z|mp[34]|mov|avi|wav|m4a|exe|dmg|apk|pages|numbers|key|psd|ai|svg|eml|msg)$/i;

/**
 * Message si le nom dit que le fichier n'est pas du bon type, sinon `null`. Un nom sans extension connue est accepté : le
 * serveur lit le vrai contenu.
 */
export function wrongFile(name: string, tool: Pick<ToolDef, "accepts">): string | null {
  const kind = /\.pdf$/i.test(name)
    ? "pdf"
    : IMAGE.test(name)
      ? "image"
      : OFFICE.test(name)
        ? "office"
        : OTHER.test(name)
          ? "autre"
          : null;
  if (!kind || kind === tool.accepts || (tool.accepts === "pdf-ou-image" && (kind === "pdf" || kind === "image")))
    return null;
  const wants = { pdf: "un PDF", image: "une image", office: "un document Word, Excel ou PowerPoint" };
  const want = tool.accepts === "pdf-ou-image" ? "un PDF ou une image" : wants[tool.accepts];
  const first =
    tool.accepts !== "pdf" || kind === "autre"
      ? ""
      : kind === "image"
        ? " Passez-la d'abord dans « Images en PDF »."
        : " Passez-le d'abord dans « Word, Excel, PowerPoint en PDF ».";
  return `${name} n'est pas du bon type : cet outil attend ${want}.${first}`;
}
