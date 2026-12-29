import { rangerParNom } from "@/lib/format/ordre";
import { Ensuite } from "@/components/ui/ensuite";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { and, asc, eq, isNull } from "drizzle-orm";
import { Printer } from "lucide-react";
import { db, schema } from "@/lib/db/pool";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { stoppedFirst } from "@/lib/admin/accidents";
import { TOPICS, WORKS_TOPIC } from "@/lib/admin/registers";
import { reportToDeposit } from "@/lib/administratif/piece-action";
import {
  ACCIDENT_NOTE,
  deviceLabel,
  dueAfterRepair,
  CONTROL_CHOICES,
  EXTINGUISHER_YEARS,
  oldExtinguisher,
  resultLabel,
  safetyTrainingLabel,
  shortNote,
} from "@/lib/admin/safety";
import { guestStaff } from "@/lib/services/administratif/administratif-registre-accidents";
import { retiredSafetyDevices } from "@/lib/services/administratif/administratif-registre-equipements";
import { safetyRegister, type SafetyRegister } from "@/lib/services/administratif/administratif-registre";
import {
  supplierVigilance,
  workGear,
  type SupplierVigilance,
  type WorkGear,
} from "@/lib/services/administratif/administratif-remises";
import {
  departedEmployees,
  safetyTrainings,
  type SafetyTrainingRow,
} from "@/lib/services/administratif/administratif-formations";
import { safetyArrivals, type Arrival } from "@/lib/services/administratif/administratif-arrivees";
import { fireInstructions } from "@/lib/services/compliance/compliance-postings";
import { safetyPoints, type SafetyReminder } from "@/lib/services/administratif/administratif-securite";
import { viewOf } from "@/lib/modules/packs";
import { AddFold, rowActions } from "@/components/ui/add-fold";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState } from "@/components/ui/primitives";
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
  declareAccidentAction,
  eraseAccidentsAction,
  cancelTrainingAction,
  restoreAccidentAction,
  restoreDeviceAction,
  restoreEntryAction,
  restoreTrainingAction,
} from "./actions";
import {
  AccidentCorrect,
  AccidentFields,
  CancelRow,
  DeviceEdit,
  DeviceFields,
  EntryCorrect,
  ReportResult,
  EntryFields,
  GearCorrect,
  GearReturn,
  GearForm,
  PeopleProvider,
  TrainingCorrect,
  TrainingForm,
  VigilanceForm,
} from "./row-forms";
import { quiet, small } from "./styles";

export const metadata: Metadata = { title: "Administratif · Registre de sécurité" };
const fr = (iso: string) => iso.split("-").reverse().join("/");
const DUE = {
  expired: { tone: "danger", label: "À refaire" },
  soon: { tone: "warning", label: "Bientôt" },
  never: { tone: "neutral", label: "Jamais noté" },
  ok: { tone: "success", label: "À jour" },
  none: { tone: "neutral", label: "Sans échéance" },
} as const;

/** Ligne annulée par erreur : la remettre évite de tout ressaisir. */
/** Un même bouton répété dans une liste dit au lecteur d'écran de quelle ligne il parle (C06-172). */
function Of({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      {children}
      <span className="sr-only"> : {name}</span>
    </>
  );
}

function Restore({ id, action, name }: { id: string; action: typeof restoreEntryAction; name: string }) {
  return (
    <ActionForm
      action={action}
      hidden={{ id }}
      submit={<Of name={name}>Remettre au registre</Of>}
      buttonClass={small}
      confirm="Remettre cette ligne au registre ? Elle comptera de nouveau dans le suivi."
    />
  );
}

function EntryForm({
  kind,
  est,
  today,
  topic,
  due,
}: {
  kind: "controle" | "exercice_incendie";
  est: string;
  today: string;
  topic: string;
  due?: string;
}) {
  return (
    <ActionForm
      key={topic}
      action={addEntryAction}
      hidden={{ establishmentId: est, kind }}
      submit="Ajouter au registre"
      reset
      uneFois
    >
      <EntryFields kind={kind} today={today} topic={topic} due={due} />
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

/**
 * Tous les rappels de sécurité du restaurant, chacun vers son geste. L'accueil en nomme trois et la cloche quatre : « N autres
 * points » menait au dossier de la commission, qui n'en montrait presque aucun (C06-173).
 */
function TodoCard({ points }: { points: SafetyReminder[] }) {
  if (!points.length) return null;
  return (
    <Card className="mb-5 scroll-mt-24" id="a-faire" data-safety-todo>
      <CardTitle hint="Les mêmes points qu'à l'accueil et dans la cloche">À faire ({points.length})</CardTitle>
      <LongList
        first={5}
        rows={points.map((x) => (
          <li key={x.key} className="flex items-center justify-between gap-3 py-2.5 text-sm" data-todo-point={x.key}>
            <div className="min-w-0">
              <p className="break-words font-medium">{x.label}</p>
              <p className="break-words text-xs text-muted">{x.detail.charAt(0).toUpperCase() + x.detail.slice(1)}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {x.late && <Badge tone="danger">En retard</Badge>}
              <a
                href={x.href}
                aria-label={`${x.action} : ${x.label}`}
                className="inline-flex min-h-6 items-center px-2 text-xs font-medium text-accent hover:underline pointer-coarse:min-h-11"
              >
                {x.action}
              </a>
            </div>
          </li>
        ))}
      />
    </Card>
  );
}

function DueCard({
  due,
  est,
  deposit,
  children,
}: {
  due: SafetyRegister["due"];
  /** Établissement quand la personne peut déposer un document, sinon null. */
  deposit: string | null;
  /** Établissement quand la personne peut noter, sinon null. */
  est: string | null;
  children?: ReactNode;
}) {
  return (
    <Card className="mb-5" data-safety-due>
      <CardTitle hint="Dates proposées, à faire valider par un professionnel">Où en est-on ?</CardTitle>
      <ul className="divide-y divide-border">
        {[...due]
          .sort((a, b) => badgeOf(a).rank - badgeOf(b).rank)
          .map((l) => (
            <li
              key={`${l.kind}-${l.key}`}
              className={`flex justify-between gap-3 py-2.5 text-sm ${l.last || l.reworkOn ? "items-start" : "items-center"}`}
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
                {deposit && reportToDeposit(l) && (
                  <Link
                    href={`/administratif/documents?e=${deposit}&piece=${reportToDeposit(l)}#deposer`}
                    aria-label={`Déposer le rapport : ${l.label}`}
                    className="inline-flex min-h-6 items-center text-xs font-medium text-accent hover:underline pointer-coarse:min-h-11"
                    data-deposit-report
                  >
                    Déposer le rapport
                  </Link>
                )}
                {l.reworkOn && (
                  <p className="text-xs text-muted">
                    {l.rework === "non_conforme" ? "Non conforme" : "Réserves"} le {fr(l.reworkOn)} : notez un contrôle
                    « Conforme » une fois le défaut réparé.
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Badge tone={badgeOf(l).tone}>{badgeOf(l).label}</Badge>
                {est && badgeOf(l).rank <= 2 && (
                  <a
                    href={`/administratif/securite?e=${est}&noter=${l.topic}#noter`}
                    aria-label={`Noter : ${l.label}`}
                    className="inline-flex min-h-6 items-center px-2 text-xs font-medium text-accent hover:underline pointer-coarse:min-h-11"
                    data-note-topic={l.topic}
                  >
                    Noter
                  </a>
                )}
              </div>
            </li>
          ))}
      </ul>
      {est && due.some((l) => ["gaz", "hotte"].includes(l.topic) && ["never", "expired"].includes(l.state)) && (
        <p className="mt-2 text-xs text-muted" data-site-ask>
          Pas de gaz, ou pas de hotte ici ?{" "}
          <Link
            href={`/administratif/controles?e=${est}&activite=1`}
            className="inline-flex min-h-6 items-center font-medium text-accent hover:underline pointer-coarse:min-h-11"
          >
            Dites-le dans « Mon activité »
          </Link>
        </p>
      )}
      {children}
    </Card>
  );
}

/** Qui fait quoi pendant une évacuation : écrit une seule fois, sur l'affiche des consignes d'incendie (C06-282). */
function FireCard({
  fire,
  est,
  manage,
}: {
  fire: Awaited<ReturnType<typeof fireInstructions>>;
  est: string;
  manage: boolean;
}) {
  return (
    <Card className="mb-5 scroll-mt-24" id="consignes" data-safety-fire>
      <CardTitle hint="Écrit une seule fois, sur l'affiche des consignes d'incendie">En cas d&apos;incendie</CardTitle>
      <dl className="divide-y divide-border text-sm">
        {fire.lines.map((l) => (
          <div key={l.key} className="py-2" data-fire-line={l.key}>
            <dt className="text-xs text-muted">{l.label}</dt>
            <dd className={`whitespace-pre-line break-words ${l.value ? "font-medium" : "text-muted"}`}>
              {l.value ?? "Donnée manquante"}
            </dd>
            {l.gone && (
              <dd className="mt-1 text-xs text-warning" data-fire-gone>
                {l.gone} n&apos;est plus dans l&apos;équipe : nommez une autre personne, puis réimprimez l&apos;affiche.
              </dd>
            )}
          </div>
        ))}
      </dl>
      {manage && (
        <Link
          href={`/administratif/affichage?e=${est}&modifier=incendie#affiche-incendie`}
          className={linkButton("secondary", "mt-3")}
        >
          {fire.lines.some((l) => !l.value) ? "Compléter l'affiche" : "Modifier l'affiche"}
        </Link>
      )}
    </Card>
  );
}

function DevicesCard({
  r,
  retired,
  est,
  manage,
  today,
}: {
  r: SafetyRegister;
  retired: Awaited<ReturnType<typeof retiredSafetyDevices>>;
  est: string;
  manage: boolean;
  today: string;
}) {
  // Vérifiés mais jamais inscrits : la commission lisait « Aucun moyen de secours » sous un contrôle à jour (C06-195).
  const checked = r.due.find((d) => d.topic === "extincteurs")?.last?.performedOn;
  return (
    <Card className="mb-5 scroll-mt-24" id="moyens" data-safety-devices>
      <CardTitle hint="Extincteurs, alarme, éclairage de sécurité, coupures, secours">
        Moyens de secours ({r.devices.length})
      </CardTitle>
      {r.devices.length ? (
        // Un moyen de secours tient sur une ligne, geste à droite : dix extincteurs prenaient trois écrans de téléphone (C06-439).
        <LongList
          first={5}
          rows={r.devices.map((d) => (
            <li
              key={d.id}
              className="flex flex-wrap items-center justify-between gap-x-4 py-2 text-sm"
              data-device={d.kind}
            >
              <div className="min-w-0 flex-1 basis-40">
                <p className="break-words font-medium">
                  {deviceLabel(d.kind)} <span className="font-normal text-muted">· {d.location}</span>
                </p>
                {(d.detail || d.installedOn) && (
                  <p className="break-words text-xs text-muted">
                    {[d.detail, d.installedOn && `installé le ${fr(d.installedOn)}`].filter(Boolean).join(" · ")}
                  </p>
                )}
              </div>
              {manage && (
                <div className={rowActions}>
                  <DeviceEdit d={d} today={today} />
                </div>
              )}
              {oldExtinguisher(d, today) && (
                <p className="basis-full break-words text-xs text-warning" data-device-old>
                  Plus de {EXTINGUISHER_YEARS} ans : une révision en atelier est prévue au plus tous les{" "}
                  {EXTINGUISHER_YEARS} ans. Une fois faite, écrivez « révisé en {today.slice(0, 4)} » dans la précision,
                  ou la nouvelle date s&apos;il est remplacé.
                </p>
              )}
            </li>
          ))}
        />
      ) : (
        <p className="text-sm text-muted">
          {checked
            ? `Vérification des extincteurs notée le ${fr(checked)}, mais aucun extincteur inscrit : le registre doit dire où ils sont.`
            : "Aucun moyen de secours enregistré."}
        </p>
      )}
      {manage && (
        <div className="mt-3">
          <AddFold label="Ajouter un moyen de secours">
            <ActionForm action={addDeviceAction} hidden={{ establishmentId: est }} submit="Ajouter" reset uneFois>
              <DeviceFields today={today} />
            </ActionForm>
          </AddFold>
        </div>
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

/** Un délai de 48 heures court : le rappel passe avant tout le registre, pas en bas de page au téléphone. */
function DeclareAlert({
  stop,
  establishmentId,
}: {
  stop: SafetyRegister["toDeclare"][number];
  establishmentId: string;
}) {
  if (stop.declared)
    return (
      <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted" data-accident-declared>
        <p>Accident avec arrêt{stop.on ? ` à partir du ${fr(stop.on)}` : ""} : noté comme déclaré.</p>
        <ActionForm
          action={declareAccidentAction}
          hidden={{ id: stop.id, establishmentId, declared: "non" }}
          submit="Remettre le rappel"
          buttonClass={small}
        />
      </div>
    );
  return (
    <div className="mb-5" data-accident-declare>
      <Alert
        tone={stop.late ? "danger" : "warning"}
        title={
          stop.late
            ? `Accident avec arrêt : le délai s'est terminé le ${fr(stop.by.date)} à ${stop.by.time}`
            : `Accident avec arrêt : à déclarer avant le ${fr(stop.by.date)} à ${stop.by.time}`
        }
      >
        <p>
          Un arrêt pour accident du travail ou de trajet{stop.on ? `, à partir du ${fr(stop.on)},` : ""} est noté au
          planning. {stop.late ? "Déclarez-le sans attendre. " : ""}Les 48 heures partent du moment où il a été noté
          ici, sans les dimanches ni les jours fériés : si vous l&apos;avez su plus tôt, le délai finit plus tôt. ALTAIR
          ne fait pas la déclaration.
        </p>
        <div className="mt-2 flex flex-wrap items-start gap-2">
          <a href="https://www.net-entreprises.fr/" target="_blank" rel="noopener" className={linkButton("secondary")}>
            Ouvrir net-entreprises.fr
          </a>
          <ActionForm action={declareAccidentAction} hidden={{ id: stop.id, establishmentId }} submit="C'est déclaré" />
        </div>
      </Alert>
    </div>
  );
}

type Accident = NonNullable<SafetyRegister["accidents"]>[number];

function AccidentRow({ a, today }: { a: Accident; today: string }) {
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
          <Restore id={a.id} action={restoreAccidentAction} name={`accident n° ${a.recordNo}`} />
        </>
      ) : (
        <>
          {a.stopOn && a.declared && (
            <p className="text-xs text-muted" data-accident-stop="declare">
              Suivi d&apos;un arrêt de travail à partir du {fr(a.stopOn)}, noté comme déclaré. Gardez cette ligne.
            </p>
          )}
          {a.stopOn && !a.declared && (
            <div className="my-2" data-accident-stop>
              <Alert tone="warning" title="Cet accident n'est plus bénin">
                Un arrêt de travail est noté à partir du {fr(a.stopOn)}. Déclarez l&apos;accident à la CPAM, si ce
                n&apos;est pas déjà fait, en indiquant qu&apos;il était au registre. Gardez cette ligne.
              </Alert>
            </div>
          )}
          <div className={rowActions}>
            <AccidentCorrect a={a} today={today} />
            <CancelRow id={a.id} of="accident" name={`accident n° ${a.recordNo}`} />
          </div>
        </>
      )}
    </li>
  );
}

/** Restaurant déménagé : ce qui a été contrôlé l'a été dans les anciens locaux (C06-393). */
function MoveAlert({ moved }: { moved: SafetyRegister["moved"] }) {
  if (!moved?.controls.length) return null;
  return (
    <div className="mb-5" data-safety-moved>
      <Alert tone="warning" title="Contrôles notés à votre ancienne adresse">
        <p>
          Adresse changée le {fr(moved.on)}. Demandez les rapports des nouveaux locaux au bailleur, ou faites refaire
          ces contrôles, puis notez-les ici :
        </p>
        <ul className="mt-1 list-disc pl-5">
          {moved.controls.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <p className="mt-1">Relisez aussi l&apos;emplacement des moyens de secours et le point de rassemblement.</p>
      </Alert>
    </div>
  );
}

function AccidentsCard({
  accidents,
  toErase,
  duerpBefore,
  est,
  today,
}: {
  accidents: NonNullable<SafetyRegister["accidents"]>;
  toErase: number;
  duerpBefore: string | null;
  est: string;
  today: string;
}) {
  return (
    <Card id="accidents" className="mb-5 scroll-mt-20" data-safety-accidents>
      <CardTitle hint="Visible seulement par les personnes qui gèrent la conformité">
        Accidents bénins ({accidents.filter((a) => !a.cancelledAt).length})
      </CardTitle>
      <p className="mb-2 text-xs text-muted">{ACCIDENT_NOTE}</p>
      {duerpBefore && (
        <div className="mb-3" data-accident-duerp>
          <Alert tone="info" title="Un accident peut révéler un risque à ajouter">
            <p>
              Un accident du travail a été noté ici ou dans les absences depuis la dernière version du document unique,
              du {fr(duerpBefore)}.
            </p>
            <a href={`/rh/duerp?e=${est}`} className={linkButton("secondary", "mt-2")}>
              Relire le document unique
            </a>
          </Alert>
        </div>
      )}
      {accidents.length > 0 && (
        <>
          {/* Un accident suivi d'un arrêt reste à déclarer : il passe devant, au lieu de rester sous la liste (C06-210). */}
          <PastFold
            empty="Aucun accident en cours."
            rows={stoppedFirst(accidents)}
            past={(a) => !!a.cancelledAt}
            label="Lignes annulées ou corrigées"
            row={(a) => <AccidentRow key={a.id} a={a} today={today} />}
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
      {toErase > 0 && (
        <div className="mt-3" data-accident-erase>
          <Alert
            tone="info"
            title={`${pluriel(toErase, "accident")} à effacer : les 5 ans de conservation sont passés`}
          >
            <p>Le nom, le lieu, le récit et la blessure s&apos;effacent. Le numéro et la date restent.</p>
            <ActionForm
              action={eraseAccidentsAction}
              hidden={{ establishmentId: est }}
              submit="Effacer ces accidents"
              buttonClass={small}
              className="mt-2"
              confirm={`Effacer ${pluriel(toErase, "accident")} pour toujours ? Imprimez d'abord le registre si vous voulez en garder une copie. Cela ne se défait pas.`}
            />
          </Alert>
        </div>
      )}
      <div className="mt-3">
        <AddFold label="Noter un accident bénin">
          <ActionForm
            action={addAccidentAction}
            hidden={{ establishmentId: est }}
            submit="Noter l'accident"
            reset
            uneFois
          >
            <AccidentFields today={today} />
          </ActionForm>
        </AddFold>
      </div>
    </Card>
  );
}

/** Ce qui compte d'abord ; annulé ou remplacé, replié dessous : ces lignes prenaient la place des cinq premières (C06-199). */
function PastFold<T>({
  rows,
  past,
  label,
  empty,
  row,
}: {
  rows: readonly T[];
  past: (r: T) => boolean;
  label: string;
  empty: string;
  row: (r: T) => ReactNode;
}) {
  const now = rows.filter((r) => !past(r)),
    old = rows.filter(past);
  return (
    <>
      {now.length ? <LongList first={5} rows={now.map(row)} /> : <p className="text-sm text-muted">{empty}</p>}
      {old.length > 0 && (
        <details className="mt-1" data-past-rows>
          <summary className={opener}>
            {label} ({old.length})
          </summary>
          <LongList rows={old.map(row)} />
        </details>
      )}
    </>
  );
}

/** Personnes arrivées récemment à qui il manque quelque chose. Réservé à la gestion, comme les noms de la carte. */
function ArrivalNote({ list, children }: { list: readonly Arrival[]; children: ReactNode }) {
  if (!list.length) return null;
  return (
    <div className="mb-3 rounded-lg border border-border bg-surface-2 p-3 text-sm" data-safety-arrivals>
      <p>{children}</p>
      <LongList
        first={5}
        rows={list.map((p) => (
          <li key={p.id} className="break-words py-1.5">
            <span className="font-medium">{p.name}</span>{" "}
            <span className="text-muted">
              {p.from ? `· change d'équipe le ${fr(p.on)}, avant : ${p.from}` : `· arrivée le ${fr(p.on)}`}
              {p.moved && ", depuis un autre de vos restaurants"}
            </span>
          </li>
        ))}
      />
    </div>
  );
}

function GearCard({
  gear,
  est,
  today,
  missing,
}: {
  gear: WorkGear[];
  est: string;
  today: string;
  missing: readonly Arrival[];
}) {
  // Rendu ou annulé : la ligne ne demande plus rien.
  const past = (g: WorkGear) => !!g.cancelledAt || !!g.returnedOn;
  // Suivi par le restaurant où travaille maintenant le salarié : rangé à part, le compte du titre dit ce qui est listé (C06-440).
  const moved = gear.filter((g) => !past(g) && g.movedTo),
    here = gear.filter((g) => past(g) || !g.movedTo);
  const active = here.filter((g) => !past(g));
  const row = (g: WorkGear) => (
    <li key={g.id} className={`py-2.5 text-sm ${past(g) ? "text-muted" : ""}`} data-gear={g.id}>
      <p className="break-words font-medium">
        {g.employeeName ?? "Donnée manquante"} <span className="font-normal text-muted">· {g.title}</span>
      </p>
      <p className="break-words text-xs text-muted">
        {[
          `remis le ${fr(g.performedOn)}${g.notedAt ? ` à ${g.notedAt}` : ""}`,
          g.size && `taille ${g.size}`,
          g.quantity && g.quantity > 1 && `quantité ${g.quantity}`,
          g.nextDueOn && !g.leftOn && !g.returnedOn && !g.movedTo && `à remplacer le ${fr(g.nextDueOn)}`,
          g.returnedOn && !g.cancelledAt && `rendu le ${fr(g.returnedOn)}`,
          g.movedTo && !past(g) && `suivi par ${g.movedTo}, où travaille le salarié`,
          g.leftOn && !past(g) && !g.movedTo && `contrat terminé le ${fr(g.leftOn)}, à récupérer`,
          g.cancelledAt && `annulé le ${fr(todayParis(g.cancelledAt))} : ${g.cancelReason}`,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {g.cancelledAt ? (
        <Restore
          id={g.id}
          action={restoreEntryAction}
          name={`${g.title}, ${g.employeeName ?? "Donnée manquante"}, ${fr(g.performedOn)}`}
        />
      ) : (
        <div className={rowActions}>
          <GearReturn g={g} today={today} />
          {/* Notée dans un autre restaurant : la ligne se corrige et s'annule à son registre. */}
          {!g.returnedOn && !g.notedAt && <GearCorrect g={g} today={today} />}
          {!g.notedAt && (
            <CancelRow
              id={g.id}
              of="entry"
              name={`${g.title}, ${g.employeeName ?? "Donnée manquante"}, ${fr(g.performedOn)}`}
            />
          )}
        </div>
      )}
    </li>
  );
  return (
    <Card className="mb-5 scroll-mt-24" id="equipements" data-safety-gear>
      <CardTitle hint="Chaussures, gants, tabliers : ce que chacun a reçu, à faire signer">
        Équipements remis aux salariés ({active.length})
      </CardTitle>
      <ArrivalNote list={missing}>Le reste de l&apos;équipe est équipé, rien n&apos;est noté pour :</ArrivalNote>
      {gear.length ? (
        <PastFold
          empty="Aucun équipement en cours."
          rows={here}
          past={past}
          label="Équipements rendus ou annulés"
          row={row}
        />
      ) : (
        <p className="text-sm text-muted">Aucun équipement noté.</p>
      )}
      {moved.length > 0 && (
        <details className="mt-1" data-gear-moved>
          <summary className={opener}>Suivis par un autre restaurant ({moved.length})</summary>
          <LongList rows={moved.map(row)} />
        </details>
      )}
      {gear.some((g) => !g.cancelledAt) && (
        <a
          href={`/administratif/securite/equipements?e=${est}`}
          target="_blank"
          rel="noopener"
          className={linkButton("secondary", "mt-2")}
        >
          <Printer className="h-4 w-4" aria-hidden />
          Fiches de remise à signer
        </a>
      )}
      <GearForm est={est} today={today} />
    </Card>
  );
}

function TrainingsCard({
  rows,
  est,
  today,
  missing,
}: {
  rows: SafetyTrainingRow[];
  est: string;
  today: string;
  missing: readonly Arrival[];
}) {
  return (
    <Card className="mb-5 scroll-mt-24" id="formations" data-safety-trainings>
      <CardTitle hint="Secouristes, incendie, habilitation électrique : l'attestation se range dans la fiche du salarié">
        Formations à la sécurité ({rows.filter((r) => !r.cancelled && !r.replaced && !r.leftOn).length})
      </CardTitle>
      <ArrivalNote list={missing}>
        Chaque personne qui arrive ou change de poste reçoit une formation à la sécurité de son poste. Rien n&apos;est
        noté pour :
      </ArrivalNote>
      {rows.length ? (
        <PastFold
          empty="Aucune formation en cours."
          rows={rows}
          past={(r) => r.cancelled || !!r.replaced || !!r.leftOn}
          label="Anciennes formations"
          row={(r) => (
            <li
              key={r.id}
              className={`py-2.5 text-sm ${r.cancelled || r.replaced || r.leftOn ? "text-muted" : ""}`}
              data-training={r.category}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 break-words font-medium">
                  {r.employeeName}{" "}
                  <span className="font-normal text-muted">· {safetyTrainingLabel(r.category, r.title)}</span>
                </p>
                {(r.state === "expired" || r.state === "soon") && (
                  <Badge tone={DUE[r.state].tone}>{r.state === "expired" ? "À renouveler" : "Bientôt"}</Badge>
                )}
              </div>
              <p className="break-words text-xs text-muted">
                {[
                  r.doneOn ? `faite le ${fr(r.doneOn)}` : "Donnée manquante",
                  r.provider,
                  r.validUntil && !r.replaced && !r.leftOn && `à renouveler le ${fr(r.validUntil)}`,
                  r.replaced && "remplacée par une plus récente",
                  r.leftOn && !r.cancelled && `contrat terminé le ${fr(r.leftOn)}`,
                  r.cancelled && "annulée",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <div className={rowActions}>
                {!r.cancelled && <TrainingCorrect t={r} today={today} />}
                <ActionForm
                  action={r.cancelled ? restoreTrainingAction : cancelTrainingAction}
                  hidden={{ id: r.id }}
                  submit={
                    <Of
                      name={`${safetyTrainingLabel(r.category, r.title)}, ${r.employeeName}, ${r.doneOn ? fr(r.doneOn) : "Donnée manquante"}`}
                    >
                      {r.cancelled ? "Remettre au registre" : "Annuler"}
                    </Of>
                  }
                  confirm={r.cancelled ? undefined : "Annuler cette formation ? Vous pourrez la remettre."}
                  buttonClass={r.cancelled ? small : quiet}
                />
              </div>
            </li>
          )}
        />
      ) : (
        <p className="text-sm text-muted">Aucune formation notée.</p>
      )}
      <TrainingForm est={est} today={today} />
    </Card>
  );
}

const VIGILANCE = {
  manquante: { tone: "warning", label: "À demander" },
  echue: { tone: "danger", label: "À redemander" },
  bientot: { tone: "warning", label: "Bientôt" },
  a_jour: { tone: "success", label: "À jour" },
} as const;

function VigilanceCard({ v, est, today }: { v: SupplierVigilance; est: string; today: string }) {
  return (
    <Card className="mb-5 scroll-mt-24" id="vigilance" data-safety-vigilance>
      <CardTitle hint="À partir de 5 000 € HT, à la signature du contrat puis tous les 6 mois. À faire valider par un professionnel">
        Attestations de vigilance URSSAF
      </CardTitle>
      {v.rows.length ? (
        <LongList
          first={5}
          rows={v.rows.map((r) => (
            <li key={r.supplierId} className="py-2.5 text-sm" data-vigilance={r.state}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="break-words font-medium">{r.name}</p>
                  <p className="text-xs text-muted">
                    {r.performedOn
                      ? `Attestation du ${fr(r.performedOn)}${r.elsewhere ? ", notée dans un autre établissement" : ""}${r.dueOn ? `, à redemander le ${fr(r.dueOn)}` : ""}`
                      : "Plus de 5 000 € HT d'achats sur 12 mois, aucune attestation notée"}
                  </p>
                </div>
                <Badge tone={VIGILANCE[r.state].tone}>{VIGILANCE[r.state].label}</Badge>
              </div>
              <div className={rowActions}>
                <VigilanceForm est={est} today={today} supplierId={r.supplierId} name={r.name} />
                {r.entryId && <CancelRow id={r.entryId} of="entry" name={`attestation, ${r.name}`} />}
              </div>
            </li>
          ))}
        />
      ) : (
        <p className="text-sm text-muted">Aucun prestataire au-dessus de 5 000 € HT d&apos;achats sur 12 mois.</p>
      )}
      {v.suppliers.length > 0 && <VigilanceForm est={est} today={today} suppliers={v.suppliers} />}
      <p className="mt-2 text-xs text-muted">
        Le prestataire la télécharge sur le site de l&apos;URSSAF. Rangez le fichier reçu dans Documents.
      </p>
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
  const params = await searchParams;
  const scope = await loadScope(s.ctx, params, { allowAll: false });
  // « Noter » depuis un rappel ou une ligne : le formulaire est ouvert sur le bon contrôle (C06-170).
  const noter = typeof params.noter === "string" ? params.noter : "";
  const isDrill = TOPICS.exercice_incendie.some((t) => t.code === noter);
  const isControl = CONTROL_CHOICES.some((t) => t.code === noter);
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const manage = hasPermission(s.ctx, "compliance.manage");
  const today = todayParis();
  const E = schema.employees;
  const [r, fire, points, people, guests, retired, gear, vigilance, trainings, arrivals] = await Promise.all([
    safetyRegister(s.ctx, est.id, today),
    fireInstructions(s.ctx, est.id),
    safetyPoints(s.ctx, est.id, { rh: viewOf(s.org).packs.includes("rh"), today }),
    manage
      ? db
          .select({ id: E.id, first: E.firstName, last: E.lastName })
          .from(E)
          .where(and(eq(E.organizationId, s.ctx.organizationId), eq(E.establishmentId, est.id), isNull(E.archivedAt)))
          .orderBy(asc(E.lastName))
          .then((l) =>
            rangerParNom(
              l,
              (x) => x.last,
              (x) => x.first,
            ),
          )
      : [],
    manage ? guestStaff(s.ctx, est.id, today) : [],
    manage ? retiredSafetyDevices(s.ctx, est.id) : [],
    manage ? workGear(s.ctx, est.id, today) : [],
    manage ? supplierVigilance(s.ctx, est.id, today) : null,
    manage ? safetyTrainings(s.ctx, est.id, today) : [],
    manage ? safetyArrivals(s.ctx.organizationId, est.id, today, db) : null,
  ]);
  const left = await departedEmployees(
    s.ctx.organizationId,
    people.map((p) => p.id),
    today,
    db,
  );
  // Un accident se note parfois après un départ. Une remise ou une formation, non (C06-205).
  const everyone = people.map((p) => ({
    id: p.id,
    name: `${p.first} ${p.last}${left.has(p.id) ? " (contrat terminé)" : ""}`,
  }));
  const names = everyone.filter((p) => !left.has(p.id));
  // Partis, prêtés ou mutés : ils ont travaillé ici, leur accident s'y inscrit (C06-383, C06-386).
  const injured = [
    ...everyone,
    ...guests.map((p) => ({
      id: p.id,
      name: `${p.first} ${p.last} (${p.here ? "contrat terminé" : "autre restaurant"})`,
    })),
  ];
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
      {/* L'accueil et la cloche mènent ici, pas aux accidents bénins, qui sont le mauvais geste (C06-169). */}
      <div id="a-declarer" className="scroll-mt-20">
        {r.toDeclare.map((stop) => (
          <DeclareAlert key={stop.id} stop={stop} establishmentId={est.id} />
        ))}
      </div>
      <MoveAlert moved={r.moved} />
      <TodoCard points={points} />
      <Ensuite telephone>
        <div className="grid items-start gap-x-5 lg:grid-cols-2">
          <div className="min-w-0">
            <DueCard
              due={r.due}
              est={manage ? est.id : null}
              deposit={hasPermission(s.ctx, "documents.manage") ? est.id : null}
            >
              {manage && (
                <div id="noter" className="mt-3 scroll-mt-24 space-y-2" data-safety-add>
                  <AddFold label="Noter un contrôle ou une visite" open={isControl}>
                    <EntryForm
                      kind="controle"
                      est={est.id}
                      today={today}
                      topic={isControl ? noter : ""}
                      due={dueAfterRepair(
                        r.due.find((l) => l.kind === "controle" && l.topic === noter),
                        today,
                      )}
                    />
                  </AddFold>
                  <AddFold label="Noter un exercice d'évacuation" open={isDrill}>
                    <EntryForm kind="exercice_incendie" est={est.id} today={today} topic={isDrill ? noter : ""} />
                  </AddFold>
                  <AddFold label="Noter des travaux" open={noter === WORKS_TOPIC}>
                    <EntryForm kind="controle" est={est.id} today={today} topic={WORKS_TOPIC} />
                  </AddFold>
                  <p className="text-xs text-muted">Un rapport déposé dans Documents s&apos;ajoute tout seul.</p>
                </div>
              )}
            </DueCard>
            <FireCard fire={fire} est={est.id} manage={manage} />
            <DevicesCard r={r} retired={retired} est={est.id} manage={manage} today={today} />
          </div>
          <div className="min-w-0">
            {r.accidents && (
              <PeopleProvider people={injured}>
                <AccidentsCard
                  accidents={r.accidents}
                  toErase={r.accidentsToErase}
                  duerpBefore={r.duerpBefore}
                  est={est.id}
                  today={today}
                />
              </PeopleProvider>
            )}
            {(names.length > 0 || trainings.length > 0) && (
              <PeopleProvider people={names}>
                <TrainingsCard rows={trainings} est={est.id} today={today} missing={arrivals?.untrained ?? []} />
              </PeopleProvider>
            )}
            {(names.length > 0 || gear.length > 0) && (
              <PeopleProvider people={names}>
                <GearCard gear={gear} est={est.id} today={today} missing={arrivals?.unequipped ?? []} />
              </PeopleProvider>
            )}
            {vigilance && <VigilanceCard v={vigilance} est={est.id} today={today} />}
          </div>
        </div>
        <Card id="historique" className="scroll-mt-24" data-safety-history>
          <CardTitle>Historique ({r.entries.length.toLocaleString("fr-FR")})</CardTitle>
          {!r.entries.length ? (
            <p className="text-sm text-muted">Aucune ligne pour l&apos;instant.</p>
          ) : (
            <PhoneFold label={pluriel(r.entries.length, "ligne")}>
              <LongList
                rows={r.entries.slice(0, 100).map((e) => (
                  <li
                    key={e.id}
                    className={`flex flex-wrap items-start justify-between gap-x-4 py-2.5 text-sm ${e.cancelledAt ? "text-muted" : ""}`}
                    data-entry={e.topic}
                  >
                    <div className="min-w-0 flex-1 basis-60">
                      <p className="break-words font-medium">
                        {fr(e.performedOn)} · {e.title}
                      </p>
                      <p className="break-words text-xs text-muted">
                        {[
                          e.organism,
                          e.participants !== null && pluriel(e.participants, "participant"),
                          e.durationMinutes && `${e.durationMinutes} min`,
                          e.observations && shortNote(e.observations),
                          e.source === "document"
                            ? `rapport dans Documents${e.result ? "" : ", résultat non noté"}`
                            : `noté par ${e.by}`,
                          e.cancelledAt && `annulé le ${fr(todayParis(e.cancelledAt))} : ${e.cancelReason}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {e.observations && shortNote(e.observations) !== e.observations && (
                        <details className="text-xs" data-entry-note>
                          <summary
                            className="flex min-h-11 cursor-pointer items-center font-medium text-accent lg:min-h-8"
                            aria-label={`Lire toute l'observation : ${e.title}, ${fr(e.performedOn)}`}
                          >
                            Lire toute l&apos;observation
                          </summary>
                          <p className="whitespace-pre-line break-words pb-1 text-muted">{e.observations}</p>
                        </details>
                      )}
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
                    </div>
                    {e.result && (
                      <Badge
                        tone={e.result === "conforme" ? "success" : e.result === "reserves" ? "warning" : "danger"}
                      >
                        {resultLabel(e.result)}
                      </Badge>
                    )}
                    {manage && (
                      <div className={`${rowActions} max-sm:basis-full`}>
                        {e.cancelledAt ? (
                          <Restore id={e.id} action={restoreEntryAction} name={`${e.title}, ${fr(e.performedOn)}`} />
                        ) : (
                          <>
                            {e.typed && <EntryCorrect e={e} today={today} />}
                            {e.kind === "controle" && e.source === "document" && <ReportResult e={e} />}
                            <CancelRow id={e.id} of="entry" name={`${e.title}, ${fr(e.performedOn)}`} />
                          </>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              />
              {r.entries.length > 100 && (
                <p className="text-xs text-muted">Les 100 dernières lignes sont affichées, toutes sont dans le PDF.</p>
              )}
            </PhoneFold>
          )}
        </Card>
      </Ensuite>
    </AdminShell>
  );
}
