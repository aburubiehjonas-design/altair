import type { Metadata } from "next";
import { Printer } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  LEGAL_LEVEL_LABEL,
  LEGAL_MEDIUM_LABEL,
  OFFICIAL_MODEL_NOTE,
  POSTING_STATE_LABEL,
  POSTING_STATE_TONE,
  renderPostingBody,
  type PostingField,
} from "@/lib/compliance/postings";
import { listPostings } from "@/lib/services/compliance/compliance-postings";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, EmptyState, Input, Label } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { fillRhPostingsAction, markRhPostedAction, saveRhPostingAction } from "./actions";
import { PhoneFold } from "@/components/ui/phone-fold";
import { PhoneMore } from "@/components/ui/phone-more";

export const metadata: Metadata = { title: "RH · Affichage obligatoire" };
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

/**
 * RH › Affichage obligatoire (v0.394, tout automatique depuis la v0.409) : la liste officielle des affichages et informations
 * dus aux salariés (service-public.gouv.fr), chaque affiche remplie toute seule depuis ALTAIR et les annuaires publics, avec
 * ses articles de loi. Il ne reste à saisir que ce qu'aucune source ne donne (nom de l'inspecteur, point de rassemblement…).
 * Lisible par chaque salarié dans « Mon espace » (Documents). À faire valider par un professionnel.
 */
export default async function RhAffichagesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const manage = hasPermission(s.ctx, "team.manage");
  const l = await listPostings(s.ctx, est.id, undefined, { rh: true });
  const due = l.postings.filter((p) => p.applies);
  const ready = due.filter((p) => p.state !== "a_preparer" && p.state !== "a_completer").length;
  // REG-008 : affiches au mur (date notée, effacée dès qu'une affiche change : elle est alors à réimprimer).
  const onWall = due.filter((p) => p.record?.installedOn).length;
  const pdf = (q: string) => `/rh/affichages/pdf?e=${est.id}${q}`;
  // « À compléter » : seulement ce qu'aucune source ne donne, toutes affiches confondues, en un seul envoi.
  const toFill = due.flatMap((p) =>
    p.model.fields.filter((f) => p.missing.includes(f.key) && !f.derived).map((f) => ({ p, f })),
  );
  const groups: { title: string; rows: Row[] }[] = [
    { title: "Obligatoires", rows: l.postings.filter((p) => p.model.legal?.level === "obligatoire") },
    { title: "Selon votre restaurant", rows: l.postings.filter((p) => p.model.legal?.level !== "obligatoire") },
  ];
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="affichages"
      title="Affichage obligatoire"
      description="Rempli tout seul. Imprimé au mur et visible par chaque salarié dans son application."
    >
      <Card className="mb-5" data-affichages-top>
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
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
          {manage && ready > 0 && onWall < due.length && (
            <ActionForm
              action={markRhPostedAction}
              hidden={{ establishmentId: est.id }}
              submit="C'est au mur"
              buttonClass={small}
            />
          )}
        </div>
        {onWall < due.length && (
          <p className="mt-3 text-xs text-warning" data-affichages-reminder>
            À imprimer et afficher au mur : l&apos;application ne remplace pas l&apos;affichage papier.
          </p>
        )}
      </Card>
      {manage && toFill.length > 0 && (
        <Card className="mb-5 border-warning/40" data-affichages-fill>
          <h2 className="text-lead font-semibold">À compléter ({toFill.length})</h2>
          <p className="mb-3 text-xs text-muted">Introuvable automatiquement. Le reste est rempli tout seul.</p>
          <PhoneFold label="Remplir les informations à compléter">
            <ActionForm
              action={fillRhPostingsAction}
              hidden={{ establishmentId: est.id }}
              submit="Enregistrer"
              className="space-y-3"
            >
              {toFill.map(({ p, f }) => (
                <FieldInput
                  key={`${p.model.code}-${f.key}`}
                  code={p.model.code}
                  f={f}
                  value=""
                  name={`p__${p.model.code}__${f.key}`}
                  label={`${p.model.title} · ${f.label}`}
                />
              ))}
            </ActionForm>
          </PhoneFold>
        </Card>
      )}
      {groups.map((g) => (
        <Card key={g.title} className="mb-5">
          <h2 className="mb-1 text-lead font-semibold text-muted">{g.title}</h2>
          <PhoneMore count={g.rows.length} step={10}>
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
                    <div className="flex flex-wrap items-start gap-2">
                      <div className="min-w-0 flex-1 max-sm:basis-full">
                        <p className="font-medium">{p.model.title}</p>
                        {p.applies ? (
                          <p className="mt-0.5 line-clamp-1 text-xs text-muted">
                            {renderPostingBody(p.model, p.values).join(" · ")}
                          </p>
                        ) : (
                          <p className="mt-0.5 text-xs text-muted">À partir de {legal?.minHeadcount} salariés.</p>
                        )}
                      </div>
                      {legal && <Badge tone="neutral">{LEGAL_MEDIUM_LABEL[legal.medium]}</Badge>}
                      <Badge tone={POSTING_STATE_TONE[p.state]}>{POSTING_STATE_LABEL[p.state]}</Badge>
                      {p.applies &&
                        (p.record?.installedOn ? (
                          <Badge tone="success">
                            Au mur depuis le {p.record.installedOn.split("-").reverse().join("/")}
                          </Badge>
                        ) : (
                          <Badge tone="warning">À afficher</Badge>
                        ))}
                      {p.applies && (
                        <a
                          href={pdf(`&code=${p.model.code}&format=A4`)}
                          target="_blank"
                          rel="noopener"
                          className={small}
                        >
                          Imprimer
                        </a>
                      )}
                    </div>
                    {p.applies && legal?.check && <p className="mt-1 text-xs text-warning">{legal.check}</p>}
                    {p.applies && legal && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-xs font-semibold text-accent">
                          {manage && p.model.fields.length ? "Sources et modifier" : "Sources"}
                        </summary>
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
                        {manage && p.model.fields.length > 0 && (
                          <ActionForm
                            action={saveRhPostingAction}
                            hidden={{ establishmentId: est.id, code: p.model.code }}
                            submit="Enregistrer"
                            className="mt-2 space-y-2 rounded-xl border border-border bg-surface-2/60 p-4"
                            buttonClass={small}
                          >
                            {p.model.officialModelWarning && (
                              <p className="text-xs text-warning">{OFFICIAL_MODEL_NOTE}</p>
                            )}
                            <p className="text-xs text-muted">Un champ vide reprend la valeur trouvée par ALTAIR.</p>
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
                      </details>
                    )}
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
    </RhShell>
  );
}
