import type { Metadata } from "next";
import { desc, eq } from "drizzle-orm";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { db, schema } from "@/lib/db/client";
import { listCompanies, listEstablishments } from "@/lib/services/structure";
import { Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { CompanyForm, EstablishmentForm, HoldingForm } from "./forms";

export const metadata: Metadata = { title: "Administration" };

export default async function AdminPage() {
  const s = await requirePage("structure.view");
  const [{ companies, holdings }, ests] = await Promise.all([listCompanies(s.ctx), listEstablishments(s.ctx)]);
  const canManage = hasPermission(s.ctx.role, "structure.manage");
  const name = new Map(companies.map((c) => [c.id, c.legalName]));
  const members = hasPermission(s.ctx.role, "members.manage")
    ? await db.select({ name: schema.users.displayName, email: schema.users.email, role: schema.memberships.role, all: schema.memberships.allEstablishments })
        .from(schema.memberships).innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId)).where(eq(schema.memberships.organizationId, s.ctx.organizationId))
    : null;
  const audit = hasPermission(s.ctx.role, "audit.view")
    ? await db.select({ a: schema.auditLog, who: schema.users.displayName }).from(schema.auditLog).leftJoin(schema.users, eq(schema.users.id, schema.auditLog.userId))
        .where(eq(schema.auditLog.organizationId, s.ctx.organizationId)).orderBy(desc(schema.auditLog.createdAt)).limit(30)
    : null;
  return (
    <>
      <PageHeader eyebrow="ALTAIR Groupe" title="Structure et administration" description="Organisation → sociétés (et participations) → établissements. Toutes les données métier sont isolées par organisation." />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardTitle hint={`${companies.length} société(s)`}>Sociétés et participations</CardTitle>
          {companies.length === 0 ? <EmptyState title="Aucune société" /> : (
            <ul className="space-y-2">
              {companies.map((c) => (
                <li key={c.id} className="rounded-lg border border-border px-3 py-2">
                  <div className="flex items-center gap-2"><span className="font-medium">{c.legalName}</span>{c.legalForm && <span className="text-xs text-muted">{c.legalForm}</span>}{c.isHolding && <Badge tone="accent">Holding</Badge>}</div>
                  <p className="text-xs text-muted">SIREN {c.siren ?? "non renseigné"}</p>
                  {holdings.filter((h) => h.parentCompanyId === c.id).map((h) => (
                    <p key={h.id} className="mt-1 text-xs">↳ détient <span className="num">{h.ownershipPct.replace(/\.?0+$/, "").replace(".", ",")} %</span> de {name.get(h.childCompanyId)}</p>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardTitle hint={`${ests.length} établissement(s) accessible(s)`}>Établissements</CardTitle>
          {ests.length === 0 ? <EmptyState title="Aucun établissement" /> : (
            <ul className="space-y-2">
              {ests.map(({ e, companyName }) => (
                <li key={e.id} className="rounded-lg border border-border px-3 py-2">
                  <p className="font-medium">{e.name} <span className="text-xs font-normal capitalize text-muted">· {e.kind}</span></p>
                  <p className="text-xs text-muted">{[e.addressLine, e.postalCode, e.city].filter(Boolean).join(", ") || "Adresse non renseignée"} · {companyName}</p>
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
          <Card>
            <CardTitle hint="L'invitation de membres sera ajoutée avec l'envoi d'e-mails (phase 6). En attendant : script scripts/create-admin.ts.">Membres</CardTitle>
            <table className={tableClass}><thead><tr><th>Nom</th><th>Rôle</th><th>Périmètre</th></tr></thead>
              <tbody>{members.map((m) => <tr key={m.email}><td>{m.name}<br /><span className="text-xs text-muted">{m.email}</span></td><td>{ROLE_LABEL[m.role as Role]}</td><td className="text-xs">{m.all ? "Tous les établissements" : "Restreint"}</td></tr>)}</tbody>
            </table>
          </Card>
        )}
      </div>
      {audit && (
        <Card className="mt-6">
          <CardTitle hint="Journal en ajout seul (modification et suppression bloquées en base).">Journal d&apos;audit — 30 derniers événements</CardTitle>
          <div className="overflow-x-auto">
            <table className={tableClass}><thead><tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Objet</th></tr></thead>
              <tbody>{audit.map(({ a, who }) => <tr key={a.id}><td className="num whitespace-nowrap text-xs">{a.createdAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}</td><td>{who ?? "—"}</td><td><code className="text-xs">{a.action}</code></td><td className="text-xs text-muted">{a.entityType}</td></tr>)}</tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
