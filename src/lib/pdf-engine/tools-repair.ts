/** ALTAÏR PDF : réparation d'un fichier abîmé. */
import { pluriel } from "@/lib/format/pluriel";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { keptArchive } from "./archive";
import { runEngine, PdfEngineError } from "./exec";
import { pdfwrite } from "./pdfwrite";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { damagedPages, unreadPages } from "./damage";
import { rescuedPages } from "./page-rescue";
import { withFoundTable } from "./xref-rescue";
import { type ToolRun, stem, PDF_MIME } from "./helpers";
import { inspectPdf, passwordArgs } from "./inspect";
import { isOwnerPassword, type InputFile, prepareFile, passwordError } from "./prepare";
import { pageInk, type QcCheck, checkPdf, qcVerdict, samplePages } from "./qc";
import { onPages } from "./signature-verdict";
import { PRINTED } from "./tools-shared";

/** Aucun mot et aucune encre sur aucune page (au-delà de 50 pages, le document est tenu pour retrouvé). */
async function onlyBlank(dir: string, path: string, pages: number): Promise<boolean> {
  if (pages > 50) return false;
  const ink = await pageInk(
    dir,
    path,
    Array.from({ length: pages }, (_, i) => i + 1),
  );
  if (!ink.every((v) => v === 0)) return false;
  // Quelques petits mots sur une grande page ne marquent pas une image aussi réduite.
  const text = await runEngine("pdftotext", ["-q", path, "-"], { cwd: dir }).catch(() => null);
  return !text?.stdout.toString("utf8").trim();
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

/**
 * Copie que qpdf sait ouvrir grâce à sa table des objets retrouvée, ou à ses pages relues une à une (`found`) ; à défaut, le
 * fichier reçu.
 */
async function openable(dir: string, file: { path: string; size: number }, pw: string[]) {
  const best = { path: file.path, size: file.size, pages: await pagesOf(dir, file.path, pw), found: false };
  if (best.pages) return best;
  for (const [i, copy] of withFoundTable(await readFile(file.path)).entries()) {
    const path = join(dir, `table-${i}.pdf`);
    await writeFile(path, copy);
    const pages = await pagesOf(dir, path, pw);
    if (pages && pages > (best.pages ?? 0)) Object.assign(best, { path, size: copy.length, pages });
  }
  if (best.pages) return best;
  const rescued = await parMorceaux(rescuedPages(await readFile(file.path)));
  if (!rescued) return best;
  const path = join(dir, "pages-retrouvees.pdf");
  await writeFile(path, rescued.bytes);
  const pages = await pagesOf(dir, path, pw);
  return pages ? { path, size: rescued.bytes.length, pages, found: true } : best;
}

/** Ce qui manque à la copie rendue : pages absentes, pages dont un texte, une image ou une police n'a pas pu être relu. */
async function losses(dir: string, received: string, copy: { path: string; pages: number }, readable: boolean) {
  const known = await parMorceaux(damagedPages(await readFile(received)));
  const seen = readable ? await unreadPages(dir, copy.path, samplePages(copy.pages)) : [];
  // Les numéros ne valent que si la copie a les mêmes pages, dans le même ordre.
  const same = known?.of === copy.pages;
  const pages = [...new Set([...seen, ...(same ? known.pages : [])])].sort((a, b) => a - b);
  return { pages, somewhere: !same && !!known?.pages.length, missing: known?.missing ?? 0 };
}

/** Ce qui est revenu et ce qui manque : contrôles ajoutés à `best`, pertes rendues en clair. */
async function recoveryChecks(
  dir: string,
  received: string,
  source: { pages: number | null; found: boolean },
  best: { engine: string; path: string; checks: QcCheck[]; pages: number },
  readable: boolean,
): Promise<string[]> {
  const declared = source.pages;
  const lost = await losses(dir, received, best, readable);
  const absent = Math.max(lost.missing, declared === null ? 0 : declared - best.pages);
  // Ghostscript redessine ce qu'il arrive à lire, sans dire ce qu'il laisse : il ne sert que si qpdf a échoué.
  const torn = lost.pages.length > 0 || lost.somewhere || best.engine === "Ghostscript";
  best.checks.push(
    {
      label: "Pages récupérées",
      status: absent || source.found ? "attention" : "ok",
      detail: absent
        ? `${best.pages} sur ${best.pages + absent}`
        : declared !== null && !source.found
          ? `${best.pages} sur ${declared} annoncées`
          : `${best.pages} (nombre d'origine illisible : impossible de savoir s'il en manque)`,
    },
    {
      label: "Contenu des pages",
      status: torn ? "attention" : "ok",
      detail: lost.pages.length
        ? `Un texte, une image ou une police n'a pas pu être relu en entier : ${onPages(lost.pages)}`
        : torn
          ? "Pages reconstruites avec ce qui restait lisible : un texte, une image ou une police peut manquer"
          : "Aucun élément abîmé repéré",
    },
  );
  return [
    absent ? pluriel(absent, "page perdue", "pages perdues") : "",
    lost.pages.length ? `contenu abîmé ${onPages(lost.pages)}` : torn ? "du contenu peut manquer" : "",
  ].filter(Boolean);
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
    const r2 = await pdfwrite(dir, PRINTED, source.found ? source.path : file.path, g).catch(() => null);
    if (r2 && r2.code === 0) attempts.push({ engine: "Ghostscript", path: g });
  }
  let best: { engine: string; path: string; checks: QcCheck[]; pages: number; blank: boolean; score: number } | null =
    null;
  const doubtful = source.found || !declared;
  for (const a of attempts) {
    const checks = await checkPdf(dir, a.path, { pages: null, openPassword: keep ? inputs[0]!.password : null });
    const pages = (await pagesOf(dir, a.path, keep ? pw : [])) ?? 0;
    // Ghostscript rend une page blanche même d'octets pris au hasard : ce n'est pas un document retrouvé.
    const blank = doubtful && (await onlyBlank(dir, a.path, pages));
    const score = blank ? 0 : 1 + { ok: 2, attention: 1, echec: 0 }[qcVerdict(checks)] * 100000 + pages;
    if (!best || score > best.score) best = { ...a, checks, pages, blank, score };
  }
  if (!best || best.blank || qcVerdict(best.checks) === "echec") {
    // Fermé par un mot de passe, le document n'est pas perdu : c'est la clé qui manque.
    const info = await inspectPdf(dir, file.path, { password: inputs[0]!.password, size: file.size }).catch(() => null);
    if (info?.locked) throw passwordError(file.name, inputs[0]!.password);
    throw new PdfEngineError(
      best?.blank
        ? "Réparation impossible : aucun contenu n'a pu être retrouvé dans ce fichier. Il est vide ou n'a pas été reçu en entier ; demandez-le à nouveau."
        : "Réparation impossible : aucune page lisible n'a pu être retrouvée. Le contenu est probablement perdu : redemandez le fichier à la personne qui l'a envoyé.",
    );
  }
  await keptArchive(dir, best.path, file.path);
  const partial = await recoveryChecks(dir, file.path, source, best, !keep);
  return {
    outputs: [{ name: `${stem(file.name)}-repare.pdf`, path: best.path, mime: PDF_MIME, checks: best.checks }],
    notes: [
      partial.length
        ? `Récupération PARTIELLE : ${partial.join(" ; ")}. Comparez avec l'original, ou redemandez le fichier à la personne qui l'a envoyé.`
        : `Reconstruit par ${best.engine}, structure vérifiée, pages affichées.`,
      ...(source.found
        ? [
            `La liste des pages manquait : ${pluriel(best.pages, "page retrouvée", "pages retrouvées")} une à une. Vérifiez qu'il n'en manque pas et qu'elles sont dans l'ordre.`,
          ]
        : []),
      ...(keep ? ["Ses restrictions (impression, copie, modification) sont conservées."] : []),
    ],
    engines: attempts.map((a) => a.engine),
  };
}
