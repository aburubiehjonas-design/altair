/** Parties de la page Pannes et entretien (découpée au tour 126 de l'audit 360°, chantier 12). */
import Link from "next/link";
import type { equipmentRegister, retiredEquipment } from "@/lib/services/compliance/maintenance";
import type { listInterventions, listIssues } from "@/lib/services/compliance/maintenance-lecture";
import type { pendingQuotes } from "@/lib/services/compliance/maintenance-repairs";
import { EQUIPMENT_KINDS } from "@/lib/haccp/rules";
import { interventionKindLabel, issueSeverityLabel, issueStatusLabel } from "@/lib/ops/rules";
import { Money, formatEUR } from "@/lib/finance";
import { AddFold } from "@/components/ui/add-fold";
import { ActionForm } from "@/components/ui/action-form";
import { PhoneFold } from "@/components/ui/phone-fold";
import { Badge, Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";
import type { missingCommon } from "@/lib/maintenance/starter";
import { pluriel } from "@/lib/format/pluriel";
import { todayParis } from "@/lib/web/scope";
import { dayWords, visitMoment } from "@/lib/maintenance/passage";
import { LongList, opener } from "../long-list";
import { addCommonEquipmentAction, addEquipmentAction } from "./actions";

const fr = (iso: string) => iso.split("-").reverse().join("/");

type Issue = Awaited<ReturnType<typeof listIssues>>[number];
export function IssueRow({ i, taken, news }: { i: Issue; taken?: string; news?: string }) {
  return (
    <li data-issue={i.status}>
      <Link
        href={`/maintenance/pannes/${i.id}`}
        className="flex min-h-14 items-center justify-between gap-3 py-2.5 text-sm hover:text-accent"
      >
        <span className="min-w-0">
          <span className="block break-words font-medium">
            {i.equipmentName} <span className="font-normal text-muted">· {i.title}</span>
          </span>
          <span className="block text-xs text-muted">
            {i.retired && i.status !== "resolu" ? "Équipement retiré" : issueStatusLabel(i.status)}
            {taken && ` par ${taken}`} · {taken && "signalée "}le {fmtDateTime(i.reportedAt)}
          </span>
          {news && (
            <span className="mt-0.5 block break-words text-xs font-medium" data-issue-news>
              {news}
            </span>
          )}
        </span>
        {i.status !== "resolu" && !i.retired && (
          <Badge tone={i.severity === "bloquant" ? "danger" : i.severity === "genant" ? "warning" : "neutral"}>
            {issueSeverityLabel(i.severity).split(" (")[0]}
          </Badge>
        )}
      </Link>
    </li>
  );
}

/** Lignes d'historique affichées ; au-delà, la page le dit au lieu de laisser croire que tout est là. */
const SHOWN = 100;
const part = "mb-1 text-sm font-semibold text-muted";

/** Devis reçus qui attendent une décision. */
export function DevisAValider({
  quotes,
  mine,
}: {
  quotes: Awaited<ReturnType<typeof pendingQuotes>>;
  /** La personne peut valider elle-même. */
  mine: boolean;
}) {
  return (
    <Card className="mb-5" data-pending-quotes>
      <CardTitle hint={mine ? "À valider par vous" : "En attente de la direction"}>
        Devis à valider ({quotes.length})
      </CardTitle>
      <ul className="divide-y divide-border">
        {quotes.map((x) => (
          <li key={x.id}>
            <Link
              href={`/maintenance/pannes/${x.issueId}`}
              className="flex min-h-14 items-center justify-between gap-3 py-2.5 text-sm hover:text-accent"
            >
              <span className="min-w-0">
                <span className="block break-words font-medium">{x.equipmentName}</span>
                <span className="block break-words text-xs text-muted">
                  {x.title} · {x.repairer}
                </span>
              </span>
              <span className="num shrink-0 font-semibold">
                {x.amountHt
                  ? `${formatEUR(Money.of(x.amountHt))} HT`
                  : x.amountTtc
                    ? `${formatEUR(Money.of(x.amountTtc))} TTC`
                    : "Donnée manquante"}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Un équipement du plan d'entretien : dernier passage, rendez-vous pris, prochaine date. */
export function LigneEntretien({
  r,
  visit,
  today,
  costs,
}: {
  r: Awaited<ReturnType<typeof equipmentRegister>>[number];
  /** Rendez-vous pris, pas encore noté. */
  visit: string | undefined;
  today: string;
  costs: boolean;
}) {
  return (
    <li data-equipment={r.equipment.name}>
      <Link
        href={`/administratif/pannes/${r.equipment.id}`}
        className="flex min-h-14 items-center justify-between gap-3 py-2.5 text-sm hover:text-accent"
      >
        <span className="min-w-0">
          <span className="block break-words font-medium">{r.equipment.name}</span>
          <span className="block text-xs text-muted first-letter:uppercase">
            {[
              r.equipment.location,
              r.lastServiceOn ? `dernier passage le ${fr(r.lastServiceOn)}` : "aucun passage noté",
              visit && `passage prévu ${dayWords(visit)}${visitMoment(visit, today) === "passe" ? ", à noter" : ""}`,
              costs && r.cost12Ht && `${formatEUR(Money.of(r.cost12Ht))} HT sur 12 mois`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        {r.nextDue ? (
          <Badge tone={r.due === "overdue" ? "danger" : r.due === "soon" ? "warning" : "neutral"}>
            {r.due === "overdue" ? "En retard, " : ""}
            {fr(r.nextDue)}
          </Badge>
        ) : (
          // Un rendez-vous pris est déjà écrit à gauche : « Non prévu » le contredisait.
          !visit && <span className="shrink-0 text-xs text-muted">Non prévu</span>
        )}
      </Link>
    </li>
  );
}

/** Équipements retirés, repliés : leur fiche garde pannes et factures. */
export function EquipementsRetires({ retired }: { retired: Awaited<ReturnType<typeof retiredEquipment>> }) {
  return (
    <details className="mt-2" data-retired-equipment>
      <summary className={opener}>Équipements retirés ({retired.length})</summary>
      <LongList
        rows={retired.map((x) => (
          <li key={x.id}>
            <Link
              href={`/administratif/pannes/${x.id}`}
              className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm hover:text-accent"
            >
              <span className="min-w-0 break-words">{x.name}</span>
              <span className="shrink-0 text-xs text-muted">retiré le {fr(todayParis(x.archivedAt!))}</span>
            </Link>
          </li>
        ))}
      />
    </details>
  );
}

/** Équipements qu'on trouve presque partout, à cocher. */
export function EquipementsCourants({
  est,
  common,
  open,
}: {
  est: string;
  common: ReturnType<typeof missingCommon>;
  open: boolean;
}) {
  return (
    <AddFold label="Ajouter les équipements courants" open={open}>
      <ActionForm
        action={addCommonEquipmentAction}
        hidden={{ establishmentId: est }}
        submit="Ajouter les équipements cochés"
        reset
        uneFois
      >
        <fieldset className="min-w-0">
          <legend className="mb-1 text-xs text-muted">
            Cochez ce que vous avez. Le nom et l&apos;emplacement se changent ensuite sur chaque fiche.
          </legend>
          <div className="grid gap-x-4 sm:grid-cols-2">
            {common.map((c) => (
              <label key={c.code} className="flex min-h-11 items-center gap-3 text-sm lg:min-h-8">
                <input type="checkbox" name="common" value={c.code} className="h-5 w-5 shrink-0" />
                {c.name}
              </label>
            ))}
          </div>
        </fieldset>
      </ActionForm>
    </AddFold>
  );
}

/** Un équipement à la main, hors froid (les frigos viennent de HACCP). */
export function NouvelEquipement({ est }: { est: string }) {
  return (
    <AddFold label="Ajouter un équipement">
      <ActionForm
        action={addEquipmentAction}
        hidden={{ establishmentId: est }}
        submit="Ajouter l'équipement"
        reset
        uneFois
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <Label htmlFor="eq-n" required>
              Nom
            </Label>
            <Input id="eq-n" name="name" required maxLength={80} placeholder="Hotte de cuisine" />
          </div>
          <div>
            <Label htmlFor="eq-k" required>
              Type
            </Label>
            <Select id="eq-k" name="kind" required defaultValue="hotte">
              {EQUIPMENT_KINDS.filter((k) => k.min === null && k.max === null).map((k) => (
                <option key={k.code} value={k.code}>
                  {k.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="eq-l">Emplacement</Label>
            <Input id="eq-l" name="location" maxLength={80} />
          </div>
        </div>
        <p className="text-xs text-muted">
          Les frigos et congélateurs s&apos;ajoutent dans HACCP, avec leurs températures.
        </p>
      </ActionForm>
    </AddFold>
  );
}

type Intervention = Awaited<ReturnType<typeof listInterventions>>[number]["i"] & { equipmentName: string };

/** Pannes réparées et interventions, les plus récentes d'abord. */
export function Historique({ fixed, done, costs }: { fixed: Issue[]; done: Intervention[]; costs: boolean }) {
  return (
    <Card data-maintenance-history>
      <CardTitle>Historique</CardTitle>
      <PhoneFold
        label={`${pluriel(fixed.length, "panne passée", "pannes passées")}, ${pluriel(done.length, "intervention")}`}
      >
        <div className={fixed.length && done.length ? "grid items-start gap-x-8 gap-y-6 xl:grid-cols-2" : undefined}>
          {fixed.length > 0 && (
            <section className="min-w-0">
              <h3 className={part}>Pannes passées</h3>
              <LongList
                rows={fixed.slice(0, SHOWN).map((i) => (
                  <IssueRow key={i.id} i={i} />
                ))}
              />
            </section>
          )}
          {done.length > 0 && (
            <section className="min-w-0">
              <h3 className={part}>Interventions</h3>
              <LongList
                rows={done.slice(0, SHOWN).map((x) => (
                  <li key={x.id} className="py-2.5 text-sm" data-intervention>
                    <p className="break-words font-medium">
                      {fr(x.performedOn)} · {x.equipmentName}
                    </p>
                    <p className="break-words text-xs text-muted">
                      {[
                        interventionKindLabel(x.kind),
                        x.description,
                        x.provider,
                        costs && x.costHt && `${formatEUR(Money.of(x.costHt))} HT`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </li>
                ))}
              />
            </section>
          )}
        </div>
        {Math.max(fixed.length, done.length) > SHOWN && (
          <p className="text-xs text-muted">Les {SHOWN} dernières lignes de chaque liste sont affichées.</p>
        )}
      </PhoneFold>
    </Card>
  );
}
