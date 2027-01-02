/**
 * Administratif : dossier de contrôle imprimé avec des PDF protégés (C05-056, C05-057). Fichiers fabriqués, deux pages
 * chacun : l'un interdit seulement la modification, l'autre demande un mot de passe pour s'ouvrir.
 */
import { PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { describe, expect, it } from "vitest";
import type { ZipEntry } from "@/lib/files/zip";
import { pdfProblem, printCopy } from "@/lib/pdf-engine/print-copy";
import { fileProblem } from "@/lib/services/administratif/administratif-lecture";
import { printableDossier } from "@/lib/services/administratif/administratif-dossier";

const bytes = (b64: string) => new Uint8Array(Buffer.from(b64, "base64"));
const PROTEGE = bytes(
  "JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgPDlhZDc1MmUzNzk+Cj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9UeXBlIC9QYWdlcwovQ291bnQgMgovS2lkcyBbIDQgMCBSIDcgMCBSIF0KPj4KZW5kb2JqCjMgMCBvYmoKPDwKL1R5cGUgL0NhdGFsb2cKL1BhZ2VzIDIgMCBSCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9SZXNvdXJjZXMgPDwKL0ZvbnQgPDwKL0YxIDUgMCBSCj4+Cj4+Ci9NZWRpYUJveCBbIDAuMCAwLjAgMzAwIDQwMCBdCi9QYXJlbnQgMiAwIFIKL0NvbnRlbnRzIDYgMCBSCj4+CmVuZG9iago1IDAgb2JqCjw8Ci9UeXBlIC9Gb250Ci9TdWJ0eXBlIC9UeXBlMQovQmFzZUZvbnQgL0hlbHZldGljYQo+PgplbmRvYmoKNiAwIG9iago8PAovTGVuZ3RoIDQ0Cj4+CnN0cmVhbQqtT5ImZsBtzRmJ2OK9MN9ibGBpB+yMlnsxenIZcG0pgjy4nCYPXIg3i71HZQplbmRzdHJlYW0KZW5kb2JqCjcgMCBvYmoKPDwKL1R5cGUgL1BhZ2UKL1Jlc291cmNlcyA8PAovRm9udCA8PAovRjEgOCAwIFIKPj4KPj4KL01lZGlhQm94IFsgMC4wIDAuMCAzMDAgNDAwIF0KL1BhcmVudCAyIDAgUgovQ29udGVudHMgOSAwIFIKPj4KZW5kb2JqCjggMCBvYmoKPDwKL1R5cGUgL0ZvbnQKL1N1YnR5cGUgL1R5cGUxCi9CYXNlRm9udCAvSGVsdmV0aWNhCj4+CmVuZG9iago5IDAgb2JqCjw8Ci9MZW5ndGggNDQKPj4Kc3RyZWFtCspMIj5JxQeUNKHh0JiUXmSy/0YMMpDSIvJw2itAJDpxdHVtl9wN4Oh9Mzt8CmVuZHN0cmVhbQplbmRvYmoKMTAgMCBvYmoKPDwKL1YgMgovUiAzCi9MZW5ndGggMTI4Ci9QIDQyOTQ5NjcyOTIKL0ZpbHRlciAvU3RhbmRhcmQKL08gPGY5YzMwN2ZmYmVhZjBiZGI1ODU5NTdhMmVlNTdiZWM2NDYzNmU0ZmFkNjEwNzVhZDM2MjI2YjM0ZDg3OTY2OGE+Ci9VIDwzZTZlNWI4NTc1MjBjOGM2NzBhODFhNzA1MzgxMjYwMDI4YmY0ZTVlNGU3NThhNDE2NDAwNGU1NmZmZmEwMTA4Pgo+PgplbmRvYmoKeHJlZgowIDExCjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAxNSAwMDAwMCBuIAowMDAwMDAwMDU5IDAwMDAwIG4gCjAwMDAwMDAxMjQgMDAwMDAgbiAKMDAwMDAwMDE3MyAwMDAwMCBuIAowMDAwMDAwMzA1IDAwMDAwIG4gCjAwMDAwMDAzNzUgMDAwMDAgbiAKMDAwMDAwMDQ2OSAwMDAwMCBuIAowMDAwMDAwNjAxIDAwMDAwIG4gCjAwMDAwMDA2NzEgMDAwMDAgbiAKMDAwMDAwMDc2NSAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9TaXplIDExCi9Sb290IDMgMCBSCi9JbmZvIDEgMCBSCi9JRCBbIDwzNDY0NjYzMDM4MzIzMjM3MzY2MTM4MzE2MTMzNjQzMTM2NjY2MTM3Mzk2NDMwMzUzMDYxMzg2MzM1MzYzMzMzPiA8MzQ2NDY2MzAzODMyMzIzNzM2NjEzODMxNjEzMzY0MzEzNjY2NjEzNzM5NjQzMDM1MzA2MTM4NjMzNTM2MzMzMz4gXQovRW5jcnlwdCAxMCAwIFIKPj4Kc3RhcnR4cmVmCjk4MQolJUVPRgo=",
);
const FERME = bytes(
  "JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgPGEwMTA3MmEyYmE+Cj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9UeXBlIC9QYWdlcwovQ291bnQgMgovS2lkcyBbIDQgMCBSIDcgMCBSIF0KPj4KZW5kb2JqCjMgMCBvYmoKPDwKL1R5cGUgL0NhdGFsb2cKL1BhZ2VzIDIgMCBSCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9SZXNvdXJjZXMgPDwKL0ZvbnQgPDwKL0YxIDUgMCBSCj4+Cj4+Ci9NZWRpYUJveCBbIDAuMCAwLjAgMzAwIDQwMCBdCi9QYXJlbnQgMiAwIFIKL0NvbnRlbnRzIDYgMCBSCj4+CmVuZG9iago1IDAgb2JqCjw8Ci9UeXBlIC9Gb250Ci9TdWJ0eXBlIC9UeXBlMQovQmFzZUZvbnQgL0hlbHZldGljYQo+PgplbmRvYmoKNiAwIG9iago8PAovTGVuZ3RoIDQ0Cj4+CnN0cmVhbQqyZR0JXpfvhB/tbts13iPgZSPzbdjqUrRlLbjw5VnDE+6nOTTdtw3p5nbk5AplbmRzdHJlYW0KZW5kb2JqCjcgMCBvYmoKPDwKL1R5cGUgL1BhZ2UKL1Jlc291cmNlcyA8PAovRm9udCA8PAovRjEgOCAwIFIKPj4KPj4KL01lZGlhQm94IFsgMC4wIDAuMCAzMDAgNDAwIF0KL1BhcmVudCAyIDAgUgovQ29udGVudHMgOSAwIFIKPj4KZW5kb2JqCjggMCBvYmoKPDwKL1R5cGUgL0ZvbnQKL1N1YnR5cGUgL1R5cGUxCi9CYXNlRm9udCAvSGVsdmV0aWNhCj4+CmVuZG9iago5IDAgb2JqCjw8Ci9MZW5ndGggNDQKPj4Kc3RyZWFtCsig8W/yfY7rpJeplkgVAXxolFiK2cj5ZgZE2LhGCb/2rvzq74RHcnjGTpJVCmVuZHN0cmVhbQplbmRvYmoKMTAgMCBvYmoKPDwKL1YgMgovUiAzCi9MZW5ndGggMTI4Ci9QIDQyOTQ5NjcyOTIKL0ZpbHRlciAvU3RhbmRhcmQKL08gPGEyMTkyYWQzOTVhZWFjZmM1NTNhNmQ5ZDc3ODUwMDgwMzY1NjkxYzY0NzFjNGI2MzRmZDEzOGNiYjQwNDIxZjA+Ci9VIDw1MTQxMWRhMWNjNGZjNGY1MTdhNGZhMWU3YTUzNzRhNjI4YmY0ZTVlNGU3NThhNDE2NDAwNGU1NmZmZmEwMTA4Pgo+PgplbmRvYmoKeHJlZgowIDExCjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAxNSAwMDAwMCBuIAowMDAwMDAwMDU5IDAwMDAwIG4gCjAwMDAwMDAxMjQgMDAwMDAgbiAKMDAwMDAwMDE3MyAwMDAwMCBuIAowMDAwMDAwMzA1IDAwMDAwIG4gCjAwMDAwMDAzNzUgMDAwMDAgbiAKMDAwMDAwMDQ2OSAwMDAwMCBuIAowMDAwMDAwNjAxIDAwMDAwIG4gCjAwMDAwMDA2NzEgMDAwMDAgbiAKMDAwMDAwMDc2NSAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9TaXplIDExCi9Sb290IDMgMCBSCi9JbmZvIDEgMCBSCi9JRCBbIDwzNDY0NjYzMDM4MzIzMjM3MzY2MTM4MzE2MTMzNjQzMTM2NjY2MTM3Mzk2NDMwMzUzMDYxMzg2MzM1MzYzMzMzPiA8MzQ2NDY2MzAzODMyMzIzNzM2NjEzODMxNjEzMzY0MzEzNjY2NjEzNzM5NjQzMDM1MzA2MTM4NjMzNTM2MzMzMz4gXQovRW5jcnlwdCAxMCAwIFIKPj4Kc3RhcnR4cmVmCjk4MQolJUVPRgo=",
);
async function* only(name: string, b: Uint8Array): AsyncGenerator<ZipEntry> {
  yield { name, bytes: b };
}

describe("dossier de contrôle imprimé : PDF protégés", () => {
  it("protégé contre la modification : ses deux pages s'impriment", async () => {
    await expect(PDFDocument.load(PROTEGE)).rejects.toThrow();
    const out = await printableDossier(only("01/attestation.pdf", PROTEGE), "Test");
    expect((await PDFDocument.load(out)).getPageCount()).toBe(2);
    const { text } = await extractText(await getDocumentProxy(out), { mergePages: true });
    expect(text).not.toContain("À imprimer à part");
  });

  it("mot de passe demandé : jamais contourné, cité avec la raison", async () => {
    expect(await printCopy(FERME)).toEqual({ refus: "mot_de_passe" });
    const out = await printableDossier(only("01/contrat.pdf", FERME), "Test");
    const { text } = await extractText(await getDocumentProxy(out), { mergePages: true });
    expect(text).toContain("À imprimer à part (mot de passe demandé) : contrat.pdf");
  });

  it("au dépôt, seul le PDF qui ne s'ouvre pas est signalé", async () => {
    expect(await pdfProblem(FERME)).toBe("mot_de_passe");
    expect(await pdfProblem(PROTEGE)).toBeNull();
    const plain = await PDFDocument.create();
    plain.addPage();
    const whole = await plain.save();
    expect(await pdfProblem(whole)).toBeNull();
    // Envoi coupé au milieu : le fichier commence bien, mais personne ne peut l'ouvrir (C05-118).
    expect(await pdfProblem(whole.slice(0, Math.floor(whole.length / 3)))).toBe("illisible");
    // Même réponse à l'enregistrement, quand la personne n'a pas attendu la lecture (C05-120).
    expect(await fileProblem(whole)).toBeNull();
    expect(await fileProblem(whole.slice(0, Math.floor(whole.length / 3)))).toBe("abime");
    expect(await fileProblem(FERME)).toBe("mot_de_passe");
    expect(await fileProblem(new Uint8Array(Buffer.from("Bonjour")))).toBe("format");
  });

  it("Cerfa rempli : les réponses sont dessinées dans la page, plus dans des champs (C05-177)", async () => {
    // Avec ou sans l'aspect du champ enregistré par le logiciel qui l'a rempli.
    for (const drawn of [true, false]) {
      const d = await PDFDocument.create(),
        page = d.addPage([595, 842]),
        font = await d.embedFont(StandardFonts.Helvetica);
      page.drawText("CERFA 13984", { x: 50, y: 780, font });
      const field = d.getForm().createTextField("nom");
      field.setText("BRASSERIE DEMO");
      field.addToPage(page, { x: 50, y: 700, width: 300, height: 24, font });
      if (!drawn) for (const w of field.acroField.getWidgets()) w.dict.delete(PDFName.of("AP"));
      const out = await printableDossier(only("01/cerfa.pdf", await d.save({ updateFieldAppearances: false })), "Test");
      const [p] = (await PDFDocument.load(out)).getPages();
      // Un champ resté dans la page sans son formulaire est invisible dans Chrome.
      expect(p!.node.Annots()?.size() ?? 0).toBe(0);
      const { text } = await extractText(await getDocumentProxy(out), { mergePages: true });
      expect(text).not.toContain("À imprimer à part");
      // Sans aspect enregistré, la page entière part en image : rien à y lire, mais tout s'y voit.
      if (drawn) expect(text).toMatch(/CERFA 13984[^]*BRASSERIE DEMO/);
    }
  });
});
