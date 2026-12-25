import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, FileDown, PenLine, Upload } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { SHEET_TEMPLATES, positionKey, templateFor } from "@/lib/administratif/job-sheets";
import { listJobSheets, retiredSheets, type JobSheetRow } from "@/lib/services/administratif/administratif-postes";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, buttonClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { loadScope } from "../../scope-data";
import { pickEstablishment } from "../../rh/rh-shell";
import { AdminShell, linkButton } from "../admin-shell";
import { choiceLink } from "../link-button";
import { RetiredList } from "../retired-list";
import { createMissingAction, restoreSheetAction } from "./actions";

export const metadata: Metadata = { title: "Administratif · Fiches de poste" };

function SignBadge({ s }: { s: JobSheetRow }) {
  if (!s.holders) return null;
  if (!s.holders.length) return <Badge>Personne à ce poste</Badge>;
  const signed = s.holders.filter((h) => h.state === "signee").length;
  const waiting = s.holders.filter((h) => h.state === "a_signer").length;
  const left = s.holders.length - signed - waiting;
  if (left) return <Badge tone="warning">{left} à envoyer</Badge>;
  if (waiting) return <Badge tone="info">{waiting} en attente de signature</Badge>;
  return <Badge tone="success">{signed > 1 ? "Toutes signées" : "Signée"}</Badge>;
}

/** Administratif › Fiches de poste (v0.801) : une fiche par métier, les salariés retrouvés par leur contrat, la signature suivie. */
export default async function PostesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const manage = hasPermission(s.ctx, "compliance.manage");
  const [{ sheets, without }, retired] = await Promise.all([
    listJobSheets(s.ctx, est.id),
    manage ? retiredSheets(s.ctx, est.id) : [],
  ]);
  const q = `?e=${est.id}`;
  const used = new Set(sheets.flatMap((x) => [x.title, ...x.positions]).map(positionKey));
  const ready = without.filter((w) => {
    const t = templateFor(w.position);
    return t && !used.has(positionKey(t.title));
  });
  const templates = SHEET_TEMPLATES.filter((t) => !used.has(positionKey(t.title)));
  return (
    <AdminShell
      path="/administratif/postes"
      title="Fiches de poste"
      description={`${sheets.length ? `${pluriel(sheets.length, "poste", "postes")}. ` : ""}Le salarié lit et signe la sienne dans Mon espace.`}
      est={est}
      ests={scope.establishments}
      actions={
        manage && (
          <>
            <Link href={`/administratif/postes/nouvelle${q}&mode=pdf`} className={linkButton()}>
              <Upload className="h-4 w-4" aria-hidden />
              Importer un PDF
            </Link>
            <Link href={`/administratif/postes/nouvelle${q}`} className={linkButton("primary")}>
              <PenLine className="h-4 w-4" aria-hidden />
              Écrire une fiche
            </Link>
          </>
        )
      }
    >
      {without.length > 0 && (
        <Card className="mb-5" data-sheets-missing>
          <CardTitle>
            {pluriel(
              without.length,
              "poste de votre équipe n'a pas de fiche",
              "postes de votre équipe n'ont pas de fiche",
            )}
          </CardTitle>
          <ul className="flex flex-wrap gap-2">
            {without.map((w) => (
              <li key={w.position}>
                {manage && !ready.includes(w) ? (
                  <Link
                    href={`/administratif/postes/nouvelle${q}&poste=${encodeURIComponent(w.position)}`}
                    className={linkButton()}
                  >
                    {w.position}, à écrire
                  </Link>
                ) : (
                  <span className="inline-flex min-h-11 items-center rounded-btn bg-surface-2 px-3 text-sm lg:min-h-10">
                    {w.position}
                    <span className="num ml-1.5 text-muted">{w.count}</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {manage && ready.length > 0 && (
            <ActionForm
              action={createMissingAction}
              uneFois
              hidden={{ establishmentId: est.id }}
              submit="Créer les fiches depuis les modèles"
              pending="Création…"
              buttonClass={buttonClass("primary", "md") + " max-sm:w-full"}
              className="mt-3"
            />
          )}
        </Card>
      )}
      {sheets.length > 0 && (
        <section className="mb-5 overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface">
          <ul className="divide-y divide-border">
            {sheets.map((x) => (
              <li key={x.id} className="flex items-center gap-2 pr-2" data-sheet={x.title}>
                <Link
                  href={`/administratif/postes/${x.id}${q}`}
                  className="flex min-h-16 min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-0.5 px-4 py-2.5 hover:bg-surface-2 sm:grid sm:grid-cols-[minmax(0,1.3fr)_7rem_7rem_13rem_1.25rem]"
                >
                  <span className="min-w-0 flex-1 basis-40">
                    <span className="block break-words text-sm font-semibold">{x.title}</span>
                    <span className="block text-xs text-muted sm:hidden">
                      {x.team}
                      {x.holders && ` · ${pluriel(x.holders.length, "salarié", "salariés")}`}
                    </span>
                  </span>
                  <span className="text-sm text-muted max-sm:hidden">{x.team}</span>
                  <span className="num text-sm text-muted max-sm:hidden">
                    {x.holders && pluriel(x.holders.length, "salarié", "salariés")}
                  </span>
                  <span>
                    <SignBadge s={x} />
                  </span>
                  <ChevronRight className="h-4 w-4 text-muted max-sm:hidden" aria-hidden />
                </Link>
                <a
                  href={`/administratif/postes/${x.id}/pdf`}
                  target="_blank"
                  rel="noopener"
                  aria-label={`PDF : ${x.title}`}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-btn text-accent hover:bg-surface-2"
                >
                  <FileDown className="h-5 w-5" aria-hidden />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {manage && templates.length > 0 && (
        <Card>
          <CardTitle>Modèles prêts</CardTitle>
          <p className="mb-3 text-sm text-muted">
            Chaque poste part d&apos;un modèle de la restauration que vous adaptez. À l&apos;embauche, la fiche part à
            signer avec le contrat.
          </p>
          <ul className="flex flex-wrap gap-2">
            {templates.map((t) => (
              <li key={t.code}>
                <Link href={`/administratif/postes/nouvelle${q}&modele=${t.code}`} className={choiceLink()}>
                  {t.title}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <RetiredList
        label="Fiches retirées"
        rows={retired.map((r) => ({ id: r.id, name: r.title, detail: r.team, archivedAt: r.archivedAt! }))}
        establishmentId={est.id}
        action={restoreSheetAction}
      />
      {!manage && !sheets.length && (
        <EmptyState title="Aucune fiche de poste pour le moment">
          Votre responsable les écrit ici. Elles apparaîtront dès qu&apos;une fiche sera prête.
        </EmptyState>
      )}
    </AdminShell>
  );
}
