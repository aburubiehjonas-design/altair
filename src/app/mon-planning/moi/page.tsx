import { shownContact } from "@/lib/team/contact-shown";
import { headers } from "next/headers";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import {
  Bell,
  BellRing,
  CalendarCheck,
  CircleHelp,
  KeyRound,
  LayoutGrid,
  Lightbulb,
  PenLine,
  UserCog,
} from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { mustChangePassword } from "@/lib/services/team/own-password";
import { CORRECTION_FIELDS } from "@/lib/services/team/employee-demandes";
import { myProfile } from "@/lib/services/team/employee-space";
import { categoryLabel, contractKindLabel } from "@/lib/team/hr";
import { initials } from "@/lib/team/emargement";
import { otherToolsHref } from "@/lib/team/my-space";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/primitives";
import { OwnerForm } from "@/app/(app)/profil/compte-lignes";
import { PasswordForm } from "@/app/(app)/profil/forms";
import { requestCorrectionAction, updateMyContactAction } from "../espace-actions";
import { myMissingFields } from "@/lib/services/account/onboarding";
import { CompleteMyFile } from "./complete-file";
import { OpenDetails } from "./open-details";
import { formatPhone } from "@/lib/contact";
import { logged } from "@/lib/fallback";
import { testNotificationAction } from "@/app/(app)/notifications/actions";
import { Avatar, photoUrl } from "@/components/shell/avatar";
import {
  SettingsDisclosure,
  SettingsGroup,
  SettingsLink,
  SettingsPage,
  SettingsSummary,
  settingsOpenClass,
} from "@/components/ui/settings-list";
import { todayParis } from "@/lib/web/scope";
import { noCurrentContractText } from "../documents/contract-text";
import { mySubmit } from "@/components/team/my-space/styles";
import { NotLinked } from "@/components/team/my-space/not-linked";

export const metadata = { title: "Moi" };
const day = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : null);
const GENDER: Record<string, string> = { F: "Femme", M: "Homme", X: "Autre" };
const card = "rounded-[var(--radius-card)] border border-border bg-surface px-4 py-4";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 py-1.5 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 text-right [overflow-wrap:anywhere]">
        {children || <span className="text-muted">Non renseigné</span>}
      </dd>
    </div>
  );
}

/** « Mon espace », onglet Moi (v0.276) : contrat, identité, coordonnées, santé au travail, mot de passe. */
export default async function MyProfilePage() {
  const s = await requirePage("self.view");
  const p = await myProfile(s.ctx);
  const other = otherToolsHref(s.ctx, storeAppFromUserAgent((await headers()).get("user-agent")));
  // Mot de passe donné par le responsable : le bandeau mène ici, sur le formulaire déjà ouvert.
  const toChoose = await mustChangePassword(s.user.id).catch(logged("mon-planning/moi", false));
  // Audit 360° (chantier 18, tour 3) : une liste par sujet, comme Mon compte, au lieu de huit cartes l'une sous l'autre.
  const accountGroup = (
    <SettingsGroup title="Connexion et notifications">
      {/* Audit 360° (C18-009) : identifiant, autres appareils, données et suppression du compte, aussi pour un salarié. */}
      <SettingsLink
        href="/mon-planning/compte"
        icon={UserCog}
        label="Mon compte"
        hint="E-mail de connexion, autres appareils, mes données"
        data-mon-compte-link
      />
      {/* v0.679 (« moins de texte ») : le formulaire s'ouvre d'un toucher, au lieu de trois champs vides toujours affichés. */}
      <OpenDetails className="group scroll-mt-20" id="mot-de-passe" initial={toChoose} data-password>
        <SettingsSummary icon={KeyRound} label="Mot de passe" hint="12 caractères au moins" />
        <div className={settingsOpenClass}>
          <OwnerForm assistance={!!s.assistance}>
            <PasswordForm email={s.user.email} />
          </OwnerForm>
        </div>
      </OpenDetails>
      <SettingsLink
        href="/mon-planning/notifications/reglages"
        icon={Bell}
        label="Mes notifications"
        hint="Choisir ce que je reçois"
      />
      {/* AP2-10 (audit applis v0.705, v0.741) : vérifier soi-même que les notifications arrivent sur ce téléphone. */}
      <SettingsDisclosure
        icon={BellRing}
        label="Essayer les notifications"
        hint="Vérifier qu'elles arrivent sur cet appareil"
        data-test-notification
      >
        <p className="mb-3 text-sm text-muted">
          L&apos;essai arrive dans la cloche et, si vous les avez acceptées, sur cet appareil dans la minute.
        </p>
        <ActionForm
          action={testNotificationAction}
          submit="M'envoyer une notification d'essai"
          pending="Envoi…"
          buttonClass={mySubmit}
        />
      </SettingsDisclosure>
    </SettingsGroup>
  );
  // Idées et demandes à l'équipe ALTAIR : aussi pour un compte « Mon planning » seul, même sans fiche salarié reliée.
  const helpGroup = (
    <SettingsGroup title="Aide">
      {/* Audit 360° (chantier 17) : ce compte n'ouvre pas la page Aide d'ALTAIR, il a la sienne. */}
      <SettingsLink
        href="/mon-planning/aide"
        icon={CircleHelp}
        label="Aide"
        hint="Mes horaires, un congé, ma fiche de paie : comment faire"
        data-mon-aide-link
      />
      <SettingsLink
        href="/idees?depuis=/mon-planning/moi"
        icon={Lightbulb}
        label="IA.LTAIR"
        hint="Une fonction qui manque, un écran à changer"
        data-idee-link
      />
    </SettingsGroup>
  );
  if (!p)
    return (
      <>
        <NotLinked title="Moi" />
        <SettingsPage className="mt-6">
          {accountGroup}
          {helpGroup}
        </SettingsPage>
      </>
    );
  const e = p.employee,
    c = p.current;
  const missing = (await myMissingFields(s.ctx).catch(logged("mon-planning/moi", null))) ?? [];
  return (
    <>
      <header className={`${card} mb-6 flex items-center gap-4`} data-identity>
        <Avatar
          initials={initials(e.firstName, e.lastName)}
          photo={photoUrl(s.user.id, s.user.photoAt)}
          className="h-14 w-14 text-lg"
        />
        <div className="min-w-0 flex-1">
          <h1 className="text-h3 font-bold tracking-[-0.02em] text-fg [overflow-wrap:anywhere]">
            {e.firstName} {e.lastName}
          </h1>
          <p className="text-sm text-muted [overflow-wrap:anywhere]">
            {[c?.position, e.team, p.establishmentName].filter(Boolean).join(" · ")}
          </p>
        </div>
      </header>
      {missing.length > 0 && !e.archivedAt && (
        <CompleteMyFile missing={missing} known={{ postalCode: e.postalCode, city: e.city }} />
      )}
      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <div className="space-y-6">
          <SettingsGroup title="Mon travail">
            {/* v0.286 : signature tracée une fois, pour le planning et tous les documents. */}
            <SettingsLink
              href="/mon-planning/signature"
              icon={PenLine}
              tone="rh"
              label="Ma signature et mon paraphe"
              hint="Pour le planning et tous vos documents"
              data-ma-signature-link
            />
            {/* A-15 (v0.559) : disponibilités déclarées par le salarié. */}
            {/* « Mes autres outils » est caché à l'ordinateur : cette ligne y est la dernière, sans trait dessous. */}
            <div className={other ? "md:border-b-0!" : undefined}>
              <SettingsLink
                href="/mon-planning/disponibilites"
                icon={CalendarCheck}
                tone="rh"
                label="Mes disponibilités"
                hint="Les jours et heures où vous pouvez travailler"
                data-mes-disponibilites-link
              />
            </div>
            {other && (
              <div className="md:hidden">
                <SettingsLink href={other} icon={LayoutGrid} label="Mes autres outils" />
              </div>
            )}
          </SettingsGroup>
          {accountGroup}
          {helpGroup}
        </div>
        <section aria-labelledby="ma-fiche">
          <h2 id="ma-fiche" className="mb-2 px-1 text-lead font-semibold text-fg">
            Ma fiche
          </h2>
          <div className="space-y-4">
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
                  <Row label="Depuis le">{day(c.startDate)}</Row>
                  {p.currentEnd && <Row label="Jusqu'au">{day(p.currentEnd)}</Row>}
                  {p.nextAmendment && <Row label="Avenant à partir du">{day(p.nextAmendment.startDate)}</Row>}
                  {p.trialEndDate && <Row label="Fin d'essai">{day(p.trialEndDate)}</Row>}
                  <Row label="Durée">
                    {c.timeMeasure === "jours"
                      ? "Forfait en jours"
                      : c.weeklyHours
                        ? `${String(Number(c.weeklyHours)).replace(".", ",")} h par semaine`
                        : null}
                  </Row>
                </dl>
              ) : (
                <p className="text-sm text-muted">{noCurrentContractText(p.contracts[0] ?? null, todayParis())}</p>
              )}
            </section>

            <section className={card}>
              <h3 className="mb-1 text-body font-bold text-fg">Identité</h3>
              <dl className="divide-y divide-border">
                <Row label="Civilité">{e.gender ? GENDER[e.gender] : null}</Row>
                <Row label="Né(e) le">
                  {[day(e.birthDate), e.birthPlace && `à ${e.birthPlace}`].filter(Boolean).join(" ")}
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
                    <Input
                      id="cor-msg"
                      name="message"
                      maxLength={300}
                      placeholder="Ex. mon nom de naissance s'écrit…"
                    />
                    <p className="mt-1 text-xs text-muted">
                      N&apos;écrivez ni IBAN ni numéro complet ici : votre responsable vous recontacte et corrige la
                      fiche.
                    </p>
                  </div>
                </ActionForm>
              </details>
            </section>

            <section className={card}>
              <h3 className="mb-1 text-body font-bold text-fg">Coordonnées</h3>
              {/* v0.679 : les coordonnées se lisent d'abord ; le formulaire s'ouvre avec « Modifier ». */}
              <dl className="divide-y divide-border">
                <Row label="E-mail">{e.email}</Row>
                <Row label="Téléphone">{e.phone ? formatPhone(e.phone) : null}</Row>
                <Row label="Adresse">
                  {e.addressLine || e.postalCode || e.city
                    ? [e.addressLine, [e.postalCode, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")
                    : null}
                </Row>
                <Row label="Contact d'urgence">
                  {e.emergencyContact || e.emergencyPhone
                    ? [e.emergencyContact, e.emergencyPhone ? formatPhone(e.emergencyPhone) : null]
                        .filter(Boolean)
                        .join(" · ")
                    : null}
                </Row>
              </dl>
              <details className="mt-3" data-contact-edit>
                <summary className="-my-3 cursor-pointer py-3 text-sm font-semibold text-accent">
                  Modifier mes coordonnées
                </summary>
                <ActionForm
                  action={updateMyContactAction}
                  hidden={{
                    avant: shownContact({
                      ...e,
                      phone: formatPhone(e.phone),
                      emergencyPhone: formatPhone(e.emergencyPhone),
                    }),
                  }}
                  submit="Enregistrer"
                  className="mt-3 space-y-3"
                  buttonClass={mySubmit}
                >
                  <div className="grid grid-cols-2 gap-3">
                    <div className="col-span-2">
                      <Label htmlFor="me-phone">Téléphone</Label>
                      <Input
                        id="me-phone"
                        name="phone"
                        type="tel"
                        defaultValue={formatPhone(e.phone)}
                        autoComplete="tel"
                      />
                    </div>
                    <div className="col-span-2">
                      <Label htmlFor="me-address">Adresse</Label>
                      <Input
                        id="me-address"
                        name="addressLine"
                        defaultValue={e.addressLine ?? ""}
                        autoComplete="street-address"
                      />
                    </div>
                    <div>
                      <Label htmlFor="me-pc">Code postal</Label>
                      <Input
                        id="me-pc"
                        name="postalCode"
                        defaultValue={e.postalCode ?? ""}
                        autoComplete="postal-code"
                        inputMode="numeric"
                      />
                    </div>
                    <div>
                      <Label htmlFor="me-city">Ville</Label>
                      <Input id="me-city" name="city" defaultValue={e.city ?? ""} autoComplete="address-level2" />
                    </div>
                    <div>
                      <Label htmlFor="me-ec">Contact d&apos;urgence</Label>
                      {/* Sans remplissage automatique : le téléphone proposait le nom et le numéro du salarié lui-même. */}
                      <Input
                        id="me-ec"
                        name="emergencyContact"
                        autoComplete="off"
                        defaultValue={e.emergencyContact ?? ""}
                      />
                    </div>
                    <div>
                      <Label htmlFor="me-ep">Son téléphone</Label>
                      <Input
                        id="me-ep"
                        name="emergencyPhone"
                        type="tel"
                        autoComplete="off"
                        defaultValue={formatPhone(e.emergencyPhone)}
                      />
                    </div>
                  </div>
                </ActionForm>
              </details>
            </section>

            <section className={card}>
              <h3 className="mb-1 text-body font-bold text-fg">Santé au travail</h3>
              <dl className="divide-y divide-border">
                <Row label="Dernière visite">{day(e.medicalVisitDate)}</Row>
                <Row label="Suivi renforcé">{e.reinforcedMedical ? "Oui" : "Non"}</Row>
              </dl>
            </section>
          </div>
        </section>
      </div>
    </>
  );
}
