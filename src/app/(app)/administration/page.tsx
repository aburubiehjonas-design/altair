import type { Metadata } from "next";
import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { db, schema } from "@/lib/db/client";
import { listCompanies, listEstablishments } from "@/lib/services/structure";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { CompanyForm, DeleteHoldingButton, EstablishmentForm, HoldingForm } from "./forms";
import { canDeleteHolding, canDeleteStructure } from "@/lib/services/structure-deletion-rights";
import { getMfaPolicy, listMembers } from "@/lib/services/members";
import { ActionForm } from "@/components/ui/action-form";
import { MembersCard } from "./members";
import { verifyAuditChainAction } from "./member-actions";
import { GENERATED_SOURCE_LABEL, recentGeneratedDownloads, type GeneratedSource } from "@/lib/services/file-downloads";
import { listSensitiveViews } from "@/lib/services/sensitive-views";

export const metadata: Metadata = { title: "Administration" };

export default async function AdminPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("structure.view");
  const deleted = (await searchParams).supprime;
  const [{ companies, holdings }, ests] = await Promise.all([listCompanies(s.ctx), listEstablishments(s.ctx)]);
  const canManage = hasPermission(s.ctx, "structure.manage");
  // Suppression (ADR-133, structure-deletion-rights.ts) : propriétaire avec accès complet, ou super-administrateur de la plateforme dans une organisation de test.
  // Depuis la v0.156, la dernière société et le dernier établissement peuvent aussi être supprimés (le compte reste, sans établissement) ;
  // l'écran de confirmation le signale.
  const [mayDelete, mayDeleteHolding] = await Promise.all([canDeleteStructure(s.ctx), canDeleteHolding(s.ctx)]);
  const name = new Map(companies.map((c) => [c.id, c.legalName]));
  const members = hasPermission(s.ctx, "members.manage") ? await listMembers(s.ctx) : null;
  const mfa = members ? await getMfaPolicy(s.ctx) : null;
  const audit = hasPermission(s.ctx, "audit.view")
    ? await db.select({ a: schema.auditLog, who: schema.users.displayName }).from(schema.auditLog).leftJoin(schema.users, eq(schema.users.id, schema.auditLog.userId))
        .where(eq(schema.auditLog.organizationId, s.ctx.organizationId)).orderBy(desc(schema.auditLog.createdAt)).limit(30)
    : null;
  // Fichiers générés téléchargés (ADR-110) : rapports PDF, documents RH, exports confidentiels.
  const generated = audit ? await recentGeneratedDownloads(s.ctx, 30) : null;
  // Consultations des pages sensibles (finances, banque, salaires…), une par personne et par page et par heure (ADR-182).
  const views = audit ? await listSensitiveViews(s.ctx, 30) : null;
  return (
    <>
      <PageHeader eyebrow="ALTAIR Groupe" title="Structure et administration" description="Organisation → sociétés (et participations) → établissements. Toutes les données métier sont isolées par organisation." />
      {deleted === "1" && <div className="mb-6"><Alert tone="success" title="Établissement supprimé, avec toutes ses données." /></div>}
      {deleted === "societe" && <div className="mb-6"><Alert tone="success" title="Société supprimée, avec ses établissements et toutes leurs données." /></div>}
      {ests.length === 0 && canManage && <div className="mb-6" data-no-establishment><Alert tone="info" title="Votre compte n'a plus aucun établissement.">Créez une société (si besoin) puis un établissement ci-dessous : les modules d&apos;ALTAIR se rouvriront dès qu&apos;il existera.</Alert></div>}
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Card>
          <CardTitle hint={`${companies.length} société(s)`}>Sociétés et participations</CardTitle>
          {canManage && !mayDelete && <p className="mb-2 text-xs text-muted">Seul le propriétaire du compte (avec accès à tous les établissements) peut supprimer une société ou un établissement.{mayDeleteHolding ? " Vous pouvez retirer une participation." : ""}</p>}
          {companies.length === 0 ? <EmptyState title="Aucune société" /> : (
            <ul className="space-y-3">
              {companies.map((c) => (
                <li key={c.id} className="rounded-xl border border-border bg-surface-2/60 p-4">
                  <div className="flex items-center gap-2"><span className="font-semibold text-fg">{c.legalName}</span>{c.legalForm && <span className="text-xs text-muted">{c.legalForm}</span>}{c.isHolding && <Badge tone="accent">Holding</Badge>}</div>
                  <p className="text-xs text-muted">SIREN {c.siren ?? "non renseigné"}</p>
                  {holdings.filter((h) => h.parentCompanyId === c.id).map((h) => {
                    const pct = h.ownershipPct.replace(/\.?0+$/, "").replace(".", ",");
                    return (
                      <div key={h.id} className="mt-1 text-xs">↳ détient <span className="num">{pct} %</span> de {name.get(h.childCompanyId)}
                        {mayDeleteHolding && <DeleteHoldingButton id={h.id} label={`${c.legalName} détient ${pct} % de ${name.get(h.childCompanyId) ?? "—"}`} />}</div>
                    );
                  })}
                  {mayDelete && <Link href={`/administration/societes/${c.id}/supprimer`} className="mt-3 inline-flex h-8 items-center rounded-[10px] border border-danger/25 px-3 text-[13px] font-semibold text-danger hover:bg-danger/8" data-delete-company={c.legalName}>Supprimer cette société…</Link>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardTitle hint={`${ests.length} établissement(s) accessible(s)`}>Établissements</CardTitle>
          {canManage && <p className="mb-2 text-xs text-muted">Vous pouvez gérer plusieurs restaurants dans le même compte : ajoutez-en un avec « Nouvel établissement » ci-dessous.</p>}
          {ests.length === 0 ? <EmptyState title="Aucun établissement" /> : (
            <ul className="space-y-3">
              {ests.map(({ e, companyName }) => (
                <li key={e.id} className="rounded-xl border border-border bg-surface-2/60 p-4">
                  <p className="font-semibold text-fg">{e.name} <span className="text-xs font-normal capitalize text-muted">· {e.kind}</span></p>
                  <p className="text-xs text-muted">{[e.addressLine, e.postalCode, e.city].filter(Boolean).join(", ") || "Adresse non renseignée"} · {companyName}</p>
                  <p className="text-xs text-muted">SIRET {e.siret ?? "non renseigné"} · APE {e.apeCode ?? "non renseigné"} · {e.idcc ? `IDCC ${e.idcc}` : "convention non renseignée"}</p>
                  {canManage && <Link href={`/administration/etablissements/${e.id}`} className="mr-2 mt-3 inline-flex h-8 items-center rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold text-fg no-underline shadow-xs hover:border-border-strong hover:bg-surface-2" data-edit-establishment={e.name}>Modifier la fiche</Link>}
                  {mayDelete && <Link href={`/administration/etablissements/${e.id}/supprimer`} className="mt-3 inline-flex h-8 items-center rounded-[10px] border border-danger/25 px-3 text-[13px] font-semibold text-danger hover:bg-danger/8" data-delete-establishment={e.name}>Supprimer cet établissement…</Link>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        {canManage && (
          <>
            <Card><CardTitle>Nouvelle société</CardTitle><CompanyForm /></Card>
            <Card><CardTitle>Nouvel établissement</CardTitle><EstablishmentForm companies={companies} /></Card>
            <Card><CardTitle hint="Ex. holding AJM et ses filiales">Nouvelle participation</CardTitle><HoldingForm companies={companies} /></Card>
          </>
        )}
        {members && (
          <Card className="xl:col-span-2" data-members>
            <CardTitle hint="Rôle et établissements de chacun. Les droits changent dès la prochaine connexion."
              action={s.ctx.role === "owner" ? <Link href="/administration/profils" className="text-sm font-semibold text-accent hover:underline" data-access-profiles-link>Profils d&apos;accès</Link> : undefined}>Membres ({members.length})</CardTitle>
            <MembersCard members={members} ests={ests.map(({ e }) => ({ id: e.id, name: e.name }))} isOwner={s.ctx.role === "owner"} restricted={s.ctx.establishmentIds !== null} />
          </Card>
        )}
        {members && mfa && (
          <Card className="xl:col-span-2" data-mfa-policy>
            <CardTitle hint={`Concerne : ${mfa.roles.map((r) => ROLE_LABEL[r]).join(", ")}.`}>Double authentification obligatoire</CardTitle>
            {mfa.isDemo ? (
              <p className="mb-3 text-sm text-muted">Organisation de démonstration : la double authentification n&apos;y est pas imposée.</p>
            ) : (
              <p className="mb-3 text-sm text-muted">Toujours obligatoire pour la direction : un compte concerné sans double authentification ne voit que « Mon profil » tant qu&apos;il ne l&apos;a pas activée. Ce réglage ne peut pas être retiré.</p>
            )}
            <p className="mt-2 text-xs text-muted">{members.filter((m) => mfa.roles.includes(m.role) && !m.mfa && !m.hidden).length} compte(s) de direction sans double authentification.</p>
          </Card>
        )}
      </div>
      {audit && (
        <Card className="mt-6">
          <CardTitle hint="Journal en ajout seul : modification, suppression et vidage bloqués en base ; chaque ligne porte l'empreinte de la précédente."
            action={<Link href="/administration/journal" className="text-sm font-semibold text-accent hover:underline" data-audit-journal-link>Journal complet, filtres et export</Link>}>Journal d&apos;audit — 30 derniers événements</CardTitle>
          <ActionForm action={verifyAuditChainAction} submit="Vérifier l'intégrité du journal" pending="Vérification…" className="mb-3"
            buttonClass="h-9 rounded-[10px] border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2" />
          <div className="overflow-x-auto">
            <table className={tableClass}><thead><tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Objet</th></tr></thead>
              <tbody>{audit.map(({ a, who }) => <tr key={a.id}><td className="num whitespace-nowrap text-xs">{a.createdAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}</td><td>{who ?? "—"}</td><td><code className="text-xs">{a.action}</code></td><td className="text-xs text-muted">{a.entityType}</td></tr>)}</tbody>
            </table>
          </div>
        </Card>
      )}
      {views && (
        <Card className="mt-6" data-sensitive-views>
          <CardTitle hint="Pages de finances, banque, salaires, investissements, documents confidentiels et données personnelles ouvertes (au plus une ligne par personne et par page toutes les heures).">Consultations sensibles — 30 dernières</CardTitle>
          {views.length === 0 ? <EmptyState title="Aucune consultation sensible pour l'instant." /> : (
            <div className="overflow-x-auto">
              <table className={tableClass}><thead><tr><th scope="col">Date</th><th scope="col">Personne</th><th scope="col">Domaine</th><th scope="col">Page</th></tr></thead>
                <tbody>{views.map((v) => <tr key={v.id}><td className="num whitespace-nowrap text-xs">{v.viewedAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}</td><td>{v.who}</td><td className="text-xs">{v.area}</td><td><code className="text-xs">{v.path}</code></td></tr>)}</tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      {generated && (
        <Card className="mt-6" data-generated-downloads>
          <CardTitle hint="Rapports PDF, documents RH et exports confidentiels ouverts ou téléchargés (empreinte SHA-256 du fichier remis). Les documents du coffre ont leur propre journal sur chaque document.">Fichiers générés téléchargés — 30 derniers</CardTitle>
          {generated.length === 0 ? <EmptyState title="Aucun fichier généré téléchargé pour l'instant." /> : (
            <div className="overflow-x-auto">
              <table className={tableClass}><thead><tr><th>Date</th><th>Personne</th><th>Type</th><th>Fichier</th><th>Mode</th></tr></thead>
                <tbody>{generated.map(({ d, userName }) => <tr key={d.id}><td className="num whitespace-nowrap text-xs">{d.createdAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}</td><td>{userName ?? "—"}</td><td className="text-xs">{GENERATED_SOURCE_LABEL[d.source as GeneratedSource] ?? d.source}</td><td className="text-xs"><span title={d.sha256 ? `SHA-256 ${d.sha256}` : undefined}>{d.fileName}</span></td><td className="text-xs text-muted">{d.disposition === "attachment" ? "téléchargé" : "ouvert"}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </>
  );
}
