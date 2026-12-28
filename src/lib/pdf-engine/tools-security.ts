/** ALTAÏR PDF : analyse, mot de passe, nettoyage, métadonnées et signatures. */
import { pluriel } from "@/lib/format/pluriel";
import { randomBytes } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { PDFDocument, PDFDict, PDFName, type PDFObject, PDFArray } from "pdf-lib";
import { PdfEngineError, qpdfJobFile, runEngine } from "./exec";
import {
  type Opts,
  type ToolRun,
  qpdfOk,
  pdfOut,
  stem,
  innerDicts,
  rewriteClean,
  withPdfLib,
  stripMetadata,
} from "./helpers";
import { hasPhotoTraces } from "./photo-metadata";
import { type PdfInspection, inspectPdf } from "./inspect";
import { newPassword, hasActiveContent } from "./parse";
import { type InputFile, prepareFile, preparePdf, passwordRoles, requirePdfPermission, passwordError } from "./prepare";
import { type QcCheck } from "./qc";
import { layersOff } from "./hidden";
import { compareWithSigned } from "./signed-changes";
import { type SignatureReport, verifySignatures } from "./signatures";
import { imageRows, optBool, commentsNote } from "./tools-shared";

// ───────────────────────────── Protéger ─────────────────────────────

/** Une signature laissée de côté est toujours dite : sinon le document paraît entièrement vérifié. */
const uncheckedNote = (r: SignatureReport) =>
  r.unchecked
    ? [
        `${pluriel(r.unchecked, "autre signature")} dans ce PDF : seules les ${r.signatures.length} premières sont vérifiées.`,
      ]
    : [];

async function checkedSignatures(dir: string, path: string, password?: string | null): Promise<SignatureReport> {
  const bytes = await readFile(path);
  const report = await verifySignatures(bytes);
  await compareWithSigned(dir, bytes, report, password);
  return report;
}

export async function analyser(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const f = { ...inputs[0]!, password: o.password || inputs[0]!.password };
  const file = await prepareFile(dir, 0, f);
  if (file.format !== "pdf") throw new PdfEngineError(`${f.name} n'est pas un PDF.`);
  const info: PdfInspection = await inspectPdf(dir, file.path, { password: f.password, size: file.size });
  // Images rangées dans un dessin de la page ou écrites dans la page : qpdf ne compte que les autres.
  if (!info.locked) {
    const rows = (await imageRows(dir, file.path)).filter((r) => r[2] !== "smask" && r[2] !== "mask");
    info.imagesCount = Math.max(info.imagesCount, rows.length);
  }
  const sigs = info.locked || !info.active.signatures ? null : await checkedSignatures(dir, file.path, f.password);
  return {
    outputs: [],
    notes: sigs ? uncheckedNote(sigs) : [],
    data: { kind: "analyse", info, signatures: sigs },
    engines: ["qpdf", "Poppler"],
  };
}

/** Mot de passe tel qu'il sera posé : refusé s'il est trop court, ou si un autre lecteur ne le comprendrait pas pareil. */
function strongEnough(typed: string, label: string): string {
  const { password, refused } = newPassword(typed);
  if (refused) throw new PdfEngineError(`${label} : ${refused}`);
  return password;
}

async function encryptTo(dir: string, src: string, out: string, user: string, owner: string, o: Opts) {
  const print = optBool(o, "impression", true) ? "full" : "none";
  const extract = optBool(o, "copie", false) ? "y" : "n";
  const modify = optBool(o, "modification", false) ? "all" : "none";
  const job = await qpdfJobFile(dir, {
    inputFile: src,
    outputFile: out,
    encrypt: { userPassword: user, ownerPassword: owner, "256bit": { print, extract, modify } },
  });
  await qpdfOk(dir, [job], "Protection");
}

export async function proteger(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  if (p.info.encryption && !p.ownerMatched)
    throw new PdfEngineError(
      "Ce PDF est déjà protégé : utilisez « Changer le mot de passe » avec son mot de passe propriétaire.",
    );
  const user = strongEnough(o.ouverture ?? "", "Mot de passe d'ouverture");
  const owner = o.proprietaire
    ? strongEnough(o.proprietaire, "Mot de passe propriétaire")
    : randomBytes(24).toString("base64url");
  if (owner === user)
    throw new PdfEngineError(
      "Choisissez deux mots de passe différents : avec le même, toute personne qui ouvre le document pourrait lever ses restrictions.",
    );
  const out = join(dir, "protege.pdf");
  await encryptTo(dir, p.path, out, user, owner, o);
  return {
    outputs: [
      await pdfOut(dir, out, `${stem(p.name)}-protege.pdf`, p, {
        pages: p.info.pages,
        openPassword: user,
        mustBeEncrypted: true,
      }),
    ],
    notes: [
      "Chiffrement AES-256. ALTAIR ne garde aucun mot de passe : notez-le, il ne pourra pas être retrouvé.",
      o.proprietaire
        ? ""
        : "Sans mot de passe propriétaire, un mot de passe aléatoire est posé : les droits ne pourront plus être changés.",
    ].filter(Boolean),
    engines: ["qpdf"],
  };
}

export async function deverrouiller(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const f = { ...inputs[0]!, password: o.password || inputs[0]!.password };
  if (!f.password) throw new PdfEngineError("Indiquez le mot de passe du document.");
  const p = await preparePdf(dir, 0, f);
  if (!p.info.encryption) throw new PdfEngineError("Ce PDF n'est pas protégé : rien à déverrouiller.");
  const restricted = Object.entries(p.info.permissions).some(([, v]) => !v);
  if (restricted && !p.ownerMatched)
    throw new PdfEngineError(
      "Ce mot de passe ouvre le document mais ses droits limitent la copie ou la modification : il faut le mot de passe propriétaire pour en faire une copie libre.",
      { reason: "restriction" },
    );
  return {
    outputs: [
      await pdfOut(dir, p.path, `${stem(p.name)}-deverrouille.pdf`, p, { pages: p.info.pages, mustBeDecrypted: true }),
    ],
    notes: ["Copie sans mot de passe. Le document d'origine reste inchangé de votre côté."],
    engines: ["qpdf"],
  };
}

export async function changerMotDePasse(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const f = { ...inputs[0]!, password: o.password || inputs[0]!.password };
  if (!f.password) throw new PdfEngineError("Indiquez le mot de passe actuel.");
  const p = await preparePdf(dir, 0, f);
  if (!p.info.encryption) throw new PdfEngineError("Ce PDF n'a pas de mot de passe : utilisez « Protéger ».");
  if (!p.ownerMatched)
    throw new PdfEngineError("Il faut le mot de passe propriétaire du document pour changer sa protection.", {
      reason: "restriction",
    });
  const user = strongEnough(o.ouverture ?? "", "Nouveau mot de passe");
  if (user === f.password) throw new PdfEngineError("Choisissez un nouveau mot de passe différent de l'actuel.");
  // Document à un seul mot de passe : gardé comme propriétaire, l'ancien continuerait à ouvrir le document.
  const single = (await passwordRoles(dir, p.originalPath, f.password)).opens;
  const out = join(dir, "nouveau.pdf");
  const perms = {
    impression: p.info.permissions.print ? "1" : "0",
    copie: p.info.permissions.copy ? "1" : "0",
    modification: p.info.permissions.modify ? "1" : "0",
  };
  await encryptTo(dir, p.path, out, user, single ? user : f.password, perms);
  return {
    outputs: [
      await pdfOut(dir, out, `${stem(p.name)}-nouveau-mot-de-passe.pdf`, p, {
        pages: p.info.pages,
        openPassword: user,
        mustBeEncrypted: true,
      }),
    ],
    notes: [
      single
        ? "L'ancien mot de passe n'ouvre plus cette copie. Le document d'origine, lui, s'ouvre toujours avec l'ancien."
        : "Mêmes droits qu'avant ; le mot de passe propriétaire ne change pas et ouvre toujours le document.",
    ],
    engines: ["qpdf"],
  };
}

const ACTIVE_ACTIONS = new Set([
  "/JavaScript",
  "/Launch",
  "/SubmitForm",
  "/ImportData",
  "/RichMediaExecute",
  "/Rendition",
  "/GoToE",
]);

const ACTIVE_ANNOTATIONS = new Set(["/RichMedia", "/Screen", "/Movie", "/Sound", "/3D"]);

/** Retire scripts, actions automatiques, contenus multimédias et (au choix) pièces jointes. Rend le nombre d'éléments retirés. */
function stripActive(doc: PDFDocument, removeAttachments: boolean): number {
  let n = 0;
  const { context: ctx, catalog: cat } = doc;
  const drop = (d: PDFDict | undefined, ...keys: string[]) => {
    for (const k of keys) if (d?.delete(PDFName.of(k))) n++;
  };
  drop(cat, "OpenAction");
  drop(cat.lookupMaybe(PDFName.of("Names"), PDFDict), "JavaScript", ...(removeAttachments ? ["EmbeddedFiles"] : []));
  drop(cat.lookupMaybe(PDFName.of("AcroForm"), PDFDict), "XFA");

  const isActive = (o: PDFObject | undefined) => {
    const a = ctx.lookup(o);
    return a instanceof PDFDict && ACTIVE_ACTIONS.has(String(ctx.lookup(a.get(PDFName.of("S")))));
  };
  for (const [, o] of ctx.enumerateIndirectObjects())
    for (const d of innerDicts(o)) {
      drop(d, "AA");
      // Fichiers associés (PDF 2.0, /AF) : autre chemin vers les pièces jointes.
      if (removeAttachments) drop(d, "AF", "EF");
      // Lien, bouton, signet : son action, et celles qui s'enchaînent après elle.
      if (isActive(d.get(PDFName.of("A")))) drop(d, "A");
      const next = ctx.lookup(d.get(PDFName.of("Next")));
      if (d.has(PDFName.of("S")) && (isActive(next) || (next instanceof PDFArray && next.asArray().some(isActive))))
        drop(d, "Next");
    }
  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (!annots) continue;
    const refused = (a: PDFObject | undefined) => {
      const sub = a instanceof PDFDict ? String(ctx.lookup(a.get(PDFName.of("Subtype")))) : "";
      return ACTIVE_ANNOTATIONS.has(sub) || (removeAttachments && sub === "/FileAttachment");
    };
    const keep = annots.asArray().filter((ref) => {
      const a = ctx.lookup(ref);
      // La bulle d'une note retirée part avec elle : par elle, la note et son fichier restaient dans le document.
      return a instanceof PDFDict && !refused(a) && !refused(ctx.lookup(a.get(PDFName.of("Parent"))));
    });
    n += annots.size() - keep.length;
    page.node.set(PDFName.of("Annots"), ctx.obj(keep));
  }
  return n;
}

async function verifyClean(dir: string, path: string, size: number) {
  const info = await inspectPdf(dir, path, { size });
  return info;
}

export async function assainir(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const removeAtt = optBool(o, "pieces", true);
  let removed = 0;
  let layers = 0;
  let comments = "";
  const out = await rewriteClean(
    dir,
    await withPdfLib(dir, p, (doc) => {
      comments = commentsNote(doc);
      layers = layersOff(doc).size;
      removed = stripActive(doc, removeAtt);
      stripMetadata(doc);
    }),
  );
  const res = await pdfOut(dir, out, `${stem(p.name)}-assaini.pdf`, p, { pages: p.info.pages });
  const after = await verifyClean(dir, out, (await stat(out)).size);
  const left = { ...after.active, embeddedFiles: removeAtt ? after.active.embeddedFiles : false, signatures: 0 };
  res.checks.push({
    label: "Contenu actif retiré",
    status: hasActiveContent(left) ? "echec" : "ok",
    detail: hasActiveContent(left)
      ? "Des scripts ou actions restent dans le fichier."
      : `${pluriel(removed, "élément retiré")}`,
  });
  res.checks.push(await metadataCheck(dir, out));
  return {
    outputs: [res],
    notes: [
      "Scripts, actions automatiques, multimédia" + (removeAtt ? ", pièces jointes" : "") + " et métadonnées retirés.",
      p.info.formFields && p.info.active.javascript
        ? "Un champ calculé garde sa valeur, mais ne se recalcule plus tout seul."
        : "",
      layers || p.viewPath !== p.path
        ? `Attention : ${[layers ? "un calque masqué" : "", p.viewPath !== p.path ? "ce qui a été rogné" : ""].filter(Boolean).join(" et ")} reste dans le fichier sans se voir. Pour l'effacer vraiment, passez par « PDF en images » puis « Images en PDF ».`
        : "",
      comments,
    ].filter(Boolean),
    engines: ["pdf-lib", "qpdf"],
  };
}

/** Entrées du dictionnaire d'informations (auteur, logiciel, dates) d'un fichier. */
async function infoKeys(dir: string, path: string): Promise<Set<string>> {
  const show = async (what: string) => {
    const r = await runEngine("qpdf", [`--show-object=${what}`, path], { cwd: dir });
    return r.stdout.toString("latin1");
  };
  const trailer = await show("trailer");
  const ref = /\/Info (\d+) (\d+) R/.exec(trailer);
  const text = ref ? await show(`${ref[1]},${ref[2]}`) : (/\/Info <<.*?>>/s.exec(trailer)?.[0] ?? "");
  return new Set(text.match(/\/[A-Za-z]+/g));
}

async function metadataCheck(dir: string, path: string): Promise<QcCheck> {
  const j = await runEngine("qpdf", ["--json=2", "--json-key=qpdf", path], {
    cwd: dir,
    maxOutputBytes: 256 * 1024 * 1024,
  });
  const s = j.stdout.toString("utf8");
  // Seul le dictionnaire d'informations compte : un signet porte lui aussi un « /Title », un fichier joint ses dates.
  const info = await infoKeys(dir, path);
  const left = [
    "/Author",
    "/Creator",
    "/Producer",
    "/CreationDate",
    "/ModDate",
    "/Title",
    "/Subject",
    "/Keywords",
  ].filter((k) => info.has(k));
  if (s.includes('"/Type": "/Metadata"')) left.push("XMP");
  if (/"\/(?:Producer|PTEX\.InfoDict|PTEX\.FileName)":/.test(s)) left.push("fiche d'un document inséré");
  if (hasPhotoTraces(await readFile(path))) left.push("informations d'une photo");
  return {
    label: "Métadonnées effacées",
    status: left.length ? "echec" : "ok",
    detail: left.length ? `Restent : ${left.join(", ")}` : "Auteur, logiciel, dates, XMP, informations des photos",
  };
}

export async function metadonnees(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  let comments = "";
  const edited = await withPdfLib(dir, p, (doc) => {
    comments = commentsNote(doc);
    stripMetadata(doc);
  });
  const out = await rewriteClean(dir, edited);
  const res = await pdfOut(dir, out, `${stem(p.name)}-sans-metadonnees.pdf`, p, { pages: p.info.pages });
  res.checks.push(await metadataCheck(dir, out));
  return { outputs: [res], notes: comments ? [comments] : [], engines: ["pdf-lib", "qpdf"] };
}

export async function signatures(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const file = await prepareFile(dir, 0, inputs[0]!);
  if (file.format !== "pdf") throw new PdfEngineError("Ce fichier n'est pas un PDF.");
  const rep = await checkedSignatures(dir, file.path, inputs[0]!.password);
  if (!rep.signatures.length) {
    // « Aucune signature » ne se dit que d'un document réellement lu.
    const info = await inspectPdf(dir, file.path, { password: inputs[0]!.password, size: file.size });
    if (info.locked) throw passwordError(file.name, inputs[0]!.password);
  }
  return {
    outputs: [],
    notes: rep.signatures.length
      ? [
          ...uncheckedNote(rep),
          "Intégrité vérifiée par calcul (empreinte et signature). La confiance dans l'émetteur (liste de confiance européenne) n'est pas encore contrôlée.",
        ]
      : ["Aucune signature numérique dans ce PDF. Une image de signature n'est pas une signature numérique."],
    data: { kind: "signatures", report: rep },
    engines: ["node-forge", "Poppler"],
  };
}
