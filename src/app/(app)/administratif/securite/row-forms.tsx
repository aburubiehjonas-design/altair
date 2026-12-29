"use client";
/**
 * Formulaires du registre de sécurité. Ceux de chaque ligne (corriger, modifier, annuler) ne sont préparés qu'à leur
 * ouverture : avec 100 lignes, 30 accidents et 40 salariés, la page pesait 2,6 Mo de formulaires jamais ouverts (C06-114).
 */
import { createContext, useContext, type ReactNode } from "react";
import { AddLabel, addBox, addSummary } from "@/components/ui/add-fold";
import { ActionForm } from "@/components/ui/action-form";
import { AlsoFold } from "@/components/ui/also-fold";
import { LazyDetails } from "@/components/ui/lazy-details";
import { OpenedSince, useLoadedAt } from "@/components/ui/opened-since";
import { Input, Label, Select } from "@/components/ui/primitives";
import { TOPICS, WORKS_TOPIC } from "@/lib/admin/registers";
import {
  CONTROL_CHOICES,
  deviceLabel,
  DEVICE_KINDS,
  REGISTER_CHOICES,
  RESULTS,
  SAFETY_TRAININGS,
  safetyTrainingLabel,
} from "@/lib/admin/safety";
import type { SafetyTrainingRow } from "@/lib/services/administratif/administratif-formations";
import type { SafetyRegister } from "@/lib/services/administratif/administratif-registre";
import type { WorkGear } from "@/lib/services/administratif/administratif-remises";
import {
  addGearAction,
  addTrainingAction,
  addVigilanceAction,
  archiveDeviceAction,
  cancelAccidentAction,
  cancelEntryAction,
  correctAccidentAction,
  correctEntryAction,
  correctGearAction,
  correctTrainingAction,
  noteResultAction,
  returnGearAction,
  updateDeviceAction,
} from "./actions";
import { small } from "./styles";

const frDate = (iso: string) => iso.split("-").reverse().join("/");
const area = "w-full rounded-btn border border-border bg-surface px-3 py-2 text-sm text-fg";
const fold = "flex min-h-11 cursor-pointer items-center text-xs font-medium text-muted hover:text-fg lg:min-h-8";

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

/** « Annuler » une ligne, avec son motif. */
/** `name` : la ligne visée, lue par un lecteur d'écran, sinon cent boutons « Annuler » se ressemblent (C06-172). */
export function CancelRow({ id, of, name }: { id: string; of: "entry" | "accident"; name: string }) {
  return (
    <LazyDetails summary="Annuler" summaryLabel={`Annuler : ${name}`} summaryClassName={fold}>
      {() => (
        <ActionForm
          action={of === "entry" ? cancelEntryAction : cancelAccidentAction}
          hidden={{ id }}
          submit="Annuler cette ligne"
          quoi={name}
          buttonClass={small}
          className="max-w-sm"
        >
          <Label htmlFor={`why-${id}`} required>
            Motif
          </Label>
          <Input id={`why-${id}`} name="reason" required minLength={3} maxLength={300} />
        </ActionForm>
      )}
    </LazyDetails>
  );
}

type Entry = SafetyRegister["entries"][number];

/** Champs d'une ligne, vides ou repris d'une ligne à corriger. */
export function EntryFields({
  kind,
  today,
  e,
  topic = "",
  due = "",
}: {
  kind: "controle" | "exercice_incendie";
  today: string;
  e?: Entry;
  /** Contrôle déjà choisi, depuis « Noter ». */
  topic?: string;
  /** Prochaine date gardée quand on note un défaut réparé. */
  due?: string;
}) {
  if ((e?.topic ?? topic) === WORKS_TOPIC) return <WorksFields today={today} e={e} />;
  const drill = kind === "exercice_incendie";
  const k = e?.id ?? (drill ? "ex" : "co");
  const own = e?.topic === "autre" ? e.title : "";
  // Ni sur une correction, ni sur un défaut réparé : ces gestes ne visent qu'un contrôle.
  const visit = !drill && !e && !due;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field id={`${k}-topic`} label={drill ? "Exercice" : "Contrôle ou visite"} required>
        <Select id={`${k}-topic`} name="topic" required defaultValue={e?.topic ?? (topic || (drill ? undefined : ""))}>
          {!drill && <option value="">Choisir…</option>}
          {(drill ? TOPICS.exercice_incendie : CONTROL_CHOICES).map((t) => (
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
              min={1}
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
        <Input id={`${k}-next`} name="nextDueOn" type="date" defaultValue={e?.nextDueOn ?? due} />
        {due && (
          <p className="mt-1 text-xs text-muted" data-due-kept>
            Défaut réparé : la prochaine date ne change pas. Si tout le contrôle a été refait, videz-la.
          </p>
        )}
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
      {visit && (
        <AlsoFold
          name="also"
          label="Cette visite couvrait aussi un autre contrôle"
          hint="Même date, même organisme, et « Conforme » si vous l'avez choisi. Des réserves ou une observation restent sur le contrôle choisi plus haut."
          choices={REGISTER_CHOICES.map((t) => ({ id: t.code, name: t.label }))}
        />
      )}
      {drill && !e && (
        <AlsoFold
          name="also"
          label="Le même jour, vous avez aussi fait"
          hint="Même date et mêmes participants. La durée et l'observation restent sur l'exercice choisi plus haut."
          choices={TOPICS.exercice_incendie.map((t) => ({ id: t.code, name: t.label }))}
        />
      )}
    </div>
  );
}

/** Travaux : ce que le registre demande, sans résultat ni périodicité (C06-281). */
function WorksFields({ today, e }: { today: string; e?: Entry }) {
  const k = e?.id ?? "tr";
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="topic" value={WORKS_TOPIC} />
      <Field id={`${k}-title`} label="Nature des travaux" required wide>
        <Input
          id={`${k}-title`}
          name="title"
          required
          maxLength={160}
          defaultValue={e?.title ?? ""}
          placeholder="Cloison déplacée, cuisine refaite, nouvelle enseigne"
        />
      </Field>
      <Field id={`${k}-on`} label="Date de fin des travaux" required>
        <Input
          id={`${k}-on`}
          name="performedOn"
          type="date"
          required
          max={today}
          defaultValue={e?.performedOn ?? today}
        />
      </Field>
      <Field id={`${k}-org`} label="Entreprise">
        <Input id={`${k}-org`} name="organism" maxLength={160} defaultValue={e?.organism ?? ""} />
      </Field>
      <Field id={`${k}-obs`} label="Architecte ou technicien qui a suivi les travaux, observations" wide>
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

export function EntryCorrect({ e, today }: { e: Entry; today: string }) {
  return (
    <LazyDetails
      summary="Corriger"
      summaryLabel={`Corriger : ${e.title}, ${frDate(e.performedOn)}`}
      summaryClassName={fold}
    >
      {() => (
        <>
          <p className="mb-2 text-xs text-muted">
            La ligne juste s&apos;ajoute au registre. L&apos;ancienne y reste, annulée.
          </p>
          <ActionForm
            action={correctEntryAction}
            hidden={{ id: e.id }}
            submit="Enregistrer la correction"
            quoi={`${e.title}, ${frDate(e.performedOn)}`}
            uneFois
          >
            <EntryFields kind={e.kind} today={today} e={e} />
          </ActionForm>
        </>
      )}
    </LazyDetails>
  );
}

/** Rapport déposé : sa date et son organisme se corrigent dans Documents, son résultat se note ici (C06-424). */
export function ReportResult({ e }: { e: Entry }) {
  const k = `${e.id}-rr`;
  const loadedAt = useLoadedAt(e);
  return (
    <LazyDetails
      summary={e.result ? "Modifier le résultat" : "Noter le résultat"}
      summaryLabel={`${e.result ? "Modifier" : "Noter"} le résultat : ${e.title}, ${frDate(e.performedOn)}`}
      summaryClassName={fold}
    >
      {() => (
        <ActionForm
          action={noteResultAction}
          hidden={{ id: e.id }}
          submit="Enregistrer le résultat"
          quoi={`${e.title}, ${frDate(e.performedOn)}`}
          uneFois
        >
          <OpenedSince loadedAt={loadedAt} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id={`${k}-res`} label="Résultat écrit sur le rapport" required>
              <Select id={`${k}-res`} name="result" required defaultValue={e.result ?? ""}>
                <option value="">Choisir…</option>
                {RESULTS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id={`${k}-obs`} label="Observations" wide>
              <textarea
                id={`${k}-obs`}
                name="observations"
                rows={2}
                maxLength={2000}
                defaultValue={e.observations ?? ""}
                className={area}
              />
            </Field>
          </div>
        </ActionForm>
      )}
    </LazyDetails>
  );
}

type Device = SafetyRegister["devices"][number];

export function DeviceFields({ d, today }: { d?: Device; today: string }) {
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
      {d ? (
        <Field id={`${k}-l`} label="Emplacement" required>
          <Input id={`${k}-l`} name="location" required minLength={2} maxLength={120} defaultValue={d.location} />
        </Field>
      ) : (
        <Field id={`${k}-l`} label="Emplacement, un par ligne si vous en avez plusieurs" required wide>
          <textarea
            id={`${k}-l`}
            name="location"
            required
            rows={3}
            maxLength={6000}
            placeholder={"Cuisine, près du four\nSalle, à l'entrée\nRéserve"}
            className={area}
          />
        </Field>
      )}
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
        <Input id={`${k}-i`} name="installedOn" type="date" max={today} defaultValue={d?.installedOn ?? ""} />
      </Field>
    </div>
  );
}

export function DeviceEdit({ d, today }: { d: Device; today: string }) {
  const loadedAt = useLoadedAt(d);
  return (
    <LazyDetails
      summary="Modifier ou retirer"
      summaryLabel={`Modifier ou retirer : ${deviceLabel(d.kind)}, ${d.location}`}
      summaryClassName={fold}
    >
      {() => (
        <>
          <ActionForm
            action={updateDeviceAction}
            hidden={{ id: d.id }}
            submit="Enregistrer"
            quoi={`${deviceLabel(d.kind)}, ${d.location}`}
          >
            <OpenedSince loadedAt={loadedAt} />
            <DeviceFields d={d} today={today} />
          </ActionForm>
          <ActionForm
            action={archiveDeviceAction}
            hidden={{ id: d.id }}
            submit="Retirer du registre"
            buttonClass={small}
            className="mt-3"
            confirm="Retirer ce moyen de secours du registre ? Il ne sera plus suivi. Vous pourrez le remettre depuis « Moyens de secours retirés »."
          />
        </>
      )}
    </LazyDetails>
  );
}

type Accident = NonNullable<SafetyRegister["accidents"]>[number];
type Person = { id: string; name: string };

/** Salariés proposés : une seule liste pour toute la page, au lieu d'une copie dans chaque accident. */
const People = createContext<Person[]>([]);
export function PeopleProvider({ people, children }: { people: Person[]; children: ReactNode }) {
  return <People.Provider value={people}>{children}</People.Provider>;
}

/** Champs d'un accident, vides ou repris d'une ligne à corriger. */
export function AccidentFields({ a, today }: { a?: Accident; today: string }) {
  const employees = useContext(People);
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

export function AccidentCorrect({ a, today }: { a: Accident; today: string }) {
  return (
    <LazyDetails summary="Corriger" summaryLabel={`Corriger : accident n° ${a.recordNo}`} summaryClassName={fold}>
      {() => (
        <>
          <p className="mb-2 text-xs text-muted">
            La ligne corrigée prend un nouveau numéro. L&apos;ancienne reste au registre, annulée.
          </p>
          <ActionForm
            action={correctAccidentAction}
            hidden={{ id: a.id }}
            submit="Enregistrer la correction"
            quoi={`accident n° ${a.recordNo}`}
            uneFois
          >
            <AccidentFields a={a} today={today} />
          </ActionForm>
        </>
      )}
    </LazyDetails>
  );
}

/** Champs d'une remise, vides ou repris d'une ligne à corriger. */
function GearFields({ g, today }: { g?: WorkGear; today: string }) {
  const employees = useContext(People);
  const k = g?.id ?? "gear";
  // Un nom écrit par le restaurant est gardé, même sous un équipement de la liste.
  const own = g && !TOPICS.epi.some((t) => t.code !== "autre" && t.label === g.title) ? g.title : "";
  // Salarié parti depuis : il reste choisi, comme pour un accident.
  const people =
    g?.employeeId && !employees.some((e) => e.id === g.employeeId)
      ? [{ id: g.employeeId, name: g.employeeName ?? "Donnée manquante" }, ...employees]
      : employees;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field id={`${k}-e`} label="Salarié" required>
        <Select id={`${k}-e`} name="employeeId" required defaultValue={g?.employeeId ?? ""}>
          <option value="">Choisir…</option>
          {people.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field id={`${k}-t`} label="Équipement" required>
        <Select id={`${k}-t`} name="topic" required defaultValue={g?.topic ?? ""}>
          <option value="">Choisir…</option>
          {TOPICS.epi.map((t) => (
            <option key={t.code} value={t.code}>
              {t.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field id={`${k}-n`} label="Nom, si autre équipement ou modèle précis">
        <Input id={`${k}-n`} name="title" maxLength={160} defaultValue={own} placeholder="Casque antibruit" />
      </Field>
      <Field id={`${k}-d`} label="Remis le" required>
        <Input
          id={`${k}-d`}
          name="performedOn"
          type="date"
          required
          max={today}
          defaultValue={g?.performedOn ?? today}
        />
      </Field>
      <Field id={`${k}-s`} label="Taille">
        <Input id={`${k}-s`} name="size" maxLength={20} defaultValue={g?.size ?? ""} />
      </Field>
      <Field id={`${k}-q`} label="Quantité">
        <Input
          id={`${k}-q`}
          name="quantity"
          type="number"
          inputMode="numeric"
          min={1}
          max={1000}
          defaultValue={g ? (g.quantity ?? "") : 1}
        />
      </Field>
      <Field id={`${k}-r`} label="À remplacer le (pour être prévenu)">
        <Input id={`${k}-r`} name="nextDueOn" type="date" defaultValue={g?.nextDueOn ?? ""} />
      </Field>
      {!g && (
        <AlsoFold
          name="alsoGear"
          label="D'autres équipements remis en même temps"
          hint="Une ligne chacun, quantité 1, sans taille. Pour noter une taille ou une date de remplacement, corrigez la ligne ensuite."
          choices={TOPICS.epi.filter((t) => t.code !== "autre").map((t) => ({ id: t.code, name: t.label }))}
        />
      )}
    </div>
  );
}

/** Pointure, quantité ou date mal notée : avant, il fallait annuler puis tout ressaisir (C06-162). */
export function GearCorrect({ g, today }: { g: WorkGear; today: string }) {
  return (
    <LazyDetails
      summary="Corriger"
      summaryLabel={`Corriger : ${g.title}, ${g.employeeName ?? "Donnée manquante"}, ${frDate(g.performedOn)}`}
      summaryClassName={fold}
    >
      {() => (
        <>
          <p className="mb-2 text-xs text-muted">
            La ligne juste s&apos;ajoute au registre. L&apos;ancienne y reste, annulée.
          </p>
          <ActionForm
            action={correctGearAction}
            hidden={{ id: g.id }}
            submit="Enregistrer la correction"
            quoi={`${g.title}, ${g.employeeName ?? "Donnée manquante"}, ${frDate(g.performedOn)}`}
            uneFois
          >
            <GearFields g={g} today={today} />
          </ActionForm>
        </>
      )}
    </LazyDetails>
  );
}

/** Le salarié a rendu l'équipement : la ligne passe dans les anciennes, et le remplacement n'est plus rappelé (C06-213). */
export function GearReturn({ g, today }: { g: WorkGear; today: string }) {
  const name = `${g.title}, ${g.employeeName ?? "Donnée manquante"}, ${frDate(g.performedOn)}`;
  if (g.returnedOn)
    return (
      <ActionForm
        action={returnGearAction}
        hidden={{ id: g.id, undo: "1" }}
        submit="Annuler le retour"
        quoi={name}
        buttonClass={small}
      />
    );
  return (
    <LazyDetails summary="Rendu" summaryLabel={`Rendu : ${name}`} summaryClassName={fold}>
      {() => (
        <ActionForm
          action={returnGearAction}
          hidden={{ id: g.id }}
          submit="Noter le retour"
          buttonClass={small}
          className="max-w-sm"
        >
          <Label htmlFor={`back-${g.id}`} required>
            Rendu le
          </Label>
          <Input
            id={`back-${g.id}`}
            name="returnedOn"
            type="date"
            required
            min={g.performedOn}
            max={today}
            defaultValue={today}
          />
        </ActionForm>
      )}
    </LazyDetails>
  );
}

/** Équipement remis à un salarié : la date de remplacement est libre, ALTAIR n'en propose aucune. */
export function GearForm({ est, today }: { est: string; today: string }) {
  return (
    <LazyDetails
      summary={<AddLabel>Noter un équipement remis</AddLabel>}
      summaryClassName={addSummary}
      className={`mt-3 ${addBox}`}
    >
      {() => (
        <div className="border-t border-border p-4">
          <ActionForm action={addGearAction} hidden={{ establishmentId: est }} submit="Noter la remise" reset uneFois>
            <GearFields today={today} />
          </ActionForm>
        </div>
      )}
    </LazyDetails>
  );
}

/** Champs d'une formation, vides ou repris d'une ligne à corriger (le salarié ne change pas). */
function TrainingFields({ t, today }: { t?: SafetyTrainingRow; today: string }) {
  const employees = useContext(People);
  const k = t?.id ?? "tr";
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {!t && (
        <Field id={`${k}-e`} label="Salarié" required>
          <Select id={`${k}-e`} name="employeeId" required defaultValue="">
            <option value="">Choisir…</option>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field id={`${k}-c`} label="Formation" required>
        <Select id={`${k}-c`} name="category" required defaultValue={t?.category ?? ""}>
          <option value="">Choisir…</option>
          {SAFETY_TRAININGS.map((x) => (
            <option key={x.code} value={x.code}>
              {x.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field id={`${k}-n`} label="Nom, si autre formation">
        <Input
          id={`${k}-n`}
          name="title"
          maxLength={160}
          defaultValue={t?.category === "securite" ? t.title : ""}
          placeholder="Gestes et postures"
        />
      </Field>
      <Field id={`${k}-d`} label="Faite le" required>
        <Input id={`${k}-d`} name="doneOn" type="date" required max={today} defaultValue={t?.doneOn ?? ""} />
      </Field>
      <Field id={`${k}-o`} label="Organisme">
        <Input id={`${k}-o`} name="provider" maxLength={160} defaultValue={t?.provider ?? ""} />
      </Field>
      <Field id={`${k}-v`} label="À renouveler le (secouriste : deux ans si vide)">
        <Input id={`${k}-v`} name="validUntil" type="date" defaultValue={t?.validUntil ?? ""} />
      </Field>
      {!t && employees.length > 1 && (
        <AlsoFold
          name="alsoEmployee"
          label="D'autres salariés ont suivi cette formation"
          hint="Une ligne est notée pour chacun, avec les mêmes dates."
          choices={employees}
        />
      )}
    </div>
  );
}

/** L'attestation, les heures et le coût déjà rangés avec la formation restent (C06-163). */
export function TrainingCorrect({ t, today }: { t: SafetyTrainingRow; today: string }) {
  const loadedAt = useLoadedAt(t);
  return (
    <LazyDetails
      summary="Corriger"
      summaryLabel={`Corriger : ${safetyTrainingLabel(t.category, t.title)}, ${t.employeeName}, ${t.doneOn ? frDate(t.doneOn) : "Donnée manquante"}`}
      summaryClassName={fold}
    >
      {() => (
        <ActionForm
          action={correctTrainingAction}
          hidden={{ id: t.id }}
          submit="Enregistrer la correction"
          quoi={`${safetyTrainingLabel(t.category, t.title)}, ${t.employeeName}`}
          uneFois
        >
          <OpenedSince loadedAt={loadedAt} />
          <TrainingFields t={t} today={today} />
        </ActionForm>
      )}
    </LazyDetails>
  );
}

/** Formation à la sécurité faite par un salarié. */
export function TrainingForm({ est, today }: { est: string; today: string }) {
  return (
    <LazyDetails
      summary={<AddLabel>Noter une formation</AddLabel>}
      summaryClassName={addSummary}
      className={`mt-3 ${addBox}`}
    >
      {() => (
        <div className="border-t border-border p-4">
          <ActionForm
            action={addTrainingAction}
            hidden={{ establishmentId: est }}
            submit="Noter la formation"
            reset
            uneFois
          >
            <TrainingFields today={today} />
          </ActionForm>
        </div>
      )}
    </LazyDetails>
  );
}

/** Attestation reçue : d'un prestataire de la liste, ou d'un autre à choisir. */
export function VigilanceForm({
  est,
  today,
  supplierId,
  name,
  suppliers,
}: {
  est: string;
  today: string;
  supplierId?: string;
  /** Prestataire de la ligne, pour le lecteur d'écran. */
  name?: string;
  suppliers?: { id: string; name: string }[];
}) {
  const k = supplierId ?? "vig";
  return (
    <LazyDetails
      summary={
        supplierId ? (
          "Noter l'attestation reçue"
        ) : (
          <AddLabel>Noter l&apos;attestation d&apos;un autre prestataire</AddLabel>
        )
      }
      summaryLabel={supplierId && name ? `Noter l'attestation reçue : ${name}` : undefined}
      summaryClassName={supplierId ? fold : addSummary}
      className={supplierId ? undefined : `mt-3 ${addBox}`}
    >
      {() => (
        <div className={supplierId ? undefined : "border-t border-border p-4"}>
          <ActionForm
            action={addVigilanceAction}
            hidden={{ establishmentId: est, ...(supplierId ? { supplierId } : {}) }}
            submit="Noter l'attestation"
            buttonClass={supplierId ? small : undefined}
            className="max-w-sm"
            reset
            uneFois
          >
            <div className="grid gap-3">
              {!supplierId && (
                <Field id={`${k}-s`} label="Prestataire" required>
                  <Select id={`${k}-s`} name="supplierId" required defaultValue="">
                    <option value="">Choisir…</option>
                    {suppliers?.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              <Field id={`${k}-d`} label="Date écrite sur l'attestation" required>
                <Input id={`${k}-d`} name="performedOn" type="date" required max={today} />
              </Field>
            </div>
          </ActionForm>
        </div>
      )}
    </LazyDetails>
  );
}
