import { telHref } from "@/lib/contact";
import Link from "next/link";
import { Phone } from "lucide-react";
import { formatPhone } from "@/lib/administratif/directory";
import { equipmentSheet } from "@/lib/services/compliance/maintenance";
import { listIssues } from "@/lib/services/compliance/maintenance-lecture";
import { equipmentInvoices } from "@/lib/services/compliance/maintenance-repairs";
import { isPremises } from "@/lib/maintenance/rules";
import { dayWords, pastVisitText } from "@/lib/maintenance/passage";
import { otherEquipment } from "@/lib/services/compliance/maintenance-visite";
import { INTERVENTION_KINDS, issueStatusLabel } from "@/lib/ops/rules";
import { Money, formatEUR } from "@/lib/finance";
import { AddFold } from "@/components/ui/add-fold";
import { ActionForm } from "@/components/ui/action-form";
import { REGISTER_CHOICES } from "@/lib/admin/safety";
import { Alert, Badge, Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import { OpenedSince } from "@/components/ui/opened-since";
import { pluriel } from "@/lib/format/pluriel";
import { todayParis } from "@/lib/web/scope";
import { DetachInvoiceForm, InterventionForm, InvoiceForm } from "../../../maintenance/forms";
import { InterventionList } from "../../../maintenance/intervention-list";
import { linkButton } from "../../admin-shell";
import { LongList } from "../../long-list";
import { planVisitAction, retireEquipmentAction, saveSheetAction } from "../actions";

const fr = (iso: string) => iso.split("-").reverse().join("/");
const frAmount = (v: string | null) => (v ? v.replace(".", ",") : "");
type Sheet = Awaited<ReturnType<typeof equipmentSheet>>;

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-right font-medium">{children}</dd>
    </div>
  );
}

function SheetForm({ e }: { e: Sheet["equipment"] }) {
  // Des locaux n'ont ni marque, ni numéro de série, ni garantie, et leur nom ne change pas (C06-296).
  const premises = isPremises(e);
  return (
    <ActionForm action={saveSheetAction} hidden={{ id: e.id }} submit="Enregistrer la fiche">
      <OpenedSince />
      <div className="grid grid-cols-2 items-end gap-3">
        {!premises && (
          <>
            <div>
              <Label htmlFor="fe-n" required>
                Nom
              </Label>
              <Input id="fe-n" name="name" required maxLength={80} defaultValue={e.name} />
            </div>
            <div>
              <Label htmlFor="fe-l">Emplacement</Label>
              <Input id="fe-l" name="location" maxLength={80} defaultValue={e.location ?? ""} />
            </div>
          </>
        )}
        <div>
          <Label htmlFor="fe-m">Entretien tous les (mois)</Label>
          <Input
            id="fe-m"
            name="serviceEveryMonths"
            type="number"
            inputMode="numeric"
            min={1}
            max={60}
            defaultValue={e.serviceEveryMonths ?? ""}
            placeholder="Ex. 6"
          />
        </div>
        {!premises && (
          <div>
            <Label htmlFor="fe-i">Mis en service le</Label>
            <Input id="fe-i" name="installedOn" type="date" defaultValue={e.installedOn ?? ""} />
          </div>
        )}
        <div>
          <Label htmlFor="fe-p">Dépanneur</Label>
          <Input id="fe-p" name="servicePartner" maxLength={120} defaultValue={e.servicePartner ?? ""} />
        </div>
        <div>
          <Label htmlFor="fe-t">Téléphone du dépanneur</Label>
          <Input
            id="fe-t"
            name="servicePhone"
            type="tel"
            maxLength={40}
            defaultValue={formatPhone(e.servicePhone) ?? e.servicePhone ?? ""}
          />
        </div>
        {!premises && (
          <>
            <div>
              <Label htmlFor="fe-g">Garantie jusqu&apos;au</Label>
              <Input id="fe-g" name="warrantyUntil" type="date" defaultValue={e.warrantyUntil ?? ""} />
            </div>
            <div>
              <Label htmlFor="fe-a">Prix d&apos;achat HT (€)</Label>
              <Input
                id="fe-a"
                name="purchasePriceHt"
                inputMode="decimal"
                maxLength={20}
                defaultValue={frAmount(e.purchasePriceHt)}
              />
            </div>
            <div>
              <Label htmlFor="fe-b">Marque</Label>
              <Input id="fe-b" name="brand" maxLength={80} defaultValue={e.brand ?? ""} />
            </div>
            <div>
              <Label htmlFor="fe-o">Modèle</Label>
              <Input id="fe-o" name="model" maxLength={80} defaultValue={e.model ?? ""} />
            </div>
            <div>
              <Label htmlFor="fe-s">N° de série</Label>
              <Input id="fe-s" name="serialNumber" maxLength={80} defaultValue={e.serialNumber ?? ""} />
            </div>
          </>
        )}
      </div>
    </ActionForm>
  );
}

type Equipment = Sheet["equipment"];
type Issues = Awaited<ReturnType<typeof listIssues>>;

export function RetiredNotice({ id, retired, canRetire }: { id: string; retired: Date; canRetire: boolean }) {
  return (
    <div className="mb-4" data-retired>
      <Alert tone="info" title={`Équipement retiré le ${fr(todayParis(retired))}`}>
        <p>Ses pannes et ses entretiens ne sont plus rappelés. Son historique reste ici.</p>
        {canRetire && (
          <ActionForm
            action={retireEquipmentAction}
            hidden={{ id: id, archived: "0" }}
            submit="Remettre en service"
            buttonClass={linkButton("secondary")}
            className="mt-2"
          />
        )}
      </Alert>
    </div>
  );
}

/** Prochain entretien, dépanneur, garantie et frais ; en dessous, rendez-vous et modification de la fiche. */
export function ServiceCard({
  sheet,
  visit,
  partnerGone,
  today,
  costs,
  manage,
  canRetire,
}: {
  sheet: Sheet;
  visit: string | null;
  partnerGone: string | null;
  today: string;
  costs: boolean;
  manage: boolean;
  canRetire: boolean;
}) {
  const e = sheet.equipment;
  return (
    <Card className="min-w-0" data-equipment-sheet>
      <CardTitle>Entretien</CardTitle>
      <ServiceLines sheet={sheet} visit={visit} partnerGone={partnerGone} today={today} costs={costs} manage={manage} />
      {manage && <ServiceForms e={e} visit={visit} today={today} canRetire={canRetire} />}
    </Card>
  );
}

function ServiceLines({
  sheet,
  visit,
  partnerGone,
  today,
  costs,
  manage,
}: {
  sheet: Sheet;
  visit: string | null;
  partnerGone: string | null;
  today: string;
  costs: boolean;
  manage: boolean;
}) {
  const e = sheet.equipment;
  const retired = e.archivedAt;
  return (
    <dl className="divide-y divide-border">
      <Line label="Prochain entretien">
        {retired ? (
          "Équipement retiré"
        ) : sheet.nextDue ? (
          <Badge tone={sheet.due === "overdue" ? "danger" : sheet.due === "soon" ? "warning" : "neutral"}>
            {sheet.due === "overdue" ? "En retard, " : ""}
            {fr(sheet.nextDue)}
          </Badge>
        ) : visit ? (
          "Rendez-vous pris"
        ) : (
          "Non prévu"
        )}
      </Line>
      {visit && (
        <Line label="Rendez-vous">
          <span data-planned-visit={visit}>
            {dayWords(visit)}
            {visit < today && `, passage ${pastVisitText(manage)}`}
          </span>
        </Line>
      )}
      <Line label="Périodicité">
        {e.serviceEveryMonths ? `Tous les ${e.serviceEveryMonths} mois` : "Donnée manquante"}
      </Line>
      <Line label="Dernier passage">{sheet.lastServiceOn ? fr(sheet.lastServiceOn) : "Aucun passage noté"}</Line>
      {e.serialNumber && <Line label="N° de série">{e.serialNumber}</Line>}
      {e.installedOn && <Line label="Mis en service le">{fr(e.installedOn)}</Line>}
      <Line label="Dépanneur">
        {e.servicePartner ?? "Donnée manquante"}
        {partnerGone && (
          <span className="block text-xs text-warning" data-partner-gone>
            Retiré de l&apos;annuaire le {fr(partnerGone)}
          </span>
        )}
      </Line>
      {e.servicePhone && (
        <Line label="Téléphone">
          <a
            href={telHref(e.servicePhone)}
            className="inline-flex min-h-11 items-center gap-1.5 text-accent hover:underline lg:min-h-8"
          >
            <Phone className="h-4 w-4" aria-hidden />
            {formatPhone(e.servicePhone) ?? e.servicePhone}
          </a>
        </Line>
      )}
      {e.warrantyUntil && (
        <Line label="Garantie">
          {sheet.underWarranty ? `Jusqu'au ${fr(e.warrantyUntil)}` : `Terminée le ${fr(e.warrantyUntil)}`}
        </Line>
      )}
      {costs && sheet.interventions12 > 0 && (
        <Line label="Frais sur 12 mois">
          {sheet.cost12Ht ? `${formatEUR(Money.of(sheet.cost12Ht))} HT` : "Donnée manquante"}
          {sheet.interventions12 > sheet.priced12 && (
            <span className="block text-xs text-muted" data-unpriced>
              {pluriel(sheet.interventions12 - sheet.priced12, "passage ou facture", "passages ou factures")} sans
              montant HT, non comptés
            </span>
          )}
        </Line>
      )}
    </dl>
  );
}

function ServiceForms({
  e,
  visit,
  today,
  canRetire,
}: {
  e: Equipment;
  visit: string | null;
  today: string;
  canRetire: boolean;
}) {
  return (
    <div className="mt-3 space-y-2">
      <AddFold label={visit ? "Déplacer ou annuler le rendez-vous" : "Noter un rendez-vous d'entretien"}>
        <ActionForm
          action={planVisitAction}
          hidden={{ id: e.id }}
          submit={visit ? "Déplacer le rendez-vous" : "Noter le rendez-vous"}
          reset
        >
          <Label htmlFor="fe-v" required>
            Jour du passage
          </Label>
          <Input id="fe-v" name="visitOn" type="date" min={today} required />
        </ActionForm>
        {visit && (
          <ActionForm
            action={planVisitAction}
            hidden={{ id: e.id, off: "1" }}
            submit="Annuler le rendez-vous"
            buttonClass={linkButton("secondary")}
            className="mt-3"
          />
        )}
      </AddFold>
      <AddFold label="Modifier la fiche">
        <SheetForm e={e} />
        {canRetire && (
          <ActionForm
            action={retireEquipmentAction}
            hidden={{ id: e.id, archived: "1" }}
            submit="Retirer cet équipement"
            buttonClass={linkButton("secondary")}
            className="mt-3"
            confirm="Retirer cet équipement ? Ses pannes et ses entretiens ne seront plus rappelés. Son historique reste, et vous pourrez le remettre en service."
          />
        )}
      </AddFold>
    </div>
  );
}

export function IssuesCard({ issues }: { issues: Issues }) {
  return (
    <Card className="min-w-0">
      <CardTitle>Pannes ({issues.length})</CardTitle>
      <LongList
        rows={issues.map((i) => (
          <li key={i.id}>
            <Link
              href={`/maintenance/pannes/${i.id}`}
              className="flex min-h-14 items-center justify-between gap-3 py-2.5 text-sm hover:text-accent"
            >
              <span className="min-w-0 break-words">
                <span className="block font-medium">{i.title}</span>
                <span className="block text-xs text-muted">
                  {i.resolvedAt
                    ? `${fr(todayParis(i.resolvedAt))} : ${i.resolution ?? "Donnée manquante"}`
                    : `signalée le ${fr(todayParis(i.reportedAt))}`}
                </span>
              </span>
              <Badge tone={i.status === "resolu" ? "success" : "warning"}>{issueStatusLabel(i.status)}</Badge>
            </Link>
          </li>
        ))}
      />
    </Card>
  );
}

export function InterventionsCard({
  sheet,
  issues,
  others,
  today,
  costs,
  manage,
  noting,
  registers,
}: {
  sheet: Sheet;
  issues: Issues;
  others: Awaited<ReturnType<typeof otherEquipment>>;
  today: string;
  costs: boolean;
  manage: boolean;
  noting: boolean;
  registers: boolean;
}) {
  const e = sheet.equipment;
  return (
    <Card id="interventions" className="min-w-0 scroll-mt-24">
      <CardTitle>Interventions</CardTitle>
      {sheet.interventions.length ? (
        <InterventionList rows={sheet.interventions} costs={costs} manage={manage} />
      ) : (
        <p className="text-sm text-muted">Aucune intervention enregistrée.</p>
      )}
      {manage && (
        <div className="mt-3">
          <AddFold label="Noter un entretien ou une réparation" open={noting}>
            <InterventionForm
              equipment={[{ id: e.id, name: e.name, kind: e.kind, every: e.serviceEveryMonths }]}
              others={others}
              kinds={INTERVENTION_KINDS}
              known={issues
                .filter((i) => i.status !== "resolu")
                .map((i) => ({ id: i.id, equipmentId: e.id, title: i.title }))}
              registerTopics={registers ? REGISTER_CHOICES : []}
              today={today}
              defaultProvider={e.servicePartner}
            />
          </AddFold>
        </div>
      )}
    </Card>
  );
}

export function InvoicesCard({
  id,
  invoices,
  today,
  manage,
}: {
  id: string;
  invoices: Awaited<ReturnType<typeof equipmentInvoices>>;
  today: string;
  manage: boolean;
}) {
  return (
    <Card className="min-w-0">
      <CardTitle>Factures</CardTitle>
      {invoices.length ? (
        <LongList
          rows={invoices.map((f) => (
            <li key={f.id} className="py-3 text-sm" data-invoice={f.cancelledAt ? "detachee" : "ok"}>
              <p className={`break-words font-medium ${f.cancelledAt ? "text-muted line-through" : ""}`}>
                {f.invoiceDate ? fr(f.invoiceDate) : "Date inconnue"} · {f.repairer ?? "Réparateur inconnu"} ·{" "}
                {f.amountHt
                  ? `${formatEUR(Money.of(f.amountHt))} HT`
                  : f.amountTtc
                    ? `${formatEUR(Money.of(f.amountTtc))} TTC`
                    : "Donnée manquante"}
              </p>
              {f.hasDocument && (
                <a
                  href={`/maintenance/document/facture/${f.id}`}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex min-h-11 items-center text-xs text-accent hover:underline lg:min-h-8"
                >
                  Voir la facture
                </a>
              )}
              {f.cancelledAt ? (
                <p className="break-words text-xs text-muted">Détachée : {f.cancelReason}</p>
              ) : (
                manage && <DetachInvoiceForm id={f.id} />
              )}
            </li>
          ))}
        />
      ) : (
        <p className="text-sm text-muted">Aucune facture rattachée.</p>
      )}
      {manage && (
        <div className="mt-3">
          <AddFold label="Ajouter une facture d'entretien">
            <InvoiceForm equipmentId={id} today={today} withKind />
          </AddFold>
        </div>
      )}
    </Card>
  );
}
