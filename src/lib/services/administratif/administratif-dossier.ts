/**
 * Dossier d'un contrôle (v0.797) : les fichiers des pièces choisies, un répertoire par pièce, lus dans leur module au moment
 * du téléchargement (HACCP scellé, RH, affiches, DUERP, documents déposés). Rien n'est recopié ni gardé.
 * Droits de l'auteur du lien ou de l'utilisateur ; chaque dossier est audité et chaque fichier sensible tracé avant l'envoi.
 */
import { extensionSure } from "@/lib/files/nom-fichier";
import "@/lib/documents/pdf-rapide";
import { embedPngSafe } from "@/lib/images/safe-image";
import { decodeImage, uprightCanvas } from "@/lib/pdf-engine/helpers";
import { jpegOrientation } from "@/lib/pdf-engine/geometry";
import { and, eq } from "drizzle-orm";
import { PDFArray, PDFDict, PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { openPdf } from "@/lib/pdf-engine/open-pdf";
import { pdfText } from "@/lib/documents/pdf-text";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { STATE_LABEL, cleanPieces, periodMatters, pieceByCode, type ControlDef } from "@/lib/administratif/catalogue";
import { mustLogDownload } from "@/lib/business-docs/rules";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { safeZipName, type ZipEntry } from "@/lib/files/zip";
import { periodLabel } from "@/lib/team/inspection-pack";
import { DomainError } from "@/lib/errors";
import { siteUrl } from "@/lib/site/url";
import { fichierRemplace, pieceOuAvis } from "@/lib/files/piece-illisible";
import { readPayslip } from "@/lib/services/administratif/administratif-paie";
import { purchasesPdf } from "@/lib/services/administratif/administratif-achats";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { fileSensitivity } from "@/lib/team/file-rules";
import { logged } from "@/lib/fallback";
import { drawnForm, printCopy } from "@/lib/pdf-engine/print-copy";
import { writeAudit } from "@/lib/services/core/audit";
import { personnelBoard, hygieneProofFile } from "@/lib/services/haccp/haccp-personnel";
import { sealedHaccpDossier, sealedHaccpPms } from "@/lib/services/haccp/haccp-seal";
import { labOverview, readLabDocument } from "@/lib/services/haccp/lab-sampling";
import { pestOverview, readPestDocument } from "@/lib/services/haccp/pest-control";
import { duerpPdf, getDuerpVersion } from "@/lib/services/compliance/compliance-duerp-versions";
import { listPostings, postingsPdf } from "@/lib/services/compliance/compliance-postings";
import { rhInspectionDossier, rhPartOf, type RhPart } from "@/lib/services/team/rh-inspection";
import {
  adminBoard,
  periodDays,
  pickPieces,
  type AdminBoard,
  type MonthPeriod,
  type PieceView,
} from "./administratif-board";
import { safetyRegisterPdf } from "./administratif-registre-pdf";
import { todayParis } from "@/lib/web/scope";
import { lecteurReel } from "@/lib/services/core/assistance-guard";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

export class AdminDossierError extends DomainError {}
const MAX_BYTES = 200 * 1024 * 1024;
const fr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
const EXT: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};
const RH_PART: Record<string, RhPart> = {
  rup: "registre",
  dpae: "dpae",
  contrats: "contrat",
  heures: "presence",
  titres: "titre",
  med: "visite",
};
type Planned = { path: string; load: () => Promise<Uint8Array | null> };

export interface DossierInput {
  establishmentId: string;
  pieces: readonly string[];
  period: MonthPeriod;
  control: ControlDef;
  author: string;
  ip?: string | null;
  /** Remis par un lien : sans suivi interne, tracé sans utilisateur. */
  external?: boolean;
  /** Une seule pièce : sans sommaire. */
  bare?: boolean;
  now?: Date;
}

/** Fichiers d'une pièce tenue par un module, calculés seulement quand l'archive les demande. */
async function modulePlan(
  ctx: AccessContext,
  est: string,
  p: PieceView,
  folder: string,
  used: Set<string>,
  o: DossierInput,
  dbx: DB,
): Promise<Planned[]> {
  const now = o.now ?? new Date();
  const today = todayParis(now);
  const one = (name: string, load: Planned["load"]): Planned => ({ path: safeZipName([folder, name], used), load });
  const files = (
    list: { id: string; mime: string; name: string | null }[],
    label: string,
    read: (id: string) => Promise<{ bytes: Uint8Array } | null>,
  ) =>
    list.map((d, i) =>
      one(`${label}${list.length > 1 ? ` ${i + 1}` : ""}${EXT[d.mime] ?? ""}`, async () => {
        const f = await read(d.id);
        return f ? new Uint8Array(f.bytes) : null;
      }),
    );
  switch (p.code) {
    case "pms":
      return [
        one("plan-de-maitrise-sanitaire.pdf", async () => (await sealedHaccpPms(ctx, est, siteUrl(), now, dbx)).bytes),
      ];
    case "rel": {
      const days = periodDays(o.period, today);
      const lab = await labOverview(ctx, est, now, dbx);
      return [
        one(
          `registre-haccp-${days.from}-${days.to}.pdf`,
          async () => (await sealedHaccpDossier(ctx, est, days, siteUrl(), now, dbx)).bytes,
        ),
        ...lab.visits
          .filter((x) => !x.cancelledAt)
          // Toutes celles de la période demandée, et au moins les quatre dernières : une année d'analyses s'arrêtait à la quatrième (C01-394).
          .filter((x, i) => i < 4 || x.visitOn >= days.from)
          .flatMap((x) => files(x.documents, `analyses-${x.visitOn}`, (id) => readLabDocument(ctx, id, dbx))),
      ];
    }
    case "hyg": {
      const board = await personnelBoard(ctx, est, today, dbx);
      return board.rows.flatMap((r) => {
        const id = r.training?.fileTrainingId;
        if (!id) return [];
        return [
          one(`attestation ${r.name}`, async () => {
            const f = await hygieneProofFile(ctx, id, dbx);
            return f ? new Uint8Array(f.data) : null;
          }),
        ];
      });
    }
    case "nuis": {
      const x = await pestOverview(ctx, est, now, dbx);
      const read = (id: string) => readPestDocument(ctx, id, dbx);
      return [
        ...files(x.contract?.documents ?? [], "contrat", read),
        ...x.visits.filter((y) => !y.cancelledAt).flatMap((y) => files(y.documents, `passage-${y.visitOn}`, read)),
      ];
    }
    case "secu":
      return [one("registre-de-securite.pdf", () => safetyRegisterPdf(ctx, est, today, dbx))];
    case "duerp":
      return [
        one("document-unique.pdf", async () => {
          const last = await getDuerpVersion(ctx, est, "latest", dbx);
          return last ? duerpPdf(last) : null;
        }),
      ];
    default: {
      const codes = pieceByCode(p.code)?.postings;
      if (!codes) return [];
      // Le contrôleur ne reçoit que des affiches complètes, jamais une feuille « À compléter » (C05-104).
      const { postings } = await listPostings(ctx, est, dbx, {}, today);
      const ready = new Set(postings.filter((x) => x.applies && !x.missing.length).map((x) => x.model.code));
      if (codes === "salaries")
        return [
          one(
            "affiches-du-personnel.pdf",
            async () =>
              (
                await postingsPdf(
                  ctx,
                  est,
                  { paper: "A4", today, audience: "salaries", skip: (code) => !ready.has(code) },
                  dbx,
                )
              ).bytes,
          ),
        ];
      return codes
        .filter((code) => ready.has(code))
        .map((code) =>
          one(
            `affiche-${code.replace(/_/g, "-")}.pdf`,
            async () => (await postingsPdf(ctx, est, { paper: "A4", today, code }, dbx)).bytes,
          ),
        );
    }
  }
}

async function summary(b: AdminBoard, given: PieceView[], o: DossierInput) {
  const now = o.now ?? new Date();
  const blocks: Block[] = [
    { kind: "title", text: `Dossier de contrôle · ${o.control.label}` },
    {
      kind: "subtitle",
      text: `${b.establishment.name} ·${periodMatters(given.map((p) => p.code)) ? ` période : ${periodLabel(o.period.from, o.period.to)} ·` : ""} préparé le ${fr(todayParis(now))} par ${o.author}`,
    },
    { kind: "heading", text: `Pièces du dossier (${given.length})` },
    given.length
      ? { kind: "list", items: given.map((p, i) => `${String(i + 1).padStart(2, "0")} ${p.label}`) }
      : { kind: "para", text: "Aucune pièce disponible." },
  ];
  blocks.push(
    { kind: "space" },
    {
      kind: "para",
      size: 8,
      text: "Liste de travail préparée avec ALTAIR, à valider par un professionnel. Ce document n'est ni une certification ni une attestation de conformité.",
    },
  );
  return renderPdf(blocks, {
    title: `Dossier de contrôle ${o.control.label}`,
    author: "ALTAIR",
    subject: b.establishment.name,
    footer: `${b.establishment.name} · ALTAIR`,
  });
}

/** Dernier fichier du dossier, sur sa propre feuille. */
const FOLLOW_UP = "99-suivi-interne-a-garder.pdf";
const leftToDo = (asked: readonly PieceView[]) => asked.filter((p) => p.state !== "pret" && p.state !== "na");

/**
 * Ce qui manque encore, pour l'établissement seul. Cette liste était sur la feuille du sommaire : un dossier imprimé ou copié sur
 * une clé remettait au contrôleur la liste des manquements (C05-113). Elle a sa feuille, en dernier, et se retire d'un geste.
 */
async function followUp(b: AdminBoard, left: PieceView[], o: DossierInput) {
  return renderPdf(
    [
      { kind: "title", text: "À garder : ne remettez pas cette feuille" },
      { kind: "subtitle", text: `${b.establishment.name} · suivi interne · ${o.control.label}` },
      {
        kind: "table",
        size: 8,
        columns: [
          { label: "Pièce", width: 2.4 },
          { label: "État", width: 0.8 },
          { label: "Détail", width: 2.4 },
        ],
        rows: left.map((p) => [p.label, STATE_LABEL[p.state], p.detail]),
      },
    ],
    {
      title: "Suivi interne",
      author: "ALTAIR",
      subject: b.establishment.name,
      footer: `${b.establishment.name} · suivi interne, à garder`,
    },
  );
}

/** Prépare le dossier : le plan est calculé et tracé avant l'envoi du premier fichier. */
export async function adminDossier(ctx: AccessContext, o: DossierInput, dbx: DB = defaultDb) {
  const codes = cleanPieces(o.pieces);
  if (!codes.length) throw new AdminDossierError("Choisissez au moins une pièce.");
  const now = o.now ?? new Date();
  const b = await adminBoard(ctx, o.establishmentId, { period: o.period, only: codes, now }, dbx);
  const asked = pickPieces(b, codes);
  const given = asked.filter((p) => p.available);
  if (!given.length) throw new AdminDossierError("Aucun fichier disponible pour l'instant dans ce dossier.");
  const est = b.establishment.id;
  const used = new Set<string>(["00-sommaire.pdf", FOLLOW_UP]);
  const folders = new Map(given.map((p, i) => [p.code, `${String(i + 1).padStart(2, "0")} ${p.label}`]));
  const folderOf = (code: string) => folders.get(code)!;

  const plan: Planned[] = [];
  const deposited = given.flatMap((p) => p.docs.filter((d) => d.fileName).map((d) => ({ p, d })));
  const payslips = given.flatMap((p) => p.payslips.map((f) => ({ p, f })));
  if (deposited.reduce((a, x) => a + (x.d.size ?? 0), 0) + payslips.reduce((a, x) => a + x.f.size, 0) > MAX_BYTES)
    throw new AdminDossierError("Dossier trop volumineux : retirez des pièces ou envoyez-les en deux fois.");
  const rhParts = new Map(
    given.filter((p) => p.source === "rh" && RH_PART[p.code]).map((p) => [RH_PART[p.code]!, p.code]),
  );
  for (const p of given) {
    if (p.source === "document") {
      // Registre déposé en PDF puis continué dans ALTAIR : la commission reçoit aussi les lignes récentes (C06-105).
      if (p.withRegister) plan.push(...(await modulePlan(ctx, est, p, folderOf(p.code), used, o, dbx)));
      if (p.purchases.length) {
        const days = periodDays(o.period, todayParis(now));
        plan.push({
          path: safeZipName([folderOf(p.code), `liste-factures-achat-${days.from}-${days.to}.pdf`], used),
          load: () => purchasesPdf(p.purchases, days, b.establishment.name),
        });
      }
      for (const f of p.payslips)
        plan.push({
          path: safeZipName([folderOf(p.code), f.period, `${f.employee}${extensionSure(f.fileName)}`], used),
          load: () => readPayslip(ctx, f.id, dbx),
        });
      for (const d of p.docs) {
        if (!d.fileName) continue;
        const ext = extensionSure(d.fileName);
        const B = schema.businessDocuments;
        // Sans date écrite, le nom le dit : le contrôleur ne prend pas le jour du dépôt pour celui du rapport (C05-093).
        const when = d.issuedOn ?? `déposé le ${d.createdOn}`;
        plan.push({
          path: safeZipName([folderOf(p.code), `${d.title} ${when}${ext}`], used),
          load: async () => {
            const [r] = await dbx
              .select({ data: B.data })
              .from(B)
              .where(and(eq(B.id, d.id), eq(B.organizationId, ctx.organizationId)));
            return r?.data ? new Uint8Array(r.data) : null;
          },
        });
      }
    } else if (!rhParts.has(RH_PART[p.code]!) || p.source !== "rh")
      plan.push(...(await modulePlan(ctx, est, p, folderOf(p.code), used, o, dbx)));
  }
  const rh = rhParts.size
    ? await rhInspectionDossier(
        ctx,
        est,
        "inspection_travail",
        o.period,
        { author: o.author, ip: o.ip ?? null, external: o.external, now, only: new Set(rhParts.keys()) },
        dbx,
      )
    : null;
  const rhPath = new Map(
    (rh?.files ?? []).flatMap((f) => {
      const code = rhParts.get(rhPartOf(f)!);
      return code ? [[f, safeZipName([folderOf(code), ...f.split("/").slice(1)], used)] as const] : [];
    }),
  );
  const left = o.bare || o.external ? [] : leftToDo(asked);
  const files = [
    ...(o.bare ? [] : ["00-sommaire.pdf"]),
    ...plan.map((p) => p.path),
    ...rhPath.values(),
    ...(left.length ? [FOLLOW_UP] : []),
  ];
  if (!plan.length && !rhPath.size) throw new AdminDossierError("Aucun fichier disponible pour cette pièce.");

  await dbx.transaction(async (tx) => {
    const logged = deposited.filter((x) => mustLogDownload(x.d.sensitivity));
    if (logged.length)
      await tx.insert(schema.fileDownloads).values(
        logged.map(({ d }) => ({
          organizationId: ctx.organizationId,
          userId: o.external ? null : lecteurReel(ctx),
          source: "business_document",
          entityId: d.id,
          fileName: d.fileName!,
          sha256: d.sha256,
          sensitivity: d.sensitivity,
          disposition: "zip",
          ip: o.ip ?? null,
        })),
      );
    if (payslips.length)
      await tx.insert(schema.fileDownloads).values(
        payslips.map(({ f }) => ({
          organizationId: ctx.organizationId,
          userId: o.external ? null : lecteurReel(ctx),
          source: "employee_file",
          entityId: f.id,
          fileName: f.fileName,
          sha256: f.sha256,
          sensitivity: fileSensitivity("bulletin"),
          disposition: "zip",
          ip: o.ip ?? null,
        })),
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: o.external ? null : ctx.userId,
      action: "administratif.dossier",
      entityType: "establishment",
      entityId: est,
      after: {
        control: o.control.code,
        pieces: given.map((p) => p.code),
        from: o.period.from,
        to: o.period.to,
        files: files.length,
        external: !!o.external,
      },
      ip: o.ip ?? null,
    });
  });

  async function* entries(): AsyncGenerator<ZipEntry> {
    if (!o.bare) yield { name: "00-sommaire.pdf", bytes: await summary(b, given, o) };
    for (const p of plan) {
      const piece = await pieceOuAvis(p.path, p.load);
      if (!piece) continue;
      // Attestation d'hygiène : le type n'est connu qu'à la lecture.
      const named = /\.(?:pdf|jpe?g|png|webp|txt)$/i.test(piece.name);
      yield named ? piece : { ...piece, name: `${p.path}${EXT[fileMime(p.path, piece.bytes!)] ?? ""}` };
    }
    if (rh)
      for await (const e of rh.entries) {
        const remplace = fichierRemplace(e.name);
        const name = rhPath.get(remplace ?? e.name);
        if (name) yield { ...e, name: remplace ? name + e.name.slice(remplace.length) : name };
      }
    if (left.length) yield { name: FOLLOW_UP, bytes: await followUp(b, left, o) };
  }
  return {
    board: b,
    given,
    files,
    entries: entries(),
    fileName: `dossier-${o.bare ? given[0]!.code.replace(/[^a-z0-9]/gi, "-") : o.control.code}-${todayParis(now)}.zip`,
  };
}

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  txt: "text/plain; charset=utf-8",
};
/** Type d'un fichier reconnu à ses premiers octets (les attestations gardent parfois un nom sans extension). */
export function fileMime(name: string, bytes: Uint8Array): string {
  // Une attestation photographiée en WebP partait sans extension, impossible à ouvrir : même lecture qu'au dépôt (C05-083).
  const read = sniffMime(bytes);
  if (read) return read;
  return MIME[name.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";
}

const IMAGE_FORMAT: Record<string, "jpeg" | "png" | "webp" | undefined> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
};
const PRINT_REFUSAL = {
  mot_de_passe: " (mot de passe demandé)",
  impression_interdite: " (impression interdite par son auteur)",
  illisible: "",
};
const MAX_PRINT = 60 * 1024 * 1024;
/**
 * Une pièce de plusieurs fichiers s'ouvre d'un geste en un seul PDF, lisible sur le téléphone du contrôleur. Un tableau CSV n'a
 * pas de page et un dossier trop lourd ne se réunit pas : la pièce part alors en ZIP, rien n'est caché.
 */
export const opensAsPdf = (out: { files: readonly string[]; given: readonly PieceView[] }) =>
  out.files.every((f) => /\.(pdf|jpe?g|png|webp)$/i.test(f) || !/\.[a-z0-9]{2,5}$/i.test(f)) &&
  out.given.reduce(
    (a, p) => a + p.docs.reduce((n, d) => n + (d.size ?? 0), 0) + p.payslips.reduce((n, f) => n + f.size, 0),
    0,
  ) <= MAX_PRINT;
/** Un champ rempli est resté un champ (aucun aspect enregistré) : copié seul, sa réponse ne se verrait plus. */
const keepsAnswers = (doc: PDFDocument) =>
  doc.getPages().some((p) =>
    (p.node.Annots()?.asArray() ?? []).some((r) => {
      const a = doc.context.lookupMaybe(r, PDFDict);
      if (a?.get(PDFName.of("Subtype")) !== PDFName.of("Widget")) return false;
      return a.has(PDFName.of("V")) || !!a.lookupMaybe(PDFName.of("Parent"), PDFDict)?.has(PDFName.of("V"));
    }),
  );
/** Tout le dossier en un seul PDF à imprimer : PDF et photos à la suite ; un fichier illisible est cité à sa place. */
export async function printableDossier(entries: AsyncIterable<ZipEntry>, title: string): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  out.setTitle(title);
  out.setLanguage("fr-FR");
  const font = await out.embedFont(StandardFonts.Helvetica);
  let total = 0;
  for await (const e of entries) {
    if (!e.bytes || /\.csv$/i.test(e.name)) continue;
    total += e.bytes.length;
    if (total > MAX_PRINT)
      throw new AdminDossierError("Dossier trop lourd à imprimer en une fois : téléchargez-le, ou retirez des pièces.");
    const mime = fileMime(e.name, e.bytes);
    try {
      if (mime === MIME.pdf) {
        let src = await openPdf(e.bytes);
        // Cerfa rempli, extrait signé : ses champs ne suivent pas la page copiée. Dessinés d'abord ; sinon, page en image.
        if (src.catalog.AcroForm()?.lookupMaybe(PDFName.of("Fields"), PDFArray)?.size()) {
          const drawn = await drawnForm(e.bytes);
          if (drawn) src = await openPdf(drawn);
          if (!drawn || keepsAnswers(src)) throw new Error("champs non dessinés");
        }
        for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
        continue;
      }
      const format = IMAGE_FORMAT[mime];
      if (format) {
        // Photo de téléphone : son sens est écrit à côté des pixels, un PDF l'ignore. On la redresse avant de l'imprimer.
        // Un PNG géant ou incomplet passe par la même voie : posé tel quel, il bloquerait le serveur.
        const png = format === "png" ? await embedPngSafe(out, e.bytes).catch(logged("dossier.image", null)) : null;
        const img =
          png ??
          (format === "jpeg" && jpegOrientation(e.bytes) === 1
            ? await out.embedJpg(e.bytes)
            : await out.embedJpg(
                await (await uprightCanvas(await decodeImage(e.bytes, e.name, format), 1)).encode("jpeg", 90),
              ));
        // Photo en largeur sur une page en largeur : debout, elle s'imprimait deux fois plus petite (C05-162).
        const [w, h]: [number, number] = img.width > img.height ? [842, 595] : [595, 842];
        const page = out.addPage([w, h]);
        const s = img.scaleToFit(w - 60, h - 60);
        page.drawImage(img, { x: (w - s.width) / 2, y: (h - s.height) / 2, width: s.width, height: s.height });
        continue;
      }
    } catch {
      // Fichier protégé ou abîmé : tenté en images ci-dessous, sinon cité ; le reste s'imprime.
    }
    // Attestation officielle protégée contre la modification (URSSAF, assureur…) : lisible et imprimable, donc imprimée.
    const copy = mime === MIME.pdf ? await printCopy(e.bytes).catch(logged("dossier-impression", null)) : null;
    if (copy && "pages" in copy) {
      for (const jpeg of copy.pages) {
        const img = await out.embedJpg(jpeg);
        const size: [number, number] = img.width > img.height ? [842, 595] : [595, 842];
        const page = out.addPage(size);
        const s = img.scaleToFit(...size);
        page.drawImage(img, {
          x: (size[0] - s.width) / 2,
          y: (size[1] - s.height) / 2,
          width: s.width,
          height: s.height,
        });
      }
      continue;
    }
    const why = copy && "refus" in copy ? PRINT_REFUSAL[copy.refus] : "";
    const perdu = fichierRemplace(e.name);
    const avis = perdu
      ? `Fichier illisible, à redemander : ${perdu.split("/").pop()}`
      : `À imprimer à part${why} : ${e.name.split("/").pop()}`;
    out
      .addPage([595, 842])
      .drawText(pdfText(avis, new Set(font.getCharacterSet())).slice(0, 90), { x: 40, y: 780, size: 11, font });
  }
  return enregistrerPdf(out);
}

/** Premier fichier d'une pièce qui n'en a qu'un, avec son type. */
export async function singleFile(entries: AsyncIterable<ZipEntry>) {
  for await (const e of entries)
    if (e.bytes) return { name: e.name.split("/").pop()!, bytes: e.bytes, mime: fileMime(e.name, e.bytes) };
  return null;
}
