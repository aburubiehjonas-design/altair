/**
 * Onglet « Documents » (v0.211) : tous les documents du salarié dans un tableau (filtre par type, recherche), signature,
 * « Ajouter un document » → Générer (modèles ALTAIR remplis avec la fiche) ou Importer ; bulletins de paie à part ; dossier numérique.
 */
import { PhoneTable } from "@/components/ui/phone-table";
import { seesCivilStatus } from "@/lib/services/team/team-commun";
import { trouve } from "@/lib/format/sans-accent";
import Link from "next/link";
import { FileText, FolderCheck, Plus, Receipt } from "lucide-react";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  availableDocuments,
  employeeDossier,
  employerSignatureInfo,
  getEmployer,
} from "@/lib/services/team/hr-documents";
import { initialsOf } from "@/lib/documents/drawn-signature";
import { FILE_CATEGORIES, fileCategoryLabel, listEmployeeFilesDetailed } from "@/lib/services/team/employee-fichiers";
import {
  signableFor,
  SIGNATURE_STATUS_LABEL,
  listSignatures,
  signatureFileCategory,
} from "@/lib/services/team/signatures";
import { teamMailConfig } from "@/lib/services/core/mail";
import { signatureEventLabel } from "@/lib/documents/sign";
import { signatureLog } from "@/lib/services/team/planning-signatures";
import { SETTLEMENT_LINES, WARNING_KINDS } from "@/lib/team/templates";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Input, Label, Select, fileInputClass } from "@/components/ui/primitives";
import { deleteFileAction, uploadFileAction } from "../space-actions";
import { cancelSignatureAction, resendSignatureAction } from "../signature-actions";
import { GenerateDocumentForm, type DocModel } from "./fiche-forms";
import { EmptyRows, Menu, Modal, Section, softTable } from "./fiche-parts";
import { AVIS_HORS_HCR, horsHcr } from "@/lib/structure/identifiers";
import { pluriel } from "@/lib/format/pluriel";
import { logged } from "@/lib/fallback";

const small =
  "inline-flex h-8 min-w-11 shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";
const fr = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });

export async function DocumentsTab({
  ctx,
  employee: e,
  canManage,
  sp,
  today,
}: {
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
}) {
  const [docs, dossier, fileList, signatures, mail, planningLog] = await Promise.all([
    availableDocuments(ctx, e.id),
    employeeDossier(ctx, e.id),
    listEmployeeFilesDetailed(ctx, e.id),
    listSignatures(ctx, e.id),
    canManage ? teamMailConfig(ctx.organizationId) : Promise.resolve(null),
    signatureLog(ctx, e.id),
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
  const canSign = (kind: string) => !!mail && !!e.email && signableFor(kind, !!e.archivedAt);
  const canSensitive = hasPermission(ctx, "team.sensitive");
  const seesProof = seesCivilStatus(ctx);
  const base = `/equipe/${e.id}?onglet=documents`;
  const type = FILE_CATEGORIES.some((c) => c.code === sp.type_doc) ? sp.type_doc! : "";
  const q = (sp.q_doc ?? "").trim().toLowerCase();
  const signedBy = new Map(signatures.filter((s) => s.fileId).map((s) => [s.fileId!, s]));
  const others = fileList.files.filter((f) => f.category !== "bulletin");
  const payslips = fileList.files.filter((f) => f.category === "bulletin");
  const shown = others.filter((f) => (!type || f.category === type) && (!q || trouve(`${f.title} ${f.fileName}`, q)));
  const pending = signatures.filter(
    (s) =>
      !s.fileId &&
      s.status !== "signe" &&
      (!type || signatureFileCategory(s.kind) === type) &&
      (!q || trouve(s.title, q)),
  );
  const usedTypes = new Set(others.map((f) => f.category)).size;
  // v0.298 : chaque information manquante mène à l'endroit où elle se saisit (établissement, contrat ou fiche du salarié).
  const mentions = `/administration/etablissements/${e.establishmentId}?onglet=employeur`;
  const fixOf = (m: string, contractId: string | null) => {
    const label = m.replace(/\s*\(Réglages › Mes restaurants\)/, "");
    if (/Durée hebdomadaire|Rémunération du contrat|^Répartition des heures/.test(m))
      return {
        label,
        href: contractId
          ? `/equipe/${e.id}?onglet=contrats&fenetre=corriger&contrat=${contractId}`
          : `/equipe/${e.id}?onglet=contrats`,
      };
    if (/du salarié/.test(m)) return { label, href: `/equipe/${e.id}?onglet=informations&modifier=1` };
    if (/SIRET|Adresse de l'établissement|Ville de l'établissement/.test(m))
      return { label, href: `/administration/etablissements/${e.establishmentId}` };
    return { label, href: mentions };
  };
  // Salarié parti : les papiers de sortie d'abord, au lieu de les chercher sous le contrat et l'avertissement.
  const exitFirst = (d: { kind: string }) => (["solde_tout_compte", "certificat"].includes(d.kind) ? 0 : 1);
  const sorted = e.archivedAt ? [...docs].sort((a, b) => exitFirst(a) - exitFirst(b)) : docs;
  const models: DocModel[] = sorted.map((d) => ({
    value: `${d.kind}~${d.contractId ?? ""}`,
    kind: d.kind,
    contractId: d.contractId,
    label: d.label,
    detail: d.detail,
    ready: !d.blocked && !d.missing.length,
    reason: d.blocked ?? (d.missing.length ? `À compléter : ${d.missing.join(" ; ")}` : null),
    fixes: d.blocked ? [] : d.missing.map((m) => fixOf(m, d.contractId)),
    needsInput: !!d.needsInput,
    signable: canSign(d.kind),
    category: signatureFileCategory(d.kind),
    docx: !!d.docx,
  }));
  const missingAny = docs.some((d) => !d.blocked && d.missing.length);
  return (
    <div className="space-y-6">
      {sp.ok === "genere" && <Alert tone="success" title="Document généré et rangé dans les documents du salarié." />}
      {sp.signature === "envoyee" && (
        <Alert tone="success" title="Document envoyé pour signature : le salarié a reçu le lien par e-mail." />
      )}
      {sp.erreur && <Alert tone="danger" title={sp.erreur.slice(0, 300)} />}

      <Section
        id="signatures"
        icon={<FileText />}
        title="Documents"
        action={
          canManage ? (
            <Menu
              label="Ajouter un document"
              icon={<Plus className="h-4 w-4" aria-hidden />}
              testId="ajouter-document"
              items={[
                { href: `${base}&fenetre=generer`, label: "Générer un document" },
                { href: `${base}&fenetre=importer`, label: "Importer un document" },
              ]}
            />
          ) : undefined
        }
      >
        <form method="get" action={`/equipe/${e.id}`} className="mb-4 flex flex-wrap gap-2" role="search">
          <input type="hidden" name="onglet" value="documents" />
          <Select
            name="type_doc"
            defaultValue={type}
            aria-label="Type de document"
            className="h-10 w-auto rounded-full"
          >
            <option value="">
              Type de document ({usedTypes}/{FILE_CATEGORIES.length - 1})
            </option>
            {FILE_CATEGORIES.filter(
              (c) => c.code !== "bulletin" && c.code !== "entretien" && (c.code !== "sante" || canSensitive),
            ).map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </Select>
          <Input
            name="q_doc"
            type="search"
            defaultValue={sp.q_doc ?? ""}
            placeholder="Chercher un document"
            aria-label="Chercher un document"
            className="h-10 min-w-0 flex-1 rounded-full"
          />
          <button
            type="submit"
            className="inline-flex h-10 items-center rounded-full border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:bg-surface-2"
          >
            Filtrer
          </button>
        </form>
        <div className="overflow-x-auto">
          <PhoneTable className={softTable}>
            <thead>
              <tr>
                <th>Document</th>
                <th>Type</th>
                <th>Signature</th>
                <th>Date</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pending.map((x) => {
                const expired = x.status === "en_attente" && x.expiresAt < new Date();
                return (
                  <tr key={x.id} data-signature-row>
                    <td>
                      <span className="font-medium">{x.title}</span>
                      <span className="block text-xs text-muted">
                        {x.signerEmail ? `envoyé à ${x.signerEmail}` : "envoyé au salarié"}
                        {x.status === "en_attente" && x.events.length > 1
                          ? ` · ${signatureEventLabel(x.events[x.events.length - 1]!.event).toLowerCase()}`
                          : ""}
                      </span>
                      {x.refusalNote && (
                        <span className="block text-xs text-danger">Motif du refus : {x.refusalNote}</span>
                      )}
                    </td>
                    <td className="text-xs">{fileCategoryLabel(signatureFileCategory(x.kind))}</td>
                    <td>
                      <Badge tone={x.status === "en_attente" ? (expired ? "danger" : "warning") : "neutral"}>
                        {expired ? "Lien expiré" : SIGNATURE_STATUS_LABEL[x.status]}
                      </Badge>
                    </td>
                    <td className="num text-xs">{fr(x.createdAt)}</td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        <a href={`/equipe/signatures/${x.id}`} target="_blank" rel="noopener" className={small}>
                          Voir
                        </a>
                        {canManage && x.status === "en_attente" && (
                          <>
                            <ActionForm
                              action={resendSignatureAction}
                              hidden={{ id: x.id, employeeId: e.id }}
                              submit="Renvoyer"
                              pending="Envoi…"
                              className="space-y-1"
                              buttonClass={small}
                            />
                            <ActionForm
                              action={cancelSignatureAction}
                              hidden={{ id: x.id, employeeId: e.id }}
                              submit="Annuler"
                              pending="…"
                              confirm="Annuler cette demande de signature ? Le lien envoyé au salarié ne fonctionnera plus. Vous pourrez refaire une demande."
                              className="space-y-1"
                              buttonClass={small}
                            />
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {shown.map((f) => {
                const sig = signedBy.get(f.id);
                return (
                  <tr key={f.id}>
                    <td>
                      <span className="font-medium">{f.title}</span>
                      {f.duplicateOfId && (
                        <Badge tone="warning" className="ml-2" title="Même contenu qu'un fichier déjà déposé">
                          Doublon
                        </Badge>
                      )}
                      <span className="block text-xs text-muted">
                        {Math.max(1, Math.round(f.size / 1024))} Ko
                        {!f.visibleToEmployee && " · non visible par le salarié"}
                        {f.sensitivity !== "normal"
                          ? ` · ${f.sensitivity === "restreint" ? "accès restreint" : "confidentiel"}`
                          : ""}
                      </span>
                    </td>
                    <td className="text-xs">{fileCategoryLabel(f.category)}</td>
                    <td>
                      {sig ? (
                        <Badge tone="success">Signé le {sig.signedAt ? fr(sig.signedAt) : ""}</Badge>
                      ) : (
                        <span className="text-xs text-muted">-</span>
                      )}
                    </td>
                    <td className="num text-xs">{fr(f.createdAt)}</td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        {sig ? (
                          <a href={`/equipe/signatures/${sig.id}`} target="_blank" rel="noopener" className={small}>
                            Voir l&apos;exemplaire signé
                          </a>
                        ) : (
                          <a href={`/fichiers/${f.id}`} target="_blank" rel="noopener" className={small}>
                            Voir
                          </a>
                        )}
                        {canManage && (
                          <ActionForm
                            action={deleteFileAction}
                            hidden={{ fileId: f.id, employeeId: e.id }}
                            submit="Supprimer"
                            confirm={
                              sig
                                ? "Supprimer ce document signé ? Il disparaît du dossier et ne peut pas être récupéré ici. Gardez d'abord une copie de l'exemplaire signé."
                                : "Supprimer ce fichier ? Il disparaît du dossier et ne peut pas être récupéré. Téléchargez-le avant si vous en avez encore besoin."
                            }
                            className="space-y-1"
                            buttonClass={small}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </PhoneTable>
          {!shown.length && !pending.length && (
            <EmptyRows title="Aucun document pour l'instant">
              {q || type
                ? "Aucun document ne correspond au filtre."
                : "Générez ou importez un document : il peut ensuite être signé en ligne."}
            </EmptyRows>
          )}
        </div>
        {fileList.hiddenCount > 0 && (
          <p className="mt-3 text-xs text-muted">
            {pluriel(fileList.hiddenCount, "document confidentiel réservé")} à la direction et aux RH.
          </p>
        )}
        {canManage && !mail && (
          <p className="mt-3 text-xs text-muted">
            Pour faire signer par e-mail,{" "}
            <Link href="/equipe/emails" className="text-accent hover:underline">
              activez l&apos;envoi d&apos;e-mails
            </Link>
            .
          </p>
        )}
      </Section>

      {/* v0.272 : journal de preuve des signatures de planning (une signature gardée, apposée à chaque clic). */}
      {planningLog.length > 0 && (
        <Section icon={<FileText />} title="Signatures de planning">
          <p className="mb-3 text-xs text-muted">
            {seesProof
              ? "Preuve de chaque signature : compte connecté, date et heure, adresse IP, appareil et empreinte des horaires signés."
              : "Date et heure de chaque signature, et empreinte des horaires signés. Le compte et l'appareil sont réservés à la direction et aux RH."}
          </p>
          <div className="overflow-x-auto" data-planning-signature-log>
            <PhoneTable className={softTable}>
              <thead>
                <tr>
                  <th>Période</th>
                  <th>Signé le</th>
                  {seesProof && (
                    <>
                      <th>Compte</th>
                      <th>Adresse IP</th>
                      <th>Appareil</th>
                    </>
                  )}
                  <th>Empreinte</th>
                </tr>
              </thead>
              <tbody>
                {planningLog.map((l) => (
                  <tr key={l.period + l.start}>
                    <td className="first-letter:uppercase">{l.label}</td>
                    <td className="num text-xs">
                      {l.signedAt.toLocaleString("fr-FR", {
                        timeZone: "Europe/Paris",
                        dateStyle: "short",
                        timeStyle: "medium",
                      })}
                    </td>
                    {seesProof && (
                      <>
                        <td className="text-xs">{l.account ?? "-"}</td>
                        <td className="num text-xs">{l.ip ?? "-"}</td>
                        <td className="max-w-[220px] truncate text-xs" title={l.userAgent ?? undefined}>
                          {l.userAgent ?? "-"}
                        </td>
                      </>
                    )}
                    <td className="num text-xs" title={l.hash}>
                      {l.hash.slice(0, 12)}…
                    </td>
                  </tr>
                ))}
              </tbody>
            </PhoneTable>
          </div>
        </Section>
      )}

      <Section
        icon={<Receipt />}
        title="Bulletins de paie"
        action={
          canManage ? (
            <Link
              href={`${base}&fenetre=importer&categorie=bulletin`}
              scroll={false}
              className="inline-flex h-10 items-center gap-2 rounded-full border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:bg-surface-2"
            >
              <Plus className="h-4 w-4" aria-hidden /> Déposer un bulletin
            </Link>
          ) : undefined
        }
      >
        <div className="overflow-x-auto">
          <PhoneTable className={softTable}>
            <thead>
              <tr>
                <th>Document</th>
                <th>Mois</th>
                <th>Date de dépôt</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {payslips.map((f) => (
                <tr key={f.id}>
                  <td className="font-medium">{f.title}</td>
                  <td className="num text-xs">{f.period ? f.period.split("-").reverse().join("/") : "-"}</td>
                  <td className="num text-xs">{fr(f.createdAt)}</td>
                  <td>
                    <div className="flex flex-wrap gap-1.5">
                      <a href={`/fichiers/${f.id}`} target="_blank" rel="noopener" className={small}>
                        Voir
                      </a>
                      {canManage && (
                        <ActionForm
                          action={deleteFileAction}
                          hidden={{ fileId: f.id, employeeId: e.id }}
                          submit="Supprimer"
                          confirm="Supprimer ce bulletin ? Il disparaît du dossier et ne peut pas être récupéré : le salarié ne pourra plus l'ouvrir dans ALTAIR."
                          className="space-y-1"
                          buttonClass={small}
                        />
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </PhoneTable>
          {!payslips.length && (
            <EmptyRows title="Aucun bulletin de paie">
              Les bulletins viennent du logiciel de paie : déposez-les ici chaque mois, le salarié les retrouve dans son
              espace.
              {canSensitive && (
                <>
                  {" "}
                  Pour toute l&apos;équipe d&apos;un coup :{" "}
                  <Link href="/rh/bulletins" className="font-semibold text-accent underline">
                    RH › Bulletins de paie
                  </Link>
                  .
                </>
              )}
            </EmptyRows>
          )}
        </div>
      </Section>

      <Section id="dossier" icon={<FolderCheck />} title="Dossier salarié numérique">
        <p className="mb-3 text-xs text-muted">
          Calculé à partir de la fiche, des fichiers et des signatures : liste indicative ALTAIR, à valider par un
          professionnel.
        </p>
        <div className="mb-3 flex items-center gap-3">
          <div
            className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3"
            role="progressbar"
            aria-valuenow={dossier.pct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Dossier complet"
          >
            <div
              className={`h-full ${dossier.pct === 100 ? "bg-success" : "bg-accent"}`}
              style={{ width: `${dossier.pct}%` }}
            />
          </div>
          <span className="text-sm font-medium">
            {dossier.done} / {dossier.total} pièces
          </span>
        </div>
        <ul className="divide-y divide-border">
          {dossier.items.map((it) => (
            <li key={it.code} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>
                <span className="font-medium">{it.label}</span>
                <span className="block text-xs text-muted">{it.detail}</span>
              </span>
              <span className="flex items-center gap-2">
                {canManage && it.action === "fiche" && (
                  <Link href={`/equipe/${e.id}?modifier=1`} className="text-xs text-accent hover:underline">
                    Compléter la fiche
                  </Link>
                )}
                {canManage && it.action === "fichier" && (
                  <Link
                    href={`${base}&fenetre=importer`}
                    scroll={false}
                    className="text-xs text-accent hover:underline"
                  >
                    Déposer
                  </Link>
                )}
                <Badge
                  tone={
                    it.status === "ok"
                      ? "success"
                      : it.status === "alerte"
                        ? "warning"
                        : it.status === "manquant"
                          ? "danger"
                          : "neutral"
                  }
                >
                  {it.status === "ok"
                    ? "Présent"
                    : it.status === "alerte"
                      ? "À surveiller"
                      : it.status === "manquant"
                        ? "Manquant"
                        : "Réservé"}
                </Badge>
              </span>
            </li>
          ))}
        </ul>
      </Section>

      {sp.fenetre === "generer" && canManage && (
        <Modal title="Générer un document" closeHref={base} wide>
          {/* Audit juridique J-03 (v0.605) : ALTAIR fournit des modèles, le restaurant reste seul responsable de ses contrats. */}
          <p className="mb-3 text-xs text-muted" data-modele-a-verifier>
            Modèle à vérifier avant signature : ALTAIR ne donne pas de conseil juridique, faites-le relire par votre
            conseil en cas de doute.
          </p>
          {horsHcr(idcc) && (
            <div className="mb-3" data-hors-hcr>
              <Alert tone="warning" title={`Votre restaurant est réglé sur la convention IDCC ${idcc}.`}>
                {AVIS_HORS_HCR}{" "}
                <Link
                  href={`/administration/etablissements/${e.establishmentId}?onglet=employeur#trames-contrat`}
                  className="underline"
                >
                  Déposer une trame
                </Link>
              </Alert>
            </div>
          )}
          {models.length ? (
            <GenerateDocumentForm
              employeeId={e.id}
              models={models}
              categories={FILE_CATEGORIES}
              warningKinds={WARNING_KINDS}
              settlementLines={SETTLEMENT_LINES}
              today={today}
              marks={marks}
            />
          ) : (
            <p className="text-sm text-muted">
              Saisissez d&apos;abord un contrat (onglet Contrats) : les modèles se remplissent avec la fiche et le
              contrat.
            </p>
          )}
          {missingAny && (
            <p className="mt-3 text-xs text-muted">
              Un modèle grisé attend une information : cliquez l&apos;information manquante pour la compléter, ou ouvrez
              les{" "}
              <Link href={mentions} className="text-accent hover:underline">
                mentions employeur de l&apos;établissement
              </Link>{" "}
              (Réglages › Mes restaurants).
            </p>
          )}
          <p className="mt-3 text-xs text-muted">
            Modèles repris de vos contrats et courriers, remplis avec la fiche et les mentions employeur : faites-les
            relire une fois par votre expert-comptable.
          </p>
        </Modal>
      )}

      {sp.fenetre === "importer" && canManage && (
        <Modal title="Importer un document" closeHref={base}>
          <ActionForm
            action={uploadFileAction}
            hidden={{ employeeId: e.id }}
            submit="Importer le document"
            pending="Envoi…"
            reset
            buttonClass="inline-flex h-10 items-center rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="f-cat" required>
                  Type de document
                </Label>
                <Select id="f-cat" name="category" defaultValue={sp.categorie === "bulletin" ? "bulletin" : "autre"}>
                  {FILE_CATEGORIES.filter((c) => c.code !== "sante" || canSensitive).map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="f-period">Mois (bulletin)</Label>
                <Input id="f-period" name="period" type="month" />
              </div>
            </div>
            <div>
              <Label htmlFor="f-title">Nom du document</Label>
              <Input id="f-title" name="title" maxLength={120} placeholder="Automatique pour un bulletin" />
            </div>
            <div>
              <Label htmlFor="f-file" required>
                Fichier (PDF ou image, 5 Mo maximum)
              </Label>
              <Input
                id="f-file"
                name="file"
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                required
                className={fileInputClass}
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="hidden" /> Ne pas montrer ce fichier au salarié
            </label>
          </ActionForm>
        </Modal>
      )}
    </div>
  );
}
