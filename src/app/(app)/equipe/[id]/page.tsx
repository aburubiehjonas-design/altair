import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Money, formatEUR } from "@/lib/finance";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { recordSensitiveView } from "@/lib/services/sensitive-views";
import { listEstablishments } from "@/lib/services/structure";
import { END_REASONS, employeeDeletionBlockers, getEmployee, teamNames } from "@/lib/services/team";
import { availableDocuments, employeeDossier } from "@/lib/services/hr-documents";
import { SETTLEMENT_LINES, WARNING_KINDS } from "@/lib/team/templates";
import { FILE_CATEGORIES, employeeAccess, fileCategoryLabel, listEmployeeFilesDetailed } from "@/lib/services/employee-space";
import { ROLE_LABEL } from "@/lib/auth/permissions";
import { ActionForm } from "@/components/ui/action-form";
import { AccessPartsFields } from "@/components/team/access-parts-fields";
import { describeParts } from "@/lib/team/access-parts";
import { accessKindAction, deleteFileAction, grantAccessAction, revokeAccessAction, uploadFileAction } from "../space-actions";
import { cancelSignatureAction, resendSignatureAction, sendForSignatureAction } from "../signature-actions";
import { SIGNABLE_KINDS, SIGNATURE_STATUS_LABEL, listSignatures } from "@/lib/services/signatures";
import { activeMailConfig } from "@/lib/services/mail";
import { signatureEventLabel } from "@/lib/documents/sign";
import { CDD_REASONS, DEFAULT_TEAMS, contractChains, MEAL_BENEFITS, categoryLabel, contractKindLabel, formatIban } from "@/lib/team/hr";
import { Alert, Badge, Card, CardTitle, Input, Label, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { ArrowLeft, IdCard, Pencil, Smartphone } from "lucide-react";
import { EmployeeForm } from "../employee-form";
import { SMIC_REFERENCE, belowSmic } from "@/lib/team/minimum-wage";
import { AddContractForm, ArchiveEmployeeForm, DeleteEmployeeForm, EndContractForm, PlanningHiddenForm } from "../contract-forms";
import { recordDpaeAction } from "../actions";
import { attachDpaeReceiptAction, declareDpaeAction } from "../dpae-actions";
import { dpaeOverview, type DpaeOverview } from "@/lib/services/dpae";
import { DPAE_API } from "@/lib/integrations/dpae";
import { DPAE_STATE_LABEL, dpaeState } from "@/lib/compliance/rules";
import { DevelopmentCard } from "@/components/team/development-card";


export const metadata: Metadata = { title: "Fiche salarié" };
const day = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : "");
const dec = (v: string | null, unit: string) => (v ? `${String(Number(v)).replace(".", ",")} ${unit}` : "Donnée manquante");
// Onglets de la fiche (demande du porteur, 05/12/2026, mise en page d'après sa capture).
const TABS = [
  { key: "informations", label: "Informations personnelles" }, { key: "contrats", label: "Contrats" },
  { key: "temps", label: "Temps de travail et disponibilités" }, { key: "conges", label: "Congés et Absences" },
  { key: "documents", label: "Documents" }, { key: "acces", label: "Planification et accès" },
] as const;
type TabKey = (typeof TABS)[number]["key"];
const LEAD_ROLES = ["owner", "admin", "director", "manager"];
const longDay = (d: string | null | undefined) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : null);
const GENDER: Record<string, string> = { F: "Femme", M: "Homme", X: "Autre" };

const small = "mt-1 h-8 rounded-[10px] border border-border px-2 text-xs text-fg";
/** Saisie au moment de la génération : le PDF s'ouvre dans un nouvel onglet, rien n'est enregistré hormis la trace d'audit. */
function DocInputForm({ employeeId, kind, contractId, today, canSign }: { employeeId: string; kind: string; contractId: string | null; today: string; canSign: boolean }) {
  return (
    <form method="get" action={`/equipe/${employeeId}/document`} target="_blank" className="flex w-full flex-wrap items-end gap-2 sm:w-auto">
      <input type="hidden" name="type" value={kind} />
      <input type="hidden" name="employeeId" value={employeeId} />
      {contractId && <input type="hidden" name="c" value={contractId} />}
      {kind === "avertissement" && (<>
        <label className="text-[11px] text-muted">Motif<select name="warningKind" className={`${small} block`}>{WARNING_KINDS.map((w) => <option key={w.code} value={w.code}>{w.label}</option>)}</select></label>
        <label className="text-[11px] text-muted">Rang<select name="rank" className={`${small} block`}><option value="1">1er</option><option value="2">2e</option><option value="3">3e</option></select></label>
        <label className="text-[11px] text-muted">Date des faits<input type="date" name="date" max={today} required className={`${small} block`} /></label>
        <label className="min-w-[14rem] flex-1 text-[11px] text-muted">Faits (durée du retard, description)<input name="detail" maxLength={1500} className={`${small} block w-full`} /></label>
      </>)}
      {kind === "fin_essai" && <label className="text-[11px] text-muted">Fin de l&apos;essai le<input type="date" name="endDate" min={today} required className={`${small} block`} /></label>}
      {kind === "releve_heures" && <label className="text-[11px] text-muted">Mois<input type="month" name="month" max={today.slice(0, 7)} defaultValue={today.slice(0, 7)} required className={`${small} block`} /></label>}
      {kind === "acompte" && (<>
        <label className="text-[11px] text-muted">Montant (€)<input name="amount" inputMode="decimal" className={`${small} block w-24`} /></label>
        <label className="text-[11px] text-muted">Mois<input type="month" name="month" className={`${small} block`} /></label>
      </>)}
      {kind === "solde_tout_compte" && (<>
        {SETTLEMENT_LINES.map((l) => <label key={l.code} className="text-[11px] text-muted">{l.label} (€)<input name={`stc_${l.code}`} inputMode="decimal" className={`${small} block w-28`} /></label>)}
        <p className="w-full text-[11px] text-muted">Montants bruts du dernier bulletin de paie (logiciel de paie). Sans montant, le reçu sort en projet à compléter.</p>
      </>)}
      <button type="submit" className="h-8 rounded-[10px] border border-border px-2.5 text-xs bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Générer le PDF</button>
      {canSign && <button type="submit" formAction={sendForSignatureAction} formTarget="_self" className="h-8 rounded-[10px] bg-accent px-2.5 text-xs font-semibold text-white shadow-accent hover:bg-accent-strong">Envoyer pour signature</button>}
    </form>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="grid grid-cols-[11rem_1fr] gap-2 py-1.5 text-sm"><dt className="text-muted">{label}</dt><dd>{children ?? <span className="text-muted">Non renseigné</span>}</dd></div>;
}

export default async function EmployeePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requirePage("team.view");
  const { id } = await params;
  const sp = await searchParams;
  const tab: TabKey = TABS.some((t) => t.key === sp.onglet) ? sp.onglet as TabKey : "informations";
  let data;
  try { data = await getEmployee(s.ctx, id, { reveal: sp.voir === "1" }); } catch { notFound(); }
  // Fiche ouverte par un membre qui voit les données RH sensibles (NIR, IBAN, santé, salaires) : consultation tracée
  // (TRA-005), chemin construit côté serveur, jamais bloquante.
  if (data && hasPermission(s.ctx, "team.sensitive")) await recordSensitiveView(s.ctx, "team.sensitive", `/equipe/${data.employee?.id ?? id}`).catch((e) => console.error("[audit] consultation sensible", e));
  if (!data) notFound();
  const { employee: e, contracts, current } = data;
  const blockers = hasPermission(s.ctx, "team.manage") ? await employeeDeletionBlockers(s.ctx, e.id) : [];
  const smic = current && !e.archivedAt ? belowSmic(current, e.birthDate, new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" })) : null;
  const canManage = hasPermission(s.ctx, "team.manage");
  const [ests, teams] = canManage && tab === "informations" && sp.modifier === "1" ? await Promise.all([listEstablishments(s.ctx), teamNames(s.ctx)]) : [[], []];
  const latest = contracts[0];
  const chains = contractChains(contracts);
  const docs = tab === "documents" ? await availableDocuments(s.ctx, e.id) : [];
  const dossier = tab === "documents" ? await employeeDossier(s.ctx, e.id) : null;
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const fileList = tab === "documents" ? await listEmployeeFilesDetailed(s.ctx, e.id) : { files: [], hiddenCount: 0 };
  const files = fileList.files;
  const canSensitiveFiles = hasPermission(s.ctx, "team.sensitive");
  const canPrivacyExport = hasPermission(s.ctx, "privacy.manage") && canSensitiveFiles;
  const signatures = tab === "documents" ? await listSignatures(s.ctx, e.id) : [];
  const mailReady = tab === "documents" && canManage && !!(await activeMailConfig(s.ctx.organizationId));
  const canSign = (kind: string) => mailReady && !!e.email && !e.archivedAt && SIGNABLE_KINDS.includes(kind as never);
  const access = await employeeAccess(s.ctx, e.id);
  const role = access.linked && access.active && access.role ? access.role as keyof typeof ROLE_LABEL : null;
  const dpae = new Map<string, DpaeOverview>(tab === "contrats" ? await Promise.all(chains.map(async ({ root }) => [root.id, await dpaeOverview(s.ctx, root.id)] as const)) : []);
  return (
    <>
      <Link href="/equipe" className="mb-6 inline-flex items-center gap-2 text-[15px] font-semibold text-fg hover:text-accent"><ArrowLeft className="h-4 w-4" aria-hidden /> Retour à la liste des collaborateurs</Link>
      <section className="mb-6 rounded-[28px] bg-surface-2 p-6 sm:p-8" data-employee-header>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-5">
            <span aria-hidden className="grid h-20 w-20 shrink-0 place-items-center rounded-full bg-accent-soft font-display text-[28px] font-bold text-accent">{`${e.firstName.trim()[0] ?? ""}${e.lastName.trim()[0] ?? ""}`.toUpperCase()}</span>
            <div className="min-w-0">
              <h1 className="text-[28px] font-bold leading-tight tracking-[-0.025em] text-fg sm:text-[34px]">{e.firstName} {e.lastName.toUpperCase()}</h1>
              <p className="mt-1 text-sm text-muted">Matricule {e.registryNumber}{current ? ` · ${current.position}` : ""}{e.archivedAt && <Badge className="ml-2">Sorti des effectifs</Badge>}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {role ? <Badge tone={LEAD_ROLES.includes(role) ? "accent" : "neutral"} className="px-3 py-1 text-[13px] font-medium">{ROLE_LABEL[role]}</Badge> : <Badge className="px-3 py-1 text-[13px] font-medium">Sans accès</Badge>}
            {canPrivacyExport && (
              <details className="text-sm" data-privacy-export>
                <summary className="cursor-pointer font-medium text-accent hover:underline">Export RGPD (ZIP)</summary>
                <div className="mt-2 max-w-xs rounded-xl border border-border bg-surface p-4 text-xs">
                  <p className="mb-2">Cet export contient des données sensibles (numéro de sécurité sociale, IBAN, documents) : il est tracé dans le journal. Vérifiez-le avant de le remettre à la personne.</p>
                  <a href={`/conformite/rgpd/export?salarie=${e.id}`} className="font-medium text-accent hover:underline">Télécharger l&apos;export</a>
                </div>
              </details>
            )}
          </div>
        </div>
        <dl className="mt-7 grid gap-5 text-sm sm:grid-cols-3 lg:grid-cols-5">
          {([
            ["Début du contrat", longDay(chains.find((c) => c.versions.some((v) => v.id === current?.id))?.root.startDate ?? current?.startDate)],
            ["Fin du contrat", current ? (current.endDate ? longDay(current.endDate) : "-") : null],
            ["Type de contrat", current ? contractKindLabel(current.kind) : null],
            ["Établissement", data.establishmentName],
            ["Équipe", e.team],
          ] as const).map(([k, v]) => (
            <div key={k}><dt className="font-semibold text-fg">{k}</dt><dd className="mt-1.5 first-letter:uppercase">{v ?? <span className="text-muted">Non renseigné</span>}</dd></div>
          ))}
        </dl>
      </section>
      {sp.cree === "1" && <div className="mb-4"><Alert tone="success" title="Fiche salarié créée." /></div>}
      {sp.avenant && (() => {
        const [weeks, delta, kind] = sp.avenant.split("~");
        const n = Number(weeks) || 0;
        return <div className="mb-4" data-retro-impact><Alert tone="warning" title={`Avenant rétroactif enregistré : il recalcule ${n} semaine(s) déjà écoulée(s).`}>
          {delta && /^-?\d+(\.\d+)?$/.test(delta) ? <>Masse salariale {kind === "charge" ? "chargée" : "brute"} estimée sur cette période : <span className="num font-semibold">{delta.startsWith("-") ? "" : "+"}{formatEUR(Money.of(delta))}</span>. Le motif et cet effet sont inscrits au journal d&apos;audit.</> : "Effet sur la masse salariale : Donnée manquante (heures ou taux non valorisables). Le motif est inscrit au journal d'audit."}
        </Alert></div>;
      })()}
      {sp.embauche && <div className="mb-4" data-hired><Alert tone="success" title={`Fiche salarié créée et parcours d'intégration démarré (${Number(sp.embauche) || 0} étapes).`}>Saisissez maintenant le contrat et la DPAE ; l&apos;intégration se suit dans <Link href="/equipe/integration" className="text-accent hover:underline">Équipe › Intégration</Link>.</Alert></div>}
      <nav className="mb-8 flex gap-1 overflow-x-auto rounded-full border border-border bg-surface p-1.5 [scrollbar-width:none]" aria-label="Sections de la fiche">
        {TABS.map((t) => (
          <Link key={t.key} href={`/equipe/${e.id}?onglet=${t.key}`} aria-current={tab === t.key ? "page" : undefined}
            className={cn("whitespace-nowrap rounded-full px-4 py-2.5 text-[15px]", tab === t.key ? "bg-surface-2 font-semibold text-fg" : "font-medium text-muted hover:text-fg")}>{t.label}</Link>
        ))}
      </nav>
      {tab !== "documents" && tab !== "contrats" && <h2 className="mb-6 text-[24px] font-bold tracking-[-0.02em] text-fg">{TABS.find((t) => t.key === tab)?.label}</h2>}

      {tab === "informations" && (sp.modifier === "1" && canManage ? (
        <Card className="max-w-4xl">
          <CardTitle action={<Link href={`/equipe/${e.id}`} className="text-xs text-muted hover:text-fg">Annuler</Link>}>Modifier la fiche</CardTitle>
          <EmployeeForm employee={{ ...e, id: e.id }} establishments={ests.map((r) => ({ id: r.e.id, name: r.e.name }))} teams={[...new Set([...teams, ...DEFAULT_TEAMS])]}
            canSensitive={data.canSeeSensitive} masked={{ socialSecurity: data.socialSecurity, iban: data.iban }} />
        </Card>
      ) : (
        <div className="grid gap-6 xl:grid-cols-2">
          <Card>
            <CardTitle><span className="inline-flex items-center gap-3"><span aria-hidden className="grid h-9 w-9 place-items-center rounded-[10px] bg-accent-soft text-accent"><IdCard className="h-4 w-4" /></span>État civil</span></CardTitle>
            <dl>
              <Row label="Prénom">{e.firstName}</Row>
              <Row label="Nom de naissance">{e.birthName}</Row>
              {e.lastName !== e.birthName && <Row label="Nom d'usage">{e.lastName}</Row>}
              <Row label="Genre">{e.gender ? GENDER[e.gender] : null}</Row>
              <Row label="Naissance">{e.birthDate ? `${day(e.birthDate)}${e.birthPlace ? ` à ${e.birthPlace}` : ""}${e.birthDepartment ? ` [${e.birthDepartment}]` : ""}${e.birthCountry ? ` (${e.birthCountry})` : ""}` : null}</Row>
              <Row label="Nationalité">{e.nationality}</Row>
              <Row label="Situation familiale">{e.familySituation}</Row>
              {data.canSeeSensitive && (e.workPermitType || e.workPermitExpiry) && <Row label="Titre de séjour">{[e.workPermitType, e.workPermitNumber, e.workPermitExpiry ? `valable jusqu'au ${day(e.workPermitExpiry)}` : null].filter(Boolean).join(" · ")}</Row>}
            </dl>
          </Card>
          <Card>
            <CardTitle><span className="inline-flex items-center gap-3"><span aria-hidden className="grid h-9 w-9 place-items-center rounded-[10px] bg-accent-soft text-accent"><Smartphone className="h-4 w-4" /></span>Coordonnées</span></CardTitle>
            <dl>
              <Row label="E-mail">{e.email && <a href={`mailto:${e.email}`} className="hover:text-accent">{e.email}</a>}</Row>
              <Row label="Téléphone">{e.phone && <a href={`tel:${e.phone}`} className="hover:text-accent">{e.phone}</a>}</Row>
              <Row label="Adresse">{e.addressLine || e.city ? [e.addressLine, [e.postalCode, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") : null}</Row>
            </dl>
          </Card>
          <Card>
            <CardTitle hint="Chiffrées sur le serveur" action={data.canSeeSensitive && (data.socialSecurity || data.iban) ? (sp.voir === "1"
              ? <Link href={`/equipe/${e.id}`} className="text-xs text-muted hover:text-fg">Masquer</Link>
              : <Link href={`/equipe/${e.id}?voir=1`} className="text-xs text-accent hover:underline">Afficher en clair</Link>) : undefined}>Sécurité sociale et banque</CardTitle>
            <dl>
              <Row label="N° de sécurité sociale">{data.socialSecurity && <span className="num">{data.socialSecurity}</span>}</Row>
              <Row label="IBAN">{data.iban && <span className="num">{sp.voir === "1" && data.canSeeSensitive ? formatIban(data.iban) : data.iban}</span>}</Row>
              <Row label="BIC">{e.bic}</Row>
              <Row label="Titulaire du compte">{e.accountHolder}</Row>
            </dl>
            {sp.voir === "1" && data.canSeeSensitive && <p className="mt-2 text-[11px] text-muted">Cette consultation est inscrite au journal d&apos;audit.</p>}
          </Card>
          <Card>
            <CardTitle>Santé et urgence</CardTitle>
            <dl>
              <Row label="Handicap (RQTH)">{e.disability ? "Oui" : "Non"}</Row>
              <Row label="Suivi médical">{e.reinforcedMedical ? "Renforcé" : "Simple"}</Row>
              {data.canSeeSensitive && <Row label="Dernière visite">{e.medicalVisitDate ? day(e.medicalVisitDate) : null}</Row>}
              {data.canSeeSensitive && <Row label="Prochaine visite (date saisie)">{e.medicalVisitNextDue ? day(e.medicalVisitNextDue) : null}</Row>}
              <Row label="Contact d'urgence">{e.emergencyContact || e.emergencyPhone ? <>{e.emergencyContact}{e.emergencyPhone && <> · <a href={`tel:${e.emergencyPhone}`} className="hover:text-accent">{e.emergencyPhone}</a></>}</> : null}</Row>
            </dl>
          </Card>
          <DevelopmentCard employeeId={e.id} />
          {e.notes && <Card className="xl:col-span-2"><CardTitle>Notes internes</CardTitle><p className="whitespace-pre-line text-sm">{e.notes}</p></Card>}
        </div>
      ))}

      {tab === "informations" && sp.modifier !== "1" && canManage && (
        <div className="pointer-events-none sticky bottom-20 z-10 mt-8 flex justify-center lg:bottom-6">
          <Link href={`/equipe/${e.id}?modifier=1`} className="pointer-events-auto inline-flex h-12 items-center gap-2 rounded-full border border-border bg-surface px-6 text-[15px] font-semibold text-fg shadow-float hover:border-border-strong"><Pencil className="h-4 w-4" aria-hidden /> Modifier les informations personnelles</Link>
        </div>
      )}

      {tab === "temps" && (
        <div className="grid gap-6 xl:grid-cols-2">
          <Card>
            <CardTitle>Temps de travail</CardTitle>
            <dl>
              <Row label="Durée du contrat">{current?.weeklyHours ? dec(current.weeklyHours, "h par semaine") : null}</Row>
              <Row label="Poste">{current?.position}</Row>
              <Row label="Équipe">{e.team}</Row>
              <Row label="Dans le planning">{e.planningHidden ? "Masqué (apparaît seulement s'il a un shift ou une absence)" : "Affiché"}</Row>
            </dl>
          </Card>
          <Card>
            <CardTitle>Planning et pointages</CardTitle>
            <p className="mb-4 text-sm text-muted">Les shifts, les disponibilités et les heures pointées de {e.firstName} se consultent dans le planning et la pointeuse.</p>
            <div className="flex flex-wrap gap-2">
              <Link href="/planning" className={buttonClass("secondary", "sm")}>Ouvrir le planning</Link>
              <Link href="/pointeuse/semaine" className={buttonClass("secondary", "sm")}>Pointages de la semaine</Link>
            </div>
          </Card>
        </div>
      )}

      {tab === "conges" && (
        <Card className="max-w-3xl">
          <CardTitle>Congés et absences</CardTitle>
          <p className="mb-4 text-sm text-muted">Compteurs de congés payés, absences enregistrées et demandes de {e.firstName}.</p>
          <div className="flex flex-wrap gap-2">
            <Link href={`/equipe/conges/${e.id}`} className={buttonClass("primary", "sm")}>Voir les compteurs et absences</Link>
            <Link href="/equipe/demandes" className={buttonClass("secondary", "sm")}>Demandes d&apos;absence</Link>
          </div>
        </Card>
      )}

      {tab === "acces" && (
        <div className="grid gap-6 xl:grid-cols-2">
          {access && (
            <Card className="xl:col-span-2">
              <CardTitle hint="Espace salarié, HACCP, RH et planning : un, deux ou les trois">Accès salarié</CardTitle>
              {access.linked && access.active ? (
                <p className="mb-3 text-sm">Accès ouvert pour <strong>{access.email}</strong>{access.parts ? ` (${describeParts(access.parts)})` : access.role ? ` (${ROLE_LABEL[access.role as keyof typeof ROLE_LABEL]})` : ""}. {access.shared ? "Compte partagé avec une autre organisation : la personne utilise son mot de passe habituel (« mot de passe oublié » sinon)." : access.lastLoginAt ? `Dernière connexion le ${access.lastLoginAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}.` : access.pendingInviteUntil ? `Lien d'invitation valable jusqu'au ${access.pendingInviteUntil.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}, pas encore utilisé.` : "Pas encore connecté."}</p>
              ) : (
                <p className="mb-3 text-sm text-muted">{access.email ? `Le salarié n'a pas encore d'accès. Un compte sera créé pour ${access.email}, limité à son établissement. Cochez un ou plusieurs accès : « Espace salarié » (son planning, ses documents, les messages), « HACCP » (relevés, nettoyage, traçabilité, tâches du jour), « RH et planning » (fiches salariés, planning de l'équipe, pointeuse, documents RH).` : "Renseignez l'e-mail du salarié sur sa fiche pour lui ouvrir un accès."}</p>
              )}
              {canManage && !e.archivedAt && (
                <div className="flex flex-wrap items-start gap-3">
                  {(!access.linked || !access.active || (!access.lastLoginAt && !access.shared)) && access.email && (
                    <ActionForm action={grantAccessAction} hidden={{ employeeId: e.id }} submit={access.linked && access.active ? "Nouveau lien d'invitation" : "Ouvrir l'accès"} pending="Ouverture…" className="min-w-0 flex-1">
                      <AccessPartsFields defaults={access.linked && access.parts?.length ? access.parts : undefined} />
                    </ActionForm>
                  )}
                  {access.linked && access.active && (!!access.lastLoginAt || access.shared) && access.parts && (
                    <ActionForm action={accessKindAction} hidden={{ employeeId: e.id }} submit="Enregistrer les accès" buttonClass="inline-flex h-9 items-center rounded-[10px] border border-border px-4 text-sm bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2" className="min-w-0 flex-1">
                      <AccessPartsFields defaults={access.parts} />
                    </ActionForm>
                  )}
                  {access.linked && access.active && access.parts && (
                    <ActionForm action={revokeAccessAction} hidden={{ employeeId: e.id }} submit="Retirer l'accès" confirm="Retirer l'accès de ce salarié ? Il ne pourra plus se connecter." buttonClass="inline-flex h-9 items-center rounded-[10px] border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-danger hover:text-danger" />
                  )}
                </div>
              )}
            </Card>
          )}
          {canManage && (
            <Card className="xl:col-span-2">
              <CardTitle>Effectifs</CardTitle>
              <p className="mb-3 text-xs text-muted">{e.archivedAt ? "Ce salarié n'apparaît plus dans l'équipe ni dans le planning. Il reste dans le registre du personnel (conservation 5 ans après le départ)." : "Pour un départ, enregistrez d'abord la fin du contrat dans l'onglet Contrats : la fiche sort alors des effectifs automatiquement (le jour qui suit une fin à venir). À la sortie, son accès à ALTAIR et son code PIN de pointeuse sont retirés."}</p>
              <ArchiveEmployeeForm id={e.id} archived={!!e.archivedAt} />
              {!e.archivedAt && (
                <div className="mt-4 border-t border-border pt-4">
                  <p className="mb-2 text-xs text-muted">{e.planningHidden ? "Masqué du planning : il n'y apparaît que s'il a un shift ou une absence dans la semaine. Il reste dans les effectifs, le registre et la masse salariale." : "Masquer du planning une personne qui reste dans les effectifs mais n'est pas planifiée (direction, absence longue…)."}</p>
                  <PlanningHiddenForm id={e.id} hidden={e.planningHidden} />
                </div>
              )}
              <div className="mt-4 border-t border-border pt-4">
                {blockers.length
                  ? <p className="text-xs text-muted">Suppression impossible ({blockers.join(", ")}) : la fiche est conservée comme la loi l&apos;exige. Sortez plutôt le salarié des effectifs.</p>
                  : <><p className="mb-2 text-xs text-muted">Fiche créée par erreur : aucun contrat, pointage ni document. Elle peut être supprimée définitivement.</p><DeleteEmployeeForm id={e.id} name={`${e.firstName} ${e.lastName}`} /></>}
              </div>
            </Card>
          )}
        </div>
      )}

      {tab === "documents" && dossier && (
        <Card className="mb-6 max-w-3xl" id="dossier">
          <CardTitle hint="Calculé à partir de la fiche, des fichiers et des signatures : liste indicative ALTAIR, à valider par un professionnel">Dossier salarié numérique</CardTitle>
          <div className="mb-3 flex items-center gap-3">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuenow={dossier.pct} aria-valuemin={0} aria-valuemax={100} aria-label="Dossier complet">
              <div className={`h-full ${dossier.pct === 100 ? "bg-success" : "bg-accent"}`} style={{ width: `${dossier.pct}%` }} />
            </div>
            <span className="text-sm font-medium">{dossier.done} / {dossier.total} pièces</span>
          </div>
          <ul className="divide-y divide-border">
            {dossier.items.map((it) => (
              <li key={it.code} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span><span className="font-medium">{it.label}</span><span className="block text-xs text-muted">{it.detail}</span></span>
                <span className="flex items-center gap-2">
                  {canManage && it.action === "fiche" && <Link href={`/equipe/${e.id}?modifier=1`} className="text-xs text-accent hover:underline">Compléter la fiche</Link>}
                  {canManage && it.action === "fichier" && <a href="#fichiers" className="text-xs text-accent hover:underline">Déposer</a>}
                  <Badge tone={it.status === "ok" ? "success" : it.status === "alerte" ? "warning" : it.status === "manquant" ? "danger" : "neutral"}>
                    {it.status === "ok" ? "Présent" : it.status === "alerte" ? "À surveiller" : it.status === "manquant" ? "Manquant" : "Réservé"}</Badge>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {tab === "documents" && (
        <Card className="max-w-3xl">
          <CardTitle hint="Générés à partir de la fiche et du contrat, sans ressaisie">Documents RH</CardTitle>
          {!docs.length ? <p className="text-sm text-muted">Saisissez d&apos;abord un contrat pour générer des documents.</p> : (
            <ul className="divide-y divide-border">
              {docs.map((d) => {
                const href = `/equipe/${e.id}/document?type=${d.kind}${d.contractId ? `&c=${d.contractId}` : ""}`;
                return (
                  <li key={`${d.kind}-${d.contractId}`} className="flex flex-wrap items-start justify-between gap-3 py-3">
                    <div>
                      <p className="text-sm font-medium">{d.label}</p>
                      <p className="text-xs text-muted">{d.detail}</p>
                      {d.blocked && <p className="mt-1 text-xs text-muted">{d.blocked}</p>}
                      {!d.blocked && d.missing.length > 0 && (
                        <div className="mt-1 text-xs text-warning">À compléter : {d.missing.join(" ; ")}.{" "}
                          {canManage && <Link href="/equipe/employeur" className="text-accent hover:underline">Mentions employeur</Link>}
                        </div>
                      )}
                    </div>
                    {canManage && !d.blocked && !d.missing.length && d.needsInput && <DocInputForm employeeId={e.id} kind={d.kind} contractId={d.contractId} today={today} canSign={canSign(d.kind)} />}
                    {canManage && !d.blocked && !d.missing.length && !d.needsInput && (
                      <div className="flex flex-wrap gap-2">
                        <a href={href} target="_blank" rel="noopener" className="rounded-lg border border-border px-2.5 py-1 text-xs bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Voir le PDF</a>
                        <a href={`${href}&dl=1`} className="rounded-lg border border-border px-2.5 py-1 text-xs bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Télécharger</a>
                        {canSign(d.kind) && (
                          <form action={sendForSignatureAction}>
                            <input type="hidden" name="employeeId" value={e.id} /><input type="hidden" name="type" value={d.kind} />
                            {d.contractId && <input type="hidden" name="c" value={d.contractId} />}
                            <button type="submit" className="rounded-lg bg-accent px-2.5 py-1 text-xs font-semibold text-white shadow-accent hover:bg-accent-strong">Envoyer pour signature</button>
                          </form>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-4 text-[11px] text-muted">Modèles repris de vos documents, remplis avec la fiche et les mentions employeur : faites-les relire une fois par votre expert-comptable.
            {canManage && !mailReady && <> Pour les faire signer par e-mail, <Link href="/equipe/emails" className="text-accent hover:underline">activez l&apos;envoi d&apos;e-mails</Link>.</>}
            {canManage && mailReady && !e.email && " Pour les faire signer, renseignez l'e-mail du salarié."}</p>
        </Card>
      )}

      {tab === "documents" && (
        <Card className="mt-6 max-w-3xl" id="signatures">
          <CardTitle hint="Lien personnel et code à usage unique envoyés par e-mail ; l'exemplaire signé est rangé dans les fichiers du salarié">Signatures électroniques</CardTitle>
          {sp.signature === "envoyee" && <div className="mb-3"><Alert tone="success" title="Document envoyé pour signature : le salarié a reçu le lien par e-mail." /></div>}
          {sp.erreur && <div className="mb-3"><Alert tone="danger" title={sp.erreur.slice(0, 300)} /></div>}
          {signatures.length ? (
            <ul className="divide-y divide-border">
              {signatures.map((x) => (
                <li key={x.id} className="py-3 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium">{x.title}</p>
                      <p className="text-xs text-muted">Envoyé le {x.createdAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })} à {x.signerEmail}
                        {x.signedAt ? ` · signé le ${x.signedAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}` : x.status === "en_attente" ? ` · lien valable jusqu'au ${x.expiresAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}` : ""}</p>
                      {x.refusalNote && <p className="text-xs text-danger">Motif du refus : {x.refusalNote}</p>}
                      {x.status === "en_attente" && x.events.length > 1 && <p className="text-xs text-muted">Dernière étape : {signatureEventLabel(x.events[x.events.length - 1]!.event).toLowerCase()}</p>}
                    </div>
                    <Badge tone={x.status === "signe" ? "success" : x.status === "en_attente" ? (x.expiresAt < new Date() ? "danger" : "warning") : "neutral"}>
                      {x.status === "en_attente" && x.expiresAt < new Date() ? "Lien expiré" : SIGNATURE_STATUS_LABEL[x.status]}</Badge>
                  </div>
                  <div className="mt-2 flex flex-wrap items-start gap-2">
                    <a href={`/equipe/signatures/${x.id}`} target="_blank" rel="noopener" className="rounded-lg border border-border px-2.5 py-1 text-xs bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">{x.status === "signe" ? "Voir l'exemplaire signé" : "Voir le document envoyé"}</a>
                    {canManage && x.status === "en_attente" && <>
                      <ActionForm action={resendSignatureAction} hidden={{ id: x.id, employeeId: e.id }} submit="Renvoyer le lien" pending="Envoi…" className="space-y-1" buttonClass="rounded-lg border border-border px-2.5 py-1 text-xs bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2" />
                      <ActionForm action={cancelSignatureAction} hidden={{ id: x.id, employeeId: e.id }} submit="Annuler" pending="…" className="space-y-1" confirm="Annuler cette demande de signature ?" buttonClass="rounded-lg border border-border bg-surface px-2.5 py-1 text-xs font-semibold text-muted shadow-xs hover:border-border-strong hover:bg-surface-2 hover:text-fg" />
                    </>}
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">Aucun document envoyé pour signature. Utilisez « Envoyer pour signature » sur un contrat, un avenant ou un courrier ci-dessus.</p>}
        </Card>
      )}

      {tab === "documents" && (
        <Card className="mt-6 max-w-3xl" id="fichiers">
          <CardTitle hint="Bulletins de paie, contrats signés, pièces : PDF ou image, 5 Mo maximum">Fichiers du salarié</CardTitle>
          {files.length ? (
            <ul className="mb-4 divide-y divide-border">
              {files.map((f) => (
                <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0"><span className="block truncate font-medium">{f.title}{f.duplicateOfId && <Badge tone="warning" className="ml-2" title="Même contenu qu'un fichier déjà déposé">Doublon</Badge>}{f.sensitivity !== "normal" && <Badge className="ml-2" title="Téléchargements enregistrés">{f.sensitivity === "restreint" ? "Accès restreint" : "Confidentiel"}</Badge>}</span><span className="text-xs text-muted">{fileCategoryLabel(f.category)} · {Math.max(1, Math.round(f.size / 1024))} Ko · {f.createdAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}{!f.visibleToEmployee && " · non visible par le salarié"}</span></span>
                  <span className="flex items-center gap-2">
                    <a href={`/fichiers/${f.id}`} target="_blank" rel="noopener" className="rounded-lg border border-border px-2.5 py-1 text-xs bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Voir</a>
                    {canManage && <ActionForm action={deleteFileAction} hidden={{ fileId: f.id, employeeId: e.id }} submit="Supprimer" confirm="Supprimer ce fichier ?" className="space-y-0" buttonClass="rounded-lg border border-border bg-surface px-2.5 py-1 text-xs font-semibold text-muted shadow-xs hover:border-danger hover:text-danger" />}
                  </span>
                </li>
              ))}
            </ul>
          ) : <p className="mb-4 text-sm text-muted">Aucun fichier déposé.</p>}
          {fileList.hiddenCount > 0 && <p className="mb-4 text-xs text-muted">{fileList.hiddenCount} document(s) de santé réservé(s) aux rôles qui voient les données sensibles.</p>}
          {canManage && (
            <ActionForm action={uploadFileAction} hidden={{ employeeId: e.id }} submit="Déposer le fichier" pending="Envoi…" reset>
              <div className="grid gap-3 sm:grid-cols-3">
                <div><Label htmlFor="f-cat" required>Catégorie</Label><Select id="f-cat" name="category" defaultValue="bulletin">{FILE_CATEGORIES.filter((c) => c.code !== "sante" || canSensitiveFiles).map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</Select></div>
                <div><Label htmlFor="f-period">Mois (bulletin)</Label><Input id="f-period" name="period" type="month" /></div>
                <div><Label htmlFor="f-title">Titre</Label><Input id="f-title" name="title" maxLength={120} placeholder="Automatique pour un bulletin" /></div>
              </div>
              <div><Label htmlFor="f-file" required>Fichier</Label><Input id="f-file" name="file" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" required className="pt-2" /></div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="hidden" /> Ne pas montrer ce fichier au salarié</label>
            </ActionForm>
          )}
        </Card>
      )}

      {tab === "contrats" && smic && (
        <div className="mb-4" data-smic-warning><Alert tone="warning" title={`Taux horaire brut du contrat en cours : ${smic.rate.replace(".", ",")} €, sous le SMIC horaire brut (${smic.smic.replace(".", ",")} €).`}>
          Vérifiez la rémunération avec votre expert-comptable. Montant du SMIC vérifié le {SMIC_REFERENCE.verifiedOn.split("-").reverse().join("/")} sur {SMIC_REFERENCE.source} ; les minima de la grille HCR ne sont pas contrôlés.
        </Alert></div>
      )}
      {tab === "contrats" && (
        <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
          <Card>
            <CardTitle hint={`${contracts.length} version(s)`}>Historique</CardTitle>
            {!contracts.length ? <p className="text-sm text-muted">Aucun contrat saisi.</p> : (
              <div className="space-y-5">
                {chains.map(({ root, versions }) => (
                  <div key={root.id} className="overflow-x-auto">
                    <h3 className="mb-1 text-[15px] font-semibold text-fg">{contractKindLabel(root.kind)} du {day(root.startDate)}</h3>
                    <DpaeBlock contract={root} canManage={canManage && !e.archivedAt} today={today} overview={dpae.get(root.id) ?? null} />
                    <table className={tableClass}>
                      <thead><tr><th>Version</th><th>Période</th><th>Poste</th><th>Classification</th><th className="text-right">Durée</th><th className="text-right">Rémunération brute</th></tr></thead>
                      <tbody>
                        {versions.map((c, i) => (
                          <tr key={c.id}>
                            <td>{i === 0 ? "Contrat initial" : `Avenant ${i}`}{c.id === current?.id && <Badge tone="success" className="ml-2">En cours</Badge>}</td>
                            <td className="num text-xs">{day(c.startDate)} → {c.endDate ? day(c.endDate) : "…"}{c.endReason && c.endReason !== "avenant" && <p className="text-muted">{END_REASONS.find((r) => r.code === c.endReason)?.label}</p>}{c.trialEndDate && <p className="text-muted">essai jusqu&apos;au {day(c.trialEndDate)}</p>}</td>
                            <td>{c.position}{c.cddReason && <p className="text-[11px] text-muted">{CDD_REASONS.find((r) => r.code === c.cddReason)?.label}{c.replacedPerson ? ` : ${c.replacedPerson}` : ""}</p>}</td>
                            <td className="text-xs">{c.level ? `Niveau ${c.level}${c.step ? `, échelon ${c.step}` : ""}` : "—"}<p className="text-muted">{categoryLabel(c.category)}</p></td>
                            <td className="num text-right">{dec(c.weeklyHours, "h")}</td>
                            <td className="num text-right">{c.monthlyGross ? `${String(Number(c.monthlyGross)).replace(".", ",")} € / mois` : c.hourlyRateGross ? `${String(Number(c.hourlyRateGross)).replace(".", ",")} € / h` : "Donnée manquante"}{c.mealBenefit && <p className="text-[11px] text-muted">{MEAL_BENEFITS.find((m) => m.code === c.mealBenefit)?.label}</p>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            )}
          </Card>
          {canManage && !e.archivedAt && (
            <div className="space-y-6">
              {current && (
                <Card>
                  <CardTitle>Avenant au contrat en cours</CardTitle>
                  <AddContractForm employeeId={e.id} amends={{ id: current.id, values: current }} />
                </Card>
              )}
              {current && (
                <Card>
                  <CardTitle>Fin du contrat en cours</CardTitle>
                  <EndContractForm contractId={current.id} reasons={END_REASONS} defaultDate={current.endDate ?? undefined} />
                </Card>
              )}
              {!current && (
                <Card>
                  <CardTitle>{latest ? "Nouveau contrat" : "Premier contrat"}</CardTitle>
                  <AddContractForm employeeId={e.id} />
                </Card>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}

/** DPAE du contrat initial (ADR-094) : constat sur ce qui est enregistré dans ALTAIR, sans délai légal. */
function DpaeBlock({ contract, canManage, today, overview: o }: { contract: { id: string; startDate: string; hireTime: string | null; dpaeStatus: string | null; dpaeDeclaredOn: string | null; dpaeReference: string | null; dpaeNote: string | null }; canManage: boolean; today: string; overview: DpaeOverview | null }) {
  const st = dpaeState(contract, today);
  const btn = "inline-flex h-8 items-center rounded-[10px] bg-accent px-3 text-xs font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50";
  return (
    <div className="mb-2 rounded-xl border border-border bg-surface-2/60 px-4 py-3 text-xs" data-dpae={st}>
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium">DPAE</span>
        <Badge tone={st === "enregistree" ? "success" : st === "non_concernee_declaree" ? "info" : st === "non_enregistree_contrat_commence" ? "warning" : "neutral"}>{DPAE_STATE_LABEL[st]}</Badge>
        {contract.dpaeDeclaredOn && <span className="text-muted">le {day(contract.dpaeDeclaredOn)}</span>}
        {contract.dpaeReference && <span className="text-muted">· n° {contract.dpaeReference}</span>}
        {contract.dpaeNote && <span className="text-muted">· {contract.dpaeNote}</span>}
        {o?.receipt && <a href={`/fichiers/${o.receipt.id}`} target="_blank" rel="noopener" className="text-accent hover:underline">Accusé de réception</a>}
        {o?.prepared && <a href={`/fichiers/${o.prepared.id}`} target="_blank" rel="noopener" className="text-accent hover:underline">DPAE préparée le {o.prepared.createdAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}</a>}
      </p>
      {o && o.notApplicable && <p className="mt-1 text-muted">{o.notApplicable}</p>}
      {o && !o.notApplicable && canManage && st !== "enregistree" && st !== "non_concernee_declaree" && (
        <div className="mt-2 space-y-2" data-dpae-un-clic>
          {o.blocking.filter((x) => !x.startsWith("Heure d'embauche")).length > 0 ? (
            <div className="rounded-lg border border-border bg-surface p-3">
              <p className="mb-1 font-medium">Pour déclarer en un clic, complétez :</p>
              <ul className="list-disc pl-4">{o.blocking.filter((x) => !x.startsWith("Heure d'embauche")).map((m) => <li key={m}>{m}</li>)}</ul>
            </div>
          ) : (
            <ActionForm action={declareDpaeAction} hidden={{ contractId: contract.id }} submit={o.prepared ? "Préparer à nouveau la DPAE" : "Déclarer la DPAE"} pending="Préparation…" buttonClass={btn} className="flex flex-wrap items-end gap-2 space-y-0">
              <div><Label htmlFor={`dpae-h-${contract.id}`} required>Heure d&apos;embauche</Label><Input id={`dpae-h-${contract.id}`} name="hireTime" type="time" required defaultValue={contract.hireTime ?? ""} className="h-8 w-28" /></div>
            </ActionForm>
          )}
          {o.missing.some((x) => x.startsWith("Numéro de sécurité sociale")) && <p className="text-muted">Numéro de sécurité sociale non renseigné : la DPAE se fait alors avec la date et le lieu de naissance.</p>}
          <p className="text-muted">{o.transport.reason} Tout est repris de la fiche et du contrat : rien à ressaisir. Dépôt sur <a href={DPAE_API.depositUrl} target="_blank" rel="noopener" className="text-accent hover:underline">net-entreprises.fr</a> ou urssaf.fr.</p>
          <ActionForm action={attachDpaeReceiptAction} hidden={{ contractId: contract.id }} submit="Ranger l'accusé de réception" pending="Envoi…" reset buttonClass="inline-flex h-8 items-center rounded-[10px] border border-border px-3 text-xs bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2" className="flex flex-wrap items-end gap-2 space-y-0">
            <div><Label htmlFor={`dpae-ar-${contract.id}`} required>Accusé de réception (PDF ou photo)</Label><Input id={`dpae-ar-${contract.id}`} name="file" type="file" required accept="application/pdf,image/jpeg,image/png,image/webp" className="h-8 pt-1 text-xs" /></div>
            <div><Label htmlFor={`dpae-ard-${contract.id}`}>Date</Label><Input id={`dpae-ard-${contract.id}`} name="declaredOn" type="date" max={today} defaultValue={today} className="h-8" /></div>
            <div><Label htmlFor={`dpae-arr-${contract.id}`}>N° (facultatif)</Label><Input id={`dpae-arr-${contract.id}`} name="reference" maxLength={40} className="h-8 w-36" /></div>
          </ActionForm>
        </div>
      )}
      {canManage && (
        <details className="mt-2">
          <summary className="cursor-pointer font-medium text-accent hover:underline">Saisir à la main ou corriger</summary>
          <ActionForm action={recordDpaeAction} hidden={{ contractId: contract.id }} submit="Enregistrer" className="mt-2 space-y-2" buttonClass="inline-flex h-8 items-center rounded-[10px] bg-accent px-3 text-xs font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50">
            <div className="grid gap-2 sm:grid-cols-2">
              <div><Label htmlFor={`dpae-s-${contract.id}`}>État</Label>
                <Select id={`dpae-s-${contract.id}`} name="status" defaultValue={contract.dpaeStatus ?? ""}>
                  <option value="">Non renseignée</option><option value="enregistree">DPAE enregistrée</option><option value="non_concernee_declaree">Non concerné (déclaration de l&apos;établissement)</option>
                </Select></div>
              <div><Label htmlFor={`dpae-d-${contract.id}`}>Date de la DPAE</Label><Input id={`dpae-d-${contract.id}`} name="declaredOn" type="date" max={today} defaultValue={contract.dpaeDeclaredOn ?? ""} /></div>
              <div><Label htmlFor={`dpae-r-${contract.id}`}>N° d&apos;accusé (facultatif)</Label><Input id={`dpae-r-${contract.id}`} name="reference" maxLength={40} defaultValue={contract.dpaeReference ?? ""} /></div>
              <div><Label htmlFor={`dpae-n-${contract.id}`}>Motif ou note</Label><Input id={`dpae-n-${contract.id}`} name="note" maxLength={300} defaultValue={contract.dpaeNote ?? ""} placeholder="Obligatoire pour « non concerné »" /></div>
            </div>
            <p className="text-[11px] text-muted">ALTAIR ne transmet rien à l&apos;URSSAF et n&apos;indique aucun délai : il garde la trace de ce que vous avez fait. Chaque correction est inscrite au journal.</p>
          </ActionForm>
        </details>
      )}
    </div>
  );
}

