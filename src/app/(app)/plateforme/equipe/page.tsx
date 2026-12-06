import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PLATFORM_POLES, POLE_LABEL, isPlatformAdmin } from "@/lib/services/platform";
import { listTeam } from "@/lib/services/platform-team";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, Input, Label, PageHeader, tableClass } from "@/components/ui/primitives";
import { inviteTeamMemberAction, setTeamPolesAction } from "../actions";
import { PlatformTabs, dateTimeFr, iconButton } from "../tabs";

export const metadata: Metadata = { title: "Administration ALTAIR · Équipe" };
export const dynamic = "force-dynamic";

const check = "h-4 w-4 accent-[var(--color-accent)]";

/** Équipe Admin ALTAIR : un pôle par module (HACCP, RH & Planning, Achats). Super-administrateur seulement. */
export default async function PlatformTeamPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const team = await listTeam(s.user.id);
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="equipe" />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card>
          <CardTitle>Équipe</CardTitle>
          <div className="overflow-x-auto">
            <table className={tableClass} data-equipe>
              <thead><tr><th>Nom</th>{PLATFORM_POLES.map((p) => <th key={p} className="text-center">{POLE_LABEL[p]}</th>)}<th>Connexion</th><th><span className="sr-only">Action</span></th></tr></thead>
              <tbody>
                {team.map((m) => (
                  <tr key={m.userId}>
                    <td><p className="font-medium">{m.displayName}{m.admin && <Badge tone="accent" className="ml-1.5">Tout</Badge>}</p><p className="text-xs text-muted">{m.email}</p></td>
                    {m.admin ? PLATFORM_POLES.map((p) => <td key={p} className="text-center text-muted">✓</td>) : (
                      <td colSpan={3} className="p-0">
                        <ActionForm action={setTeamPolesAction} hidden={{ userId: m.userId }} submit="Enregistrer" pending="…" buttonClass={iconButton} className="flex items-center gap-0 space-y-0">
                          {PLATFORM_POLES.map((p) => (
                            <label key={p} className="flex flex-1 justify-center py-3"><span className="sr-only">{POLE_LABEL[p]} pour {m.displayName}</span>
                              <input type="checkbox" name="poles" value={p} defaultChecked={m.poles.includes(p)} className={check} /></label>
                          ))}
                        </ActionForm>
                      </td>
                    )}
                    <td className="whitespace-nowrap">{dateTimeFr(m.lastLoginAt)}</td>
                    <td />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card>
          <CardTitle>Inviter</CardTitle>
          <ActionForm action={inviteTeamMemberAction} submit="Inviter" pending="Invitation…" reset>
            <div><Label htmlFor="tm-name" required>Nom</Label><Input id="tm-name" name="name" required maxLength={120} /></div>
            <div><Label htmlFor="tm-email" required>E-mail</Label><Input id="tm-email" name="email" type="email" required maxLength={200} /></div>
            <fieldset className="flex flex-wrap gap-3 text-sm">
              <legend className="mb-1.5 text-[13px] font-medium">Pôles</legend>
              {PLATFORM_POLES.map((p) => <label key={p} className="flex items-center gap-1.5"><input type="checkbox" name="poles" value={p} className={check} />{POLE_LABEL[p]}</label>)}
            </fieldset>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
