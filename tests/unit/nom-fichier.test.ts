import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extensionSure, nomSur } from "@/lib/files/nom-fichier";
import { fileResponse } from "@/lib/administratif/responses";
import { FILE_SEAL_MAGIC } from "@/lib/team/file-crypt";
import { safeZipName } from "@/lib/files/zip";
import { exportedExtension } from "@/lib/services/account/organization-export";

/** C13-154 : le nom d'un fichier reçu est choisi par celui qui l'envoie, l'extension remise dit toujours le vrai type. */
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

describe("Nom d'un fichier reçu", () => {
  it.each([
    ["contrat.pdf", "application/pdf", "contrat.pdf"],
    ["Fiche été 2026.PDF", "application/pdf", "Fiche été 2026.PDF"],
    ["photo.jpeg", "image/jpeg", "photo.jpeg"],
    ["tarif.csv", "text/plain", "tarif.csv"],
    ["mercuriale.xlsx", XLSX, "mercuriale.xlsx"],
    // Extension trompeuse, absente, ou simple morceau du nom.
    ["arret.xyz", "application/pdf", "arret.xyz.pdf"],
    ["arret.pdf.html", "application/pdf", "arret.pdf.html.pdf"],
    ["photo.png", "image/jpeg", "photo.jpg"],
    ["facture.v2", "application/pdf", "facture.v2.pdf"],
    ["scan", "image/webp", "scan.webp"],
    // Sens de lecture retourné : « arret‮fdp.xyz » s'affichait « arretzyx.pdf ».
    ["arret\u202Efdp.xyz", "application/pdf", "arretfdp.xyz.pdf"],
    ["../../a\\b:c.pdf", "application/pdf", "_.._a_b_c.pdf"],
    ["fiche.xyz. ", "application/pdf", "fiche.xyz.pdf"],
    [null, "application/pdf", "document.pdf"],
    [".pdf", "application/pdf", "pdf.pdf"],
    // Type inconnu : seul un document ordinaire garde son extension.
    ["tarif.csv", "application/octet-stream", "tarif.csv"],
    ["tarif.exe", "application/octet-stream", "tarif.exe.bin"],
    ["tarif.bat", null, "tarif.bat.bin"],
  ])("%s (%s) : %s", (nom, mime, attendu) => expect(nomSur(nom, mime)).toBe(attendu));

  it("extension seule, pour un nom composé par ALTAIR", () => {
    expect(extensionSure("a.JPEG", "image/jpeg")).toBe(".jpeg");
    expect(extensionSure("a.xyz", "image/jpeg; charset=x")).toBe(".jpg");
    expect(extensionSure("a.xyz")).toBe("");
    expect(extensionSure("a.PDF")).toBe(".pdf");
  });

  it("dossiers, archives et export complet", () => {
    expect(fileResponse(new Uint8Array(), "plan.html", "application/pdf").headers.get("content-disposition")).toBe(
      `inline; filename="plan.html.pdf"; filename*=UTF-8''plan.html.pdf`,
    );
    expect(safeZipName(["Dossier", "Titre\u202Efdp.pdf"])).toBe("Dossier/Titrefdp.pdf");
    const chiffre = FILE_SEAL_MAGIC.subarray(0, 12).toString("hex");
    expect(exportedExtension(chiffre, "x.xyz", "application/pdf")).toBe("pdf");
    expect(exportedExtension(chiffre, "x.xyz")).toBe("bin");
  });

  it("chaque route qui rend un fichier déposé ou reçu passe par nomSur", () => {
    for (const r of [
      "achats/mercuriales/recues/fichier/[id]",
      "equipe/employeur/trame",
      "fichiers/[id]",
      "finance/factures/[id]/fichier",
      "haccp/importer/fichier",
      "haccp/laboratoire/document/[id]",
      "haccp/nuisibles/document/[id]",
      "haccp/personnel/attestation/[id]",
      "maintenance/document/[what]/[id]",
      "mes-fichiers/[id]",
    ])
      expect(readFileSync(`src/app/(app)/${r}/route.ts`, "utf8"), r).toContain("nomSur(");
  });
});
