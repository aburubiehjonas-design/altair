import { Img } from "@/components/ui/img";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileDown } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { docCategoryLabel, dueLabel, noticeLabel, sensitivityLabel } from "@/lib/business-docs/rules";
import { DocError, getDocument } from "@/lib/services/finance/business-docs";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { archiveDocumentAction, renewDocumentAction, updateDocumentAction } from "../actions";
import { DocFields } from "../fields";

export const metadata: Metadata = { title: "Document" };
const TONE = { expired: "danger", soon: "warning", ok: "success", none: "neutral" } as const;
const fr = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");
const small =
  "h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 lg:h-9 lg:text-meta";

export default async function DocumentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("documents.view");
  const { id } = await params;
  const sp = await searchParams;
  const today = todayParis();
  const d = await getDocument(s.ctx, id, today).catch((e) => {
    if (e instanceof DocError || e instanceof PermissionDeniedError) notFound();
    throw e;
  });
  const manage = hasPermission(s.ctx, "documents.manage");
  const scope = manage ? await loadScope(s.ctx, {}, { allowAll: false }) : null;
  // Pas d'aperçu intégré pour un document confidentiel ou restreint : un simple affichage de la page ne doit pas compter comme téléchargement.
  const isImage = d.mime?.startsWith("image/") && d.sensitivity === "normal";
  const canRestricted = hasPermission(s.ctx, "documents.sensitive");
  const NOTICE_TONE = { passed: "danger", soon: "warning", ok: "success", none: "neutral" } as const;
  const stamp = (x: Date | null) =>
    x ? x.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }) : "—";
  return (
    <>
      <PageHeader
        eyebrow={`ALTAIR Documents · ${docCategoryLabel(d.category)}`}
        title={d.title}
        description={[d.party, d.reference ? `réf. ${d.reference}` : null].filter(Boolean).join(" · ") || undefined}
        actions={
          <Link href="/documents" className="text-sm text-muted hover:text-fg">
            Tous les documents
          </Link>
        }
      />
      {sp.ok === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Document enregistré." />
        </div>
      )}
      {sp.renouvele === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Document renouvelé : l'ancienne version est archivée dans l'historique." />
        </div>
      )}
      {d.duplicateOf && (
        <div className="mb-4" data-duplicate>
          <Alert
            tone="warning"
            title={
              "hidden" in d.duplicateOf
                ? "Ce fichier est identique à un document que vous ne pouvez pas consulter."
                : `Ce fichier est identique à « ${d.duplicateOf.title} ».`
            }
          >
            {!("hidden" in d.duplicateOf) && (
              <Link href={`/documents/${d.duplicateOf.id}`} className="text-accent hover:underline">
                Voir ce document
              </Link>
            )}{" "}
            Doublon exact repéré à l&apos;enregistrement (même contenu) : rien n&apos;a été bloqué, vérifiez s&apos;il
            faut garder les deux.
          </Alert>
        </div>
      )}
      {d.replacedById && (
        <div className="mb-4">
          <Alert tone="info" title="Version archivée : un renouvellement l'a remplacée.">
            <Link href={`/documents/${d.replacedById}`} className="text-accent hover:underline">
              Voir la version en cours
            </Link>
          </Alert>
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {d.archivedAt ? (
              <Badge tone="neutral">Archivé</Badge>
            ) : (
              <Badge tone={TONE[d.due.state]}>{dueLabel(d.due.state, d.due.days)}</Badge>
            )}
            {d.sensitivity !== "normal" && (
              <Badge
                tone={d.sensitivity === "restreint" ? "danger" : "neutral"}
                title="Les téléchargements de ce document sont enregistrés"
              >
                {sensitivityLabel(d.sensitivity)}
              </Badge>
            )}
          </div>
          <dl className="grid grid-cols-[130px_1fr] gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-muted">Date du document</dt>
            <dd>{fr(d.issuedOn)}</dd>
            <dt className="text-muted">Échéance</dt>
            <dd>{fr(d.expiresOn)}</dd>
            <dt className="text-muted">Préavis</dt>
            <dd>
              {d.noticeOn ? (
                <>
                  {fr(d.noticeOn)} <span className="text-xs text-muted">(date saisie)</span>
                  {!d.archivedAt && d.notice.state !== "ok" && (
                    <>
                      {" "}
                      · <Badge tone={NOTICE_TONE[d.notice.state]}>{noticeLabel(d.notice.state, d.notice.days)}</Badge>
                    </>
                  )}
                </>
              ) : (
                "—"
              )}
            </dd>
            <dt className="text-muted">Rappel</dt>
            <dd>{d.reminderDays} jours avant</dd>
            <dt className="text-muted">Coût annuel</dt>
            <dd>{d.annualCost ? `${formatEUR(Money.of(d.annualCost))} TTC` : "—"}</dd>
            {d.notes && (
              <>
                <dt className="text-muted">Notes</dt>
                <dd className="whitespace-pre-line">{d.notes}</dd>
              </>
            )}
          </dl>
          {d.fileName ? (
            <div className="space-y-2">
              {isImage && (
                <Img
                  src={`/documents/${d.id}/fichier`}
                  alt={d.title}
                  className="max-h-96 rounded-xl border border-border object-contain"
                />
              )}
              <div className="flex flex-wrap gap-2">
                <a
                  href={`/documents/${d.id}/fichier`}
                  target="_blank"
                  rel="noopener"
                  className={`${small} inline-flex items-center gap-1.5`}
                >
                  <FileDown className="h-4 w-4" aria-hidden />
                  Ouvrir {d.fileName}
                </a>
                <a href={`/documents/${d.id}/fichier?dl=1`} className={`${small} inline-flex items-center`}>
                  Télécharger
                </a>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted">Aucun fichier joint.</p>
          )}
          {d.fileVersions.length > 0 && (
            <div className="border-t border-border pt-3" data-file-versions>
              <h2 className="mb-1 text-body font-semibold text-fg">Fichiers remplacés</h2>
              <p className="mb-1 text-xs text-muted">
                Fichier en cours : v{d.fileVersion ?? 1}. Les fichiers remplacés sont gardés, jamais effacés.
              </p>
              <ul className="space-y-1 text-sm">
                {d.fileVersions.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center gap-x-2">
                    <span>
                      v{v.versionNo} · {v.fileName} · remplacé le {stamp(v.replacedAt)}
                      {v.replacedByName ? ` par ${v.replacedByName}` : ""}
                    </span>
                    <a href={`/documents/${d.id}/fichier?v=${v.id}&dl=1`} className="text-accent hover:underline">
                      Télécharger
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {d.previous.length > 0 && (
            <div className="border-t border-border pt-3">
              <h2 className="mb-1 text-body font-semibold text-fg">Versions précédentes</h2>
              <ul className="space-y-1 text-sm">
                {d.previous.map((p) => (
                  <li key={p.id}>
                    <Link href={`/documents/${p.id}`} className="text-accent hover:underline">
                      Échéance {fr(p.expiresOn)}
                    </Link>
                    {p.fileName ? ` · ${p.fileName}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        {manage && d.sensitivity !== "normal" && (
          <Card className="min-w-0 xl:col-span-2" data-download-log>
            <h2 className="mb-1 text-body font-semibold text-fg">Journal des téléchargements</h2>
            <p className="mb-2 text-xs text-muted">
              Document {sensitivityLabel(d.sensitivity).toLowerCase()} : chaque ouverture ou téléchargement est
              enregistré (20 derniers).
            </p>
            {d.downloads.length ? (
              <ul className="space-y-1 text-sm">
                {d.downloads.map((x) => (
                  <li key={x.id}>
                    {stamp(x.at)} · {x.user ?? "Compte supprimé"} ·{" "}
                    {x.source === "vault_zip"
                      ? "export ZIP"
                      : x.source === "sos_zip"
                        ? "dossier S.O.S. contrôle"
                        : x.disposition === "attachment"
                          ? "téléchargé"
                          : "ouvert"}
                    {x.file.kind === "version"
                      ? ` · fichier remplacé v${x.file.versionNo}`
                      : x.file.kind === "current"
                        ? ` · fichier en cours${x.file.versionNo ? ` (v${x.file.versionNo})` : ""}`
                        : " · version non identifiée"}{" "}
                    · {x.fileName}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Aucun téléchargement enregistré.</p>
            )}
          </Card>
        )}

        {manage && !d.archivedAt && (
          <Card className="min-w-0">
            <h2 className="mb-1 text-body font-semibold text-fg">Renouveler</h2>
            <p className="mb-3 text-xs text-muted">
              Nouvelle attestation, nouveau contrôle passé : indiquez la nouvelle échéance et joignez le nouveau
              document.
            </p>
            <ActionForm action={renewDocumentAction} hidden={{ id: d.id }} submit="Renouveler" pending="Envoi…">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="r-issued">Date du nouveau document</Label>
                  <Input id="r-issued" name="issuedOn" type="date" defaultValue={today} />
                </div>
                <div>
                  <Label htmlFor="r-exp" required>
                    Nouvelle échéance
                  </Label>
                  <Input id="r-exp" name="expiresOn" type="date" required />
                </div>
                <div>
                  <Label htmlFor="r-cost">Coût annuel TTC</Label>
                  <Input
                    id="r-cost"
                    name="annualCost"
                    inputMode="decimal"
                    defaultValue={d.annualCost ? String(Number(d.annualCost)).replace(".", ",") : ""}
                  />
                </div>
                <div>
                  <Label htmlFor="r-ref">Référence</Label>
                  <Input id="r-ref" name="reference" maxLength={80} defaultValue={d.reference ?? ""} />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="r-notice">Nouvelle date de préavis (facultatif, d&apos;après le contrat)</Label>
                  <Input id="r-notice" name="noticeOn" type="date" />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="r-file">Nouveau fichier</Label>
                  <input
                    id="r-file"
                    name="file"
                    type="file"
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    capture="environment"
                    className="block w-full text-sm file:mr-3 file:h-11 file:rounded-btn file:border file:border-solid file:border-border file:bg-surface file:px-4 file:text-sm file:font-semibold file:text-fg lg:file:h-9"
                  />
                </div>
              </div>
            </ActionForm>
          </Card>
        )}
      </div>

      {manage && scope && (
        <Card className="mt-6 min-w-0">
          {!d.archivedAt ? (
            <details>
              <summary className="cursor-pointer text-body font-semibold text-fg">Modifier les informations</summary>
              <div className="mt-3">
                <ActionForm action={updateDocumentAction} hidden={{ id: d.id }} submit="Enregistrer" pending="Envoi…">
                  <DocFields
                    d={d}
                    establishments={scope.establishments}
                    hasFile={!!d.fileName}
                    canRestricted={canRestricted}
                  />
                </ActionForm>
              </div>
            </details>
          ) : null}
          <div className={d.archivedAt ? "" : "mt-4 border-t border-border pt-4"}>
            {d.archivedAt ? (
              !d.replacedById && (
                <ActionForm
                  action={archiveDocumentAction}
                  hidden={{ id: d.id, archived: "0" }}
                  submit="Rétablir le document"
                  pending="…"
                  className="space-y-2"
                  buttonClass={small}
                />
              )
            ) : (
              <ActionForm
                action={archiveDocumentAction}
                hidden={{ id: d.id, archived: "1" }}
                submit="Archiver (plus d'alerte)"
                pending="…"
                className="space-y-2"
                buttonClass={small}
                confirm="Archiver ce document ? Il ne déclenchera plus d'alerte, et reste consultable dans les archives."
              />
            )}
          </div>
        </Card>
      )}
    </>
  );
}
