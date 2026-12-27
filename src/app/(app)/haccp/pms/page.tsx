import { LienIci } from "@/components/ui/lien-ici";
import { insecable } from "@/lib/format/espaces";
import type { PermissionSubject } from "@/lib/auth/permissions";
import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { haccpPms, listPmsVersions } from "@/lib/services/haccp/haccp-pms";
import { pmsStatusLabel, WATER_SOURCES, type PmsBlock, type PmsStatus } from "@/lib/haccp/pms";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { PRODUCTION_FAMILIES } from "@/lib/haccp/ccp";
import { PmsCcpForm, PmsFamiliesForm, PmsSettingsForm, PmsValidateButton } from "./forms";

export const metadata: Metadata = { title: "Plan de maîtrise sanitaire" };
const frDay = (iso: string) => iso.split("-").reverse().join("/");
const dt = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
const TONE: Record<PmsStatus, "success" | "warning" | "danger"> = {
  renseigne: "success",
  a_valider: "warning",
  manquant: "danger",
};

function BlockView({ b, ctx, adopted }: { b: PmsBlock; ctx: PermissionSubject; adopted: boolean }) {
  switch (b.kind) {
    case "text":
      return <p className="text-sm leading-relaxed text-fg">{b.text}</p>;
    case "verify":
      return (
        <p
          className={
            adopted
              ? "text-sm leading-relaxed text-fg"
              : "rounded-xl border border-warning/40 bg-warning/8 p-3 text-sm leading-relaxed text-fg"
          }
          data-pms={adopted ? "valide" : "a-valider"}
        >
          {!adopted && (
            <Badge tone="warning" className="mr-2">
              À valider
            </Badge>
          )}
          {b.text}
          {b.href && b.action && (
            <LienIci
              href={b.href}
              data-pms-fix
              data-par-le-site
              className="mt-2 flex min-h-11 w-fit items-center rounded-xl border border-accent/40 bg-surface px-4 text-sm font-semibold text-accent touch-manipulation hover:border-accent"
            >
              {b.action}
            </LienIci>
          )}
        </p>
      );
    case "missing":
    case "todo":
      return (
        <p
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/40 bg-danger/8 p-3 text-sm text-fg"
          data-pms={b.kind === "todo" ? "a-traiter" : "manquant"}
        >
          <span>
            <Badge tone="danger" className="mr-2">
              {b.kind === "todo" ? "À traiter" : "Donnée manquante"}
            </Badge>
            {b.text}
          </span>
          {/* HX-28 (audit v0.610) : lien vers la section à compléter en vrai bouton de 44 px (il mesurait 20 px au doigt). */}
          {lienOuvrable(ctx, b.href) && (
            <LienIci
              href={b.href}
              data-pms-fix
              data-par-le-site
              className="inline-flex min-h-11 items-center rounded-xl border border-accent/40 bg-surface px-4 text-sm font-semibold text-accent touch-manipulation hover:border-accent"
            >
              {b.action}
            </LienIci>
          )}
        </p>
      );
    case "team":
      return (
        <p className="rounded-xl border border-border bg-surface-2/60 p-3 text-sm leading-relaxed text-fg">
          <strong>Pour l&apos;équipe&nbsp;:</strong> {b.text}
        </p>
      );
    case "list":
      return (
        <ul className="list-disc pl-5 text-sm">
          {b.items.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      );
    case "table":
      return (
        <div className="overflow-x-auto">
          <table className={tableClass} data-cartes={b.columns.length > 5 ? "tablette" : ""} data-serre>
            <thead>
              <tr>
                {b.columns.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td
                      key={j}
                      data-label={j ? b.columns[j] : undefined}
                      className={c === "Donnée manquante" ? "text-danger" : undefined}
                    >
                      {insecable(c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export default async function PmsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canManage = hasPermission(s.ctx, "haccp.manage");
  const plan = est ? await haccpPms(s.ctx, est.id) : null;
  const versions = est ? await listPmsVersions(s.ctx, est.id) : [];
  // Validé et inchangé : les textes types sont adoptés, « À valider » n'a plus lieu d'être (C01-337).
  const adopted = !!plan?.validation?.upToDate;
  // « Compléter l'établissement » seulement pour un compte qui ouvre la page (C08-081).
  const todo = (plan?.todo ?? []).filter((t) => lienOuvrable(s.ctx, t.href));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Plan de maîtrise sanitaire"
        description="Écrit par ALTAIR depuis vos réglages. À valider par le responsable."
        actions={
          est ? (
            <EstablishmentPicker action="/haccp/pms" establishments={scope.establishments} selected={est.id} />
          ) : undefined
        }
      />
      {!est || !plan ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] xl:items-start">
          <div className="min-w-0 space-y-4">
            <Card data-testid="pms-status">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm">
                  {plan.validation ? (
                    plan.validation.upToDate ? (
                      // Audit ChatGPT OPS-06 (v0.563) : un plan validé avec des manques ne s'affiche pas comme complet.
                      <>
                        {plan.todo.length > 0 ? (
                          <Badge tone="warning">
                            Validé, {plan.todo.length} point{plan.todo.length > 1 ? "s" : ""} à{" "}
                            {plan.counts.manquant ? "compléter" : "traiter"}
                          </Badge>
                        ) : (
                          <Badge tone="success">Validé</Badge>
                        )}{" "}
                        {plan.validation.by}, {dt(plan.validation.at)}
                      </>
                    ) : (
                      <>
                        <Badge tone="warning">À revalider</Badge> réglages changés depuis le {dt(plan.validation.at)}
                      </>
                    )
                  ) : (
                    <Badge tone="danger">Non validé</Badge>
                  )}
                  <span className="ml-2 text-xs text-muted">
                    {plan.counts.renseigne} ok · {plan.counts.a_valider}{" "}
                    {adopted ? (plan.counts.a_valider > 1 ? "validées" : "validée") : "à valider"} ·{" "}
                    {plan.counts.manquant} incomplètes
                  </span>
                  <span className={`ml-2 text-xs ${plan.review.overdue ? "font-semibold text-danger" : "text-muted"}`}>
                    {plan.review.dueOn
                      ? `Revue annuelle avant le ${frDay(plan.review.dueOn)}${plan.review.overdue ? " (en retard)" : ""}`
                      : "Revue annuelle : à faire"}
                  </span>
                </p>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={`/haccp/pms/pdf?e=${est.id}`}
                    className="flex h-12 items-center justify-center rounded-xl border border-border bg-surface px-5 text-base font-semibold text-fg hover:border-accent"
                  >
                    PDF
                  </a>
                  {canManage && plan.counts.manquant === 0 && (
                    <PmsValidateButton
                      establishmentId={est.id}
                      empreinte={plan.fingerprint}
                      label={plan.validation?.upToDate ? "Valider à nouveau" : "Valider le plan"}
                    />
                  )}
                </div>
              </div>
              {canManage && plan.counts.manquant > 0 && (
                <p className="mt-3 text-sm text-danger">
                  Complétez les sections «&nbsp;Donnée manquante&nbsp;» pour valider.
                </p>
              )}
              {todo.length > 0 && (
                <div className="mt-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap" data-testid="pms-todo">
                  {todo.map((t, i) => (
                    <LienIci
                      key={i}
                      href={t.href}
                      title={t.text}
                      data-par-le-site
                      className="inline-flex min-h-11 items-center rounded-btn border border-border bg-surface px-3.5 py-2 text-sm font-medium text-accent shadow-xs hover:border-border-strong hover:bg-surface-2"
                    >
                      {t.action}
                    </LienIci>
                  ))}
                </div>
              )}
            </Card>
            {plan.sections.map((sec) => (
              <details
                key={sec.id}
                id={sec.id}
                data-status={sec.status}
                className="group rounded-2xl border border-border bg-surface shadow-xs"
              >
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 text-base font-semibold">
                  <span>
                    {sec.number}. {sec.title}
                  </span>
                  <Badge tone={adopted && sec.status === "a_valider" ? "success" : TONE[sec.status]}>
                    {pmsStatusLabel(sec.status, adopted)}
                  </Badge>
                </summary>
                <div className="space-y-3 border-t border-border px-5 py-4">
                  {sec.blocks.map((b, i) => (
                    <BlockView key={i} b={b} ctx={s.ctx} adopted={adopted} />
                  ))}
                </div>
              </details>
            ))}
            {canManage && (
              <details id="ccp" className="rounded-2xl border border-border bg-surface shadow-xs">
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 text-base font-semibold">
                  <span>Diagrammes et points critiques (CCP)</span>
                  {plan.method.diagrams.every((d) => d.confirmed) ? (
                    <Badge tone="success">Confirmé</Badge>
                  ) : (
                    <Badge tone="warning">À confirmer</Badge>
                  )}
                </summary>
                <div className="space-y-6 border-t border-border px-5 py-4">
                  <p className="text-sm text-muted">
                    Cochez vos familles de production{plan.method.deduced ? " (proposées d'après vos équipements)" : ""}
                    , puis confirmez les réponses&nbsp;: case cochée = oui. ALTAIR classe chaque étape.
                  </p>
                  <PmsFamiliesForm
                    establishmentId={est.id}
                    families={PRODUCTION_FAMILIES.map((f) => ({ code: f.code, label: f.label }))}
                    selected={plan.method.families}
                  />
                  {plan.method.diagrams.map((d) => (
                    <div key={d.family} className="space-y-2">
                      <p className="text-sm font-semibold">
                        {d.label} {!d.confirmed && <Badge tone="warning">Réponses types</Badge>}
                      </p>
                      <PmsCcpForm
                        key={`${d.family}-${d.steps.map((x) => x.answers.join()).join("|")}`}
                        establishmentId={est.id}
                        family={d.family}
                        steps={d.steps.map((x) => ({ step: x.step, label: x.label, answers: x.answers }))}
                      />
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
          <div className="min-w-0 space-y-4">
            {canManage && (
              <details
                id="reglages"
                className="rounded-2xl border border-border bg-surface shadow-xs"
                open={plan.todo.some((t) => t.href === "/haccp/pms#reglages")}
              >
                <summary className="flex min-h-14 cursor-pointer list-none items-center px-5 py-3 text-base font-semibold">
                  Réglages du plan
                </summary>
                <div className="border-t border-border px-5 py-4">
                  <PmsSettingsForm establishmentId={est.id} settings={plan.settings} waterSources={WATER_SOURCES} />
                </div>
              </details>
            )}
            {versions.length > 0 && (
              <details id="versions" className="rounded-2xl border border-border bg-surface shadow-xs">
                <summary className="flex min-h-14 cursor-pointer list-none items-center px-5 py-3 text-base font-semibold">
                  Versions validées ({versions.length})
                </summary>
                <ul className="divide-y divide-border border-t border-border" data-testid="pms-versions">
                  {versions.map((v) => (
                    <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                      <span>
                        Version {v.version} · {v.validatedByName}, {dt(v.validatedAt)}
                      </span>
                      <a
                        href={`/haccp/pms/version?v=${v.id}`}
                        className="inline-flex min-h-11 items-center px-2 font-semibold text-accent underline underline-offset-2"
                      >
                        PDF
                      </a>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <p className="text-xs text-muted">Document de travail, ni certification ni attestation de conformité.</p>
          </div>
        </div>
      )}
    </>
  );
}
