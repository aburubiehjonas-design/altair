import { Check } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import {
  PLATFORM_POLES,
  POLE_LABEL,
  isPlatformAdmin,
  listPlatformOrganizations,
} from "@/lib/services/platform/platform";
import { listTeam } from "@/lib/services/platform/platform-team";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, Input, Label, PageHeader, tableClass } from "@/components/ui/primitives";
import { inviteTeamMemberAction, setTeamClientsAction, setTeamPolesAction } from "../actions";
import { PlatformTabs, dateTimeFr, iconButton } from "../tabs";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Administration ALTAIR · Équipe" };
export const dynamic = "force-dynamic";

const check = "h-4 w-4 accent-[var(--color-accent)]";

/**
 * Équipe Admin ALTAIR : un pôle par module (HACCP, RH & Planning, Achats, Marketing) et les restaurants confiés à chacun
 * (v0.307 : tous ceux de ses pôles, ou une sélection). Super-administrateur seulement.
 */
export default async function PlatformTeamPage() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const [team, orgs] = await Promise.all([listTeam(s.user.id), listPlatformOrganizations(s.user.id)]);
  const clients = orgs.filter((o) => o.kind === "production");
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="equipe" />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card>
          <CardTitle>Équipe</CardTitle>
          <div className="overflow-x-auto">
            <table className={tableClass} data-equipe>
              <thead>
                <tr>
                  <th>Nom</th>
                  {PLATFORM_POLES.map((p) => (
                    <th key={p} className="text-center">
                      {POLE_LABEL[p]}
                    </th>
                  ))}
                  <th>Restaurants</th>
                  <th>Connexion</th>
                </tr>
              </thead>
              <tbody>
                {team.map((m) => (
                  <tr key={m.userId}>
                    <td>
                      <p className="font-medium">
                        {m.displayName}
                        {m.admin && (
                          <Badge tone="accent" className="ml-1.5">
                            Tout
                          </Badge>
                        )}
                      </p>
                      <p className="text-xs text-muted">{m.email}</p>
                    </td>
                    {m.admin ? (
                      PLATFORM_POLES.map((p) => (
                        <td key={p} className="text-center text-muted">
                          <Check aria-label="oui" className="mx-auto h-4 w-4" />
                        </td>
                      ))
                    ) : (
                      <td colSpan={PLATFORM_POLES.length} className="p-0">
                        <ActionForm
                          action={setTeamPolesAction}
                          hidden={{ userId: m.userId }}
                          submit="Enregistrer"
                          pending="…"
                          buttonClass={iconButton}
                          className="flex items-center gap-0 space-y-0"
                        >
                          {PLATFORM_POLES.map((p) => (
                            <label key={p} className="flex flex-1 justify-center py-3">
                              <span className="sr-only">
                                {POLE_LABEL[p]} pour {m.displayName}
                              </span>
                              <input
                                type="checkbox"
                                name="poles"
                                value={p}
                                defaultChecked={m.poles.includes(p)}
                                className={check}
                              />
                            </label>
                          ))}
                        </ActionForm>
                      </td>
                    )}
                    <td>
                      {m.admin ? (
                        <span className="text-muted">Tous</span>
                      ) : (
                        <details data-team-clients={m.userId}>
                          <summary className="cursor-pointer whitespace-nowrap text-sm font-medium">
                            {m.clients ? `${pluriel(m.clients.length, "choisi")}` : "Tous"}
                          </summary>
                          <ActionForm
                            action={setTeamClientsAction}
                            hidden={{ userId: m.userId }}
                            submit="Enregistrer"
                            pending="…"
                            className="mt-2 w-72 space-y-2"
                          >
                            <div className="flex flex-col gap-1 text-sm">
                              <label className="flex items-center gap-2">
                                <input
                                  type="radio"
                                  name="mode"
                                  value="all"
                                  defaultChecked={!m.clients}
                                  className={check}
                                />
                                Tous ceux de ses pôles
                              </label>
                              <label className="flex items-center gap-2">
                                <input
                                  type="radio"
                                  name="mode"
                                  value="selection"
                                  defaultChecked={!!m.clients}
                                  className={check}
                                />
                                Seulement ceux cochés
                              </label>
                            </div>
                            <div className="max-h-60 space-y-1 overflow-y-auto rounded-xl border border-border p-2">
                              {clients
                                .filter((c) => m.poles.some((p) => c.modulePacks.includes(p)))
                                .map((c) => (
                                  <label key={c.id} className="flex items-center gap-2 text-sm">
                                    <input
                                      type="checkbox"
                                      name="clientIds"
                                      value={c.id}
                                      defaultChecked={!!m.clients?.includes(c.id)}
                                      className={check}
                                    />
                                    {c.name}
                                  </label>
                                ))}
                            </div>
                          </ActionForm>
                        </details>
                      )}
                    </td>
                    <td className="whitespace-nowrap">{dateTimeFr(m.lastLoginAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card>
          <CardTitle>Inviter</CardTitle>
          <ActionForm action={inviteTeamMemberAction} submit="Inviter" pending="Invitation…" reset>
            <div>
              <Label htmlFor="tm-name" required>
                Nom
              </Label>
              <Input id="tm-name" name="name" required maxLength={120} />
            </div>
            <div>
              <Label htmlFor="tm-email" required>
                E-mail
              </Label>
              <Input id="tm-email" name="email" type="email" required maxLength={200} />
            </div>
            <fieldset className="flex flex-wrap gap-3 text-sm">
              <legend className="mb-1.5 text-meta font-medium">Pôles</legend>
              {PLATFORM_POLES.map((p) => (
                <label key={p} className="flex items-center gap-1.5">
                  <input type="checkbox" name="poles" value={p} className={check} />
                  {POLE_LABEL[p]}
                </label>
              ))}
            </fieldset>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
