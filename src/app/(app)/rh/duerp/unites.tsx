/** Document unique : unités de travail et leurs risques. */
import { PRIORITY_LABEL, PRIORITY_TONE, actionStatusLabel, hazardLabel } from "@/lib/compliance/duerp";
import { AddFold, rowActions } from "@/components/ui/add-fold";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import { archiveUnitAction, saveUnitAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { OpenedSince } from "@/components/ui/opened-since";
import { PhoneFold } from "@/components/ui/phone-fold";
import { RiskAdd, RiskEdit } from "./risk-forms";
import { opener, small } from "./styles";
import { fr, type Duerp } from "./duerp-commun";

export function Unites({ d, manage }: { d: Duerp; manage: boolean }) {
  return (
    <div className="mb-5 grid grid-cols-1 items-start gap-5 xl:grid-cols-2" data-duerp-units>
      {d.units.map((u) => (
        <Unite key={u.id} u={u} d={d} manage={manage} />
      ))}
    </div>
  );
}

function Unite({ u, d, manage }: { u: Duerp["units"][number]; d: Duerp; manage: boolean }) {
  return (
    <Card id={`unite-${u.id}`} className="scroll-mt-24" data-unit={u.name}>
      <CardTitle
        hint={
          [u.description, u.headcount !== null ? `${pluriel(u.headcount, "personne exposée")}` : null]
            .filter(Boolean)
            .join(" · ") || undefined
        }
      >
        {u.name}
      </CardTitle>
      <PhoneFold
        label={`${pluriel(u.risks.length, "risque")}${u.risks.some((r) => r.priority === "a_evaluer") ? ` · ${u.risks.filter((r) => r.priority === "a_evaluer").length} à évaluer` : ""}${u.risks.some((r) => r.late) ? " · action en retard" : ""}`}
      >
        {u.risks.length ? (
          <ul className="divide-y divide-border">
            {u.risks.map((r) => (
              <Risque key={r.id} r={r} u={u} manage={manage} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">Aucun risque saisi pour cette unité.</p>
        )}
        {manage && (
          <div className={`mt-3 ${rowActions}`}>
            <RiskAdd unitId={u.id} unit={u.name} />
            <ModifierUnite u={u} d={d} />
          </div>
        )}
      </PhoneFold>
    </Card>
  );
}

function Risque({
  r,
  u,
  manage,
}: {
  r: Duerp["units"][number]["risks"][number];
  u: Duerp["units"][number];
  manage: boolean;
}) {
  return (
    <li className="py-3 text-sm" data-risk={r.situation}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 sm:flex-1">
          <p className="font-medium">
            {hazardLabel(r.hazard)} <span className="font-normal text-muted">· {r.situation}</span>
          </p>
          <p className="mt-0.5 text-xs text-muted">
            Mesures existantes : {r.existingMeasures ?? "à compléter"}
            {r.fromTemplate && r.priority === "a_evaluer" ? " · Proposé par le modèle" : ""}
          </p>
          {r.plannedAction && (
            <p className="mt-0.5 text-xs">
              Action : {r.plannedAction}
              {r.actionOwner ? ` · ${r.actionOwner}` : ""}
              {r.actionDue ? ` · ${fr(r.actionDue)}` : ""} · {actionStatusLabel(r.actionStatus)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {r.late && <Badge tone="danger">En retard</Badge>}
          <Badge tone={PRIORITY_TONE[r.priority]}>
            {PRIORITY_LABEL[r.priority]}
            {r.score !== null ? ` (${r.gravity}×${r.probability})` : ""}
          </Badge>
        </div>
      </div>
      {manage && <RiskEdit r={r} unitId={u.id} />}
    </li>
  );
}

function ModifierUnite({ u, d }: { u: Duerp["units"][number]; d: Duerp }) {
  return (
    <details>
      <summary className={opener} aria-label={`Modifier ou supprimer l'unité : ${u.name}`}>
        Modifier ou supprimer l&apos;unité
      </summary>
      <div className="mt-2 space-y-2">
        <ActionForm
          action={saveUnitAction}
          hidden={{ establishmentId: d.establishment.id, id: u.id }}
          submit="Enregistrer"
          className="rounded-xl border border-border bg-surface-2/60 p-4"
          buttonClass={small}
        >
          <OpenedSince />
          <div>
            <Label htmlFor={`un-${u.id}`} required>
              Nom
            </Label>
            <Input id={`un-${u.id}`} name="name" maxLength={80} required defaultValue={u.name} />
          </div>
          <div>
            <Label htmlFor={`ud-${u.id}`}>Description</Label>
            <Input id={`ud-${u.id}`} name="description" maxLength={300} defaultValue={u.description ?? ""} />
          </div>
          <div>
            <Label htmlFor={`uh-${u.id}`}>Personnes exposées</Label>
            <Input id={`uh-${u.id}`} name="headcount" type="number" min={0} defaultValue={u.headcount ?? ""} />
          </div>
        </ActionForm>
        <ActionForm
          action={archiveUnitAction}
          hidden={{ id: u.id }}
          submit="Supprimer l'unité et ses risques"
          buttonClass={small}
          confirm="Supprimer cette unité et ses risques du brouillon ? Les versions publiées restent intactes."
        />
      </div>
    </details>
  );
}

export function AjouterUnite({ d }: { d: Duerp }) {
  return (
    <div className="mb-5">
      <AddFold
        label={
          d.units.length ? "Ajouter une unité de travail" : "Partir d'une page blanche : ajouter une unité de travail"
        }
      >
        <ActionForm
          action={saveUnitAction}
          hidden={{ establishmentId: d.establishment.id }}
          submit="Ajouter l'unité"
          reset
          buttonClass={small}
        >
          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <Label htmlFor="nu-name" required>
                Nom
              </Label>
              <Input id="nu-name" name="name" maxLength={80} required />
            </div>
            <div>
              <Label htmlFor="nu-desc">Description</Label>
              <Input id="nu-desc" name="description" maxLength={300} />
            </div>
            <div>
              <Label htmlFor="nu-h">Personnes exposées</Label>
              <Input id="nu-h" name="headcount" type="number" min={0} />
            </div>
          </div>
        </ActionForm>
      </AddFold>
    </div>
  );
}
