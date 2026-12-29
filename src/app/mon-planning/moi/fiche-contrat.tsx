/** Mon espace, onglet Moi : contrat, identité et santé au travail. */
import { CORRECTION_FIELDS } from "@/lib/services/team/employee-demandes";
import { youngRules } from "@/lib/team/mineurs";
import { categoryLabel, contractDuration, contractKindLabel } from "@/lib/team/hr";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/primitives";
import { requestCorrectionAction } from "../espace-actions";
import { todayParis } from "@/lib/web/scope";
import { noCurrentContractText } from "../documents/contract-text";
import { mySubmit } from "@/components/team/my-space/styles";
import { GENDER, Row, card, day, type Profil } from "./fiche-commun";

export function MonContrat({ p }: { p: Profil }) {
  const c = p.current;
  return (
    <section className={card}>
      <h3 className="mb-1 text-body font-bold text-fg">{c ? "Contrat en cours" : "Mon contrat"}</h3>
      {c ? (
        <dl className="divide-y divide-border">
          <Row label="Contrat">{contractKindLabel(c.kind)}</Row>
          <Row label="Poste">{c.position}</Row>
          <Row label="Classification">
            {c.level
              ? `Niveau ${c.level}${c.step ? `, échelon ${c.step}` : ""} · ${categoryLabel(c.category)}`
              : categoryLabel(c.category)}
          </Row>
          <Row label="Durée">{contractDuration(c)}</Row>
          <Row label="Depuis le">{day(p.hiredOn ?? c.startDate)}</Row>
          {p.hiredOn && p.hiredOn !== c.startDate && <Row label="Dernier avenant le">{day(c.startDate)}</Row>}
          {p.currentEnd && <Row label="Jusqu'au">{day(p.currentEnd)}</Row>}
          {p.nextAmendment && (
            <Row label="Avenant à partir du">
              {day(p.nextAmendment.startDate)}
              {![null, contractDuration(c)].includes(contractDuration(p.nextAmendment)) && (
                <span data-avenant-duree> · {contractDuration(p.nextAmendment)}</span>
              )}
            </Row>
          )}
          {p.trialEndDate && <Row label="Fin d'essai">{day(p.trialEndDate)}</Row>}
        </dl>
      ) : (
        <p className="text-sm text-muted">{noCurrentContractText(p.contracts[0] ?? null, todayParis())}</p>
      )}
    </section>
  );
}

/** Tour 211 : le salarié mineur connaît ses règles, et peut les dire à son responsable. */
export function AvantDixHuitAns({ p }: { p: Profil }) {
  const rules = youngRules(p.employee.birthDate, todayParis());
  if (!rules.length || p.employee.archivedAt) return null;
  return (
    <section className={card} data-young-rules>
      <h3 className="mb-1 text-body font-bold text-fg">Avant 18 ans, la loi vous protège</h3>
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-fg">
        {rules.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted">Un horaire ne les respecte pas ? Parlez-en à votre responsable.</p>
    </section>
  );
}

export function MonIdentite({ p }: { p: Profil }) {
  const e = p.employee;
  return (
    <section className={card}>
      <h3 className="mb-1 text-body font-bold text-fg">Identité</h3>
      <dl className="divide-y divide-border">
        <Row label="Civilité">{e.gender ? GENDER[e.gender] : null}</Row>
        <Row label={e.birthDate || !e.birthPlace ? "Né(e) le" : "Né(e)"}>
          {[e.birthDate && day(e.birthDate), e.birthPlace && `à ${e.birthPlace}`].filter(Boolean).join(" ")}
        </Row>
        <Row label="Nationalité">{e.nationality}</Row>
        <Row label="Sécurité sociale">{p.socialSecurity}</Row>
        <Row label="IBAN">{p.iban}</Row>
        <Row label="Matricule">{String(e.registryNumber)}</Row>
      </dl>
      <details className="mt-3" data-correction>
        <summary className="-my-3 cursor-pointer py-3 text-sm font-semibold text-accent">
          Demander une correction
        </summary>
        <ActionForm
          action={requestCorrectionAction}
          submit="Envoyer à mon responsable"
          uneFois
          reset
          className="mt-3 space-y-3"
          buttonClass={mySubmit}
        >
          <div>
            <Label htmlFor="cor-field" required>
              Information à corriger
            </Label>
            <Select id="cor-field" name="field" required defaultValue="">
              <option value="" disabled>
                Choisir…
              </option>
              {CORRECTION_FIELDS.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="cor-msg">Précision (facultatif)</Label>
            <Input id="cor-msg" name="message" maxLength={300} placeholder="Ex. mon nom de naissance s'écrit…" />
            <p className="mt-1 text-xs text-muted">
              N&apos;écrivez ni IBAN ni numéro complet ici : votre responsable vous recontacte et corrige la fiche.
            </p>
          </div>
        </ActionForm>
      </details>
    </section>
  );
}

export function MaSante({ e }: { e: Profil["employee"] }) {
  return (
    <section className={card}>
      <h3 className="mb-1 text-body font-bold text-fg">Santé au travail</h3>
      <dl className="divide-y divide-border">
        <Row label="Dernière visite">{day(e.medicalVisitDate)}</Row>
        <Row label="Suivi renforcé">{e.reinforcedMedical ? "Oui" : "Non"}</Row>
      </dl>
    </section>
  );
}
