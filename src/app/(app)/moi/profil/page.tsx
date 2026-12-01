import type { Metadata } from "next";
import Link from "next/link";
import { FileText } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { FILE_CATEGORIES, REQUESTABLE_KINDS, REQUEST_STATUS_LABEL, myAbsenceRequests, myFiles, myProfile } from "@/lib/services/employee-space";
import { ABSENCE_PARTS, absenceLabel } from "@/lib/team/planning";
import { categoryLabel, contractKindLabel } from "@/lib/team/hr";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { cancelRequestAction, requestAbsenceAction, updateContactAction } from "../actions";
import { mySignatures } from "@/lib/services/signatures";
import { myLeaveBalance } from "@/lib/services/leave";
import { LEAVE_UNITS, fmtDays, fmtRestHours, isNegative } from "@/lib/team/leave";

export const metadata: Metadata = { title: "Mon profil" };
const day = (d: string | null | undefined) => (d ? d.split("-").reverse().join("/") : null);
const GENDER: Record<string, string> = { F: "Femme", M: "Homme", X: "Autre" };
const STATUS_TONE: Record<string, "warning" | "success" | "danger" | "neutral"> = { en_attente: "warning", acceptee: "success", refusee: "danger", annulee: "neutral" };

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="grid grid-cols-[9.5rem_1fr] gap-2 py-1.5 text-sm"><dt className="text-muted">{label}</dt><dd>{children ?? <span className="text-muted">Non renseigné</span>}</dd></div>;
}

export default async function MyProfile() {
  const s = await requirePage("self.view");
  const p = await myProfile(s.ctx);
  if (!p) {
    return (
      <>
        <PageHeader eyebrow="Mon espace" title="Mon profil" />
        <EmptyState title="Votre compte n'est relié à aucune fiche salarié">Les réglages de votre compte (mot de passe, double authentification) sont dans <Link href="/profil" className="text-accent underline">Sécurité du compte</Link>.</EmptyState>
      </>
    );
  }
  const [files, requests, signatures, leave] = await Promise.all([myFiles(s.ctx), myAbsenceRequests(s.ctx), mySignatures(s.ctx), myLeaveBalance(s.ctx)]);
  const toSign = signatures.filter((x) => x.status === "en_attente" && x.expiresAt > new Date());
  const e = p.employee, c = p.current;
  const payslips = files.filter((f) => f.category === "bulletin");
  const others = files.filter((f) => f.category !== "bulletin");
  const lastContract = p.contracts[0];
  const left = !c && !!lastContract?.endDate && lastContract.endDate <= todayParis();
  const fileLink = (f: (typeof files)[number]) => (
    <li key={f.id} className="flex items-center justify-between gap-3 py-2 text-sm">
      <span className="flex min-w-0 items-center gap-2"><FileText className="h-4 w-4 shrink-0 text-muted" aria-hidden /><span className="truncate">{f.title}</span></span>
      <span className="flex gap-2"><a href={`/fichiers/${f.id}`} target="_blank" rel="noopener" className="rounded-lg border border-border px-2.5 py-1 text-xs bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Voir</a><a href={`/fichiers/${f.id}?dl=1`} className="rounded-lg border border-border px-2.5 py-1 text-xs bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Télécharger</a></span>
    </li>
  );
  return (
    <>
      <PageHeader eyebrow="Mon espace" title={`${e.firstName} ${e.lastName}`} description={<>{e.team} · {p.establishmentName}{c ? ` · ${c.position}` : ""}</>}
        actions={<Link href="/profil" className="text-sm text-muted hover:text-fg">Mot de passe et sécurité</Link>} />
      {toSign.length > 0 && (
        <Card className="mb-6 border-accent/50">
          <CardTitle hint="Lisez-les, puis signez avec le code reçu par e-mail">Documents à signer</CardTitle>
          <ul className="divide-y divide-border">
            {toSign.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>{x.title}<span className="block text-xs text-muted">À signer avant le {x.expiresAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}</span></span>
                <Link href={`/moi/signer/${x.id}`} className="inline-flex h-8 items-center rounded-[10px] bg-accent px-3 text-[13px] font-semibold text-white shadow-accent hover:bg-accent-strong">Lire et signer</Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {leave && (leave.cp.eligible || leave.rc.enabled || leave.rc.adjustmentsMin !== 0) && (
        <Card className="mb-6" data-my-leave>
          <CardTitle hint={`Calcul automatique au ${day(todayParis())}, à titre indicatif : votre bulletin de paie fait foi`}>Mon solde de congés</CardTitle>
          {leave.cp.eligible && (
            <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
              <div><dt className="text-[13px] font-medium text-muted">Solde N-1</dt><dd className={`num mt-1.5 text-[26px] font-bold leading-none tracking-[-0.035em] ${isNegative(leave.cp.balancePrev) ? "text-danger" : ""}`}>{fmtDays(leave.cp.balancePrev)}</dd></div>
              <div><dt className="text-[13px] font-medium text-muted">Solde N (en cours d&apos;acquisition)</dt><dd className={`num mt-1.5 text-[26px] font-bold leading-none tracking-[-0.035em] ${isNegative(leave.cp.balanceCur) ? "text-danger" : ""}`}>{fmtDays(leave.cp.balanceCur)}</dd></div>
              <div><dt className="text-[13px] font-medium text-muted">Solde total</dt><dd className={`num mt-1.5 text-[26px] font-bold leading-none tracking-[-0.035em] ${isNegative(leave.cp.total) ? "text-danger" : ""}`}>{fmtDays(leave.cp.total)}</dd></div>
              <div><dt className="text-[13px] font-medium text-muted">Après les congés déjà posés</dt><dd className="num mt-1.5 text-[26px] font-bold leading-none tracking-[-0.035em]">{fmtDays(leave.cp.projected)}</dd></div>
            </dl>
          )}
          {(leave.rc.enabled || leave.rc.adjustmentsMin !== 0) && <p className="mt-3 text-sm">Repos compensateur : <strong className={leave.rc.balanceMin < 0 ? "text-danger" : ""}>{fmtRestHours(leave.rc.balanceMin)}</strong></p>}
          <p className="mt-2 text-xs text-muted">En {LEAVE_UNITS.find((u) => u.code === leave.settings.cpUnit)?.label.toLowerCase()} ; acquisition du 1er juin au 31 mai.</p>
        </Card>
      )}
      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardTitle hint="Votre responsable reçoit la demande et l'accepte ou la refuse">Demander une absence</CardTitle>
          <ActionForm action={requestAbsenceAction} submit="Envoyer la demande" pending="Envoi…" reset>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><Label htmlFor="ab-kind" required>Type</Label><Select id="ab-kind" name="kind" defaultValue="conge_paye">{REQUESTABLE_KINDS.map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}</Select></div>
              <div><Label htmlFor="ab-part">Durée</Label><Select id="ab-part" name="part" defaultValue="journee">{ABSENCE_PARTS.map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}</Select></div>
              <div><Label htmlFor="ab-start" required>Du</Label><Input id="ab-start" name="startDate" type="date" min={todayParis()} required /></div>
              <div><Label htmlFor="ab-end">Au (inclus)</Label><Input id="ab-end" name="endDate" type="date" min={todayParis()} /></div>
            </div>
            <div><Label htmlFor="ab-comment">Message</Label><Input id="ab-comment" name="comment" maxLength={500} placeholder="Facultatif" /></div>
          </ActionForm>
          {requests.length > 0 && (
            <ul className="mt-4 divide-y divide-border border-t border-border">
              {requests.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span>{absenceLabel(r.kind)} · {r.startDate === r.endDate ? day(r.startDate) : `du ${day(r.startDate)} au ${day(r.endDate)}`}{r.part !== "journee" ? ` (${r.part === "matin" ? "matin" : "après-midi"})` : ""}
                    {r.decisionNote && <span className="block text-xs text-muted">Réponse : {r.decisionNote}</span>}</span>
                  <span className="flex items-center gap-2"><Badge tone={STATUS_TONE[r.status]}>{REQUEST_STATUS_LABEL[r.status]}</Badge>
                    {r.status === "en_attente" && <ActionForm action={cancelRequestAction} hidden={{ id: r.id }} submit="Annuler" className="space-y-0" buttonClass="rounded-lg border border-border bg-surface px-2 py-0.5 text-xs font-semibold text-muted shadow-xs hover:border-border-strong hover:bg-surface-2 hover:text-fg" />}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardTitle hint="Déposés par votre responsable">Bulletins de paie</CardTitle>
          {payslips.length ? <ul className="divide-y divide-border">{payslips.map(fileLink)}</ul> : <p className="text-sm text-muted">Aucun bulletin déposé pour l&apos;instant.</p>}
          <h3 className="mb-1 mt-5 text-[15px] font-semibold text-fg">Documents</h3>
          <ul className="divide-y divide-border">
            <li className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="flex items-center gap-2"><FileText className="h-4 w-4 text-muted" aria-hidden />Attestation employeur <span className="text-xs text-muted">(datée du jour)</span></span>
              <a href="/moi/document?type=attestation" target="_blank" rel="noopener" className="rounded-lg border border-border px-2.5 py-1 text-xs bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Générer</a>
            </li>
            {left && (
              <li className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="flex items-center gap-2"><FileText className="h-4 w-4 text-muted" aria-hidden />Certificat de travail</span>
                <a href="/moi/document?type=certificat" target="_blank" rel="noopener" className="rounded-lg border border-border px-2.5 py-1 text-xs bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Générer</a>
              </li>
            )}
            <li className="py-2 text-sm">
              <form method="get" action="/moi/document" target="_blank" className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="type" value="acompte" />
                <span className="flex min-w-0 flex-1 items-center gap-2"><FileText className="h-4 w-4 text-muted" aria-hidden />Demande d&apos;acompte</span>
                <label className="text-[11px] text-muted">Montant (€)<input name="amount" inputMode="decimal" className="mt-1 block h-8 w-24 rounded-[10px] border border-border px-2 text-xs text-fg" /></label>
                <label className="text-[11px] text-muted">Mois<input type="month" name="month" className="mt-1 block h-8 rounded-[10px] border border-border px-2 text-xs text-fg" /></label>
                <button type="submit" className="h-8 rounded-[10px] border border-border px-2.5 text-xs bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Générer</button>
              </form>
            </li>
            {others.map(fileLink)}
          </ul>
          {others.length > 0 && <p className="mt-2 text-[11px] text-muted">{[...new Set(others.map((f) => FILE_CATEGORIES.find((x) => x.code === f.category)?.label))].join(" · ")}</p>}
        </Card>

        <Card>
          <CardTitle>Contrat en cours</CardTitle>
          {c ? (
            <dl>
              <Row label="Contrat">{contractKindLabel(c.kind)}</Row>
              <Row label="Poste">{c.position}</Row>
              <Row label="Classification">{c.level ? `Niveau ${c.level}${c.step ? `, échelon ${c.step}` : ""} · ${categoryLabel(c.category)}` : categoryLabel(c.category)}</Row>
              <Row label="Depuis le">{day(c.startDate)}</Row>
              {c.endDate && <Row label="Jusqu'au">{day(c.endDate)}</Row>}
              {c.trialEndDate && <Row label="Fin d'essai">{day(c.trialEndDate)}</Row>}
              <Row label="Durée">{c.weeklyHours ? `${String(Number(c.weeklyHours)).replace(".", ",")} h par semaine` : null}</Row>
            </dl>
          ) : <p className="text-sm text-muted">Aucun contrat en cours.</p>}
        </Card>

        <Card>
          <CardTitle>Identité</CardTitle>
          <dl>
            <Row label="Civilité">{e.gender ? GENDER[e.gender] : null}</Row>
            <Row label="Nom de naissance">{e.birthName}</Row>
            <Row label="Né(e) le">{day(e.birthDate)}{e.birthPlace ? ` à ${e.birthPlace}` : ""}</Row>
            <Row label="Nationalité">{e.nationality}</Row>
            <Row label="Sécurité sociale">{p.socialSecurity}</Row>
            <Row label="IBAN">{p.iban}</Row>
            <Row label="Matricule">{String(e.registryNumber)}</Row>
          </dl>
          <p className="mt-2 text-[11px] text-muted">Une erreur ? Signalez-la à votre responsable, qui corrige votre fiche.</p>
        </Card>

        <Card>
          <CardTitle hint="Vous pouvez les mettre à jour vous-même">Coordonnées</CardTitle>
          <p className="mb-3 text-sm">E-mail : {e.email ?? <span className="text-muted">Non renseigné</span>}</p>
          <ActionForm action={updateContactAction} submit="Enregistrer">
            <div className="grid gap-3 sm:grid-cols-2">
              <div><Label htmlFor="me-phone">Téléphone</Label><Input id="me-phone" name="phone" type="tel" defaultValue={e.phone ?? ""} autoComplete="tel" /></div>
              <div className="sm:col-span-2"><Label htmlFor="me-address">Adresse</Label><Input id="me-address" name="addressLine" defaultValue={e.addressLine ?? ""} autoComplete="street-address" /></div>
              <div><Label htmlFor="me-pc">Code postal</Label><Input id="me-pc" name="postalCode" defaultValue={e.postalCode ?? ""} autoComplete="postal-code" /></div>
              <div><Label htmlFor="me-city">Ville</Label><Input id="me-city" name="city" defaultValue={e.city ?? ""} autoComplete="address-level2" /></div>
              <div><Label htmlFor="me-ec">Contact d&apos;urgence</Label><Input id="me-ec" name="emergencyContact" defaultValue={e.emergencyContact ?? ""} /></div>
              <div><Label htmlFor="me-ep">Téléphone d&apos;urgence</Label><Input id="me-ep" name="emergencyPhone" type="tel" defaultValue={e.emergencyPhone ?? ""} /></div>
            </div>
          </ActionForm>
        </Card>

        <Card>
          <CardTitle>Santé au travail</CardTitle>
          <dl>
            <Row label="Dernière visite">{day(e.medicalVisitDate)}</Row>
            <Row label="Suivi renforcé">{e.reinforcedMedical ? "Oui" : "Non"}</Row>
            <Row label="RQTH">{e.disability ? "Oui" : "Non"}</Row>
          </dl>
        </Card>
      </div>
    </>
  );
}
