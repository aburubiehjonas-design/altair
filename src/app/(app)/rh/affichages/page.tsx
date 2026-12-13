import type { Metadata } from "next";
import { Printer } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { OFFICIAL_MODEL_NOTE, POSTING_STATE_LABEL, POSTING_STATE_TONE, renderPostingBody } from "@/lib/compliance/postings";
import { listPostings } from "@/lib/services/compliance-postings";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, EmptyState, Input, Label } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { saveRhPostingAction } from "./actions";

export const metadata: Metadata = { title: "RH · Affichage obligatoire" };
const small = "inline-flex h-8 items-center rounded-[10px] border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";
const area = "w-full rounded-[10px] border border-border px-3 py-2 text-sm text-fg";

/**
 * RH › Affichage obligatoire (v0.394) : les affiches destinées aux salariés, préremplies depuis ALTAIR, à imprimer en un clic
 * et lisibles par chaque salarié dans « Mon espace » (Documents). Modèles du module Conformité, à valider par un professionnel.
 */
export default async function RhAffichagesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("team.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const manage = hasPermission(s.ctx, "team.manage");
  const l = await listPostings(s.ctx, est.id, undefined, { rh: true });
  const ready = l.postings.filter((p) => p.state !== "a_preparer" && p.state !== "a_completer").length;
  const pdf = (q: string) => `/rh/affichages/pdf?e=${est.id}${q}`;
  return (
    <RhShell ctx={s.ctx} est={est} ests={scope.establishments} active="affichages" title="Affichage obligatoire" description="Imprimé au mur et visible par chaque salarié dans son application.">
      <Card className="mb-5" data-affichages-top>
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-base font-semibold">{ready}/{l.postings.length} affiches prêtes</p>
          <a href={pdf("&format=A4")} target="_blank" rel="noopener" className="inline-flex h-11 items-center gap-2 rounded-xl bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong" data-affichages-print>
            <Printer className="h-4 w-4" aria-hidden />Tout imprimer
          </a>
        </div>
      </Card>
      <Card>
        <ul className="divide-y divide-border">
          {l.postings.map((p) => (
            <li key={p.model.code} className="py-3 text-sm" data-posting={p.model.code}>
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{p.model.title}</p>
                  <p className="mt-0.5 text-xs text-muted">{renderPostingBody(p.model, p.values).join(" · ")}</p>
                </div>
                <Badge tone={POSTING_STATE_TONE[p.state]}>{POSTING_STATE_LABEL[p.state]}</Badge>
                <a href={pdf(`&code=${p.model.code}&format=A4`)} target="_blank" rel="noopener" className={small}>PDF</a>
              </div>
              {manage && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs font-semibold text-accent">Modifier</summary>
                  <ActionForm action={saveRhPostingAction} hidden={{ establishmentId: est.id, code: p.model.code }} submit="Enregistrer" className="mt-2 space-y-2 rounded-xl border border-border bg-surface-2/60 p-4" buttonClass={small}>
                    {p.model.officialModelWarning && <p className="text-xs text-warning">{OFFICIAL_MODEL_NOTE}</p>}
                    {p.model.fields.map((f) => (
                      <div key={f.key}><Label htmlFor={`${p.model.code}-${f.key}`}>{f.label}</Label>
                        {f.long ? <textarea id={`${p.model.code}-${f.key}`} name={`v_${f.key}`} rows={3} maxLength={4000} className={area} defaultValue={p.values[f.key] ?? ""} placeholder={f.placeholder} />
                          : <Input id={`${p.model.code}-${f.key}`} name={`v_${f.key}`} maxLength={4000} defaultValue={p.values[f.key] ?? ""} placeholder={f.placeholder} />}</div>
                    ))}
                    <div><Label htmlFor={`${p.model.code}-loc`}>Emplacement</Label><Input id={`${p.model.code}-loc`} name="location" maxLength={200} defaultValue={p.record?.location ?? ""} placeholder="Vestiaire, salle de pause…" /></div>
                  </ActionForm>
                </details>
              )}
            </li>
          ))}
        </ul>
      </Card>
      <p className="mt-6 text-xs text-muted">Modèles ALTAIR à valider par un professionnel : liste ni officielle ni exhaustive. Certaines informations doivent peut-être rester affichées au mur (à valider).</p>
    </RhShell>
  );
}
