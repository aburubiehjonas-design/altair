/** C01-077 : une pièce jointe refusée l'est avant l'enregistrement, sinon le passage serait saisi deux fois. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkLabFiles, MAX_LAB_FILE_BYTES } from "@/lib/services/haccp/lab-sampling";
import { checkPestFiles } from "@/lib/services/haccp/pest-control";

const pdf = new TextEncoder().encode("%PDF-1.7 fictif");

describe("pièces jointes relues avant toute écriture", () => {
  it.each([
    ["laboratoire", checkLabFiles],
    ["nuisibles", checkPestFiles],
  ])("%s : type, taille et nombre", (_n, check) => {
    expect(check([{ bytes: pdf }])[0]!.mime).toBe("application/pdf");
    expect(() => check([{ bytes: new TextEncoder().encode("bonjour") }])).toThrow(/PDF seulement/);
    expect(() => check([{ bytes: new Uint8Array(MAX_LAB_FILE_BYTES + 1) }])).toThrow(/trop lourd/);
    expect(() => check(Array.from({ length: 21 }, () => ({ bytes: pdf })))).toThrow(/au maximum/);
    expect(() => check([])).toThrow(/au moins un fichier/);
  });

  it("dans les actions, le contrôle passe avant l'écriture", () => {
    for (const [page, check, writes] of [
      ["laboratoire", "checkLabFiles(", ["await saveLabContract(", "await recordLabVisit("]],
      ["nuisibles", "checkPestFiles(", ["await saveContract(", "await recordVisit("]],
    ] as const) {
      const src = readFileSync(`src/app/(app)/haccp/${page}/actions.ts`, "utf8");
      for (const w of writes) {
        const at = src.indexOf(w);
        const fn = src.lastIndexOf("export async function", at);
        expect(src.slice(fn, at), `${page} ${w}`).toContain(check);
      }
    }
  });
});
