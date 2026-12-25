import { shownContact } from "@/lib/team/contact-shown";
import { headers } from "next/headers";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import Link from "next/link";
import { CalendarCheck, ChevronRight, CircleHelp, LayoutGrid, Lightbulb, PenLine, UserCog } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { mustChangePassword } from "@/lib/services/team/own-password";
import { CORRECTION_FIELDS, myProfile } from "@/lib/services/team/employee-space";
import { categoryLabel, contractKindLabel } from "@/lib/team/hr";
import { otherToolsHref } from "@/lib/team/my-space";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/primitives";
import { PasswordForm } from "@/app/(app)/profil/forms";
import { requestCorrectionAction, updateMyContactAction } from "../espace-actions";
import { myMissingFields } from "@/lib/services/account/onboarding";
import { CompleteMyFile } from "./complete-file";
import { OpenDetails } from "./open-details";
import { formatPhone } from "@/lib/contact";
import { logged } from "@/lib/fallback";
import { testNotificationAction } from "@/app/(app)/notifications/actions";
import { NotLinked } from "@/components/team/my-space/not-linked";

export const metadata = { title: "Moi" };
const day = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : null);
const GENDER: Record<string, string> = { F: "Femme", M: "Homme", X: "Autre" };
const card = "rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs";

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
  const password = (
    // v0.679 (« moins de texte ») : le formulaire s'ouvre d'un toucher, au lieu de trois champs vides toujours affichés.
    <OpenDetails className={`${card} group scroll-mt-20`} id="mot-de-passe" initial={toChoose} data-password>
      <summary className="-my-3 flex min-h-12 cursor-pointer list-none items-center justify-between text-body font-bold text-fg">
        Mot de passe
        <span className="text-sm font-semibold text-accent group-open:hidden">Changer</span>
      </summary>
      <div className="mt-3">
        <PasswordForm email={s.user.email} />
      </div>
    </OpenDetails>
  );
  // Idées et demandes à l'équipe ALTAIR : aussi pour un compte « Mon planning » seul, même sans fiche salarié reliée.
  const ideas = (
    <>
      {/* Audit 360° (chantier 17) : ce compte n'ouvre pas la page Aide d'ALTAIR, il a la sienne. */}
      <Link
        href="/mon-planning/aide"
        className="mb-4 flex items-center gap-3 rounded-2xl border border-border bg-surface px-4 py-3 shadow-xs hover:border-border-strong"
        data-mon-aide-link
      >
        <span className="flex-1 text-sm">
          <span className="block font-semibold text-fg">
            <CircleHelp aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Aide
          </span>
          <span className="block text-xs text-muted">Mes horaires, un congé, ma fiche de paie : comment faire</span>
        </span>
        <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
      </Link>
      <Link
        href="/idees?depuis=/mon-planning/moi"
        className="mb-4 flex items-center gap-3 rounded-2xl border border-border bg-surface px-4 py-3 shadow-xs hover:border-border-strong"
        data-idee-link
      >
        <span className="flex-1 text-sm">
          <span className="block font-semibold text-fg">
            <Lightbulb aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> IA.LTAIR
          </span>
          <span className="block text-xs text-muted">Une fonction qui manque, un écran à changer</span>
        </span>
        <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
      </Link>
    </>
  );
  // Audit 360° (C18-009) : identifiant, autres appareils, données et suppression du compte, aussi pour un salarié.
  const account = (
    <Link
      href="/mon-planning/compte"
      className="mb-4 flex items-center gap-3 rounded-2xl border border-border bg-surface px-4 py-3 shadow-xs hover:border-border-strong"
      data-mon-compte-link
    >
      <span className="flex-1 text-sm">
        <span className="block font-semibold text-fg">
          <UserCog aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Mon compte
        </span>
        <span className="block text-xs text-muted">E-mail de connexion, autres appareils, mes données</span>
      </span>
      <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
    </Link>
  );
  if (!p)
    return (
      <>
        <NotLinked title="Moi" />
        <div className="mt-4">
          {account}
          {ideas}
        </div>
        {password}
      </>
    );
  const e = p.employee,
    c = p.current;
  const missing = (await myMissingFields(s.ctx).catch(logged("mon-planning/moi", null))) ?? [];
  return (
    <>
      <h1 className="text-h3 font-bold tracking-[-0.02em] text-fg">
        {e.firstName} {e.lastName}
      </h1>
      <p className="mb-4 text-sm text-muted">
        {e.team} · {p.establishmentName}
        {c ? ` · ${c.position}` : ""}
      </p>
      {missing.length > 0 && !e.archivedAt && <CompleteMyFile missing={missing} />}
      {/* v0.286 : signature tracée une fois, pour le planning et tous les documents. */}
      <Link
        href="/mon-planning/signature"
        className="mb-4 flex items-center gap-3 rounded-2xl border border-border bg-surface px-4 py-3 shadow-xs hover:border-border-strong"
        data-ma-signature-link
      >
        <span className="flex-1 text-sm">
          <span className="block font-semibold text-fg">
            <PenLine aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Ma signature et mon paraphe
          </span>
          <span className="block text-xs text-muted">Pour le planning et tous vos documents</span>
        </span>
        <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
      </Link>
      {/* A-15 (v0.559) : disponibilités déclarées par le salarié. */}
      <Link
        href="/mon-planning/disponibilites"
        className="mb-4 flex items-center gap-3 rounded-2xl border border-border bg-surface px-4 py-3 shadow-xs hover:border-border-strong"
        data-mes-disponibilites-link
      >
        <span className="flex-1 text-sm">
          <span className="block font-semibold text-fg">
            <CalendarCheck aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Mes disponibilités
          </span>
          <span className="block text-xs text-muted">Les jours et heures où vous pouvez travailler</span>
        </span>
        <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
      </Link>
      {account}
      {ideas}
      <div className="grid gap-4 md:grid-cols-2 md:items-start">
        <section className={card}>
          <h2 className="mb-1 text-body font-bold text-fg">Contrat en cours</h2>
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
              {c.endDate && <Row label="Jusqu'au">{day(c.endDate)}</Row>}
              {c.trialEndDate && <Row label="Fin d'essai">{day(c.trialEndDate)}</Row>}
              <Row label="Durée">
                {c.weeklyHours ? `${String(Number(c.weeklyHours)).replace(".", ",")} h par semaine` : null}
              </Row>
            </dl>
          ) : (
            <p className="text-sm text-muted">Aucun contrat en cours.</p>
          )}
        </section>

        <section className={card}>
          <h2 className="mb-1 text-body font-bold text-fg">Identité</h2>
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

        <section className={card}>
          <h2 className="mb-1 text-body font-bold text-fg">Coordonnées</h2>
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
            >
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <Label htmlFor="me-phone">Téléphone</Label>
                  <Input id="me-phone" name="phone" type="tel" defaultValue={formatPhone(e.phone)} autoComplete="tel" />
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

        <div className="space-y-4">
          <section className={card}>
            <h2 className="mb-1 text-body font-bold text-fg">Santé au travail</h2>
            <dl className="divide-y divide-border">
              <Row label="Dernière visite">{day(e.medicalVisitDate)}</Row>
              <Row label="Suivi renforcé">{e.reinforcedMedical ? "Oui" : "Non"}</Row>
            </dl>
          </section>
          {/* AP2-10 (audit applis v0.705, v0.741) : vérifier soi-même que les notifications arrivent sur ce téléphone. */}
          <section className={card} data-test-notification>
            <h2 className="mb-1 text-body font-bold text-fg">Notifications</h2>
            <p className="mb-3 text-xs text-muted">
              Envoyez-vous un essai : il arrive dans la cloche et, si vous les avez acceptées, sur ce téléphone dans la
              minute.
            </p>
            <ActionForm action={testNotificationAction} submit="M'envoyer une notification d'essai" pending="Envoi…" />
            <Link
              href="/mon-planning/notifications/reglages"
              className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline"
            >
              Choisir ce que je reçois
            </Link>
          </section>
          {password}
          {other && (
            <Link href={other} className={`${card} flex items-center gap-3 hover:border-border-strong md:hidden`}>
              <span
                aria-hidden
                className="grid h-10 w-9 shrink-0 place-items-center rounded-btn bg-accent-soft text-accent"
              >
                <LayoutGrid className="h-4 w-4" />
              </span>
              <span className="flex-1 text-sm font-semibold text-fg">Mes autres outils</span>
              <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
            </Link>
          )}
        </div>
      </div>
    </>
  );
}
