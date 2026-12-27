import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listPostings } from "@/lib/services/compliance/compliance-postings";
import { Card, EmptyState } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { postingConcerned } from "@/lib/administratif/catalogue";
import { loadActivity } from "@/lib/services/administratif/administratif-board";
import { pickEstablishment } from "../../rh/rh-shell";
import { AdminShell } from "../admin-shell";
import { PhoneMore } from "@/components/ui/phone-more";
import { FillCard, PostingRow, Summary, type Row } from "./parties";

export const metadata: Metadata = { title: "Administratif · Affichage obligatoire" };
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
  const params = await searchParams;
  const modifier = params.modifier;
  const scope = await loadScope(s.ctx, params, { allowAll: false });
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
  // Même règle que l'état de chaque ligne : une affiche validée à qui il manque une information n'est plus prête (C12-259).
  const ready = due.filter((p) => !p.missing.length).length;
  // REG-008 : affiches au mur (date notée, effacée dès qu'une affiche change : elle est alors à réimprimer).
  const onWall = due.filter((p) => p.onWall).length;
  const outdated = due.filter((p) => p.outdated).length;
  const toPost = due.filter((p) => editable(p) && !p.missing.length && !p.onWall).length;
  const pdf = (q: string) => `/administratif/affichage/pdf?e=${est.id}${q}`;
  // « À compléter » : seulement ce qu'aucune source ne donne, toutes affiches confondues, en un seul envoi.
  const toFill = due
    .filter(editable)
    .flatMap((p) => p.model.fields.filter((f) => p.missing.includes(f.key) && !f.derived).map((f) => ({ p, f })));
  const wanted = (p: Row) => p.model.code === modifier;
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
  ]
    .filter((g) => g.rows.length)
    // Venu du registre de sécurité : l'affiche à compléter est ouverte et passe devant, jamais cachée par « Voir plus ».
    .map((g) => ({ ...g, rows: g.rows.toSorted((a, b) => Number(wanted(b)) - Number(wanted(a))) }));
  return (
    <AdminShell
      path="/administratif/affichage"
      menu={full}
      est={est}
      ests={scope.establishments}
      title="Affichage obligatoire"
      description="Rempli tout seul avec votre fiche établissement. Les affiches du personnel sont aussi visibles par chaque salarié dans son application."
    >
      <Summary
        estId={est.id}
        ready={ready}
        due={due.length}
        onWall={onWall}
        outdated={outdated}
        toPost={toPost}
        employed={l.employed}
        print={pdf("&format=A4")}
      />
      {manage && toFill.length > 0 && <FillCard estId={est.id} toFill={toFill} />}
      {groups.map((g) => (
        <Card key={g.title} className="mb-5">
          <h2 className="mb-1 text-lead font-semibold">{g.title}</h2>
          <PhoneMore count={g.rows.length} step={3}>
            <ul className="divide-y divide-border">
              {g.rows.map((p) => (
                <PostingRow
                  key={p.model.code}
                  p={p}
                  estId={est.id}
                  editable={editable(p)}
                  open={wanted(p)}
                  print={pdf(`&code=${p.model.code}&format=A4`)}
                />
              ))}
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
