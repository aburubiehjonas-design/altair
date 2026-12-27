import { DansLeVolet } from "@/components/ui/dans-le-volet";
import { OpenedSince } from "@/components/ui/opened-since";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Info, Printer } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  LEGAL_LEVEL_LABEL,
  LEGAL_MEDIUM_LABEL,
  OFFICIAL_MODEL_NOTE,
  POSTING_STATE_LABEL,
  renderPostingBody,
  type PostingField,
} from "@/lib/compliance/postings";
import { listPostings } from "@/lib/services/compliance/compliance-postings";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, EmptyState, Input, Label, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { postingConcerned } from "@/lib/administratif/catalogue";
import { loadActivity } from "@/lib/services/administratif/administratif-board";
import { pickEstablishment } from "../../rh/rh-shell";
import { AdminShell } from "../admin-shell";
import { fillRhPostingsAction, markRhPostedAction, saveRhPostingAction } from "./actions";
import { PhoneFold } from "@/components/ui/phone-fold";
import { PhoneMore } from "@/components/ui/phone-more";

export const metadata: Metadata = { title: "Administratif · Affichage obligatoire" };
const small =
  "inline-flex h-8 items-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";
const area = "w-full rounded-btn border border-border px-3 py-2 text-sm text-fg";

type Row = Awaited<ReturnType<typeof listPostings>>["postings"][number];

function FieldInput({
  code,
  f,
  value,
  name,
  label,
}: {
  code: string;
  f: PostingField;
  value: string;
  name?: string;
  label?: string;
}) {
  const id = `${name ? "fill" : "edit"}-${code}-${f.key}`;
  return (
    <div>
      <Label htmlFor={id}>{label ?? f.label}</Label>
      {f.long ? (
        <textarea
          id={id}
          name={name ?? `v_${f.key}`}
          rows={3}
          maxLength={4000}
          className={area}
          defaultValue={value}
          placeholder={f.placeholder}
        />
      ) : (
        <Input id={id} name={name ?? `v_${f.key}`} maxLength={4000} defaultValue={value} placeholder={f.placeholder} />
      )}
    </div>
  );
}

/** Un seul état par affiche : ce qui reste à faire, sinon la date de pose. */
function PostingBadge({ p }: { p: Row }) {
  if (!p.applies) return <Badge tone="neutral">Non concernée</Badge>;
  const wall = p.onWall && p.record?.installedOn && (
    <Badge tone="success">Au mur depuis le {p.record.installedOn.split("-").reverse().join("/")}</Badge>
  );
  if (p.missing.length)
    return (
      <>
        <Badge tone="warning">À compléter</Badge>
        {wall}
      </>
    );
  if (p.outdated) return <Badge tone="warning">À réimprimer</Badge>;
  return wall || <Badge tone="info">Prête, à afficher</Badge>;
}
const missingText = (p: Row) =>
  p.model.fields
    .filter((f) => p.missing.includes(f.key))
    .map((f) => f.label)
    .join(", ");

/**
 * Administratif › Affichage obligatoire (RH depuis la v0.394, tout automatique v0.409, déplacé ici v0.797) : la liste officielle des affichages et informations
 * dus aux salariés (service-public.gouv.fr), chaque affiche remplie toute seule depuis ALTAIR et les annuaires publics, avec
 * ses articles de loi. Il ne reste à saisir que ce qu'aucune source ne donne (nom de l'inspecteur, point de rassemblement…).
 * Lisible par chaque salarié dans « Mon espace » (Documents). À faire valider par un professionnel.
 */
export default async function RhAffichagesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  // Conformité (toutes les affiches) ou équipe seulement (affiches du personnel, comme avant dans RH).
  const full = hasPermission(s.ctx, "compliance.view");
  if (!full && !hasPermission(s.ctx, "team.view")) redirect("/acces-refuse?permission=compliance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const manageAll = hasPermission(s.ctx, "compliance.manage");
  const manage = manageAll || hasPermission(s.ctx, "team.manage");
  const editable = (p: Row) => manageAll || (manage && p.model.audience === "salaries");
  const [list, activity] = await Promise.all([
    listPostings(s.ctx, est.id, undefined, { rh: !full }),
    loadActivity(s.ctx, est.id),
  ]);
  // Sans alcool ou sans caméras : les affiches correspondantes ne sont ni demandées ni imprimées.
  const l = { ...list, postings: list.postings.filter((p) => postingConcerned(p.model.code, activity)) };
  const due = l.postings.filter((p) => p.applies);
  const ready = due.filter((p) => p.state !== "a_preparer" && p.state !== "a_completer").length;
  // REG-008 : affiches au mur (date notée, effacée dès qu'une affiche change : elle est alors à réimprimer).
  const onWall = due.filter((p) => p.onWall).length;
  const outdated = due.filter((p) => p.outdated).length;
  const toPost = due.filter((p) => editable(p) && !p.missing.length && !p.onWall).length;
  const pdf = (q: string) => `/administratif/affichage/pdf?e=${est.id}${q}`;
  // « À compléter » : seulement ce qu'aucune source ne donne, toutes affiches confondues, en un seul envoi.
  const toFill = due
    .filter(editable)
    .flatMap((p) => p.model.fields.filter((f) => p.missing.includes(f.key) && !f.derived).map((f) => ({ p, f })));
  const groups: { title: string; rows: Row[] }[] = [
    {
      title: "Pour les salariés : obligatoires",
      rows: l.postings.filter((p) => p.model.audience === "salaries" && p.model.legal?.level === "obligatoire"),
    },
    {
      title: "Pour les salariés : selon votre restaurant",
      rows: l.postings.filter((p) => p.model.audience === "salaries" && p.model.legal?.level !== "obligatoire"),
    },
    { title: "Pour les clients", rows: l.postings.filter((p) => p.model.audience === "clients") },
  ].filter((g) => g.rows.length);
  return (
    <AdminShell
      path="/administratif/affichage"
      menu={full}
      est={est}
      ests={scope.establishments}
      title="Affichage obligatoire"
      description="Rempli tout seul avec votre fiche établissement. Les affiches du personnel sont aussi visibles par chaque salarié dans son application."
    >
      <Card className="mb-5" data-affichages-top>
        <div className="flex flex-wrap items-start gap-3">
          {/* Au téléphone, le résumé prend toute la ligne (il se tassait mot par mot à côté des boutons, audit du 23/12). */}
          <div className="min-w-0 flex-1 max-sm:basis-full">
            <p className="text-base font-semibold">
              {ready}/{due.length} affiches prêtes
            </p>
            <p className="text-xs text-muted">
              {onWall}/{due.length} au mur · {l.headcount} salarié{l.headcount > 1 ? "s" : ""} sous contrat dans ALTAIR
            </p>
          </div>
          <a
            href={pdf("&format=A4")}
            target="_blank"
            rel="noopener"
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong"
            data-affichages-print
          >
            <Printer className="h-4 w-4" aria-hidden />
            Imprimer en A4
          </a>
          {toPost > 0 && (
            <ActionForm
              action={markRhPostedAction}
              hidden={{ establishmentId: est.id }}
              submit="Tout est au mur"
              buttonClass={buttonClass("secondary") + " h-11"}
            />
          )}
        </div>
        {onWall < due.length && (
          <p className={`mt-3 text-xs ${outdated ? "text-warning" : "text-muted"}`} data-affichages-reminder>
            {outdated > 0 &&
              `${outdated} affiche${outdated > 1 ? "s ont" : " a"} changé depuis la pose (texte, prix, adresse, horaires) : à réimprimer. `}
            À imprimer et afficher au mur : l&apos;application ne remplace pas l&apos;affichage papier.
          </p>
        )}
      </Card>
      {manage && toFill.length > 0 && (
        <Card className="mb-5 border-warning/40" data-affichages-fill>
          <h2 className="text-lead font-semibold">
            {toFill.length} information{toFill.length > 1 ? "s" : ""} à compléter
          </h2>
          <p className="mb-3 text-xs text-muted">Introuvable automatiquement. Le reste est rempli tout seul.</p>
          <PhoneFold label="Remplir les informations à compléter">
            {(["salaries", "clients"] as const).map((audience) => {
              const rows = toFill.filter(({ p }) => p.model.audience === audience);
              return rows.length ? (
                <details key={audience} className="group rounded-xl border border-border" open={toFill.length <= 8}>
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 text-sm font-semibold">
                    {audience === "salaries" ? "Sur les affiches du personnel" : "Sur les affiches pour les clients"} (
                    {rows.length})
                    <span aria-hidden className="text-muted transition-transform group-open:rotate-180">
                      ▾
                    </span>
                  </summary>
                  <ActionForm
                    action={fillRhPostingsAction}
                    hidden={{ establishmentId: est.id }}
                    submit="Enregistrer"
                    quoi={audience === "salaries" ? "affiches du personnel" : "affiches pour les clients"}
                    className="border-t border-border p-4"
                  >
                    <div className="grid gap-3 lg:grid-cols-2">
                      {rows.map(({ p, f }) => (
                        <FieldInput
                          key={`${p.model.code}-${f.key}`}
                          code={p.model.code}
                          f={f}
                          value=""
                          name={`p__${p.model.code}__${f.key}`}
                          label={`${p.model.title} · ${f.label}`}
                        />
                      ))}
                    </div>
                  </ActionForm>
                </details>
              ) : null;
            })}
          </PhoneFold>
        </Card>
      )}
      {groups.map((g) => (
        <Card key={g.title} className="mb-5">
          <h2 className="mb-1 text-lead font-semibold">{g.title}</h2>
          <PhoneMore count={g.rows.length} step={3}>
            <ul className="divide-y divide-border">
              {g.rows.map((p) => {
                const legal = p.model.legal;
                return (
                  <li
                    key={p.model.code}
                    className={`py-3 text-sm ${p.applies ? "" : "bg-surface-2/60"}`}
                    data-posting={p.model.code}
                    data-state={p.state}
                  >
                    <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                      <div className="min-w-0 flex-1 max-sm:basis-full">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <p className="font-medium">{p.model.title}</p>
                          <PostingBadge p={p} />
                        </div>
                        <p className="mt-0.5 text-xs text-muted">
                          {!p.applies && `À partir de ${legal?.minHeadcount} salariés. `}
                          {legal && `${LEGAL_MEDIUM_LABEL[legal.medium]}. `}
                          {p.applies && p.missing.length > 0 && `Il manque : ${missingText(p)}.`}
                          {(p.state === "installee" || p.state === "validee") && `${POSTING_STATE_LABEL[p.state]}.`}
                        </p>
                        {p.applies && !p.missing.length && (
                          <p className="mt-0.5 line-clamp-1 text-xs text-muted">
                            {renderPostingBody(p.model, p.values).join(" · ")}
                          </p>
                        )}
                        {p.applies && legal?.check && (
                          <p className="mt-1 flex items-start gap-1.5 text-xs text-muted">
                            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                            {legal.check}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-start gap-2 sm:justify-end">
                        {p.applies && (
                          <a
                            href={pdf(`&code=${p.model.code}&format=A4`)}
                            target="_blank"
                            rel="noopener"
                            className={small}
                          >
                            Imprimer<span className="sr-only"> : {p.model.title}</span>
                          </a>
                        )}
                        {editable(p) && p.applies && !p.missing.length && !p.onWall && (
                          <ActionForm
                            action={markRhPostedAction}
                            hidden={{ establishmentId: est.id, code: p.model.code }}
                            submit={
                              <>
                                C&apos;est au mur<span className="sr-only"> : {p.model.title}</span>
                              </>
                            }
                            buttonClass={small}
                          />
                        )}
                      </div>
                      {p.applies && (legal || (editable(p) && p.model.fields.length > 0)) && (
                        <details className="sm:-mt-2 sm:basis-full max-sm:open:basis-full">
                          <summary
                            className="-mb-1 cursor-pointer py-2 text-xs max-sm:mb-0 max-sm:py-3.5 font-semibold text-accent"
                            aria-label={`${editable(p) && p.model.fields.length ? "Sources et modifier" : "Sources"} : ${p.model.title}`}
                          >
                            {editable(p) && p.model.fields.length ? "Sources et modifier" : "Sources"}
                          </summary>
                          <DansLeVolet>
                            {legal && (
                              <p className="mt-1 text-xs text-muted" data-sources>
                                {LEGAL_LEVEL_LABEL[legal.level]} ·{" "}
                                {legal.refs.map((r, i) => (
                                  <span key={r.url + i}>
                                    {i > 0 && " · "}
                                    <a href={r.url} target="_blank" rel="noopener" className="underline">
                                      {r.label}
                                    </a>
                                  </span>
                                ))}
                              </p>
                            )}
                            {editable(p) && p.model.fields.length > 0 && (
                              <ActionForm
                                action={saveRhPostingAction}
                                hidden={{ establishmentId: est.id, code: p.model.code }}
                                submit="Enregistrer"
                                quoi={p.model.title}
                                className="mt-2 space-y-2 rounded-xl border border-border bg-surface-2/60 p-4"
                                buttonClass={small}
                              >
                                <OpenedSince />
                                {p.model.officialModelWarning && (
                                  <p className="text-xs text-warning">{OFFICIAL_MODEL_NOTE}</p>
                                )}
                                <p className="text-xs text-muted">
                                  Un champ vide reprend la valeur trouvée par ALTAIR.
                                </p>
                                {p.model.fields.map((f) => (
                                  <FieldInput key={f.key} code={p.model.code} f={f} value={p.values[f.key] ?? ""} />
                                ))}
                                <div>
                                  <Label htmlFor={`${p.model.code}-loc`}>Emplacement</Label>
                                  <Input
                                    id={`${p.model.code}-loc`}
                                    name="location"
                                    maxLength={200}
                                    defaultValue={p.record?.location ?? ""}
                                    placeholder="Vestiaire, salle de pause…"
                                  />
                                </div>
                              </ActionForm>
                            )}
                          </DansLeVolet>
                        </details>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </PhoneMore>
        </Card>
      ))}
      <p className="mt-6 text-xs text-muted">
        Liste établie d&apos;après service-public.gouv.fr (vérifiée le 08/07/2026) et le Code du travail (relu le
        13/12/2026). Propositions ALTAIR à valider par un professionnel.
      </p>
    </AdminShell>
  );
}
