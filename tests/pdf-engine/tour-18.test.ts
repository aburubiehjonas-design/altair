/** Tour 18 : mots de passe d'ouverture et propriétaire, réglages écrits naturellement. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-tour-18", userId: "user-tour-18" };
let dir = "";
let plain: Uint8Array;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "tour-18-"));
  const d = await PDFDocument.create();
  for (let i = 1; i <= 4; i++) d.addPage([595, 842]).drawText(`Contrat page ${i}`, { x: 50, y: 700 });
  plain = await d.save();
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const run = (tool: string, bytes: Uint8Array, options: Record<string, string>) =>
  runPdfTool(owner, tool, [{ name: "a.pdf", bytes }], options);
const locked = (user: string, master: string) => {
  const [src, out] = [join(dir, "s.pdf"), join(dir, "l.pdf")];
  writeFileSync(src, plain);
  execFileSync("qpdf", ["--encrypt", user, master, "256", "--", src, out]);
  return new Uint8Array(readFileSync(out));
};
const opens = (pdf: Uint8Array, password: string) => {
  const file = join(dir, "o.pdf");
  writeFileSync(file, pdf);
  try {
    execFileSync("qpdf", [`--password=${password}`, "--show-npages", file], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
};

it("changer le mot de passe : l'ancien n'ouvre plus un document qui n'en avait qu'un", async () => {
  const change = async (user: string, master: string) => {
    const r = await run("changer-mot-de-passe", locked(user, master), { password: master, ouverture: "nouveau-2027" });
    return { pdf: new Uint8Array((await readResult(owner, r.token!, 0))!.data), said: r.notes.join(" ") };
  };
  const single = await change("ancien-2026", "ancien-2026");
  expect(opens(single.pdf, "nouveau-2027")).toBe(true);
  expect(opens(single.pdf, "ancien-2026")).toBe(false);
  expect(single.said).toContain("n'ouvre plus");
  const two = await change("ancien-2026", "patron-2026");
  expect(opens(two.pdf, "ancien-2026")).toBe(false);
  expect(opens(two.pdf, "patron-2026")).toBe(true);
  expect(two.said).toContain("propriétaire ne change pas");
});

it("refuse un mot de passe identique, qui ne protégerait rien", async () => {
  await expect(run("proteger", plain, { ouverture: "identique-1", proprietaire: "identique-1" })).rejects.toThrow(
    "deux mots de passe différents",
  );
  await expect(
    run("changer-mot-de-passe", locked("ouvrir-2026", "patron-2026"), {
      password: "patron-2026",
      ouverture: "patron-2026",
    }),
  ).rejects.toThrow("différent de l'actuel");
});

it("« pages 1 à 2 et la dernière » est compris", async () => {
  expect((await run("extraire", plain, { pages: "pages 1 à 2 et la dernière" })).notes[0]).toContain("3 pages gardées");
});
