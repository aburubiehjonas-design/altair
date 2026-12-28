/** ALTAÏR PDF : réduction du poids. */
import { shrinkImages } from "./shrink-images";
import { readSettings, writeSettings } from "./document-settings";
import { pluriel } from "@/lib/format/pluriel";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { engineFailed } from "./exec";
import { pdfwrite } from "./pdfwrite";
import { type Opts, type Produced, qpdfOk, pdfOut, stem, type ToolRun } from "./helpers";
import { TARGET_SIZE_MAX_ATTEMPTS, frBytes } from "./limits";
import { type InputFile, preparePdf, requirePdfPermission } from "./prepare";
import { PRINTED, optNum, inkOf } from "./tools-shared";

const GS_PRESET: Record<string, { settings: string; dpi: number }> = {
  equilibre: { settings: "/ebook", dpi: 150 },
  maximal: { settings: "/screen", dpi: 96 },
};

async function gsCompress(dir: string, src: string, out: string, dpi: number, settings: string) {
  const r = await pdfwrite(
    dir,
    [
      ...PRINTED,
      "-dCompatibilityLevel=1.6",
      `-dPDFSETTINGS=${settings}`,
      // Couleurs d'imprimeur (CMJN) laissées telles quelles, sauf au réglage le plus fort : les convertir les change à l'œil.
      ...(settings === "/ebook" ? ["-dColorConversionStrategy=/LeaveColorUnchanged"] : []),
      "-dDetectDuplicateImages=true",
      "-dCompressFonts=true",
      "-dSubsetFonts=true",
      "-dDownsampleColorImages=true",
      "-dDownsampleGrayImages=true",
      `-dColorImageResolution=${dpi}`,
      `-dGrayImageResolution=${dpi}`,
      "-dMonoImageResolution=300",
    ],
    src,
    out,
  );
  if (r.code !== 0)
    throw engineFailed(
      "Ghostscript",
      r.code,
      "La compression a échoué. Votre document est intact : réessayez avec un autre niveau.",
    );
  return r.changed.signs;
}

/** Part du poids de départ qu'on accepte de ne pas gagner pour garder les repères des lecteurs d'écran. */
const TAGS_WORTH = 0.1;

async function compressOne(
  dir: string,
  f: InputFile,
  i: number,
  o: Opts,
): Promise<{ out: Produced | null; note: string; engines: string[] }> {
  const p = await preparePdf(dir, i, f);
  requirePdfPermission(p, "modify");
  const level = ["sans-perte", "equilibre", "maximal", "cible"].includes(o.niveau ?? "") ? o.niveau! : "equilibre";
  const before = p.info.size;
  const lossless = join(dir, `c${i}-sans-perte.pdf`);
  await qpdfOk(
    dir,
    [
      p.path,
      "--object-streams=generate",
      "--recompress-flate",
      "--compression-level=9",
      "--remove-unreferenced-resources=yes",
      lossless,
    ],
    "Compression",
  );
  const engines = ["qpdf"];
  // Champs à remplir, fichiers joints : Ghostscript les perdrait. Seules les images sont alors allégées.
  let fragile = p.info.formFields > 0 || p.info.attachments.length > 0;
  /** Signes qui ne se copient plus tels quels, pour chaque version écrite par Ghostscript. */
  const changed = new Map<string, string[]>();
  const own = await readSettings(dir, p.path);
  const onlyImages = async (out: string, dpi: number) => {
    const draft = `${out}.images`;
    const done = await shrinkImages(dir, lossless, draft, dpi);
    await qpdfOk(dir, [done ? draft : lossless, "--object-streams=generate", out], "Compression");
  };
  const lighten = async (out: string, dpi: number, settings: string) => {
    changed.delete(out);
    if (fragile) return onlyImages(out, dpi);
    if (!engines.includes("Ghostscript")) engines.push("Ghostscript");
    changed.set(out, await gsCompress(dir, p.path, out, dpi, settings));
    await writeSettings(dir, out, own.kept);
  };
  const lightest = async () => {
    let path = lossless;
    if (level === "equilibre" || level === "maximal") {
      const g = join(dir, `c${i}-gs.pdf`);
      await lighten(g, GS_PRESET[level]!.dpi, GS_PRESET[level]!.settings);
      if ((await stat(g)).size < (await stat(path)).size) path = g;
      // Repères pour lecteurs d'écran : gardés quand alléger les seules images donne presque le même poids.
      if (own.tagged && path === g && !fragile) {
        const whole = join(dir, `c${i}-reperes.pdf`);
        await onlyImages(whole, GS_PRESET[level]!.dpi);
        if ((await stat(whole)).size <= (await stat(g)).size + before * TAGS_WORTH) path = whole;
      }
    } else if (level === "cible") {
      const target = Math.round(optNum(o, "cible", 2, 0.1, 100, "Taille cible", false) * 1024 * 1024);
      const ladder = [200, 150, 110, 72].slice(0, TARGET_SIZE_MAX_ATTEMPTS - 1);
      if ((await stat(path)).size > target) {
        for (const dpi of ladder) {
          const g = join(dir, `c${i}-${dpi}.pdf`);
          await lighten(g, dpi, dpi >= 150 ? "/ebook" : "/screen");
          if ((await stat(g)).size < (await stat(path)).size) path = g;
          if ((await stat(path)).size <= target) break;
        }
      }
    }
    return path;
  };
  let path = await lightest();
  const check = () =>
    pdfOut(dir, path, `${stem(p.name)}-compresse.pdf`, p, { pages: p.info.pages, sourceInk: inkOf(dir, p) });
  let res = (await stat(path)).size < before ? await check() : null;
  // Certaines polices sortent illisibles de Ghostscript (texte qu'on ne peut plus chercher ni copier) : on garde alors le
  // texte tel quel, et seules les images sont allégées.
  if (res && path !== lossless && !fragile && res.checks.some((c) => c.status === "echec")) {
    fragile = true;
    engines.length = 1;
    path = await lightest();
    res = (await stat(path)).size < before ? await check() : null;
  }
  const signs = (res && changed.get(path)) || [];
  if (res && signs.length) {
    // Les lettres de formules (« 𝐸 ») sont comptées comme de simples lettres : les citer induirait en erreur.
    const special = signs.filter((c) => !/[a-z0-9]/i.test(c)).slice(0, 12);
    res.checks.push({
      label: "Texte à copier",
      status: "attention",
      detail: `L'affichage est le même, mais quelques signes rares ne se copient et ne se cherchent plus tels quels${special.length ? ` (${special.join(" ")})` : ""}. Pour les garder, choisissez « Sans perte ».`,
    });
  }
  const after = (await stat(path)).size;
  if (!res)
    return {
      out: null,
      note: `${p.name} : déjà optimisé (${frBytes(before)}), aucune version plus légère sans dégrader le document.`,
      engines,
    };
  res.checks.unshift({
    label: "Poids",
    status: "ok",
    detail: `${frBytes(before)} → ${frBytes(after)} (−${Math.round((1 - after / before) * 100)} %)`,
  });
  if (level === "cible") {
    const target = Math.round(optNum(o, "cible", 2, 0.1, 100, "Taille cible", false) * 1024 * 1024);
    if (after > target)
      res.checks.push({
        label: "Taille cible",
        status: "attention",
        detail: `Non atteinte : ${frBytes(after)} au mieux sans rendre le texte illisible.`,
      });
  }
  // Seules les versions écrites par Ghostscript perdent ces deux qualités.
  const lost = changed.has(path)
    ? [
        own.tagged ? "les repères de lecture pour lecteurs d'écran" : "",
        own.archive ? "la marque d'archivage PDF/A" : "",
      ].filter(Boolean)
    : [];
  const kept = [
    p.info.formFields ? "champs à remplir" : "",
    p.info.attachments.length ? pluriel(p.info.attachments.length, "fichier joint", "fichiers joints") : "",
  ].filter(Boolean);
  return {
    out: res,
    note: `${p.name} : ${frBytes(before)} → ${frBytes(after)}.${kept.length ? ` Gardés : ${kept.join(" et ")}.` : ""}${lost.length ? ` Non repris dans la copie : ${lost.join(" et ")}. Gardez l'original si vous en avez besoin.` : ""}`,
    engines,
  };
}

export async function compresser(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const outputs: Produced[] = [];
  const notes: string[] = [];
  const engines = new Set<string>();
  for (const [i, f] of inputs.entries()) {
    const r = await compressOne(dir, f, i, o);
    if (r.out) outputs.push(r.out);
    notes.push(r.note);
    r.engines.forEach((e) => engines.add(e));
  }
  return { outputs, notes, engines: [...engines] };
}
