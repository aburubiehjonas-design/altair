import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Money, formatEUR } from "@/lib/finance";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { recordSensitiveView } from "@/lib/services/compliance/sensitive-views";
import { listEstablishments } from "@/lib/services/account/structure";
import { employeeDeletionBlockers, getEmployee, teamNames } from "@/lib/services/team/team";
import { employeeAccess } from "@/lib/services/team/employee-space";
import { ROLE_LABEL } from "@/lib/auth/permissions";
import { ActionForm } from "@/components/ui/action-form";
import { AccessPartsFields } from "@/components/team/access-parts-fields";
import { headers } from "next/headers";
import { publicOrigin } from "@/lib/http/public-origin";
import { PART_HOME, describeParts } from "@/lib/team/access-parts";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { accessKindAction, grantAccessAction, revokeAccessAction, setPasswordAction } from "../space-actions";
import { DEFAULT_TEAMS, contractChains, contractKindLabel, formatIban } from "@/lib/team/hr";
import { Alert, Badge, Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { ArrowLeft, ChevronRight, IdCard, Pencil, Smartphone, Users } from "lucide-react";
import { employeeHierarchy, managerCandidates } from "@/lib/services/team/employee-file";
import { setManagerAction } from "../fiche-actions";
import { Modal } from "./fiche-parts";
import { ContratsTab } from "./tab-contrats";
import { TempsTab } from "./tab-temps";
import { CongesTab } from "./tab-conges";
import { DocumentsTab } from "./tab-documents";
import { EmployeeForm } from "../employee-form";
import { employeeWorkPermits } from "@/lib/team/work-permits";
import { SMIC_REFERENCE, belowSmic } from "@/lib/team/minimum-wage";
import { contractWarnings } from "@/lib/team/contract-checks";
import { ArchiveEmployeeForm, DeleteEmployeeForm, PlanningHiddenForm } from "../contract-forms";
import { DevelopmentCard } from "@/components/team/development-card";
import { transferTargets } from "@/lib/services/team/employee-transfer";
import { transferEmployeeAction } from "../transfer-actions";
import { formatPhone } from "@/lib/contact";
import { RowHistory } from "@/components/ui/row-history";
import { pluriel } from "@/lib/format/pluriel";
import { logged } from "@/lib/fallback";

export const metadata: Metadata = { title: "Fiche salarié" };
const day = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : "");
const dec = (v: string | null, unit: string) =>
  v ? `${String(Number(v)).replace(".", ",")} ${unit}` : "Donnée manquante";
// Onglets de la fiche (demande du porteur, 05/12/2026, mise en page d'après sa capture).
const TABS = [
  { key: "informations", label: "Informations personnelles" },
  { key: "contrats", label: "Contrats" },
  { key: "temps", label: "Heures et disponibilités" },
  { key: "conges", label: "Absences et congés" },
  { key: "documents", label: "Documents" },
  { key: "acces", label: "Accès à ALTAIR" },
] as const;
type TabKey = (typeof TABS)[number]["key"];
const LEAD_ROLES = ["owner", "admin", "director", "manager"];
const longDay = (d: string | null | undefined) =>
  d
    ? new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", {
        weekday: "long",
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : null;
const GENDER: Record<string, string> = { F: "Femme", M: "Homme", X: "Autre" };

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-2 py-1.5 text-sm sm:grid-cols-[11rem_minmax(0,1fr)]">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children ?? <span className="text-muted">Non renseigné</span>}</dd>
    </div>
  );
}

export default async function EmployeePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const s = await requirePage("team.view");
  // Modules fermés pour l'organisation (packs) : non proposés dans « Accès salarié ».
  const hiddenParts = Object.values(PART_HOME).filter((p) => pathHidden(p, viewOf(s.org)));
  const { id } = await params;
  const sp = await searchParams;
  const tab: TabKey = TABS.some((t) => t.key === sp.onglet) ? (sp.onglet as TabKey) : "informations";
  let data;
  try {
    data = await getEmployee(s.ctx, id, { reveal: sp.voir === "1" });
  } catch {
    notFound();
  }
  // Fiche ouverte par un membre qui voit les données RH sensibles (NIR, IBAN, santé, salaires) : consultation tracée
  // (TRA-005), chemin construit côté serveur, jamais bloquante.
  if (data && hasPermission(s.ctx, "team.sensitive"))
    await recordSensitiveView(s.ctx, "team.sensitive", `/equipe/${data.employee?.id ?? id}`).catch((e) =>
      console.error("[audit] consultation sensible", e),
    );
  if (!data) notFound();
  const { employee: e, contracts, current } = data;
  const blockers = hasPermission(s.ctx, "team.manage") ? await employeeDeletionBlockers(s.ctx, e.id) : [];
  const smic =
    current && !e.archivedAt
      ? belowSmic(current, e.birthDate, new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }))
      : null;
  // RHP-08 (v0.597) : erreurs classiques du contrat en cours, signalées sans bloquer.
  const contractAlerts = current && !e.archivedAt ? contractWarnings(current) : [];
  const canManage = hasPermission(s.ctx, "team.manage");
  const [ests, teams] =
    canManage && tab === "informations" && sp.modifier === "1"
      ? await Promise.all([listEstablishments(s.ctx), teamNames(s.ctx)])
      : [[], []];
  const chains = contractChains(contracts);
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const canSensitiveFiles = hasPermission(s.ctx, "team.sensitive");
  const canPrivacyExport = hasPermission(s.ctx, "privacy.manage") && canSensitiveFiles;
  const access = await employeeAccess(s.ctx, e.id);
  // Adresse du site pour les liens des applications à installer (v0.256).
  const origin = publicOrigin(await headers());
  const role = access.linked && access.active && access.role ? (access.role as keyof typeof ROLE_LABEL) : null;
  const hierarchy = await employeeHierarchy(s.ctx, e.id);
  // Établissements du même groupe d'établissements (Admin ALTAIR, v0.343) où le transférer.
  const targets =
    canManage && !e.archivedAt && tab === "acces"
      ? await transferTargets(s.ctx, e.id).catch(logged("equipe/[id]", []))
      : [];
  const candidates = tab === "acces" && canManage ? await managerCandidates(s.ctx, e.id) : [];
  return (
    <>
      <Link
        href="/equipe"
        className="mb-3 inline-flex items-center gap-2 text-body font-semibold text-fg hover:text-accent sm:mb-6"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> Retour
        <span className="hidden sm:inline"> à la liste des collaborateurs</span>
      </Link>
      <section
        className="mb-4 min-w-0 rounded-card bg-surface-2 p-4 sm:mb-6 sm:rounded-sheet sm:p-8"
        data-employee-header
      >
        <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4">
          <div className="flex min-w-0 items-center gap-3 sm:gap-5">
            <span
              aria-hidden
              className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-accent-soft font-display text-lg sm:h-20 sm:w-20 sm:text-h1 font-bold text-accent"
            >
              {`${e.firstName.trim()[0] ?? ""}${e.lastName.trim()[0] ?? ""}`.toUpperCase()}
            </span>
            <div className="min-w-0">
              <h1 className="break-words text-h3 font-bold leading-tight tracking-[-0.025em] text-fg sm:text-display">
                {e.firstName} {e.lastName.toUpperCase()}
              </h1>
              <p className="mt-1 text-sm text-muted">
                Matricule {e.registryNumber}
                {current ? ` · ${current.position}` : ""}
                {e.archivedAt && <Badge className="ml-2">Sorti des effectifs</Badge>}
              </p>
              <RowHistory ctx={s.ctx} entityType="employee" entityId={e.id} className="mt-1" />
              {hierarchy.supervised.length > 0 && (
                <Link
                  href={`/equipe/${e.id}?onglet=${tab}&fenetre=supervises`}
                  scroll={false}
                  data-supervises
                  className="mt-2 inline-flex items-center gap-2 rounded-full bg-[var(--mod-rh-soft)] px-3 py-1 text-sm font-medium text-[var(--mod-rh)] hover:brightness-95"
                >
                  <Users className="h-4 w-4" aria-hidden /> Responsable de {hierarchy.supervised.length} personne
                  {hierarchy.supervised.length > 1 ? "s" : ""} <ChevronRight className="h-4 w-4" aria-hidden />
                </Link>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {role ? (
              <Badge
                tone={LEAD_ROLES.includes(role) ? "accent" : "neutral"}
                className="px-3 py-1 text-meta font-medium"
              >
                {ROLE_LABEL[role]}
              </Badge>
            ) : (
              <Badge className="px-3 py-1 text-meta font-medium">Sans accès</Badge>
            )}
            {canPrivacyExport && (
              <details className="text-sm" data-privacy-export>
                <summary className="cursor-pointer font-medium text-accent hover:underline">Export RGPD (ZIP)</summary>
                <div className="mt-2 max-w-xs rounded-xl border border-border bg-surface p-4 text-xs">
                  <p className="mb-2">
                    Cet export contient des données sensibles (numéro de sécurité sociale, IBAN, documents) : il est
                    tracé dans le journal. Vérifiez-le avant de le remettre à la personne.
                  </p>
                  <a
                    href={`/conformite/rgpd/export?salarie=${e.id}`}
                    className="font-medium text-accent hover:underline"
                  >
                    Télécharger l&apos;export
                  </a>
                </div>
              </details>
            )}
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:mt-7 sm:grid-cols-3 sm:gap-5 lg:grid-cols-6">
          {(
            [
              [
                "Début du contrat",
                longDay(
                  chains.find((c) => c.versions.some((v) => v.id === current?.id))?.root.startDate ??
                    current?.startDate,
                ),
              ],
              ["Fin du contrat", current ? (current.endDate ? longDay(current.endDate) : "-") : null],
              ["Type de contrat", current ? contractKindLabel(current.kind) : null],
              ["Établissement", data.establishmentName],
              ["Équipe", e.team],
              [
                "Responsable hiérarchique",
                hierarchy.manager ? (
                  <Link href={`/equipe/${hierarchy.manager.id}`} className="hover:text-accent">
                    {hierarchy.manager.firstName} {hierarchy.manager.lastName}
                  </Link>
                ) : (
                  "-"
                ),
              ],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-xs font-semibold text-muted sm:text-sm sm:text-fg">{k}</dt>
              <dd className="mt-0.5 break-words first-letter:uppercase sm:mt-1.5">
                {v ?? <span className="text-muted">Non renseigné</span>}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      {sp.cree === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Fiche salarié créée." />
        </div>
      )}
      {sp["embauche-rapide"] &&
        (() => {
          const k = sp["embauche-rapide"];
          const title = "Salarié embauché, contrat enregistré.";
          const text =
            k === "invite"
              ? "Son accès Mon planning lui est parti par e-mail : il complète lui-même sa fiche, vous serez prévenu pour vérifier."
              : k === "lien"
                ? "Aucune boîte d'envoi reliée : ouvrez l'onglet Accès pour copier son lien de connexion et le lui transmettre."
                : k === "compte"
                  ? "Il a déjà un compte ALTAIR : Mon planning est ajouté à ses accès."
                  : k === "acces-refuse"
                    ? "Son accès n'a pas pu être ouvert : faites-le depuis l'onglet Accès."
                    : "Sans e-mail : complétez sa fiche ici, ou ajoutez son e-mail pour qu'il la complète lui-même.";
          return (
            <div className="mb-4" data-quick-hired={k}>
              <Alert tone={k === "acces-refuse" ? "warning" : "success"} title={title}>
                {text} Pensez à la DPAE avant le premier jour.
              </Alert>
            </div>
          );
        })()}
      {sp.avenant &&
        (() => {
          const [weeks, delta, kind] = sp.avenant.split("~");
          const n = Number(weeks) || 0;
          return (
            <div className="mb-4" data-retro-impact>
              <Alert
                tone="warning"
                title={`Avenant rétroactif enregistré : il recalcule ${pluriel(n, "semaine")} déjà écoulée(s).`}
              >
                {delta && /^-?\d+(\.\d+)?$/.test(delta) ? (
                  <>
                    Masse salariale {kind === "charge" ? "chargée" : "brute"} estimée sur cette période :{" "}
                    <span className="num font-semibold">
                      {delta.startsWith("-") ? "" : "+"}
                      {formatEUR(Money.of(delta))}
                    </span>
                    . Le motif et cet effet sont inscrits au journal d&apos;audit.
                  </>
                ) : (
                  "Effet sur la masse salariale : Donnée manquante (heures ou taux non valorisables). Le motif est inscrit au journal d'audit."
                )}
              </Alert>
            </div>
          );
        })()}
      {sp.embauche && (
        <div className="mb-4" data-hired>
          <Alert
            tone="success"
            title={`Fiche salarié créée et parcours d'intégration démarré (${Number(sp.embauche) || 0} étapes).`}
          >
            Saisissez maintenant le contrat et la DPAE ; l&apos;intégration se suit dans{" "}
            <Link href="/equipe/integration" className="text-accent hover:underline">
              Équipe › Intégration
            </Link>
            .
          </Alert>
        </div>
      )}
      <nav
        className="mb-5 flex gap-1 overflow-x-auto sm:mb-8 rounded-full border border-border bg-surface p-1.5 [scrollbar-width:none]"
        aria-label="Sections de la fiche"
      >
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/equipe/${e.id}?onglet=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={cn(
              "whitespace-nowrap rounded-full px-3.5 py-2 text-body sm:px-4 sm:py-2.5",
              tab === t.key ? "bg-surface-2 font-semibold text-fg" : "font-medium text-muted hover:text-fg",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {tab !== "documents" && tab !== "contrats" && (
        <h2 className="mb-6 text-2xl font-bold tracking-[-0.02em] text-fg">{TABS.find((t) => t.key === tab)?.label}</h2>
      )}

      {tab === "informations" &&
        (sp.modifier === "1" && canManage ? (
          <Card className="max-w-4xl">
            <CardTitle
              action={
                <Link href={`/equipe/${e.id}`} className="text-xs text-muted hover:text-fg">
                  Annuler
                </Link>
              }
            >
              Modifier la fiche
            </CardTitle>
            <EmployeeForm
              employee={{ ...e, id: e.id }}
              establishments={ests.map((r) => ({ id: r.e.id, name: r.e.name }))}
              teams={[...new Set([...teams, ...DEFAULT_TEAMS])]}
              canSensitive={data.canSeeSensitive}
              masked={{ socialSecurity: data.socialSecurity, iban: data.iban }}
            />
          </Card>
        ) : (
          <div className="grid gap-6 xl:grid-cols-2">
            <Card>
              <CardTitle>
                <span className="inline-flex items-center gap-3">
                  <span aria-hidden className="grid h-9 w-9 place-items-center rounded-btn bg-accent-soft text-accent">
                    <IdCard className="h-4 w-4" />
                  </span>
                  État civil
                </span>
              </CardTitle>
              <dl>
                <Row label="Prénom">{e.firstName}</Row>
                <Row label="Nom de naissance">{e.birthName}</Row>
                {e.lastName !== e.birthName && <Row label="Nom d'usage">{e.lastName}</Row>}
                <Row label="Genre">{e.gender ? GENDER[e.gender] : null}</Row>
                <Row label="Naissance">
                  {e.birthDate
                    ? `${day(e.birthDate)}${e.birthPlace ? ` à ${e.birthPlace}` : ""}${e.birthDepartment ? ` [${e.birthDepartment}]` : ""}${e.birthCountry ? ` (${e.birthCountry})` : ""}`
                    : null}
                </Row>
                <Row label="Nationalité">{e.nationality}</Row>
                <Row label="Situation familiale">{e.familySituation}</Row>
                {data.canSeeSensitive &&
                  employeeWorkPermits(e).map((p, i) => (
                    <Row key={i} label={i === 0 ? "Autorisation de travail" : ""}>
                      {[
                        p.type,
                        p.number ? `n° ${p.number}` : null,
                        p.validFrom ? `du ${day(p.validFrom)}` : null,
                        p.expiry ? `jusqu'au ${day(p.expiry)}` : null,
                        p.authorizationDate ? `autorisée le ${day(p.authorizationDate)}` : null,
                        p.pending ? "pas encore reçue" : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Row>
                  ))}
              </dl>
            </Card>
            <Card>
              <CardTitle>
                <span className="inline-flex items-center gap-3">
                  <span aria-hidden className="grid h-9 w-9 place-items-center rounded-btn bg-accent-soft text-accent">
                    <Smartphone className="h-4 w-4" />
                  </span>
                  Coordonnées
                </span>
              </CardTitle>
              <dl>
                <Row label="E-mail">
                  {e.email && (
                    <a href={`mailto:${e.email}`} className="hover:text-accent">
                      {e.email}
                    </a>
                  )}
                </Row>
                <Row label="Téléphone">
                  {e.phone && (
                    <a href={`tel:${e.phone}`} className="hover:text-accent">
                      {formatPhone(e.phone)}
                    </a>
                  )}
                </Row>
                <Row label="Adresse">
                  {e.addressLine || e.city
                    ? [e.addressLine, [e.postalCode, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")
                    : null}
                </Row>
              </dl>
            </Card>
            <Card>
              <CardTitle
                hint="Chiffrées sur le serveur"
                action={
                  (data.canSeeSensitive && (data.socialSecurity || data.iban)) || data.assistanceMasked ? (
                    sp.voir === "1" ? (
                      <Link href={`/equipe/${e.id}`} className="text-xs text-muted hover:text-fg">
                        Masquer
                      </Link>
                    ) : (
                      <Link href={`/equipe/${e.id}?voir=1`} className="text-xs text-accent hover:underline">
                        Afficher en clair
                      </Link>
                    )
                  ) : undefined
                }
              >
                Sécurité sociale et banque
              </CardTitle>
              {data.assistanceMasked && (
                <p className="mb-2 text-xs text-muted" data-assistance-masque>
                  Assistance ALTAIR : NIR, IBAN, titre de séjour et santé sont masqués. « Afficher en clair » est
                  inscrit au journal du restaurant.
                </p>
              )}
              <dl>
                <Row label="N° de sécurité sociale">
                  {data.socialSecurity && <span className="num">{data.socialSecurity}</span>}
                </Row>
                <Row label="IBAN">
                  {data.iban && (
                    <span className="num">
                      {sp.voir === "1" && data.canSeeSensitive ? formatIban(data.iban) : data.iban}
                    </span>
                  )}
                </Row>
                <Row label="BIC">{e.bic}</Row>
                <Row label="Titulaire du compte">{e.accountHolder}</Row>
              </dl>
              {sp.voir === "1" && data.canSeeSensitive && (
                <p className="mt-2 text-xs text-muted">Cette consultation est inscrite au journal d&apos;audit.</p>
              )}
            </Card>
            <Card>
              <CardTitle>Santé et urgence</CardTitle>
              <dl>
                {(data.canSeeSensitive || data.assistanceMasked) && (
                  <>
                    <Row label="Handicap (RQTH)">
                      {data.assistanceMasked ? "Masqué pendant l'assistance" : e.disability ? "Oui" : "Non"}
                    </Row>
                    <Row label="Suivi médical">
                      {data.assistanceMasked
                        ? "Masqué pendant l'assistance"
                        : e.reinforcedMedical
                          ? "Renforcé"
                          : "Simple"}
                    </Row>
                  </>
                )}
                {data.canSeeSensitive && (
                  <Row label="Dernière visite">{e.medicalVisitDate ? day(e.medicalVisitDate) : null}</Row>
                )}
                {data.canSeeSensitive && (
                  <Row label="Prochaine visite (date saisie)">
                    {e.medicalVisitNextDue ? day(e.medicalVisitNextDue) : null}
                  </Row>
                )}
                <Row label="Contact d'urgence">
                  {e.emergencyContact || e.emergencyPhone ? (
                    <>
                      {e.emergencyContact}
                      {e.emergencyPhone && (
                        <>
                          {" "}
                          ·{" "}
                          <a href={`tel:${e.emergencyPhone}`} className="hover:text-accent">
                            {formatPhone(e.emergencyPhone)}
                          </a>
                        </>
                      )}
                    </>
                  ) : null}
                </Row>
              </dl>
            </Card>
            <DevelopmentCard employeeId={e.id} />
          </div>
        ))}

      {tab === "informations" && sp.modifier !== "1" && canManage && (
        <div className="pointer-events-none sticky bottom-20 z-10 mt-8 flex justify-end sm:justify-center lg:bottom-6">
          <Link
            href={`/equipe/${e.id}?modifier=1`}
            aria-label="Modifier les informations personnelles"
            className="pointer-events-auto inline-flex h-12 items-center gap-2 rounded-full border border-border bg-surface px-5 text-body font-semibold text-fg shadow-float hover:border-border-strong sm:px-6"
          >
            <Pencil className="h-4 w-4" aria-hidden /> Modifier
            <span className="hidden sm:inline"> les informations personnelles</span>
          </Link>
        </div>
      )}

      {tab === "temps" && (
        <TempsTab
          ctx={s.ctx}
          employeeId={e.id}
          canManage={canManage}
          archived={!!e.archivedAt}
          sp={sp}
          contractLine={
            current
              ? `${contractKindLabel(current.kind)}${current.weeklyHours ? ` · ${dec(current.weeklyHours, "h par semaine")}` : ""} · ${current.position}`
              : null
          }
        />
      )}
      {tab === "conges" && <CongesTab ctx={s.ctx} employeeId={e.id} />}

      {tab === "acces" && (
        <div className="grid gap-6 xl:grid-cols-2">
          <Card className="xl:col-span-2" data-manager-card>
            <CardTitle hint="Sur la fiche de la personne choisie, « Responsable de N personnes » apparaît sous son nom (cliquable : la liste)">
              Responsable hiérarchique
            </CardTitle>
            {canManage && !e.archivedAt ? (
              <ActionForm
                action={setManagerAction}
                hidden={{ employeeId: e.id }}
                submit="Enregistrer"
                className="flex flex-wrap items-end gap-2 space-y-0"
                buttonClass="inline-flex h-10 items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
              >
                <div className="min-w-[16rem]">
                  <Label htmlFor="mgr">Responsable</Label>
                  <Select id="mgr" name="managerId" defaultValue={hierarchy.manager?.id ?? ""}>
                    <option value="">Aucun</option>
                    {candidates.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.firstName} {c.lastName} ({c.team})
                      </option>
                    ))}
                  </Select>
                </div>
              </ActionForm>
            ) : (
              <p className="text-sm">
                {hierarchy.manager ? `${hierarchy.manager.firstName} ${hierarchy.manager.lastName}` : "Aucun"}
              </p>
            )}
          </Card>
          {access && (
            <Card className="xl:col-span-2">
              <CardTitle hint="un ou plusieurs modules à cocher : le salarié ne voit que ceux-là">
                Accès salarié
              </CardTitle>
              {access.linked && access.active ? (
                <p className="mb-3 text-sm">
                  Accès ouvert pour <strong>{access.email}</strong>
                  {access.parts
                    ? ` (${describeParts(access.parts)})`
                    : access.role
                      ? ` (${ROLE_LABEL[access.role as keyof typeof ROLE_LABEL]})`
                      : ""}
                  .{" "}
                  {access.shared
                    ? "Compte partagé avec une autre organisation : la personne utilise son mot de passe habituel (« mot de passe oublié » sinon)."
                    : access.lastLoginAt
                      ? `Dernière connexion le ${access.lastLoginAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}.`
                      : access.pendingInviteUntil
                        ? `Lien d'invitation valable jusqu'au ${access.pendingInviteUntil.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}, pas encore utilisé.`
                        : "Pas encore connecté."}
                </p>
              ) : (
                <p className="mb-3 text-sm text-muted">
                  {access.email
                    ? `Le salarié n'a pas encore d'accès. Un compte sera créé pour ${access.email}, limité à son établissement. Cochez les modules qu'il peut ouvrir : il ne verra que ceux-là, et reçoit par e-mail le lien de l'application de chacun.`
                    : "Renseignez l'e-mail du salarié sur sa fiche pour lui ouvrir un accès."}
                </p>
              )}
              {canManage && !e.archivedAt && (
                <div className="flex flex-wrap items-start gap-3">
                  {(!access.linked || !access.active || (!access.lastLoginAt && !access.shared)) && access.email && (
                    <ActionForm
                      action={grantAccessAction}
                      hidden={{ employeeId: e.id }}
                      submit={access.linked && access.active ? "Enregistrer" : "Ouvrir l'accès"}
                      pending="Ouverture…"
                      className="min-w-0 flex-1"
                    >
                      <AccessPartsFields
                        defaults={access.linked && access.parts?.length ? access.parts : undefined}
                        origin={origin}
                        hidden={hiddenParts}
                      />
                      <PasswordField hint="Le salarié se connecte avec son e-mail et ce mot de passe (12 caractères au moins). Laissé vide : un lien d'invitation lui permet de choisir le sien." />
                    </ActionForm>
                  )}
                  {access.linked && access.active && (!!access.lastLoginAt || access.shared) && access.parts && (
                    <ActionForm
                      action={accessKindAction}
                      hidden={{ employeeId: e.id }}
                      submit="Enregistrer les accès"
                      buttonClass="inline-flex h-9 items-center rounded-btn border border-border px-4 text-sm bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                      className="min-w-0 flex-1"
                    >
                      <AccessPartsFields defaults={access.parts} origin={origin} hidden={hiddenParts} />
                    </ActionForm>
                  )}
                  {access.linked && access.active && access.parts && !access.shared && !!access.lastLoginAt && (
                    <ActionForm
                      action={setPasswordAction}
                      hidden={{ employeeId: e.id }}
                      submit="Changer le mot de passe"
                      reset
                      buttonClass="inline-flex h-9 items-center rounded-btn border border-border px-4 text-sm bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                      className="min-w-0 flex-1"
                    >
                      <PasswordField
                        required
                        hint="Mot de passe oublié : choisissez-en un nouveau et donnez-le au salarié. Il est déconnecté de ses appareils."
                      />
                    </ActionForm>
                  )}
                  {access.linked && access.active && access.parts && (
                    <ActionForm
                      action={revokeAccessAction}
                      hidden={{ employeeId: e.id }}
                      submit="Retirer l'accès"
                      confirm="Retirer l'accès de ce salarié ? Il ne pourra plus se connecter."
                      buttonClass="inline-flex h-9 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-danger hover:text-danger"
                    />
                  )}
                </div>
              )}
            </Card>
          )}
          {canManage && (
            <Card className="xl:col-span-2">
              <CardTitle>Effectifs</CardTitle>
              <p className="mb-3 text-xs text-muted">
                {e.archivedAt
                  ? "Ce salarié n'apparaît plus dans l'équipe ni dans le planning. Il reste dans le registre du personnel (conservation 5 ans après le départ)."
                  : "Pour un départ, enregistrez d'abord la fin du contrat dans l'onglet Contrats : la fiche sort alors des effectifs automatiquement (le jour qui suit une fin à venir). À la sortie, son accès à ALTAIR est retiré."}
              </p>
              <ArchiveEmployeeForm id={e.id} archived={!!e.archivedAt} />
              {!e.archivedAt && (
                <div className="mt-4 border-t border-border pt-4">
                  <p className="mb-2 text-xs text-muted">
                    {e.planningHidden
                      ? "Masqué du planning : il n'y apparaît que s'il a un shift ou une absence dans la semaine. Il reste dans les effectifs, le registre et la masse salariale."
                      : "Masquer du planning une personne qui reste dans les effectifs mais n'est pas planifiée (direction, absence longue…)."}
                  </p>
                  <PlanningHiddenForm id={e.id} hidden={e.planningHidden} />
                </div>
              )}
              {targets.length > 0 && (
                <div className="mt-4 border-t border-border pt-4" data-transfert>
                  <p className="mb-2 text-xs text-muted">
                    Transférer vers un autre établissement du groupe. Même compte : il change d&apos;établissement,
                    contrat inchangé. Autre société : sa fiche et son contrat sont recopiés chez le nouvel employeur à
                    partir de la date choisie, et le contrat ici se termine la veille (DPAE à faire par le nouvel
                    employeur).
                  </p>
                  <ActionForm
                    action={transferEmployeeAction}
                    hidden={{ employeeId: e.id }}
                    submit="Transférer"
                    pending="Transfert…"
                    className="grid gap-2 sm:grid-cols-[1fr_170px_auto] sm:items-end sm:space-y-0"
                    confirm={`Transférer ${e.firstName} ${e.lastName} vers l'établissement choisi ?`}
                  >
                    <div>
                      <Label htmlFor="tr-target" required>
                        Établissement
                      </Label>
                      <Select id="tr-target" name="targetEstablishmentId" required defaultValue="">
                        <option value="" disabled>
                          Choisir
                        </option>
                        {targets.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.sameAccount ? t.name : `${t.name} · ${t.organizationName}`}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="tr-date" required>
                        À partir du
                      </Label>
                      <Input id="tr-date" name="date" type="date" required defaultValue={today} />
                      <p className="mt-1 text-xs text-muted">
                        Même compte : la mutation prend effet tout de suite (pas de date à venir).
                      </p>
                    </div>
                  </ActionForm>
                </div>
              )}
              <div className="mt-4 border-t border-border pt-4">
                {blockers.length ? (
                  <p className="text-xs text-muted">
                    Suppression impossible ({blockers.join(", ")}) : la fiche est conservée comme la loi l&apos;exige.
                    Sortez plutôt le salarié des effectifs.
                  </p>
                ) : (
                  <>
                    <p className="mb-2 text-xs text-muted">
                      Fiche créée par erreur : aucun contrat, pointage ni document. Elle peut être supprimée
                      définitivement.
                    </p>
                    <DeleteEmployeeForm id={e.id} name={`${e.firstName} ${e.lastName}`} />
                  </>
                )}
              </div>
            </Card>
          )}
        </div>
      )}

      {sp.fenetre === "supervises" && (
        <Modal title={`Personnes supervisées par ${e.firstName}`} closeHref={`/equipe/${e.id}?onglet=${tab}`}>
          <ul className="divide-y divide-border">
            {hierarchy.supervised.map((p) => (
              <li key={p.id} className="flex items-center justify-between py-2.5 text-sm">
                <Link href={`/equipe/${p.id}`} className="font-medium hover:text-accent">
                  {p.firstName} {p.lastName}
                </Link>
                <span className="text-xs text-muted">{p.team}</span>
              </li>
            ))}
          </ul>
        </Modal>
      )}
      {tab === "documents" && <DocumentsTab ctx={s.ctx} employee={e} canManage={canManage} sp={sp} today={today} />}
      {tab === "contrats" && smic && (
        <div className="mb-4" data-smic-warning>
          <Alert
            tone="warning"
            title={`Taux horaire brut du contrat en cours : ${smic.rate.replace(".", ",")} €, sous le SMIC horaire brut (${smic.smic.replace(".", ",")} €).`}
          >
            Vérifiez la rémunération avec votre expert-comptable. Montant du SMIC vérifié le{" "}
            {SMIC_REFERENCE.verifiedOn.split("-").reverse().join("/")} sur {SMIC_REFERENCE.source} ; les minima de la
            grille HCR ne sont pas contrôlés.
          </Alert>
        </div>
      )}
      {tab === "contrats" && contractAlerts.length > 0 && (
        <div className="mb-4" data-contract-warnings>
          <Alert tone="warning" title="À vérifier sur le contrat en cours">
            <ul className="list-disc space-y-1 pl-5">
              {contractAlerts.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
            <p className="mt-2">Rien n&apos;est bloqué : faites valider par votre expert-comptable ou votre avocat.</p>
          </Alert>
        </div>
      )}
      {tab === "contrats" && (
        <ContratsTab
          ctx={s.ctx}
          employee={e}
          contracts={contracts}
          current={current}
          chains={chains}
          canManage={canManage}
          canSeePay={data.canSeePay}
          sp={sp}
          today={today}
        />
      )}
    </>
  );
}

/** Mot de passe choisi par le responsable pour le salarié (v0.235). */
function PasswordField({ hint, required }: { hint: string; required?: boolean }) {
  return (
    <div className="max-w-sm">
      <Label htmlFor="acces-mdp" required={required}>
        Mot de passe du salarié
      </Label>
      <Input
        id="acces-mdp"
        name="password"
        type="text"
        autoComplete="new-password"
        minLength={12}
        maxLength={256}
        required={required}
        spellCheck={false}
      />
      <p className="mt-1 text-xs text-muted">{hint}</p>
    </div>
  );
}
