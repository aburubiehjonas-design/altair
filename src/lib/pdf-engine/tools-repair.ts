/** ALTAÏR PDF : réparation d'un fichier abîmé. */
import { pluriel } from "@/lib/format/pluriel";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runEngine, PdfEngineError } from "./exec";
import { pdfwrite } from "./pdfwrite";
import { withFoundTable } from "./xref-rescue";
import { type ToolRun, stem, PDF_MIME } from "./helpers";
import { inspectPdf, passwordArgs } from "./inspect";
import { isOwnerPassword, type InputFile, prepareFile, passwordError } from "./prepare";
import { pageInk, type QcCheck, checkPdf, qcVerdict } from "./qc";
import { PRINTED } from "./tools-shared";

/** Aucune encre sur aucune page (au-delà de 50 pages, le document est tenu pour retrouvé). */
async function onlyBlank(dir: string, path: string, pages: number): Promise<boolean> {
  if (pages > 50) return false;
  const ink = await pageInk(
    dir,
    path,
    Array.from({ length: pages }, (_, i) => i + 1),
  );
  return ink.every((v) => v === 0);
}

async function staysProtected(dir: string, file: { path: string; size: number }, password?: string | null) {
  if (!(await readFile(file.path)).includes("/Encrypt")) return false;
  const info = await inspectPdf(dir, file.path, { password, size: file.size }).catch(() => null);
  if (info && !info.locked && Object.values(info.permissions).every(Boolean)) return false;
  return !(await isOwnerPassword(dir, file.path, password));
}

/** Nombre de pages lu par qpdf, null si le fichier ne s'ouvre pas. */
async function pagesOf(dir: string, path: string, pw: string[]): Promise<number | null> {
  const r = await runEngine("qpdf", [...pw, "--show-npages", path], { cwd: dir });
  return Number(r.stdout.toString("utf8").trim()) || null;
}

/** Copie que qpdf sait ouvrir grâce à sa table des objets retrouvée ; à défaut, le fichier reçu. */
async function openable(dir: string, file: { path: string; size: number }, pw: string[]) {
  const best = { path: file.path, size: file.size, pages: await pagesOf(dir, file.path, pw) };
  if (best.pages) return best;
  for (const [i, copy] of withFoundTable(await readFile(file.path)).entries()) {
    const path = join(dir, `table-${i}.pdf`);
    await writeFile(path, copy);
    const pages = await pagesOf(dir, path, pw);
    if (pages && pages > (best.pages ?? 0)) Object.assign(best, { path, size: copy.length, pages });
  }
  return best;
}

export async function reparer(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const file = await prepareFile(dir, 0, inputs[0]!);
  if (file.format !== "pdf")
    throw new PdfEngineError("Ce fichier ne commence pas comme un PDF : il ne peut pas être réparé.");
  const pw = await passwordArgs(dir, inputs[0]!.password);
  const source = await openable(dir, file, pw);
  const declared = source.pages;
  const attempts: { engine: string; path: string }[] = [];
  // Un PDF aux droits limités reste protégé une fois réparé : le reconstruire ne doit pas lever ses restrictions.
  const keep = await staysProtected(dir, source, inputs[0]!.password);
  const q = join(dir, "repare-qpdf.pdf");
  const r1 = await runEngine(
    "qpdf",
    [...pw, ...(keep ? [] : ["--decrypt"]), "--object-streams=generate", source.path, q],
    { cwd: dir },
  );
  if (r1.code === 0 || r1.code === 3) attempts.push({ engine: "qpdf", path: q });
  const g = join(dir, "repare-gs.pdf");
  if (!inputs[0]!.password && !keep) {
    const r2 = await pdfwrite(dir, PRINTED, file.path, g).catch(() => null);
    if (r2 && r2.code === 0) attempts.push({ engine: "Ghostscript", path: g });
  }
  let best: { engine: string; path: string; checks: QcCheck[]; pages: number } | null = null;
  for (const a of attempts) {
    const checks = await checkPdf(dir, a.path, { pages: null, openPassword: keep ? inputs[0]!.password : null });
    const pages = (await pagesOf(dir, a.path, keep ? pw : [])) ?? 0;
    const v = qcVerdict(checks);
    const score = (v === "ok" ? 2 : v === "attention" ? 1 : 0) * 100000 + pages;
    const bestScore = best
      ? (qcVerdict(best.checks) === "ok" ? 2 : qcVerdict(best.checks) === "attention" ? 1 : 0) * 100000 + best.pages
      : -1;
    if (score > bestScore) best = { ...a, checks, pages };
  }
  if (!best || qcVerdict(best.checks) === "echec") {
    // Fermé par un mot de passe, le document n'est pas perdu : c'est la clé qui manque.
    const info = await inspectPdf(dir, file.path, { password: inputs[0]!.password, size: file.size }).catch(() => null);
    if (info?.locked) throw passwordError(file.name, inputs[0]!.password);
    throw new PdfEngineError(
      "Réparation impossible : aucune page lisible n'a pu être retrouvée. Le contenu est probablement perdu : redemandez le fichier à la personne qui l'a envoyé.",
    );
  }
  // Ghostscript rend une page blanche même d'octets pris au hasard : ce n'est pas un document retrouvé.
  if (!declared && (await onlyBlank(dir, best.path, best.pages)))
    throw new PdfEngineError(
      "Réparation impossible : aucun contenu n'a pu être retrouvé dans ce fichier. Il est vide ou n'a pas été reçu en entier ; demandez-le à nouveau.",
    );
  const partial = declared != null && best.pages < declared;
  best.checks.push({
    label: "Pages récupérées",
    status: partial ? "attention" : "ok",
    detail:
      declared != null
        ? `${best.pages} sur ${declared} annoncées`
        : `${best.pages} (nombre d'origine illisible : impossible de savoir s'il en manque)`,
  });
  return {
    outputs: [{ name: `${stem(file.name)}-repare.pdf`, path: best.path, mime: PDF_MIME, checks: best.checks }],
    notes: [
      partial
        ? `Récupération PARTIELLE : ${pluriel(declared! - best.pages, "page perdue")}.`
        : `Reconstruit par ${best.engine}, structure vérifiée, pages affichées.`,
      ...(keep ? ["Ses restrictions (impression, copie, modification) sont conservées."] : []),
    ],
    engines: attempts.map((a) => a.engine),
  };
}
