import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { dueLabel } from "@/lib/business-docs/rules";
import {
  APPLICABILITY_LABEL,
  DOMAINS,
  ITEM_STATE_LABEL,
  ITEM_STATE_TONE,
  READINESS_COLOR,
  READINESS_COLOR_LABEL,
  READINESS_COLOR_TONE,
  READINESS_FORMULA,
  type ReadinessColor,
} from "@/lib/compliance/rules";
import { complianceOverview, type OverviewRow } from "@/lib/services/compliance/compliance";
import { listDocuments } from "@/lib/services/finance/business-docs";
import { suggestProof, type ProofCandidate } from "@/lib/compliance/proof-suggest";
import { checklistSummary } from "@/lib/services/compliance/document-checklist";
import { registersSummary } from "@/lib/services/compliance/registers";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
  buttonClass,
} from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { setItemAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Conformité" };
const small =
  "inline-flex h-8 items-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";

export default async function ConformitePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: true });
  const today = todayParis();
  const manage = hasPermission(s.ctx, "compliance.manage") && hasPermission(s.ctx, "documents.view");
  const overview = await complianceOverview(s.ctx, scope.establishmentIds, today);
  const pieces = await checklistSummary(s.ctx, scope.establishmentIds, today);
  const registers = await registersSummary(s.ctx, scope.establishmentIds, today);
  const docsByEst = new Map<string, ProofCandidate[]>();
  if (manage)
    for (const id of scope.establishmentIds)
      docsByEst.set(
        id,
        (await listDocuments(s.ctx, { selection: id }, today)).rows.map((d) => ({
          id: d.id,
          title: d.title,
          category: d.category,
          dueState: d.due.state,
        })),
      );
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Conformité"
        title="Conformité"
        description="Score de préparation, référentiel des obligations avec leur source et leur statut de validation, mode S.O.S. contrôle. ALTAIR ne délivre aucune certification."
        actions={
          scope.establishments.length > 1 ? (
            <form method="get" className="flex items-end gap-2">
              <div>
                <label htmlFor="c-e" className="mb-1.5 block text-meta font-medium text-fg">
                  Établissement
                </label>
                <Select id="c-e" name="e" defaultValue={scope.selection} className="min-w-48 text-meta">
                  <option value="all">Tous les établissements</option>
                  {scope.establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </Select>
              </div>
              <SubmitOnChange />
              <button className={buttonClass("secondary", "sm") + " h-10"}>Afficher</button>
            </form>
          ) : undefined
        }
      />
      <Link
        href={scope.selection !== "all" ? `/conformite/sos?e=${scope.selection}` : "/conformite/sos"}
        data-testid="sos-button"
        className="mb-5 flex items-center justify-between gap-3 rounded-2xl border-2 border-danger bg-danger/10 px-4 py-3 text-sm font-semibold text-danger hover:bg-danger/15"
      >
        <span>UN CONTRÔLEUR EST DANS MON ÉTABLISSEMENT</span>
        <span className="text-xs font-normal">Mode S.O.S. contrôle →</span>
      </Link>
      {hasPermission(s.ctx, "privacy.view") && (
        <p className="mb-5 rounded-tile border border-border bg-surface px-4 py-3 text-meta leading-relaxed shadow-xs">
          <Link href="/conformite/rgpd" className="font-semibold text-accent hover:underline">
            Données personnelles (RGPD)
          </Link>{" "}
          <span className="text-muted">: registre des demandes, exports individuels, modèles à valider.</span>
        </p>
      )}
      <div className="mb-6">
        <Alert tone="info" title="Aucune obligation n'est activée tant qu'un professionnel ne l'a pas validée.">
          Les éléments ci-dessous sont à valider par un professionnel : ils ne constituent ni une liste exhaustive ni un
          avis juridique. « Non vérifiable » est l&apos;état par défaut : ALTAIR ne dit jamais qu&apos;un établissement
          est en règle.
        </Alert>
      </div>
      {!overview.length && (
        <EmptyState title="Aucun établissement">Créez d&apos;abord un établissement dans Administration.</EmptyState>
      )}
      {overview.map((o) => (
        <section key={o.establishment.id} className="mb-10" data-establishment={o.establishment.name}>
          <h2 className="mb-3 text-lead font-semibold text-fg">
            {o.establishment.name}
            {!o.profile && (
              <span className="mt-1 block text-xs font-normal text-muted sm:ml-2 sm:mt-0 sm:inline">
                Profil réglementaire non renseigné ·{" "}
                <Link href={`/conformite/profil?e=${o.establishment.id}`} className="text-accent hover:underline">
                  le compléter
                </Link>
              </span>
            )}
          </h2>
          <Card className="mb-4" data-testid="readiness">
            <CardTitle hint="Indicateur interne d'ALTAIR : ce n'est pas une certification officielle">
              Score de préparation administrative
            </CardTitle>
            <div className="flex flex-wrap items-end gap-6">
              <p className="num text-h1 font-bold leading-none tracking-[-0.035em]" title={READINESS_FORMULA}>
                {o.readiness.computable ? (
                  <>
                    {o.readiness.score}
                    <span className="text-base font-normal text-muted"> / 100</span>
                  </>
                ) : (
                  <span className="text-base font-medium text-muted">Non vérifiable</span>
                )}
              </p>
              <ul className="flex flex-wrap gap-1.5 text-xs">
                {(Object.keys(READINESS_COLOR_LABEL) as ReadinessColor[]).map((c) => (
                  <li key={c}>
                    <Badge tone={READINESS_COLOR_TONE[c]}>
                      {READINESS_COLOR_LABEL[c]} : {o.readiness.tally[c]}
                    </Badge>
                  </li>
                ))}
              </ul>
            </div>
            <p className="mt-2 text-xs text-muted">
              {o.readiness.computable
                ? `Calculé sur ${pluriel(o.readiness.retained, "obligation validée")} par un professionnel. ${READINESS_FORMULA}`
                : o.readiness.reason}{" "}
              Ce score mesure la présence de justificatifs rangés dans ALTAIR : ce n&apos;est ni une certification, ni
              un avis juridique.
            </p>
          </Card>
          {pieces.get(o.establishment.id) &&
            (() => {
              const p = pieces.get(o.establishment.id)!;
              return (
                <Link
                  href={`/documents?e=${o.establishment.id}`}
                  data-testid="pieces-summary"
                  className="mb-4 flex flex-wrap items-center justify-between gap-3 lift rounded-[var(--radius-card)] border border-border bg-surface px-5 py-4 text-sm shadow-xs sm:px-6"
                >
                  <span>
                    <span className="font-semibold">
                      Pièces de l&apos;établissement : {p.fourni} / {p.total} fournies
                    </span>
                    {(p.echu > 0 || p.bientot > 0) && (
                      <span className="ml-2 text-xs text-warning">
                        {[
                          p.echu ? `${pluriel(p.echu, "échue")}` : null,
                          p.bientot ? `${p.bientot} à renouveler bientôt` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    )}
                    <span className="block text-xs text-muted">
                      Les fichiers déposés sur leur ligne servent de justificatifs ci-dessous et dans le mode S.O.S.
                      contrôle.
                    </span>
                  </span>
                  <span className="text-xs text-accent">Déposer les pièces →</span>
                </Link>
              );
            })()}
          {registers.get(o.establishment.id) &&
            (() => {
              const r = registers.get(o.establishment.id)!;
              const issues = [
                r.fireDrill.state === "never"
                  ? "aucun exercice d'évacuation consigné"
                  : r.fireDrill.state === "expired"
                    ? "exercice d'évacuation à refaire"
                    : null,
                r.controlsLate.length ? `${pluriel(r.controlsLate.length, "contrôle échu")}` : null,
                r.controlsSoon.length ? `${pluriel(r.controlsSoon.length, "contrôle")} à prévoir` : null,
                r.vigilanceMissing.length
                  ? `${pluriel(r.vigilanceMissing.length, "attestation")} de vigilance à obtenir`
                  : null,
              ].filter(Boolean);
              return (
                <Link
                  href={`/conformite/registres?e=${o.establishment.id}`}
                  data-testid="registers-summary"
                  className="mb-4 flex flex-wrap items-center justify-between gap-3 lift rounded-[var(--radius-card)] border border-border bg-surface px-5 py-4 text-sm shadow-xs sm:px-6"
                >
                  <span>
                    <span className="font-semibold">
                      Registres : EPI, incendie, contrôles, vigilance, immobilisations
                    </span>
                    {issues.length ? (
                      <span className="ml-2 text-xs text-warning">{issues.join(" · ")}</span>
                    ) : (
                      <span className="ml-2 text-xs text-success">rien d&apos;échu</span>
                    )}
                    <span className="block text-xs text-muted">
                      Contrôles remplis depuis les rapports rangés dans Documents ; fournisseurs à attestation repérés
                      dans les achats.
                    </span>
                  </span>
                  <span className="text-xs text-accent">Ouvrir les registres →</span>
                </Link>
              );
            })()}
          <Card className="mb-4">
            <CardTitle hint="Validées par un professionnel et activées par ALTAIR">Obligations activées</CardTitle>
            {o.activated.length ? (
              <Rows
                rows={o.activated}
                est={o.establishment.id}
                docs={docsByEst.get(o.establishment.id) ?? []}
                manage={manage}
              />
            ) : (
              <EmptyState title="Aucune obligation validée par un professionnel pour l'instant">
                Le référentiel ci-dessous reste à valider : il sert à ranger les justificatifs, pas à mesurer une
                conformité.
              </EmptyState>
            )}
          </Card>
          <Card>
            <CardTitle hint="Intitulés repris du cahier des charges ou de références citées dans ALTAIR ; source officielle et applicabilité à confirmer">
              Référentiel à valider
            </CardTitle>
            {DOMAINS.map((d) => {
              const rows = o.pending.filter((r) => r.obligation.domain === d.code);
              return rows.length ? (
                <div key={d.code} className="mb-5">
                  <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">{d.label}</h3>
                  <Rows
                    rows={rows}
                    est={o.establishment.id}
                    docs={docsByEst.get(o.establishment.id) ?? []}
                    manage={manage}
                  />
                </div>
              ) : null;
            })}
          </Card>
        </section>
      ))}
    </>
  );
}

function Rows({
  rows,
  est,
  docs,
  manage,
}: {
  rows: OverviewRow[];
  est: string;
  docs: ProofCandidate[];
  manage: boolean;
}) {
  return (
    <ul className="divide-y divide-border">
      {rows.map((r) => {
        const o = r.obligation,
          d = r.display,
          key = `${est}-${o.code}`;
        // Proposition automatique tirée des documents rangés : jamais appliquée sans confirmation du responsable.
        const proposed =
          manage && !r.item?.documentId && r.item?.status !== "non_applicable_declare" ? suggestProof(o, docs) : null;
        return (
          <li key={o.code} className="py-3 text-sm" data-obligation={o.code}>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
              <div className="min-w-0 sm:flex-1">
                <p className="font-medium">
                  <span className="num mr-2 text-xs text-muted">{o.code}</span>
                  {o.title}
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  Source : {o.sourceReference ? o.sourceReference : <Badge tone="neutral">Source à documenter</Badge>}
                  {" · "}
                  {o.sourceUrl ? (
                    <a
                      href={o.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent hover:underline"
                    >
                      texte officiel
                    </a>
                  ) : (
                    "URL à documenter"
                  )}
                  {" · "}
                  {d.verifiedText}
                </p>
                <p className="mt-0.5 text-xs text-muted">{APPLICABILITY_LABEL[r.applicability]}</p>
                {d.delayText && (
                  <p className="mt-0.5 text-xs">
                    Délai indiqué par {o.validatorName} : {d.delayText}
                  </p>
                )}
                {r.document && (
                  <p className="mt-0.5 text-xs">
                    Justificatif :{" "}
                    {r.document.masked ? (
                      <span>{r.document.title}</span>
                    ) : (
                      <Link href={`/documents/${r.document.id}`} className="text-accent hover:underline">
                        {r.document.title}
                      </Link>
                    )}{" "}
                    · {dueLabel(r.document.due.state, r.document.due.days)}
                  </p>
                )}
                {proposed && (
                  <p className="mt-0.5 text-xs text-info" data-proposed={proposed.id}>
                    Justificatif proposé par ALTAIR : {proposed.title} (à confirmer avec « Marquer vérifié »)
                  </p>
                )}
                {r.item?.status === "non_applicable_declare" && r.item.reason && (
                  <p className="mt-0.5 text-xs text-muted">Motif déclaré : {r.item.reason}</p>
                )}
                {r.item?.status === "en_cours" && r.item.note && (
                  <p className="mt-0.5 text-xs text-muted">En cours : {r.item.note}</p>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {d.requirement && (
                  <Badge tone={READINESS_COLOR_TONE[READINESS_COLOR[r.state]]}>
                    {READINESS_COLOR_LABEL[READINESS_COLOR[r.state]]}
                  </Badge>
                )}
                <Badge tone={d.validated ? "success" : "warning"}>{d.badge}</Badge>
                <Badge tone={ITEM_STATE_TONE[r.state]}>{ITEM_STATE_LABEL[r.state]}</Badge>
              </div>
            </div>
            {manage && (
              <details className="mt-2">
                <summary className="cursor-pointer text-xs text-accent">
                  Ranger un justificatif, déclarer non applicable ou en cours
                </summary>
                <div className="mt-2 grid gap-3 lg:grid-cols-4">
                  <ActionForm
                    action={setItemAction}
                    hidden={{ establishmentId: est, code: o.code, status: "verifie" }}
                    submit="Marquer vérifié"
                    className="space-y-2 rounded-xl border border-border bg-surface-2/60 p-4"
                    buttonClass={small}
                  >
                    <div>
                      <Label htmlFor={`doc-${key}`} required>
                        Justificatif (module Documents)
                      </Label>
                      <Select
                        id={`doc-${key}`}
                        name="documentId"
                        defaultValue={r.item?.documentId ?? proposed?.id ?? ""}
                      >
                        <option value="">Choisir…</option>
                        {docs.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.title}
                            {x.id === proposed?.id ? " (proposé)" : ""}
                          </option>
                        ))}
                      </Select>
                      <Link
                        href={`/documents/nouveau?e=${est}`}
                        className="mt-1 inline-block text-xs text-accent hover:underline"
                      >
                        Ajouter un document
                      </Link>
                    </div>
                    <div>
                      <Label htmlFor={`note-${key}`}>Note</Label>
                      <Input id={`note-${key}`} name="note" maxLength={500} defaultValue={r.item?.note ?? ""} />
                    </div>
                  </ActionForm>
                  <ActionForm
                    action={setItemAction}
                    hidden={{ establishmentId: est, code: o.code, status: "non_applicable_declare" }}
                    submit="Déclarer non applicable"
                    className="space-y-2 rounded-xl border border-border bg-surface-2/60 p-4"
                    buttonClass={small}
                  >
                    <div>
                      <Label htmlFor={`reason-${key}`} required>
                        Motif (déclaration de l&apos;établissement)
                      </Label>
                      <Input
                        id={`reason-${key}`}
                        name="reason"
                        maxLength={500}
                        required
                        defaultValue={r.item?.reason ?? ""}
                      />
                    </div>
                  </ActionForm>
                  <ActionForm
                    action={setItemAction}
                    hidden={{ establishmentId: est, code: o.code, status: "en_cours" }}
                    submit="Marquer en cours"
                    className="space-y-2 rounded-xl border border-border bg-surface-2/60 p-4"
                    buttonClass={small}
                  >
                    <div>
                      <Label htmlFor={`prog-${key}`} required>
                        Démarche engagée
                      </Label>
                      <Input
                        id={`prog-${key}`}
                        name="note"
                        maxLength={500}
                        required
                        defaultValue={r.item?.status === "en_cours" ? (r.item.note ?? "") : ""}
                      />
                    </div>
                  </ActionForm>
                  {r.item && (
                    <ActionForm
                      action={setItemAction}
                      hidden={{ establishmentId: est, code: o.code, status: "non_verifiable" }}
                      submit="Revenir à non vérifiable"
                      className="space-y-2 rounded-xl border border-border bg-surface-2/60 p-4"
                      buttonClass={small}
                    >
                      <p className="text-xs text-muted">
                        Retire le justificatif ou la déclaration (l&apos;historique reste au journal).
                      </p>
                    </ActionForm>
                  )}
                </div>
              </details>
            )}
          </li>
        );
      })}
    </ul>
  );
}
