/** Onglet « Contrats » de la fiche salarié (v0.211) : contrat en cours et ses actions, historique, mutuelle, indemnités de transport. */
import { PhoneTable } from "@/components/ui/phone-table";
import { OpenedSince } from "@/components/ui/opened-since";
import Link from "next/link";
import { Bus, Eye, FileText, History, MinusCircle, MoreHorizontal, Pencil, Plus, ShieldPlus } from "lucide-react";
import { Money, formatEUR } from "@/lib/finance";
import type { AccessContext } from "@/lib/auth/permissions";
import { END_REASONS } from "@/lib/services/team/team-contrats";
import { shiftsLeftAfterExit } from "@/lib/services/team/team-depart";
import { RectifyPositionFields } from "../contract-fields";
import { dpaeVue } from "@/lib/team/dpae";
import {
  CDD_REASONS,
  MEAL_BENEFITS,
  categoryLabel,
  contractKindLabel,
  endAfterAmendments,
  type contractChains,
} from "@/lib/team/hr";
import {
  DISPENSE_REASONS,
  TRANSPORT_KINDS,
  periodOf,
  transportLabel,
  listCoverages,
  listTransport,
} from "@/lib/services/team/employee-file";
import { mondayOf } from "@/lib/team/planning";
import { pluriel } from "@/lib/format/pluriel";
import { renewedTrialEnds } from "@/lib/services/team/trial-renewals";
import { dpaeOverview, type DpaeOverview } from "@/lib/services/team/dpae";
import { DPAE_STATE_LABEL, dpaeState } from "@/lib/compliance/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Input, Label, Select } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { AddContractForm, CorrectContractForm, EndContractForm } from "../contract-forms";
import { recordDpaeAction } from "../actions";
import { sendDpaeAction } from "../dpae-actions";
import {
  addTransportAction,
  deleteCoverageAction,
  deleteTransportAction,
  endCoverageAction,
  endTransportAction,
  rectifyContractAction,
} from "../fiche-actions";
import { deleteContractAction } from "../actions";
import { CoverageForm } from "./fiche-forms";
import { Drawer, EmptyRows, KeyValues, LockedField, Menu, Modal, Section, pillButton, softTable } from "./fiche-parts";
import type { schema } from "@/lib/db/pool";

type Contract = typeof schema.employeeContracts.$inferSelect;
const day = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : "");
const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const LONG_MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const shortDay = (d: string) => {
  const [y, m, dd] = d.split("-").map(Number);
  return `${dd === 1 ? "1er" : dd} ${MONTHS[m! - 1]} ${y}`;
};
const longDay = (d: string) => {
  const [y, m, dd] = d.split("-").map(Number);
  return `${String(dd).padStart(2, "0")} ${LONG_MONTHS[m! - 1]} ${y}`;
};
const eur = (v: string | null) => (v ? formatEUR(Money.of(v)) : null);
const num = (v: string) => String(Number(v)).replace(".", ",");
const measure = (c: Contract) => (c.timeMeasure === "jours" ? "Jours (forfait)" : "Heures");
const pay = (c: Contract, canSeePay: boolean) =>
  !canSeePay
    ? "Réservée à la direction, aux RH et à la paie"
    : c.monthlyGross
      ? `${eur(c.monthlyGross)} brut par mois`
      : c.hourlyRateGross
        ? `${eur(c.hourlyRateGross)} brut de l'heure`
        : "Donnée manquante";
const iconBtn =
  "inline-flex h-8 items-center rounded-full border border-border bg-surface px-3 text-xs font-semibold text-muted shadow-xs hover:border-danger hover:text-danger";

function contractRows(c: Contract, rootStart: string, canSeePay: boolean): [string, React.ReactNode][] {
  return [
    ["Type", contractKindLabel(c.kind)],
    ["Poste", c.position],
    [
      "Mesure du temps de travail",
      c.timeMeasure === "jours"
        ? measure(c)
        : c.weeklyHours
          ? `${measure(c)} · ${num(c.weeklyHours)} h par semaine`
          : measure(c),
    ],
    [
      "Rémunération",
      canSeePay && c.kind === "dirigeant" && !c.monthlyGross && !c.hourlyRateGross ? null : pay(c, canSeePay),
    ],
    ["Début du contrat", shortDay(rootStart)],
    ...(c.endDate
      ? [
          [
            "Fin",
            `${shortDay(c.endDate)}${c.endReason === "avenant" ? " · remplacé par l'avenant suivant" : c.endReason ? ` · ${END_REASONS.find((r) => r.code === c.endReason)?.label ?? ""}` : ""}`,
          ] as [string, React.ReactNode],
        ]
      : []),
  ];
}

/** « Arrêter » une mutuelle ou une indemnité à un dernier jour choisi, sans effacer les mois passés (C02-070). */
function EndForm({
  id,
  action,
  startDate,
  endDate,
  today,
}: {
  id: string;
  action: typeof endTransportAction;
  startDate: string;
  endDate: string | null;
  today: string;
}) {
  return (
    <details className="text-xs">
      <summary className={cn(iconBtn, "w-fit cursor-pointer")}>Arrêter</summary>
      <ActionForm
        action={action}
        hidden={{ id }}
        submit="Confirmer"
        className="mt-2 flex flex-wrap items-end justify-end gap-2"
        buttonClass={iconBtn}
      >
        <div className="text-left">
          <Label htmlFor={`fin-${id}`}>Dernier jour</Label>
          <Input
            id={`fin-${id}`}
            name="lastDay"
            type="date"
            required
            min={startDate}
            max={endDate ?? undefined}
            defaultValue={today < startDate ? startDate : today}
          />
        </div>
      </ActionForm>
    </details>
  );
}

export async function ContratsTab({
  ctx,
  employee: e,
  contracts,
  current,
  chains,
  canManage,
  canSeePay,
  sp,
  today,
}: {
  ctx: AccessContext;
  employee: { id: string; firstName: string; lastName: string; archivedAt: Date | null; userId: string | null };
  contracts: Contract[];
  current: Contract | null;
  chains: ReturnType<typeof contractChains<Contract>>;
  canManage: boolean;
  /** Audit cyber v0.610 (CY-02) : montants des contrats visibles seulement pour ceux qui lisent la paie. */
  canSeePay: boolean;
  sp: Record<string, string | undefined>;
  today: string;
}) {
  const [coverages, transports, dpaeList] = await Promise.all([
    listCoverages(ctx, e.id),
    listTransport(ctx, e.id),
    Promise.all(chains.map(async ({ root }) => [root.id, await dpaeOverview(ctx, root.id)] as const)),
  ]);
  const dpae = new Map<string, DpaeOverview>(dpaeList);
  const base = `/equipe/${e.id}?onglet=contrats`;
  const rootOf = (c: Contract) => chains.find((ch) => ch.versions.some((v) => v.id === c.id))?.root ?? c;
  const editable = canManage && !e.archivedAt;
  const win = sp.fenetre;
  const detail = win === "detail" ? (contracts.find((c) => c.id === sp.contrat) ?? current) : null;
  const renewedEnd = detail ? (await renewedTrialEnds(ctx.organizationId, [detail])).get(detail.id) : undefined;
  const period = sp.mutuelle === "futur" ? "futur" : sp.mutuelle === "passe" ? "passe" : "en_cours";
  const covShown = coverages.filter((c) => periodOf(c, today) === period);
  const contractLabel = (id: string | null) => {
    const c = contracts.find((x) => x.id === id);
    return c ? `${contractKindLabel(c.kind)} du ${day(rootOf(c).startDate)}` : "Sans contrat précisé";
  };
  const options = chains.map(({ root, versions }) => ({
    id: versions[versions.length - 1]!.id,
    label: `${contractKindLabel(root.kind)} du ${day(root.startDate)}`,
  }));
  // v0.289 : un contrat qui commence plus tard (ex. date de début saisie à demain par erreur) reste visible et corrigeable.
  const upcoming = current
    ? null
    : ([...contracts]
        .filter((c) => c.startDate > today && !contracts.some((x) => x.amendsId === c.id))
        .sort((a, b) => a.startDate.localeCompare(b.startDate))[0] ?? null);
  const shown = current ?? upcoming;
  // Fin réelle : un avenant à venir clôt la version en cours sans terminer le contrat (C02-189).
  const real = shown ? endAfterAmendments(contracts, shown) : null;
  const shiftsLeft = canManage && !shown && e.archivedAt ? await shiftsLeftAfterExit(ctx, e.id) : null;
  const isLast = (c: Contract) => !contracts.some((x) => x.amendsId === c.id);
  const target =
    win === "corriger" || win === "supprimer" ? (contracts.find((c) => c.id === sp.contrat) ?? null) : null;
  const flash =
    sp.ok === "corrige"
      ? "Contrat corrigé. L'ancienne et la nouvelle saisie sont inscrites au journal."
      : sp.ok === "supprime"
        ? "Contrat supprimé. La saisie supprimée reste au journal."
        : sp.ok === "rectifie"
          ? "Contrat rectifié. L'ancienne et la nouvelle version sont inscrites au journal."
          : sp.ok === "mutuelle"
            ? "Mutuelle enregistrée."
            : sp.ok === "transport"
              ? "Indemnité de transport enregistrée."
              : null;
  const name = `${e.firstName}`;
  return (
    <div className="space-y-6">
      {flash && <Alert tone="success" title={flash} />}
      {flash && sp.signature === "annulee" && (
        <Alert tone="warning" title="La demande de signature en cours est annulée">
          Le document envoyé au salarié ne correspond plus au contrat. Renvoyez-le à signer depuis l&apos;onglet
          Documents.
        </Alert>
      )}
      <h2 className="font-display text-2xl font-bold tracking-[-0.02em] text-fg">Contrats</h2>

      <Section
        icon={<FileText />}
        title={
          current
            ? "Contrat en cours"
            : upcoming
              ? `Contrat à venir · à partir du ${day(rootOf(upcoming).startDate)}`
              : "Aucun contrat en cours"
        }
        action={
          shown ? (
            <Menu
              label="Actions"
              icon={<MoreHorizontal className="h-4 w-4" aria-hidden />}
              testId="contrat-actions"
              items={[
                { href: `${base}&fenetre=detail&contrat=${shown.id}`, label: "Afficher le détail", icon: <Eye /> },
                ...(editable && current
                  ? [
                      { href: `${base}&fenetre=changement`, label: "Déclarer un changement", icon: <Pencil /> },
                      {
                        href: `${base}&fenetre=terminer`,
                        label: "Terminer le contrat",
                        icon: <MinusCircle />,
                        danger: true,
                      },
                    ]
                  : []),
                // v0.289 : erreur de saisie (date, poste, salaire…) corrigée sans avenant, tant que le contrat n'est pas signé.
                ...(canManage
                  ? [
                      {
                        href: `${base}&fenetre=corriger&contrat=${shown.id}`,
                        label: "Corriger la saisie",
                        icon: <Pencil />,
                      },
                    ]
                  : []),
                ...(canManage && isLast(shown)
                  ? [
                      {
                        href: `${base}&fenetre=supprimer&contrat=${shown.id}`,
                        label: "Supprimer (saisi par erreur)",
                        icon: <MinusCircle />,
                        danger: true,
                      },
                    ]
                  : []),
                // v0.283 : contrat déjà terminé à une date à venir → le suivant se saisit dès maintenant.
                ...(canManage && current && real?.endDate
                  ? [{ href: `${base}&fenetre=nouveau`, label: "Nouveau contrat après celui-ci", icon: <Pencil /> }]
                  : []),
              ]}
            />
          ) : undefined
        }
      >
        {shown ? (
          <KeyValues
            rows={[
              ...contractRows(
                { ...shown, endDate: real!.endDate, endReason: real!.endReason },
                rootOf(shown).startDate,
                canSeePay,
              ),
              ...(real!.next
                ? [["Avenant à venir", `À partir du ${shortDay(real!.next.startDate)}`] as [string, React.ReactNode]]
                : []),
            ]}
          />
        ) : canManage && contracts.length > 0 && e.archivedAt ? (
          <div className="max-w-3xl space-y-4" data-after-exit>
            <p className="text-sm text-muted">
              Le dernier contrat est terminé et le salarié est sorti des effectifs. Les shifts et absences restés au
              planning après cette date ne comptent ni dans la paie ni dans les congés, sauf un shift pointé ou validé.
            </p>
            {shiftsLeft && (
              <Alert
                tone="warning"
                title={`Encore ${pluriel(shiftsLeft.count, "shift prévu", "shifts prévus")} après son départ, à partir du ${day(shiftsLeft.first)}`}
              >
                À supprimer ou à confier à quelqu&apos;un d&apos;autre.{" "}
                <Link href={`/planning?semaine=${mondayOf(shiftsLeft.first)}`} className="font-semibold underline">
                  Ouvrir cette semaine
                </Link>
              </Alert>
            )}
            <Link href={`/equipe/${e.id}?onglet=documents&fenetre=generer`} className={pillButton}>
              <FileText className="h-4 w-4" aria-hidden /> Préparer les documents de sortie
            </Link>
            <details data-new-contract>
              <summary className="cursor-pointer text-sm font-medium text-accent hover:underline">
                Réembaucher avec un nouveau contrat
              </summary>
              <div className="mt-4">
                <AddContractForm employeeId={e.id} />
              </div>
            </details>
          </div>
        ) : canManage ? (
          <div className="max-w-3xl" data-new-contract>
            <p className="mb-4 text-sm text-muted">
              {contracts.length
                ? "Le dernier contrat est terminé. Saisissez un nouveau contrat pour une réembauche."
                : "Saisissez le premier contrat : il sert au planning, à la paie, à la DPAE et aux documents."}
            </p>
            <AddContractForm employeeId={e.id} />
          </div>
        ) : (
          <p className="text-sm text-muted">Aucun contrat en cours.</p>
        )}
      </Section>

      <Section icon={<History />} title="Tous les contrats et avenants">
        {!contracts.length ? (
          <EmptyRows title="Aucun contrat saisi" />
        ) : (
          <ol className="space-y-6">
            {chains.map(({ root, versions }) => (
              <li key={root.id} className="space-y-4">
                {[...versions].reverse().map((v) => {
                  const i = versions.indexOf(v);
                  return (
                    <div key={v.id}>
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <p className="flex items-center gap-3">
                          <span
                            aria-hidden
                            className="grid h-10 w-9 place-items-center rounded-btn bg-surface-2 text-muted"
                          >
                            <FileText className="h-4 w-4" />
                          </span>
                          <span>
                            <span className="block text-xs text-muted">{longDay(v.startDate)}</span>
                            <span className="text-sm text-fg">{i === 0 ? "Nouveau contrat" : `Avenant n° ${i}`}</span>
                            {v.id === current?.id && (
                              <Badge tone="success" className="ml-2">
                                En cours
                              </Badge>
                            )}
                          </span>
                        </p>
                        <span className="flex gap-3">
                          {canManage && (
                            <Link
                              href={`${base}&fenetre=corriger&contrat=${v.id}`}
                              scroll={false}
                              className="text-xs font-semibold text-muted hover:text-accent hover:underline"
                              data-correct-link
                            >
                              Corriger la saisie
                            </Link>
                          )}
                          <Link
                            href={`${base}&fenetre=detail&contrat=${v.id}`}
                            scroll={false}
                            className="text-xs font-semibold text-accent hover:underline"
                          >
                            Afficher le détail
                          </Link>
                        </span>
                      </div>
                      <div className="ml-12">
                        <KeyValues rows={contractRows(v, root.startDate, canSeePay)} />
                      </div>
                    </div>
                  );
                })}
                <div className="ml-12">
                  <DpaeBlock contract={root} canManage={editable} today={today} overview={dpae.get(root.id) ?? null} />
                </div>
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section
        id="mutuelle"
        icon={<ShieldPlus />}
        title="Mutuelle"
        action={
          editable ? (
            <Link href={`${base}&fenetre=mutuelle`} scroll={false} className={pillButton}>
              Ajouter une mutuelle ou une dispense
            </Link>
          ) : undefined
        }
      >
        <nav aria-label="Période de la mutuelle" className="mb-4 inline-flex rounded-full bg-surface-2 p-1">
          {(
            [
              ["en_cours", "Contrat en cours"],
              ["futur", "Contrat futur"],
              ["passe", "Contrat passé"],
            ] as const
          ).map(([k, l]) => (
            <Link
              key={k}
              href={`${base}&mutuelle=${k}#mutuelle`}
              scroll={false}
              aria-current={period === k ? "page" : undefined}
              className={cn(
                "rounded-full px-4 py-2 text-sm",
                period === k ? "bg-surface font-semibold text-fg shadow-xs" : "font-medium text-muted hover:text-fg",
              )}
            >
              {l}
            </Link>
          ))}
        </nav>
        <div className="overflow-x-auto">
          <PhoneTable className={softTable}>
            <thead>
              <tr>
                <th>Contrat de travail</th>
                <th>Mutuelle</th>
                <th>Cotisation mensuelle</th>
                <th>Période de couverture</th>
                {editable && (
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {covShown.map((c) => (
                <tr key={c.id}>
                  <td className="font-medium">{contractLabel(c.contractId)}</td>
                  <td>
                    {c.kind === "dispense" ? (
                      <>
                        <Badge tone="warning">Dispense</Badge>
                        <span className="mt-1 block text-xs text-muted">
                          {DISPENSE_REASONS.find((r) => r.code === c.dispenseReason)?.label}
                        </span>
                      </>
                    ) : (
                      c.insurer
                    )}
                  </td>
                  <td className="num text-xs">
                    {c.kind === "dispense" ? (
                      "-"
                    ) : c.employerShare || c.employeeShare ? (
                      <>
                        Employeur : {eur(c.employerShare) ?? "Non renseigné"}
                        <br />
                        Salarié : {eur(c.employeeShare) ?? "Non renseigné"}
                      </>
                    ) : (
                      <span className="text-muted">
                        {canManage || canSeePay ? "Non renseigné" : "Réservé à la paie"}
                      </span>
                    )}
                  </td>
                  <td className="text-xs">
                    du {day(c.startDate)}
                    {c.endDate ? ` au ${day(c.endDate)}` : ""}
                  </td>
                  {editable && (
                    <td className="text-right">
                      <div className="flex flex-wrap items-start gap-1.5 md:justify-end">
                        {periodOf(c, today) === "en_cours" && c.endDate !== today && (
                          <EndForm
                            id={c.id}
                            action={endCoverageAction}
                            startDate={c.startDate}
                            endDate={c.endDate}
                            today={today}
                          />
                        )}
                        <ActionForm
                          action={deleteCoverageAction}
                          hidden={{ id: c.id }}
                          submit="Supprimer"
                          confirm="Supprimer cette ligne de mutuelle, y compris pour les mois passés ? Pour un changement de mutuelle, utilisez « Arrêter »."
                          className="space-y-0"
                          buttonClass={iconBtn}
                        />
                      </div>
                    </td>
                  )}
                </tr>
              ))}
              {!covShown.length && period === "en_cours" && current && (
                <tr>
                  <td className="font-medium">
                    {contractKindLabel(current.kind)}
                    <span className="block text-xs text-muted">du {day(rootOf(current).startDate)}</span>
                  </td>
                  <td className="text-muted">Non renseigné</td>
                  <td className="text-muted">Non renseigné</td>
                  <td className="text-muted">Non renseigné</td>
                  {editable && <td />}
                </tr>
              )}
            </tbody>
          </PhoneTable>
          {!covShown.length && !(period === "en_cours" && current) && (
            <EmptyRows
              title={
                period === "futur"
                  ? "Aucune couverture à venir"
                  : period === "passe"
                    ? "Aucune couverture passée"
                    : "Aucun contrat en cours"
              }
            />
          )}
        </div>
      </Section>

      <Section
        id="transport"
        icon={<Bus />}
        title="Indemnités de transport mensuelles"
        action={
          editable ? (
            <Link href={`${base}&fenetre=transport`} scroll={false} className={pillButton}>
              <Plus className="h-4 w-4" aria-hidden /> Ajouter
            </Link>
          ) : undefined
        }
      >
        <div className="overflow-x-auto">
          <PhoneTable className={softTable}>
            <thead>
              <tr>
                <th>Nom du dispositif</th>
                <th>Montant mensuel pris en charge par l&apos;employeur</th>
                <th>Période d&apos;application</th>
                <th>État du dispositif</th>
                {editable && (
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {transports.map((t) => {
                const p = periodOf(t, today);
                return (
                  <tr key={t.id}>
                    <td className="font-medium">
                      {t.label || transportLabel(t.kind)}
                      {t.label && <span className="block text-xs text-muted">{transportLabel(t.kind)}</span>}
                    </td>
                    <td className={t.monthlyAmount ? "num" : "text-xs text-muted"}>
                      {eur(t.monthlyAmount) ?? "Réservé à la paie"}
                    </td>
                    <td className="text-xs">
                      du {day(t.startDate)}
                      {t.endDate ? ` au ${day(t.endDate)}` : ""}
                    </td>
                    <td>
                      <Badge tone={p === "en_cours" ? "success" : p === "futur" ? "info" : "neutral"}>
                        {p === "en_cours" ? "En cours" : p === "futur" ? "À venir" : "Terminé"}
                      </Badge>
                    </td>
                    {editable && (
                      <td className="text-right">
                        <div className="flex flex-wrap items-start gap-1.5 md:justify-end">
                          {periodOf(t, today) === "en_cours" && t.endDate !== today && (
                            <EndForm
                              id={t.id}
                              action={endTransportAction}
                              startDate={t.startDate}
                              endDate={t.endDate}
                              today={today}
                            />
                          )}
                          <ActionForm
                            action={deleteTransportAction}
                            hidden={{ id: t.id }}
                            submit="Supprimer"
                            confirm="Supprimer cette indemnité, y compris des mois passés ? Pour l'arrêter sans toucher au passé, utilisez « Arrêter »."
                            className="space-y-0"
                            buttonClass={iconBtn}
                          />
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </PhoneTable>
          {!transports.length && <EmptyRows title="Aucune indemnité de transport" />}
        </div>
      </Section>

      {detail && (
        <Drawer title={`Contrat de ${e.firstName.toUpperCase()}`} closeHref={base}>
          <p className="mb-3 text-xs font-medium uppercase tracking-wide text-muted">Contrat</p>
          <LockedField label="Type de contrat" value={contractKindLabel(detail.kind)} />
          <LockedField label="Mesure du temps de travail" value={measure(detail)} required />
          <LockedField label="Date de début de contrat" value={day(detail.startDate)} required />
          {detail.endDate && <LockedField label="Date de fin" value={day(detail.endDate)} />}
          {detail.trialEndDate && (
            <LockedField
              label="Fin de la période d'essai"
              value={`${day(renewedEnd ?? detail.trialEndDate)}${renewedEnd ? " (renouvelée)" : ""}`}
            />
          )}
          <LockedField label="Durée hebdomadaire" value={detail.weeklyHours ? `${num(detail.weeklyHours)} h` : null} />
          <LockedField label="Rémunération brute" value={pay(detail, canSeePay)} />
          {detail.partTimeSchedule && <LockedField label="Répartition par jour" value={detail.partTimeSchedule} />}
          {detail.kind === "stage" && (
            <LockedField
              label="Tuteur et lieu du stage"
              value={[detail.internTutor, detail.internPlace].filter(Boolean).join(" · ") || null}
            />
          )}
          {detail.cddReason && (
            <LockedField
              label="Motif du CDD"
              value={`${CDD_REASONS.find((r) => r.code === detail.cddReason)?.label ?? detail.cddReason}${detail.replacedPerson ? ` : ${detail.replacedPerson}` : ""}`}
            />
          )}
          <p className="mb-3 mt-6 text-xs font-medium uppercase tracking-wide text-muted">Emploi et qualification</p>
          <LockedField label="Intitulé de l'emploi" value={detail.position} />
          <LockedField
            label="Classification (convention HCR)"
            value={detail.level ? `Niveau ${detail.level}${detail.step ? `, échelon ${detail.step}` : ""}` : null}
          />
          <LockedField label="Catégorie" value={categoryLabel(detail.category)} required />
          <LockedField
            label="Avantage repas"
            value={MEAL_BENEFITS.find((m) => m.code === detail.mealBenefit)?.label ?? null}
          />
          <p className="mb-3 mt-6 text-xs font-medium uppercase tracking-wide text-muted">Rattachement</p>
          <LockedField label="Version" value={detail.amendsId ? "Avenant" : "Contrat initial"} />
          <p className="mt-6 text-xs text-muted">
            Les champs sont verrouillés : pour les modifier, utilisez « Déclarer un changement » (avenant ou
            rectification) depuis le contrat en cours.
          </p>
        </Drawer>
      )}

      {win === "changement" &&
        current &&
        editable &&
        (sp.choix !== "avenant" && sp.choix !== "rectifier" ? (
          <Modal title="Déclarer un changement" closeHref={base}>
            <form method="get" action={`/equipe/${e.id}`} className="space-y-3">
              <input type="hidden" name="onglet" value="contrats" />
              <input type="hidden" name="fenetre" value="changement" />
              <p className="text-sm text-fg">Le changement sur le contrat nécessite-t-il un avenant ?</p>
              <label className="flex cursor-pointer gap-3 rounded-2xl border border-border p-4 has-[:checked]:border-accent has-[:checked]:ring-2 has-[:checked]:ring-accent-soft">
                <input type="radio" name="choix" value="avenant" defaultChecked className="mt-1" />
                <span>
                  <span className="block text-sm font-semibold">Créer un avenant</span>
                  <span className="text-xs text-muted">
                    L&apos;avenant est nécessaire en cas de modification d&apos;une information essentielle telle que le
                    type de contrat, le temps de travail, la rémunération, la qualification ou le poste. Il prend effet
                    à la date choisie.
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer gap-3 rounded-2xl border border-border p-4 has-[:checked]:border-accent has-[:checked]:ring-2 has-[:checked]:ring-accent-soft">
                <input type="radio" name="choix" value="rectifier" className="mt-1" />
                <span>
                  <span className="block text-sm font-semibold">Rectifier des informations du contrat</span>
                  <span className="block text-xs text-muted">
                    Les informations non essentielles peuvent être corrigées sans avenant (intitulé du poste,
                    classification, avantage repas…).
                  </span>
                  <span className="mt-1 block text-xs text-muted">
                    Important : toute modification s&apos;applique rétroactivement. Pour fixer une date d&apos;effet
                    précise, créez plutôt un avenant.
                  </span>
                </span>
              </label>
              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  className="inline-flex h-10 items-center rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong"
                >
                  Suivant
                </button>
              </div>
            </form>
          </Modal>
        ) : sp.choix === "avenant" ? (
          <Modal title="Créer un avenant" closeHref={base} wide>
            <AddContractForm employeeId={e.id} amends={{ id: current.id, values: current }} />
          </Modal>
        ) : (
          <Modal title="Rectifier des informations du contrat" closeHref={base} wide>
            <ActionForm
              action={rectifyContractAction}
              hidden={{ employeeId: e.id, contractId: current.id }}
              submit="Enregistrer la rectification"
              className="space-y-4"
              buttonClass="inline-flex h-10 items-center rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
            >
              <OpenedSince />
              <div className="grid gap-3 sm:grid-cols-2">
                <RectifyPositionFields
                  initial={{
                    position: current.position,
                    level: current.level,
                    step: current.step,
                    category: current.category,
                  }}
                />
                <div>
                  <Label htmlFor="r-measure" required>
                    Mesure du temps de travail
                  </Label>
                  <Select id="r-measure" name="timeMeasure" defaultValue={current.timeMeasure}>
                    <option value="heures">Heures</option>
                    <option value="jours">Jours (forfait, cadre autonome)</option>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="r-meal">Avantage repas</Label>
                  <Select id="r-meal" name="mealBenefit" defaultValue={current.mealBenefit ?? ""}>
                    <option value="">—</option>
                    {MEAL_BENEFITS.map((m) => (
                      <option key={m.code} value={m.code}>
                        {m.label}
                      </option>
                    ))}
                  </Select>
                </div>
                {current.kind === "cdd" && (
                  <>
                    <div>
                      <Label htmlFor="r-cdd">Motif du CDD</Label>
                      <Select id="r-cdd" name="cddReason" defaultValue={current.cddReason ?? ""}>
                        <option value="">—</option>
                        {CDD_REASONS.map((m) => (
                          <option key={m.code} value={m.code}>
                            {m.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="r-repl">Personne remplacée</Label>
                      <Input
                        id="r-repl"
                        name="replacedPerson"
                        defaultValue={current.replacedPerson ?? ""}
                        maxLength={120}
                      />
                    </div>
                  </>
                )}
                {["cdi", "cdd", "saisonnier"].includes(current.kind) &&
                  current.weeklyHours &&
                  Number(current.weeklyHours) < 35 && (
                    <div className="sm:col-span-2">
                      <Label htmlFor="r-pts">Répartition par jour (temps partiel)</Label>
                      <Input
                        id="r-pts"
                        name="partTimeSchedule"
                        defaultValue={current.partTimeSchedule ?? ""}
                        maxLength={300}
                        placeholder="Ex. mardi au samedi, 4 h par jour, de 11 h à 15 h"
                      />
                    </div>
                  )}
                {current.kind === "stage" && (
                  <>
                    <div>
                      <Label htmlFor="r-tutor">Tuteur du stage</Label>
                      <Input id="r-tutor" name="internTutor" defaultValue={current.internTutor ?? ""} maxLength={120} />
                    </div>
                    <div>
                      <Label htmlFor="r-place">Lieu de présence</Label>
                      <Input
                        id="r-place"
                        name="internPlace"
                        defaultValue={current.internPlace ?? ""}
                        maxLength={200}
                        placeholder="Vide = cet établissement"
                      />
                    </div>
                  </>
                )}
                <div className="sm:col-span-2">
                  <Label htmlFor="r-reason" required>
                    Motif de la rectification
                  </Label>
                  <Input
                    id="r-reason"
                    name="reason"
                    maxLength={500}
                    placeholder="Ex. faute de frappe dans l'intitulé du poste"
                  />
                </div>
              </div>
              <p className="text-xs text-muted">
                Type de contrat, dates, durée du travail et rémunération se modifient par un avenant. La rectification
                est rétroactive : l&apos;avant et l&apos;après sont inscrits au journal ; un mois clôturé doit
                d&apos;abord être rouvert.
              </p>
            </ActionForm>
          </Modal>
        ))}

      {win === "nouveau" && current && real?.endDate && canManage && (
        <Modal title="Nouveau contrat" closeHref={base}>
          <p className="mb-4 text-sm text-muted">
            Le contrat en cours se termine le {day(real.endDate)}. Le nouveau contrat commence après cette date.
          </p>
          <AddContractForm employeeId={e.id} />
        </Modal>
      )}
      {win === "corriger" && target && canManage && (
        <Modal
          title={target.amendsId ? "Corriger la saisie de l'avenant" : "Corriger la saisie du contrat"}
          closeHref={base}
          wide
        >
          <CorrectContractForm
            employeeId={e.id}
            contract={{ id: target.id, values: target }}
            isAmendment={!!target.amendsId}
            hasNext={!isLast(target)}
          />
        </Modal>
      )}
      {win === "supprimer" && target && canManage && (
        <Modal
          title={target.amendsId ? "Supprimer l'avenant saisi par erreur" : "Supprimer le contrat saisi par erreur"}
          closeHref={base}
        >
          {isLast(target) ? (
            <ActionForm
              action={deleteContractAction}
              hidden={{ employeeId: e.id, contractId: target.id }}
              submit="Supprimer"
              className="space-y-3"
              confirm="Supprimer définitivement cette saisie ? Elle reste inscrite au journal."
              buttonClass="inline-flex h-10 items-center rounded-full bg-danger px-5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
            >
              <p className="text-sm text-muted">
                {target.amendsId
                  ? "La version précédente retrouve sa date de fin d'origine."
                  : "Seulement un contrat jamais signé et sans DPAE enregistrée."}{" "}
                Pour un contrat réel qui s&apos;arrête, utilisez plutôt « Terminer le contrat ».
              </p>
              <div>
                <Label htmlFor="del-reason" required>
                  Motif
                </Label>
                <Input id="del-reason" name="reason" maxLength={500} placeholder="Ex. contrat saisi en double" />
              </div>
            </ActionForm>
          ) : (
            <p className="text-sm text-muted">Supprimez d&apos;abord l&apos;avenant qui suit.</p>
          )}
        </Modal>
      )}
      {win === "terminer" && current && editable && (
        <Modal title="Terminer le contrat" closeHref={base}>
          <div className="mb-4 space-y-2">
            <Alert
              tone="info"
              title={`${name} n'apparaîtra plus sur les plannings au-delà de la date de fin de son contrat.`}
            />
            {e.userId && (
              <Alert
                tone="info"
                title={`${name} a un accès ALTAIR : il est retiré à la sortie des effectifs, avec son code de pointeuse. Ses documents restent conservés.`}
              />
            )}
          </div>
          <EndContractForm contractId={current.id} reasons={END_REASONS} defaultDate={current.endDate ?? undefined} />
        </Modal>
      )}

      {win === "mutuelle" && editable && (
        <Modal title="Ajouter une mutuelle ou une dispense" closeHref={`${base}#mutuelle`} wide>
          <CoverageForm employeeId={e.id} contracts={options} reasons={DISPENSE_REASONS} today={today} />
        </Modal>
      )}

      {win === "transport" && editable && (
        <Modal title="Ajouter une indemnité de transport" closeHref={`${base}#transport`}>
          <ActionForm
            action={addTransportAction}
            hidden={{ employeeId: e.id }}
            submit="Ajouter"
            className="space-y-4"
            buttonClass="inline-flex h-10 items-center rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
          >
            <div>
              <Label htmlFor="t-kind" required>
                Dispositif
              </Label>
              <Select id="t-kind" name="kind" defaultValue="transports_publics">
                {TRANSPORT_KINDS.map((k) => (
                  <option key={k.code} value={k.code}>
                    {k.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="t-label">Nom (facultatif)</Label>
              <Input id="t-label" name="label" maxLength={120} placeholder="Ex. Navigo mensuel" />
            </div>
            <div>
              <Label htmlFor="t-amount" required>
                Montant mensuel pris en charge par l&apos;employeur (€)
              </Label>
              <Input id="t-amount" name="monthlyAmount" inputMode="decimal" />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="t-start" required>
                  À partir du
                </Label>
                <Input id="t-start" name="startDate" type="date" defaultValue={today} />
              </div>
              <div>
                <Label htmlFor="t-end">Jusqu&apos;au (facultatif)</Label>
                <Input id="t-end" name="endDate" type="date" />
              </div>
            </div>
            <p className="text-xs text-muted">
              L&apos;abonnement de transports publics est pris en charge au moins à 50 % (article L3261-2 du Code du
              travail). Le montant est à reporter dans le logiciel de paie : ALTAIR ne le transmet pas.
            </p>
          </ActionForm>
        </Modal>
      )}
    </div>
  );
}

/** DPAE du contrat initial (ADR-094) : constat sur ce qui est enregistré dans ALTAIR, sans délai légal. */
export function DpaeBlock({
  contract,
  canManage,
  today,
  overview: o,
}: {
  contract: {
    id: string;
    startDate: string;
    hireTime: string | null;
    dpaeStatus: string | null;
    dpaeDeclaredOn: string | null;
    dpaeReference: string | null;
    dpaeNote: string | null;
  };
  canManage: boolean;
  today: string;
  overview: DpaeOverview | null;
}) {
  const st = dpaeState(contract, today);
  const btn =
    "inline-flex h-8 items-center rounded-btn bg-accent px-3 text-xs font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50";
  return (
    <div
      id={st.startsWith("non_enregistree") ? "dpae" : undefined}
      className="mb-2 scroll-mt-24 rounded-xl border border-border bg-surface-2/60 px-4 py-3 text-xs"
      data-dpae={st}
    >
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium">DPAE</span>
        <Badge
          className="max-w-full !whitespace-normal"
          tone={
            st === "enregistree"
              ? "success"
              : st === "non_concernee_declaree"
                ? "info"
                : st === "non_enregistree_contrat_commence"
                  ? "warning"
                  : "neutral"
          }
        >
          {DPAE_STATE_LABEL[st]}
        </Badge>
        {contract.dpaeDeclaredOn && <span className="text-muted">le {day(contract.dpaeDeclaredOn)}</span>}
        {contract.dpaeReference && <span className="text-muted">· n° {contract.dpaeReference}</span>}
        {contract.dpaeNote && <span className="text-muted">· {contract.dpaeNote}</span>}
        {o?.receipt && (
          <a href={`/fichiers/${o.receipt.id}`} target="_blank" rel="noopener" className="text-accent hover:underline">
            Accusé de réception
          </a>
        )}
        {o?.prepared && (
          <a href={`/fichiers/${o.prepared.id}`} target="_blank" rel="noopener" className="text-accent hover:underline">
            DPAE préparée le {o.prepared.createdAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}
          </a>
        )}
      </p>
      {o && o.notApplicable && <p className="mt-1 text-muted">{o.notApplicable}</p>}
      {o?.lastSend && (
        <p className="mt-1 text-muted" data-dpae-envoi={o.lastSend.result}>
          {o.lastSend.test ? "Essai envoyé" : "Envoyée à l'URSSAF"} le{" "}
          {o.lastSend.at.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}
          {o.lastSend.fluxId ? ` (flux ${o.lastSend.fluxId})` : ""} :{" "}
          {o.lastSend.result === "en_attente"
            ? "accusé de réception en attente, il se rangera seul dans le dossier."
            : o.lastSend.result === "enregistree"
              ? o.lastSend.test
                ? "essai conforme."
                : "accusé reçu et rangé dans le dossier."
              : `non enregistrée${o.lastSend.detail ? ` (${o.lastSend.detail})` : ""}.`}
        </p>
      )}
      {o &&
        !o.notApplicable &&
        canManage &&
        st !== "enregistree" &&
        st !== "non_concernee_declaree" &&
        !(o.lastSend && !o.lastSend.test && o.lastSend.result === "en_attente") && (
          <div className="mt-2 space-y-2" data-dpae-envoyer>
            {o.transport.mode !== "api" ? (
              <p className="text-muted">{o.transport.reason}</p>
            ) : o.xmlMissing.length > 0 ? (
              <div className="rounded-lg border border-border bg-surface p-3">
                <p className="mb-1 font-medium">Pour envoyer la DPAE, complétez :</p>
                <ul className="list-disc pl-4">
                  {o.xmlMissing.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <ActionForm
                action={sendDpaeAction}
                hidden={{ contractId: contract.id }}
                submit={o.transport.test ? "Envoyer la DPAE (essai)" : "Envoyer la DPAE"}
                pending="Envoi à l'URSSAF…"
                buttonClass={btn}
                confirm={
                  o.transport.test
                    ? "Envoyer une DPAE d'essai à l'URSSAF ? Aucune embauche ne sera enregistrée."
                    : "Envoyer la DPAE à l'URSSAF maintenant ? C'est la vraie déclaration d'embauche."
                }
                className="flex flex-wrap items-end gap-2 space-y-0"
              >
                <div>
                  <Label htmlFor={`dpae-h-${contract.id}`} required>
                    Heure d&apos;embauche
                  </Label>
                  <Input
                    id={`dpae-h-${contract.id}`}
                    name="hireTime"
                    type="time"
                    required
                    defaultValue={contract.hireTime ?? ""}
                    className="h-8 w-28"
                  />
                </div>
              </ActionForm>
            )}
            {o.transport.mode === "api" && o.missing.some((x) => x.startsWith("Numéro de sécurité sociale")) && (
              <p className="text-muted">
                Numéro de sécurité sociale non renseigné : la DPAE part avec la date et le lieu de naissance.
              </p>
            )}
          </div>
        )}
      {canManage && (
        <details className="mt-2">
          <summary className="cursor-pointer font-medium text-accent hover:underline">
            Saisir à la main ou corriger
          </summary>
          <ActionForm
            // Page rafraîchie avec une autre DPAE : les cases repartent de ce qui est enregistré, comme `dpaeVue`.
            key={dpaeVue(contract)}
            action={recordDpaeAction}
            hidden={{ contractId: contract.id, dpaeVue: dpaeVue(contract) }}
            submit="Enregistrer"
            className="mt-2 space-y-2"
            buttonClass="inline-flex h-8 items-center rounded-btn bg-accent px-3 text-xs font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <Label htmlFor={`dpae-s-${contract.id}`}>État</Label>
                <Select id={`dpae-s-${contract.id}`} name="status" defaultValue={contract.dpaeStatus ?? ""}>
                  <option value="">Non renseignée</option>
                  <option value="enregistree">DPAE enregistrée</option>
                  <option value="non_concernee_declaree">Non concerné (déclaration de l&apos;établissement)</option>
                </Select>
              </div>
              <div>
                <Label
                  htmlFor={`dpae-d-${contract.id}`}
                  aide="Le jour où l'embauche a été déclarée à l'URSSAF. La déclaration se fait toujours avant le début du travail."
                >
                  Date de la DPAE
                </Label>
                <Input
                  id={`dpae-d-${contract.id}`}
                  name="declaredOn"
                  type="date"
                  max={today}
                  defaultValue={contract.dpaeDeclaredOn ?? ""}
                />
              </div>
              <div>
                <Label
                  htmlFor={`dpae-r-${contract.id}`}
                  aide="Le numéro écrit sur l'accusé de réception envoyé par l'URSSAF après la déclaration."
                >
                  N° d&apos;accusé (facultatif)
                </Label>
                <Input
                  id={`dpae-r-${contract.id}`}
                  name="reference"
                  maxLength={40}
                  defaultValue={contract.dpaeReference ?? ""}
                />
              </div>
              <div>
                <Label htmlFor={`dpae-n-${contract.id}`}>Motif ou note</Label>
                <Input
                  id={`dpae-n-${contract.id}`}
                  name="note"
                  maxLength={300}
                  defaultValue={contract.dpaeNote ?? ""}
                  placeholder="Obligatoire pour « non concerné »"
                />
              </div>
            </div>
            <p className="text-xs text-muted">
              ALTAIR ne transmet rien à l&apos;URSSAF et n&apos;indique aucun délai : il garde la trace de ce que vous
              avez fait. Chaque correction est inscrite au journal.
            </p>
          </ActionForm>
        </details>
      )}
    </div>
  );
}
