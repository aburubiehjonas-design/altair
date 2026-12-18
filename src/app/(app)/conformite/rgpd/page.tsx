import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listPrivacyRequests, privacySubjects, privacyTemplate } from "@/lib/services/compliance/privacy";
import { listEstablishments } from "@/lib/services/account/structure";
import {
  NO_DELAY_NOTE,
  PRIVACY_OPEN_STATUSES,
  REQUEST_CHANNELS,
  REQUEST_STATUSES,
  REQUEST_TYPES,
  SUBJECT_KINDS,
  TEMPLATES,
  TEMPLATE_BANNER,
  privacyLegalDeadline,
  requestChannelLabel,
  requestStatusLabel,
  requestTypeLabel,
  subjectKindLabel,
} from "@/lib/privacy/templates";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
  tableClass,
} from "@/components/ui/primitives";
import { createPrivacyRequestAction, updatePrivacyRequestAction } from "./actions";

export const metadata: Metadata = { title: "Données personnelles (RGPD)" };
const fr = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");
const TONE: Record<string, "neutral" | "warning" | "success" | "danger"> = {
  recue: "warning",
  en_cours: "warning",
  traitee: "success",
  refusee: "danger",
  sans_suite: "neutral",
};
const pill = (on: boolean) =>
  `inline-flex h-10 shrink-0 items-center rounded-full border px-3 text-xs font-medium lg:h-8 ${on ? "border-accent bg-accent-soft" : "border-border hover:border-accent"}`;

export default async function PrivacyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("privacy.view");
  const sp = await searchParams;
  const status = typeof sp.statut === "string" && REQUEST_STATUSES.some((x) => x.code === sp.statut) ? sp.statut : null;
  const type = typeof sp.type === "string" && REQUEST_TYPES.some((x) => x.code === sp.type) ? sp.type : null;
  const manage = hasPermission(s.ctx, "privacy.manage");
  const canEmployeeExport = manage && hasPermission(s.ctx, "team.sensitive");
  const canCustomerExport = manage && hasPermission(s.ctx, "customers.manage") && s.ctx.establishmentIds === null;
  const rows = await listPrivacyRequests(s.ctx, { status, type });
  const subjects = manage ? await privacySubjects(s.ctx) : { employees: [], customers: [] };
  const ests = manage ? (await listEstablishments(s.ctx)).map((r) => ({ id: r.e.id, name: r.e.name })) : [];
  const templates = await Promise.all(TEMPLATES.map((t) => privacyTemplate(s.ctx, t.slug)));
  const today = todayParis();
  const link = (o: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ statut: status, type, ...o })) if (v) p.set(k, v);
    return `/conformite/rgpd${p.size ? `?${p}` : ""}`;
  };
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Conformité"
        title="Données personnelles (RGPD)"
        description="Registre des demandes (accès, rectification, effacement, opposition), exports individuels et modèles de documents à faire valider."
      />
      <div className="mb-6">
        <Alert tone="info" title="ALTAIR vous aide à tenir le suivi ; il ne donne pas d'avis juridique.">
          {NO_DELAY_NOTE}
        </Alert>
      </div>

      <Card className="mb-6">
        <CardTitle hint="Les dates sont saisies par vous ; aucun délai n'est calculé">Registre des demandes</CardTitle>
        <nav aria-label="Filtres" className="mb-3 flex flex-wrap gap-2">
          <Link href={link({ statut: null })} className={pill(!status)}>
            Tous les statuts
          </Link>
          {REQUEST_STATUSES.map((x) => (
            <Link key={x.code} href={link({ statut: x.code })} className={pill(status === x.code)}>
              {x.label}
            </Link>
          ))}
        </nav>
        <nav aria-label="Types" className="mb-3 flex flex-wrap gap-2">
          <Link href={link({ type: null })} className={pill(!type)}>
            Tous les types
          </Link>
          {REQUEST_TYPES.map((x) => (
            <Link key={x.code} href={link({ type: x.code })} className={pill(type === x.code)}>
              {x.label}
            </Link>
          ))}
        </nav>
        {rows.length === 0 ? (
          <EmptyState title="Aucune demande enregistrée">
            Notez ici chaque demande reçue d&apos;un salarié, d&apos;un client ou d&apos;une autre personne.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Reçue le</th>
                  <th>Type</th>
                  <th>Personne</th>
                  <th>Canal</th>
                  <th>Statut</th>
                  <th>Date visée</th>
                  <th>Délai légal</th>
                  <th>Traitée par</th>
                  <th>Traitée le</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} data-request={r.id}>
                    <td>{fr(r.receivedOn)}</td>
                    <td>{requestTypeLabel(r.requestType)}</td>
                    <td>
                      {r.subjectLabel}{" "}
                      <span className="text-xs text-muted">
                        ({subjectKindLabel(r.subjectKind)}
                        {r.establishment ? ` · ${r.establishment}` : ""})
                      </span>
                      {r.employeeId && canEmployeeExport && (
                        <>
                          {" "}
                          ·{" "}
                          <a
                            href={`/conformite/rgpd/export?salarie=${r.employeeId}&demande=${r.id}`}
                            className="text-xs text-accent hover:underline"
                          >
                            Préparer l&apos;export
                          </a>
                        </>
                      )}
                      {r.customerId && canCustomerExport && (
                        <>
                          {" "}
                          ·{" "}
                          <a
                            href={`/conformite/rgpd/export?client=${r.customerId}&demande=${r.id}`}
                            className="text-xs text-accent hover:underline"
                          >
                            Préparer l&apos;export
                          </a>
                        </>
                      )}
                      {manage && (
                        <details className="mt-1">
                          <summary className="cursor-pointer text-xs text-accent">Mettre à jour</summary>
                          <ActionForm
                            action={updatePrivacyRequestAction}
                            hidden={{ id: r.id }}
                            submit="Enregistrer"
                            pending="…"
                            className="mt-2 space-y-2"
                          >
                            <div className="grid gap-2 sm:grid-cols-2">
                              <div>
                                <Label htmlFor={`st-${r.id}`}>Statut</Label>
                                <Select id={`st-${r.id}`} name="status" defaultValue={r.status}>
                                  {REQUEST_STATUSES.map((x) => (
                                    <option key={x.code} value={x.code}>
                                      {x.label}
                                    </option>
                                  ))}
                                </Select>
                              </div>
                              <div>
                                <Label htmlFor={`rd-${r.id}`}>Date de la réponse</Label>
                                <Input
                                  id={`rd-${r.id}`}
                                  name="respondedOn"
                                  type="date"
                                  defaultValue={r.respondedOn ?? ""}
                                  max={today}
                                />
                              </div>
                              <div>
                                <Label htmlFor={`tg-${r.id}`}>Date visée (que vous vous fixez)</Label>
                                <Input id={`tg-${r.id}`} name="targetOn" type="date" defaultValue={r.targetOn ?? ""} />
                              </div>
                              <div className="sm:col-span-2">
                                <Label htmlFor={`oc-${r.id}`}>Suite donnée (obligatoire pour un refus)</Label>
                                <Input
                                  id={`oc-${r.id}`}
                                  name="outcome"
                                  maxLength={2000}
                                  defaultValue={r.outcome ?? ""}
                                />
                              </div>
                            </div>
                          </ActionForm>
                        </details>
                      )}
                    </td>
                    <td>{requestChannelLabel(r.channel)}</td>
                    <td>
                      <Badge tone={TONE[r.status] ?? "neutral"}>{requestStatusLabel(r.status)}</Badge>
                    </td>
                    <td>{fr(r.targetOn)}</td>
                    <td data-legal-deadline>
                      {fr(privacyLegalDeadline(r.receivedOn))}
                      {PRIVACY_OPEN_STATUSES.includes(r.status) && privacyLegalDeadline(r.receivedOn) < today && (
                        <>
                          {" "}
                          <Badge tone="danger">Dépassé</Badge>
                        </>
                      )}
                    </td>
                    <td>{r.handledByName ?? "—"}</td>
                    <td>{fr(r.respondedOn)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {manage && (
        <Card className="mb-6">
          <CardTitle hint="Salarié ou client : choisissez sa fiche ; sinon, indiquez son nom">
            Enregistrer une demande
          </CardTitle>
          <ActionForm action={createPrivacyRequestAction} submit="Enregistrer la demande" pending="Envoi…" reset>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              <div>
                <Label htmlFor="pr-kind" required>
                  Personne concernée
                </Label>
                <Select id="pr-kind" name="subjectKind" required defaultValue="salarie">
                  {SUBJECT_KINDS.map((x) => (
                    <option key={x.code} value={x.code}>
                      {x.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="pr-type" required>
                  Type de demande
                </Label>
                <Select id="pr-type" name="requestType" required defaultValue="acces">
                  {REQUEST_TYPES.map((x) => (
                    <option key={x.code} value={x.code}>
                      {x.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="pr-emp">Salarié (si salarié)</Label>
                <Select id="pr-emp" name="employeeId" defaultValue="">
                  <option value="">—</option>
                  {subjects.employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.lastName} {e.firstName}
                      {e.archivedAt ? " (sorti)" : ""}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="pr-cus">Client (si client)</Label>
                <Select id="pr-cus" name="customerId" defaultValue="">
                  <option value="">—</option>
                  {subjects.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.lastName} {c.firstName ?? ""}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="pr-label">Nom (autre personne, ou client sans fiche)</Label>
                <Input id="pr-label" name="subjectLabel" maxLength={160} />
              </div>
              {ests.length > 0 && (
                <div>
                  <Label htmlFor="pr-est">Établissement</Label>
                  <Select
                    id="pr-est"
                    name="establishmentId"
                    defaultValue={s.ctx.establishmentIds === null ? "" : ests[0]?.id}
                  >
                    {s.ctx.establishmentIds === null && <option value="">Toute l&apos;organisation</option>}
                    {ests.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              <div>
                <Label htmlFor="pr-chan" required>
                  Reçue par
                </Label>
                <Select id="pr-chan" name="channel" required defaultValue="email">
                  {REQUEST_CHANNELS.map((x) => (
                    <option key={x.code} value={x.code}>
                      {x.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="pr-recv" required>
                  Reçue le
                </Label>
                <Input id="pr-recv" name="receivedOn" type="date" required defaultValue={today} max={today} />
              </div>
              <div>
                <Label htmlFor="pr-target">Date visée (facultatif)</Label>
                <Input id="pr-target" name="targetOn" type="date" />
                <p className="mt-1 text-xs text-muted">
                  Vide : un mois après la réception, le délai légal (RGPD art. 12.3). Prolongeable de deux mois si la
                  demande est complexe ou si elles sont nombreuses, à condition de prévenir la personne dans le premier
                  mois, en lui disant pourquoi.
                </p>
              </div>
            </div>
          </ActionForm>
        </Card>
      )}

      <Card>
        <CardTitle hint="Pré-remplis avec ce qu'ALTAIR sait de votre organisation ; le reste est à compléter">
          Modèles à valider
        </CardTitle>
        <div className="mb-3">
          <Alert tone="warning" title="Modèle à valider par un professionnel">
            {TEMPLATE_BANNER}
          </Alert>
        </div>
        <ul className="divide-y divide-border [&>li]:py-4 [&>li:first-child]:pt-1 [&>li:last-child]:pb-0">
          {templates.map((t) => (
            <li key={t.slug}>
              <details>
                <summary className="cursor-pointer text-sm font-medium text-fg">
                  {t.label} <Badge tone="warning">Modèle à valider</Badge>
                </summary>
                <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-surface-2/60 p-4 text-xs">
                  {t.text}
                </pre>
              </details>
              <a
                href={`/conformite/rgpd/modeles/${t.slug}`}
                className="mt-2 inline-flex h-8 items-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              >
                Télécharger (.txt)
              </a>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
