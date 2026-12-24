/**
 * Rien de l'appli Android ne part dans une sauvegarde ni vers un nouveau téléphone (audit cyber CY-12, puis C13-063).
 *
 * `allowBackup="false"` arrête la sauvegarde Google Drive, mais, depuis Android 12, pas toujours la copie directe d'un
 * téléphone à l'autre : cela dépend du fabricant. Il faut des règles d'extraction. Dès qu'une règle « include » existe,
 * Android ne prend plus que ce qu'elle nomme : un fichier qui n'existe jamais, donc rien.
 * Source : developer.android.com/identity/data/autobackup (lue le 24/12/2026).
 */
const RIEN = '<include domain="file" path="altair-rien-a-copier" />';
export const REGLES_EXTRACTION = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
    <cloud-backup>
        ${RIEN}
    </cloud-backup>
    <device-transfer>
        ${RIEN}
    </device-transfer>
</data-extraction-rules>
`;

/** Pose (ou remplace) un attribut de la balise `<application>`. */
const attribut = (manifeste, nom, valeur) =>
  manifeste.replace(/<application\b[^>]*>/, (balise) => {
    const deja = new RegExp(`\\s${nom}="[^"]*"`);
    return balise.replace(deja, "").replace("<application", `<application ${nom}="${valeur}"`);
  });

/** Manifeste sans sauvegarde ni copie vers un autre appareil. Le fichier `res/xml/altair_extraction.xml` va avec. */
export function sansCopie(manifeste) {
  if (!/<application\b/.test(manifeste)) throw new Error("AndroidManifest.xml inattendu : aucune balise application");
  return attribut(
    attribut(manifeste, "android:allowBackup", "false"),
    "android:dataExtractionRules",
    "@xml/altair_extraction",
  );
}
