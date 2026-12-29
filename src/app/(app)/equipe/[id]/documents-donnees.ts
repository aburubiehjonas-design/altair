/** Onglet « Documents » : ce que les blocs de la page lisent. */

import { seesCivilStatus } from "@/lib/services/team/team-commun";
import { trouveMots } from "@/lib/format/sans-accent";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  availableDocuments,
  employeeDossier,
  employerSignatureInfo,
  getEmployer,
} from "@/lib/services/team/hr-documents";
import { initialsOf } from "@/lib/documents/drawn-signature";
import { FILE_CATEGORIES, listEmployeeFilesDetailed } from "@/lib/services/team/employee-fichiers";
import { listSignatures, signatureFileCategory } from "@/lib/services/team/signatures";
import { teamMailState } from "@/lib/services/core/mail";
import { signatureLog } from "@/lib/services/team/planning-signatures";
import { sickNotesToPost } from "@/lib/services/team/arrets-envoyes";
import { mailedFiles, mailsPapers } from "@/lib/services/team/papiers-depart";
import { logged } from "@/lib/fallback";

export const small =
  "inline-flex h-8 min-w-11 shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";
export const fr = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });

export interface EntreeDocuments {
  ctx: AccessContext;
  employee: {
    id: string;
    firstName: string;
    lastName: string;
    establishmentId: string;
    email: string | null;
    archivedAt: Date | null;
  };
  canManage: boolean;
  sp: Record<string, string | undefined>;
  today: string;
}

export type DonneesDocuments = Awaited<ReturnType<typeof lireDocuments>>;

/** Documents, signatures, dossier et journal du planning, avec le filtre demandé. */
export async function lireDocuments({ ctx, employee: e, canManage, sp, today }: EntreeDocuments) {
  const [docs, dossier, fileList, signatures, mail, planningLog, mailTo, mailed, sickNotes] = await Promise.all([
    availableDocuments(ctx, e.id),
    employeeDossier(ctx, e.id),
    listEmployeeFilesDetailed(ctx, e.id),
    listSignatures(ctx, e.id),
    canManage ? teamMailState(ctx.organizationId) : Promise.resolve(null),
    signatureLog(ctx, e.id),
    canManage ? mailsPapers(ctx, e) : Promise.resolve(null),
    mailedFiles(ctx, e.id),
    canManage ? sickNotesToPost(ctx, e.id) : Promise.resolve([]),
  ]);
  // v0.286 : signature, tampon et paraphe de l'employeur, à placer sur le document avant « Signer et tamponner ».
  // C07-107 : restaurant réglé sur une autre convention que HCR, prévenu avant de générer un contrat HCR.
  const [employerMarks, idcc] =
    canManage && sp.fenetre === "generer"
      ? await Promise.all([
          employerSignatureInfo(ctx, e.establishmentId).catch(logged("tab-documents", null)),
          getEmployer(ctx, e.establishmentId)
            .then((x) => x.establishment.idcc)
            .catch(logged("tab-documents", null)),
        ])
      : [null, null];
  const marks = employerMarks
    ? {
        signature: employerMarks.dataUrl,
        stamp: employerMarks.stampDataUrl,
        initials: employerMarks.initials,
        employeeInitials: initialsOf(e.firstName, e.lastName),
      }
    : null;
  const canSensitive = hasPermission(ctx, "team.sensitive");
  const seesProof = seesCivilStatus(ctx);
  const base = `/equipe/${e.id}?onglet=documents`;
  const type = FILE_CATEGORIES.some((c) => c.code === sp.type_doc) ? sp.type_doc! : "";
  const q = (sp.q_doc ?? "").trim().toLowerCase();
  const signedBy = new Map(signatures.filter((s) => s.fileId).map((s) => [s.fileId!, s]));
  const others = fileList.files.filter((f) => f.category !== "bulletin");
  const payslips = fileList.files.filter((f) => f.category === "bulletin");
  const shown = others.filter(
    (f) => (!type || f.category === type) && (!q || trouveMots(`${f.title} ${f.fileName}`, q)),
  );
  const pending = signatures.filter(
    (s) =>
      !s.fileId &&
      s.status !== "signe" &&
      (!type || signatureFileCategory(s.kind) === type) &&
      (!q || trouveMots(s.title, q)),
  );
  const usedTypes = new Set(others.map((f) => f.category)).size;
  const missingAny = docs.some((d) => !d.blocked && d.missing.length);
  return {
    e,
    canManage,
    sp,
    today,
    docs,
    dossier,
    fileList,
    mail,
    planningLog,
    mailTo,
    mailed,
    sickNotes,
    idcc,
    marks,
    canSensitive,
    seesProof,
    base,
    type,
    q,
    signedBy,
    payslips,
    shown,
    pending,
    usedTypes,
    missingAny,
  };
}
