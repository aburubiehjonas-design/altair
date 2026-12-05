import type { Metadata } from "next";
import Link from "next/link";
import { Download, Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listEmployees, teamNames } from "@/lib/services/team";
import { pendingRequestCount } from "@/lib/services/employee-space";
import { CONTRACT_KINDS, contractKindLabel } from "@/lib/team/hr";
import { Alert, Badge, Card, EmptyState, Input, PageHeader, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { DevelopmentNav } from "@/components/team/development-nav";
import { BulkAccessForm } from "./bulk-access";

export const metadata: Metadata = { title: "Équipe" };
const day = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : "");
const hours = (v: string | null) => (v ? `${String(Number(v)).replace(".", ",")} h` : "");

export default async function TeamPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const p = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const status = (["actifs", "sortis", "tous"].includes(p("statut")) ? p("statut") : "actifs") as "actifs" | "sortis" | "tous";
  const [rows, teams, pending] = await Promise.all([
    listEmployees(s.ctx, scope.establishmentIds, { status, team: p("equipe") || undefined, kind: p("contrat") || undefined, q: p("q") || undefined }),
    teamNames(s.ctx),
    pendingRequestCount(s.ctx),
  ]);
  const canManage = hasPermission(s.ctx, "team.manage");
  // Accès en groupe : salariés présents, avec un e-mail et sans accès.
  const canGrant = (e: (typeof rows)[number]["employee"]) => canManage && !e.archivedAt && !!e.email && !e.userId;
  const eligible = rows.filter((r) => canGrant(r.employee)).length;
  const byTeam = new Map<string, typeof rows>();
  for (const r of rows) byTeam.set(r.employee.team, [...(byTeam.get(r.employee.team) ?? []), r]);
  const registerHref = `/equipe/registre${scope.selection !== "all" ? `?e=${scope.selection}` : ""}`;
  return (
    <>
      <PageHeader eyebrow="ALTAIR Équipe" title="Équipe"
        description="Fiches salariés, contrats et avenants selon la convention HCR, documents RH, registre unique du personnel, accès salarié et demandes d'absence."
        actions={<div className="flex flex-wrap gap-2">
          <Link href="/equipe/conges" className={buttonClass("secondary", "sm") + " h-9"}>Compteurs de congés</Link>
          <Link href="/equipe/demandes" className={buttonClass(pending ? "primary" : "secondary", "sm") + " h-9"}>Demandes d&apos;absence et échanges{pending ? ` (${pending})` : ""}</Link>
          {hasPermission(s.ctx, "team.export") && <a href={registerHref} className={buttonClass("secondary", "sm") + " h-9"}><Download className="h-4 w-4" /> Registre du personnel</a>}
          {canManage && <Link href="/equipe/employeur" className={buttonClass("secondary", "sm") + " h-9"}>Mentions employeur</Link>}
          {canManage && <Link href="/equipe/emails" className={buttonClass("secondary", "sm") + " h-9"}>E-mails et signature</Link>}
          {canManage && <Link href="/equipe/nouveau" className={buttonClass("primary", "sm") + " h-9"}><Plus className="h-4 w-4" /> Nouveau salarié</Link>}
        </div>} />
      <DevelopmentNav canManage={canManage} />
      {p("supprime") === "1" && <div className="mb-4"><Alert tone="success" title="Fiche salarié supprimée." /></div>}
      <Card>
        <form method="get" className="mb-4 flex flex-wrap items-end gap-2" aria-label="Filtrer l'équipe">
          {scope.establishments.length > 1 && <div><label htmlFor="t-e" className="mb-1.5 block text-[13px] font-medium text-fg/90">Établissement</label><Select id="t-e" name="e" defaultValue={scope.selection} className="h-9 text-[13px]"><option value="all">Tous</option>{scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></div>}
          <div><label htmlFor="t-q" className="mb-1.5 block text-[13px] font-medium text-fg/90">Rechercher</label><Input id="t-q" name="q" defaultValue={p("q")} placeholder="Nom, prénom, matricule" className="h-9 w-48 text-[13px]" /></div>
          <div><label htmlFor="t-t" className="mb-1.5 block text-[13px] font-medium text-fg/90">Équipe</label><Select id="t-t" name="equipe" defaultValue={p("equipe")} className="h-9 text-[13px]"><option value="">Toutes</option>{teams.map((t) => <option key={t}>{t}</option>)}</Select></div>
          <div><label htmlFor="t-c" className="mb-1.5 block text-[13px] font-medium text-fg/90">Contrat</label><Select id="t-c" name="contrat" defaultValue={p("contrat")} className="h-9 text-[13px]"><option value="">Tous</option>{CONTRACT_KINDS.map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}</Select></div>
          <div><label htmlFor="t-s" className="mb-1.5 block text-[13px] font-medium text-fg/90">Statut</label><Select id="t-s" name="statut" defaultValue={status} className="h-9 text-[13px]"><option value="actifs">Dans les effectifs</option><option value="sortis">Sortis</option><option value="tous">Tous</option></Select></div>
          <button className={buttonClass("secondary", "sm") + " h-9"}>Filtrer</button>
        </form>
        {eligible > 0 && <BulkAccessForm eligible={eligible} />}
        {!rows.length ? (
          <EmptyState title={status === "actifs" && !p("q") ? "Aucun salarié" : "Aucun résultat"} action={canManage ? <Link href="/equipe/nouveau" className={buttonClass("secondary", "sm")}>Créer une fiche salarié</Link> : undefined}>
            {status === "actifs" && !p("q") ? "Créez la fiche de chaque salarié : elle alimentera le planning, les contrats et le registre du personnel." : undefined}
          </EmptyState>
        ) : (
          <div className="space-y-6">
            {[...byTeam].map(([team, list]) => (
              <div key={team}>
                <h2 className="mb-2 text-[15px] font-semibold text-fg">{team} <span className="font-normal text-muted">· {list.length}</span></h2>
                <div className="overflow-x-auto">
                  <table className={tableClass + " lg:table-fixed"}>
                    <thead><tr>{eligible > 0 && <th className="w-8"><span className="sr-only">Choisir</span></th>}<th>Salarié</th><th className="lg:w-[17%]">Poste</th><th className="lg:w-[18%]">Contrat</th><th className="text-right lg:w-[11%]">Heures / sem.</th><th className="lg:w-[22%]">Contact</th><th className="lg:w-[9%]">Accès</th></tr></thead>
                    <tbody>
                      {list.map(({ employee: e, contract: c, hiredOn, establishmentName }) => (
                        <tr key={e.id}>
                          {eligible > 0 && <td>{canGrant(e) && <input type="checkbox" name="employeeIds" value={e.id} form="acces-groupe" aria-label={`Choisir ${e.firstName} ${e.lastName}`} className="h-4 w-4" />}</td>}
                          <td>
                            <Link href={`/equipe/${e.id}`} className="font-medium hover:text-accent">{e.firstName} {e.lastName}</Link>
                            {e.archivedAt && <Badge className="ml-2">Sorti</Badge>}
                            {!e.archivedAt && e.planningHidden && <Badge className="ml-2">Masqué du planning</Badge>}
                            <p className="text-[11px] text-muted">Matricule {e.registryNumber}{scope.establishments.length > 1 ? ` · ${establishmentName}` : ""}</p>
                          </td>
                          <td>{c?.position ?? <span className="text-muted">Donnée manquante</span>}</td>
                          <td>{c ? <>{contractKindLabel(c.kind)}<p className="text-[11px] text-muted">depuis le {day(hiredOn)}{c.endDate ? ` · fin ${day(c.endDate)}` : ""}</p></> : <span className="text-muted">Aucun contrat</span>}</td>
                          <td className="num text-right">{hours(c?.weeklyHours ?? null)}</td>
                          <td className="text-xs [overflow-wrap:anywhere]">{e.phone && <a href={`tel:${e.phone}`} className="hover:text-fg">{e.phone}</a>}{e.email && <p className="text-muted"><a href={`mailto:${e.email}`} className="hover:text-fg">{e.email}</a></p>}</td>
                          <td className="text-xs">{e.userId ? <Badge tone="success">Ouvert</Badge> : <span className="text-muted">{e.email ? "Aucun" : "Sans e-mail"}</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}
