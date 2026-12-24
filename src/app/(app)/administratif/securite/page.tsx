import { OpenedSince } from "@/components/ui/opened-since";
import type { Metadata } from "next";
import { and, asc, eq, isNull } from "drizzle-orm";
import { Printer } from "lucide-react";
import { db, schema } from "@/lib/db/pool";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { TOPICS } from "@/lib/admin/registers";
import { ACCIDENT_NOTE, DEVICE_KINDS, RESULTS, SAFETY_TOPICS, deviceLabel, resultLabel } from "@/lib/admin/safety";
import {
  retiredSafetyDevices,
  safetyRegister,
  type SafetyRegister,
} from "@/lib/services/administratif/administratif-registre";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, Input, Label, Select } from "@/components/ui/primitives";
import { PhoneFold } from "@/components/ui/phone-fold";
import { pluriel } from "@/lib/format/pluriel";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { pickEstablishment } from "../../rh/rh-shell";
import { AdminShell, linkButton } from "../admin-shell";
import { LongList, opener } from "../long-list";
import { RetiredList } from "../retired-list";
import {
  addAccidentAction,
  addDeviceAction,
  addEntryAction,
  archiveDeviceAction,
  cancelAccidentAction,
  cancelEntryAction,
  correctAccidentAction,
  correctEntryAction,
  restoreAccidentAction,
  restoreDeviceAction,
  restoreEntryAction,
  updateDeviceAction,
} from "./actions";

export const metadata: Metadata = { title: "Administratif · Registre de sécurité" };
const fr = (iso: string) => iso.split("-").reverse().join("/");
const small =
  "inline-flex h-11 items-center justify-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-9";
const area = "w-full rounded-btn border border-border bg-surface px-3 py-2 text-sm text-fg";
const DUE = {
  expired: { tone: "danger", label: "À refaire" },
  soon: { tone: "warning", label: "Bientôt" },
  never: { tone: "neutral", label: "Jamais noté" },
  ok: { tone: "success", label: "À jour" },
  none: { tone: "neutral", label: "Sans échéance" },
} as const;

/** Champ libellé : `id` et `name` restent liés au même mot. */
function Field({
  id,
  label,
  required,
  wide,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <Label htmlFor={id} required={required}>
        {label}
      </Label>
      {children}
    </div>
  );
}

function Cancel({ id, action }: { id: string; action: typeof cancelEntryAction }) {
  return (
    <details>
      <summary className="flex min-h-11 cursor-pointer items-center text-xs text-muted lg:min-h-8">Annuler</summary>
      <ActionForm action={action} hidden={{ id }} submit="Annuler cette ligne" buttonClass={small} className="max-w-sm">
        <Label htmlFor={`why-${id}`} required>
          Motif
        </Label>
        <Input id={`why-${id}`} name="reason" required minLength={3} maxLength={300} />
      </ActionForm>
    </details>
  );
}

/** Ligne annulée par erreur : la remettre évite de tout ressaisir. */
function Restore({ id, action }: { id: string; action: typeof restoreEntryAction }) {
  return (
    <ActionForm
      action={action}
      hidden={{ id }}
      submit="Remettre au registre"
      buttonClass={small}
      confirm="Remettre cette ligne au registre ? Elle comptera de nouveau dans le suivi."
    />
  );
}

type Entry = SafetyRegister["entries"][number];

/** Champs d'une ligne, vides ou repris d'une ligne à corriger. */
function EntryFields({ kind, today, e }: { kind: "controle" | "exercice_incendie"; today: string; e?: Entry }) {
  const drill = kind === "exercice_incendie";
  const k = e?.id ?? (drill ? "ex" : "co");
  const own = e?.topic === "autre" ? e.title : "";
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field id={`${k}-topic`} label={drill ? "Exercice" : "Contrôle ou visite"} required>
        <Select id={`${k}-topic`} name="topic" required defaultValue={e?.topic ?? (drill ? undefined : "")}>
          {!drill && <option value="">Choisir…</option>}
          {(drill ? TOPICS.exercice_incendie : SAFETY_TOPICS).map((t) => (
            <option key={t.code} value={t.code}>
              {t.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field id={`${k}-on`} label="Date" required>
        <Input
          id={`${k}-on`}
          name="performedOn"
          type="date"
          required
          max={today}
          defaultValue={e?.performedOn ?? today}
        />
      </Field>
      {drill ? (
        <>
          <Field id={`${k}-n`} label="Nombre de participants" required>
            <Input
              id={`${k}-n`}
              name="participants"
              type="number"
              inputMode="numeric"
              min={0}
              max={10000}
              required
              defaultValue={e?.participants ?? undefined}
            />
          </Field>
          <Field id={`${k}-min`} label="Durée en minutes">
            <Input
              id={`${k}-min`}
              name="durationMinutes"
              type="number"
              inputMode="numeric"
              min={1}
              max={1440}
              defaultValue={e?.durationMinutes ?? undefined}
            />
          </Field>
        </>
      ) : (
        <>
          <Field id={`${k}-title`} label="Nom, si autre contrôle">
            <Input
              id={`${k}-title`}
              name="title"
              maxLength={160}
              defaultValue={own}
              placeholder="Monte-charge, ascenseur"
            />
          </Field>
          <Field id={`${k}-org`} label="Organisme ou technicien">
            <Input id={`${k}-org`} name="organism" maxLength={160} defaultValue={e?.organism ?? ""} />
          </Field>
          <Field id={`${k}-res`} label="Résultat">
            <Select id={`${k}-res`} name="result" defaultValue={e?.result ?? ""}>
              <option value="">Non précisé</option>
              {RESULTS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </Select>
          </Field>
        </>
      )}
      <Field id={`${k}-next`} label="Prochaine date (sinon proposée)">
        <Input id={`${k}-next`} name="nextDueOn" type="date" defaultValue={e?.nextDueOn ?? ""} />
      </Field>
      <Field id={`${k}-obs`} label="Observations" wide>
        <textarea
          id={`${k}-obs`}
          name="observations"
          rows={2}
          maxLength={2000}
          defaultValue={e?.observations ?? ""}
          className={area}
        />
      </Field>
    </div>
  );
}

function EntryForm({ kind, est, today }: { kind: "controle" | "exercice_incendie"; est: string; today: string }) {
  return (
    <ActionForm
      action={addEntryAction}
      hidden={{ establishmentId: est, kind }}
      submit="Ajouter au registre"
      reset
      uneFois
    >
      <EntryFields kind={kind} today={today} />
    </ActionForm>
  );
}

/** Un contrôle non conforme n'est jamais « à jour », même si le prochain est loin. */
const badgeOf = (l: SafetyRegister["due"][number]) =>
  l.state !== "expired" && l.rework
    ? l.rework === "non_conforme"
      ? ({ rank: 0, tone: "danger", label: "Non conforme" } as const)
      : ({ rank: 1, tone: "warning", label: "Réserves à lever" } as const)
    : { rank: { expired: 0, soon: 1, never: 2, none: 3, ok: 4 }[l.state], ...DUE[l.state] };

function DueCard({ due }: { due: SafetyRegister["due"] }) {
  return (
    <Card className="mb-5" data-safety-due>
      <CardTitle hint="Dates proposées, à faire valider par un professionnel">Où en est-on ?</CardTitle>
      <ul className="divide-y divide-border">
        {[...due]
          .sort((a, b) => badgeOf(a).rank - badgeOf(b).rank)
          .map((l) => (
            <li
              key={`${l.kind}-${l.key}`}
              className="flex items-center justify-between gap-3 py-2.5 text-sm"
              data-topic={l.topic}
            >
              <div className="min-w-0">
                <p className="font-medium">{l.label}</p>
                {l.last && (
                  <p className="text-xs text-muted">
                    Fait le {fr(l.last.performedOn)}
                    {l.last.nextDueOn ? `, prochain le ${fr(l.last.nextDueOn)}` : ""}
                  </p>
                )}
                {l.reworkOn && (
                  <p className="text-xs text-muted">
                    {l.rework === "non_conforme" ? "Non conforme" : "Réserves"} le {fr(l.reworkOn)} : notez un contrôle
                    « Conforme » une fois le défaut réparé.
                  </p>
                )}
              </div>
              <Badge tone={badgeOf(l).tone}>{badgeOf(l).label}</Badge>
            </li>
          ))}
      </ul>
    </Card>
  );
}

function DeviceFields({ d }: { d?: SafetyRegister["devices"][number] }) {
  const k = d?.id ?? "de";
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field id={`${k}-k`} label="Type" required>
        <Select id={`${k}-k`} name="kind" required defaultValue={d?.kind}>
          {DEVICE_KINDS.map((x) => (
            <option key={x.code} value={x.code}>
              {x.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field id={`${k}-l`} label="Emplacement" required>
        <Input
          id={`${k}-l`}
          name="location"
          required
          minLength={2}
          maxLength={120}
          defaultValue={d?.location}
          placeholder="Cuisine, près du four"
        />
      </Field>
      <Field id={`${k}-d`} label="Précision">
        <Input
          id={`${k}-d`}
          name="detail"
          maxLength={160}
          defaultValue={d?.detail ?? ""}
          placeholder="Eau 6 litres, n° 12"
        />
      </Field>
      <Field id={`${k}-i`} label="Installé le">
        <Input id={`${k}-i`} name="installedOn" type="date" max={todayParis()} defaultValue={d?.installedOn ?? ""} />
      </Field>
    </div>
  );
}

function DevicesCard({
  r,
  retired,
  est,
  manage,
}: {
  r: SafetyRegister;
  retired: Awaited<ReturnType<typeof retiredSafetyDevices>>;
  est: string;
  manage: boolean;
}) {
  return (
    <Card className="mb-5" data-safety-devices>
      <CardTitle hint="Extincteurs, alarme, éclairage de sécurité, coupures, secours">
        Moyens de secours ({r.devices.length})
      </CardTitle>
      {r.devices.length ? (
        <LongList
          rows={r.devices.map((d) => (
            <li key={d.id} className="py-2.5 text-sm" data-device={d.kind}>
              <p className="break-words font-medium">
                {deviceLabel(d.kind)} <span className="font-normal text-muted">· {d.location}</span>
              </p>
              <p className="break-words text-xs text-muted">
                {[d.detail, d.installedOn && `installé le ${fr(d.installedOn)}`].filter(Boolean).join(" · ") ||
                  "Sans précision"}
              </p>
              {manage && (
                <details>
                  <summary className="flex min-h-11 cursor-pointer items-center text-xs text-muted lg:min-h-8">
                    Modifier ou retirer
                  </summary>
                  <ActionForm action={updateDeviceAction} hidden={{ id: d.id }} submit="Enregistrer">
                    <OpenedSince />
                    <DeviceFields d={d} />
                  </ActionForm>
                  <ActionForm
                    action={archiveDeviceAction}
                    hidden={{ id: d.id }}
                    submit="Retirer du registre"
                    buttonClass={small}
                    className="mt-3"
                    confirm="Retirer ce moyen de secours du registre ? Il ne sera plus suivi. Vous pourrez le remettre depuis « Moyens de secours retirés »."
                  />
                </details>
              )}
            </li>
          ))}
        />
      ) : (
        <p className="text-sm text-muted">Aucun moyen de secours enregistré.</p>
      )}
      {manage && (
        <details className="mt-2">
          <summary className={opener}>Ajouter un moyen de secours</summary>
          <ActionForm action={addDeviceAction} hidden={{ establishmentId: est }} submit="Ajouter" reset uneFois>
            <DeviceFields />
          </ActionForm>
        </details>
      )}
      <RetiredList
        label="Moyens de secours retirés"
        rows={retired.map((d) => ({
          id: d.id,
          name: deviceLabel(d.kind),
          detail: d.location,
          archivedAt: d.archivedAt!,
        }))}
        establishmentId={est}
        action={restoreDeviceAction}
      />
    </Card>
  );
}

type Accident = NonNullable<SafetyRegister["accidents"]>[number];
type Person = { id: string; name: string };

/** Champs d'un accident, vides ou repris d'une ligne à corriger. */
function AccidentFields({ a, employees, today }: { a?: Accident; employees: Person[]; today: string }) {
  const k = a?.id ?? "ac";
  // Salarié parti depuis : il reste choisi, sinon la correction effacerait le lien avec sa fiche.
  const people =
    a?.employeeId && !employees.some((e) => e.id === a.employeeId)
      ? [{ id: a.employeeId, name: a.personName }, ...employees]
      : employees;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field id={`${k}-e`} label="Salarié">
        <Select id={`${k}-e`} name="employeeId" defaultValue={a?.employeeId ?? ""}>
          <option value="">Autre personne</option>
          {people.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field id={`${k}-n`} label="Nom, si autre personne">
        <Input id={`${k}-n`} name="personName" maxLength={160} defaultValue={a && !a.employeeId ? a.personName : ""} />
      </Field>
      <Field id={`${k}-d`} label="Date" required>
        <Input id={`${k}-d`} name="occurredOn" type="date" required max={today} defaultValue={a?.occurredOn ?? today} />
      </Field>
      <Field id={`${k}-t`} label="Heure" required>
        <Input id={`${k}-t`} name="occurredTime" defaultValue={a?.occurredTime} type="time" required />
      </Field>
      <Field id={`${k}-p`} label="Lieu" required wide>
        <Input
          id={`${k}-p`}
          name="place"
          defaultValue={a?.place}
          required
          minLength={2}
          maxLength={160}
          placeholder="Cuisine, poste froid"
        />
      </Field>
      <Field id={`${k}-c`} label="Circonstances" required wide>
        <textarea
          id={`${k}-c`}
          name="circumstances"
          defaultValue={a?.circumstances}
          required
          rows={2}
          maxLength={1000}
          className={area}
        />
      </Field>
      <Field id={`${k}-i`} label="Blessure et partie du corps" required wide>
        <Input id={`${k}-i`} name="injury" defaultValue={a?.injury} required minLength={2} maxLength={500} />
      </Field>
      <Field id={`${k}-s`} label="Soins donnés" wide>
        <Input id={`${k}-s`} name="care" defaultValue={a?.care ?? ""} maxLength={500} />
      </Field>
      <Field id={`${k}-g`} label="Soins donnés par">
        <Input id={`${k}-g`} name="caregiver" defaultValue={a?.caregiver ?? ""} maxLength={160} />
      </Field>
      <Field id={`${k}-w`} label="Témoin">
        <Input id={`${k}-w`} name="witness" defaultValue={a?.witness ?? ""} maxLength={160} />
      </Field>
    </div>
  );
}

function AccidentRow({ a, employees, today }: { a: Accident; employees: Person[]; today: string }) {
  return (
    <li className={`py-2.5 text-sm ${a.cancelledAt ? "text-muted" : ""}`} data-accident={a.recordNo}>
      <p className="break-words font-medium">
        N° {a.recordNo} · {a.personName}{" "}
        <span className="font-normal text-muted">
          · {fr(a.occurredOn)} à {a.occurredTime} · {a.place}
        </span>
      </p>
      <p className="break-words">{a.circumstances}</p>
      <p className="break-words text-xs text-muted">
        Blessure : {a.injury} · Soins : {a.care ?? "Donnée manquante"}
        {a.caregiver && ` par ${a.caregiver}`}
        {a.witness && ` · Témoin : ${a.witness}`}
      </p>
      {a.cancelledAt ? (
        <>
          <p className="mb-1 text-xs text-muted">
            Annulé le {fr(todayParis(a.cancelledAt))} : {a.cancelReason}
          </p>
          <Restore id={a.id} action={restoreAccidentAction} />
        </>
      ) : (
        <>
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center text-xs text-muted lg:min-h-8">
              Corriger
            </summary>
            <p className="mb-2 text-xs text-muted">
              La ligne corrigée prend un nouveau numéro. L&apos;ancienne reste au registre, annulée.
            </p>
            <ActionForm action={correctAccidentAction} hidden={{ id: a.id }} submit="Enregistrer la correction" uneFois>
              <AccidentFields a={a} employees={employees} today={today} />
            </ActionForm>
          </details>
          <Cancel id={a.id} action={cancelAccidentAction} />
        </>
      )}
    </li>
  );
}

function AccidentsCard({
  accidents,
  duerpBefore,
  employees,
  est,
  today,
}: {
  accidents: NonNullable<SafetyRegister["accidents"]>;
  duerpBefore: string | null;
  employees: { id: string; name: string }[];
  est: string;
  today: string;
}) {
  return (
    <Card className="mb-5" data-safety-accidents>
      <CardTitle hint="Visible seulement par les personnes qui gèrent la conformité">
        Accidents bénins ({accidents.filter((a) => !a.cancelledAt).length})
      </CardTitle>
      <p className="mb-2 text-xs text-muted">{ACCIDENT_NOTE}</p>
      {duerpBefore && (
        <div className="mb-3" data-accident-duerp>
          <Alert tone="info" title="Un accident peut révéler un risque à ajouter">
            <p>La dernière version du document unique date du {fr(duerpBefore)}, avant le dernier accident noté.</p>
            <a href={`/rh/duerp?e=${est}`} className={linkButton("secondary", "mt-2")}>
              Relire le document unique
            </a>
          </Alert>
        </div>
      )}
      {accidents.length > 0 && (
        <>
          <LongList
            first={3}
            rows={accidents.map((a) => (
              <AccidentRow key={a.id} a={a} employees={employees} today={today} />
            ))}
          />
          <a
            href={`/administratif/securite/accidents?e=${est}`}
            target="_blank"
            rel="noopener"
            className={linkButton("secondary", "mt-2")}
          >
            <Printer className="h-4 w-4" aria-hidden />
            Imprimer et faire signer
          </a>
        </>
      )}
      <details className="mt-2">
        <summary className={opener}>Noter un accident bénin</summary>
        <ActionForm
          action={addAccidentAction}
          hidden={{ establishmentId: est }}
          submit="Noter l'accident"
          reset
          uneFois
        >
          <AccidentFields employees={employees} today={today} />
        </ActionForm>
      </details>
    </Card>
  );
}

/** Administratif › Registre de sécurité (audit 360°, chantier 06). */
export default async function SafetyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const manage = hasPermission(s.ctx, "compliance.manage");
  const today = todayParis();
  const E = schema.employees;
  const [r, people, retired] = await Promise.all([
    safetyRegister(s.ctx, est.id, today),
    manage
      ? db
          .select({ id: E.id, first: E.firstName, last: E.lastName })
          .from(E)
          .where(and(eq(E.organizationId, s.ctx.organizationId), eq(E.establishmentId, est.id), isNull(E.archivedAt)))
          .orderBy(asc(E.lastName))
      : [],
    manage ? retiredSafetyDevices(s.ctx, est.id) : [],
  ]);
  return (
    <AdminShell
      path="/administratif/securite"
      title="Registre de sécurité"
      description="Contrôles, exercices d'évacuation et moyens de secours, prêts pour la commission de sécurité."
      est={est}
      ests={scope.establishments}
      actions={
        <a href={`/administratif/securite/pdf?e=${est.id}`} target="_blank" rel="noopener" className={linkButton()}>
          <Printer className="h-4 w-4" aria-hidden />
          Registre en PDF
        </a>
      }
    >
      <div className="grid items-start gap-x-5 lg:grid-cols-2">
        <div className="min-w-0">
          <DueCard due={r.due} />
          {manage && (
            <Card className="mb-5" data-safety-add>
              <CardTitle hint="Un rapport déposé dans Documents s'ajoute tout seul">Ajouter au registre</CardTitle>
              <details>
                <summary className={opener}>Noter un contrôle ou une visite</summary>
                <EntryForm kind="controle" est={est.id} today={today} />
              </details>
              <details>
                <summary className={opener}>Noter un exercice d&apos;évacuation</summary>
                <EntryForm kind="exercice_incendie" est={est.id} today={today} />
              </details>
            </Card>
          )}
        </div>
        <div className="min-w-0">
          <DevicesCard r={r} retired={retired} est={est.id} manage={manage} />
          {r.accidents && (
            <AccidentsCard
              accidents={r.accidents}
              duerpBefore={r.duerpBefore}
              employees={people.map((p) => ({ id: p.id, name: `${p.first} ${p.last}` }))}
              est={est.id}
              today={today}
            />
          )}
        </div>
      </div>
      <Card data-safety-history>
        <CardTitle>Historique ({r.entries.length})</CardTitle>
        {!r.entries.length ? (
          <p className="text-sm text-muted">Aucune ligne pour l&apos;instant.</p>
        ) : (
          <PhoneFold label={pluriel(r.entries.length, "ligne")}>
            <LongList
              rows={r.entries.slice(0, 100).map((e) => (
                <li
                  key={e.id}
                  className={`flex flex-col gap-1 py-2.5 text-sm sm:flex-row sm:items-start sm:justify-between ${e.cancelledAt ? "text-muted" : ""}`}
                  data-entry={e.topic}
                >
                  <div className="min-w-0">
                    <p className="break-words font-medium">
                      {fr(e.performedOn)} · {e.title}
                    </p>
                    <p className="break-words text-xs text-muted">
                      {[
                        e.organism,
                        e.participants !== null && pluriel(e.participants, "participant"),
                        e.durationMinutes && `${e.durationMinutes} min`,
                        e.observations,
                        e.source === "document" ? "rapport dans Documents" : `noté par ${e.by}`,
                        e.cancelledAt && `annulé le ${fr(todayParis(e.cancelledAt))} : ${e.cancelReason}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {e.file && (
                      <a
                        href={`/administratif/documents/fichier/${e.file}`}
                        target="_blank"
                        rel="noopener"
                        className="inline-flex min-h-11 items-center text-xs text-accent hover:underline lg:min-h-8"
                      >
                        Voir le rapport
                      </a>
                    )}
                    {manage && e.typed && !e.cancelledAt && (
                      <details>
                        <summary className="flex min-h-11 cursor-pointer items-center text-xs text-muted lg:min-h-8">
                          Corriger
                        </summary>
                        <p className="mb-2 text-xs text-muted">
                          La ligne juste s&apos;ajoute au registre. L&apos;ancienne y reste, annulée.
                        </p>
                        <ActionForm
                          action={correctEntryAction}
                          hidden={{ id: e.id }}
                          submit="Enregistrer la correction"
                          uneFois
                        >
                          <EntryFields kind={e.kind} today={today} e={e} />
                        </ActionForm>
                      </details>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    {e.result && (
                      <Badge
                        tone={e.result === "conforme" ? "success" : e.result === "reserves" ? "warning" : "danger"}
                      >
                        {resultLabel(e.result)}
                      </Badge>
                    )}
                    {manage &&
                      (e.cancelledAt ? (
                        <Restore id={e.id} action={restoreEntryAction} />
                      ) : (
                        <Cancel id={e.id} action={cancelEntryAction} />
                      ))}
                  </div>
                </li>
              ))}
            />
            {r.entries.length > 100 && (
              <p className="text-xs text-muted">Les 100 dernières lignes sont affichées, toutes sont dans le PDF.</p>
            )}
          </PhoneFold>
        )}
      </Card>
    </AdminShell>
  );
}
