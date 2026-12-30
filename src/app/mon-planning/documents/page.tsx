import { deMois } from "@/lib/home/dates";
import Link from "next/link";
import { Download, Eye, FileText, PenLine } from "lucide-react";
import { mySignatures } from "@/lib/services/team/signatures-signataire";
import { myProfile } from "@/lib/services/team/employee-space";
import { todayParis } from "@/lib/web/scope";
import { contractChains, endedChains } from "@/lib/team/hr";
import { requirePage } from "@/lib/auth/session";
import { SELF_UPLOAD_CATEGORIES, fileCategoryLabel, myFiles } from "@/lib/services/team/employee-fichiers";
import { myEmployee } from "@/lib/services/team/my-employee";
import { myPlannedShifts } from "@/lib/services/team/employee-demandes";
import { requestMyEmployee } from "@/app/(app)/request-cache";
import { ChampsDepot } from "./champs-depot";
import { addedOn } from "./ajoute-le";
import { emptyContractText } from "./contract-text";
import { FoldedList } from "@/components/team/my-space/folded-list";
import { isRecent, topFirst } from "@/components/team/my-space/recent-first";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label } from "@/components/ui/primitives";
import { PhoneFileInput } from "@/components/team/phone-file-input";
import { myEstablishmentPostings } from "@/lib/services/compliance/compliance-postings";
import { myDuerpVersion } from "@/lib/services/compliance/compliance-duerp-versions";
import { uploadMyFileAction, withdrawMyFileAction } from "../actions";
import { ownAttestationBlocker } from "@/lib/services/team/hr-documents";
import { logged } from "@/lib/fallback";
import { NotLinked } from "@/components/team/my-space/not-linked";
import { myQuiet, mySubmit } from "@/components/team/my-space/styles";

export const metadata = { title: "Mes documents" };

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const monthLabel = (p: string | null) => {
  if (!p) return null;
  const [y, m] = p.split("-");
  return `${MONTHS[Number(m) - 1] ?? m} ${y}`;
};
const day = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
const btn =
  "grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border bg-surface text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";

type File = Awaited<ReturnType<typeof myFiles>>[number];

function FileRow({ f, label }: { f: File; label: string }) {
  const added = addedOn(f);
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      {/* Largeur minimale : sans elle, « Retirer ce document » réduisait le titre à une lettre par ligne sur téléphone. */}
      <a
        href={`/fichiers/${f.id}`}
        target="_blank"
        rel="noopener"
        className="flex min-h-11 min-w-32 flex-1 items-center gap-3"
      >
        {/* Très petit téléphone : le titre prend la place de l'icône (il tenait sur cinq lignes). */}
        <span
          aria-hidden
          className="hidden h-10 w-9 shrink-0 place-items-center rounded-btn bg-accent-soft text-accent min-[360px]:grid"
        >
          <FileText className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold leading-snug text-fg">{label}</span>
          <span className="block text-xs text-muted">Ajouté le {added}</span>
        </span>
      </a>
      <a
        href={`/fichiers/${f.id}`}
        target="_blank"
        rel="noopener"
        className={btn}
        aria-label={`Voir : ${label}`}
        title="Voir"
      >
        <Eye className="h-4 w-4" aria-hidden />
      </a>
      <a href={`/fichiers/${f.id}?dl=1`} className={btn} aria-label={`Télécharger : ${label}`} title="Télécharger">
        <Download className="h-4 w-4" aria-hidden />
      </a>
      {f.canWithdraw && (
        <ActionForm
          action={withdrawMyFileAction}
          hidden={{ id: f.id }}
          submit="Retirer ce document"
          quoi={`${label}, ajouté le ${added}`}
          confirm={{
            title: "Retirer ce document ?",
            message: `« ${label} », ajouté le ${added}, disparaît de votre fiche et votre responsable ne le verra plus.`,
            confirmLabel: "Retirer le document",
          }}
          className="space-y-0"
          buttonClass={myQuiet}
        />
      )}
    </li>
  );
}

function Section({
  title,
  empty,
  files,
  label,
  foot,
}: {
  title: string;
  empty: string;
  files: File[];
  label: (f: File) => string;
  foot?: React.ReactNode;
}) {
  return (
    <section className="mb-4 rounded-2xl border border-border bg-surface px-4 py-3 shadow-xs">
      <h2 className="text-body font-bold text-fg">{title}</h2>
      {files.length ? (
        <FoldedList>
          {topFirst(files, (f) => isRecent(f.createdAt)).map((f) => (
            <FileRow key={f.id} f={f} label={label(f)} />
          ))}
        </FoldedList>
      ) : (
        <p className="py-2 text-sm text-muted">{empty}</p>
      )}
      {foot}
    </section>
  );
}

/**
 * Application salarié « Mon planning », onglet Documents (v0.236) : son contrat, ses fiches de paie et ses autres documents
 * à voir et télécharger, et un dépôt (arrêt maladie, pièce d'identité…) envoyé à son responsable.
 */
export default async function MyDocuments() {
  const s = await requirePage("self.view");
  const me = await myEmployee(s.ctx);
  if (!me) return <NotLinked title="Mes documents" />;
  const [files, signatures, profile, postings, duerp, blocker, planned] = await Promise.all([
    myFiles(s.ctx),
    mySignatures(s.ctx),
    myProfile(s.ctx),
    myEstablishmentPostings(s.ctx),
    myDuerpVersion(s.ctx),
    // AP2-08 (v0.741) : raison en clair si l'attestation ne peut pas encore être générée (bouton grisé).
    ownAttestationBlocker(s.ctx).catch(logged("mes-documents", null)),
    requestMyEmployee(s.ctx).then((me) => (me ? myPlannedShifts(s.ctx, me) : [])),
  ]);
  // v0.276 (Mon espace) : documents à signer et attestations à générer, repris de l'Espace salarié.
  const toSign = signatures.filter((x) => x.status === "en_attente" && x.expiresAt > new Date());
  // Dernier emploi terminé, même après une réembauche ou avec un contrat à venir (C12-208).
  const ended = endedChains(contractChains(profile?.contracts ?? []), todayParis())[0];
  const leftOn = ended?.versions.at(-1)?.endDate;
  const gen =
    "inline-flex h-11 shrink-0 items-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";
  const contracts = files.filter((f) => f.category === "contrat");
  // Audit RH du 21/12 (RH-07) : un contrat existe sur la fiche mais son document n'est pas encore déposé.
  const cur = profile?.current ?? null;
  const contractEmpty = emptyContractText(
    cur ? { ...cur, endDate: profile?.currentEnd ?? null } : (profile?.contracts[0] ?? null),
    todayParis(),
    profile?.nextAmendment ?? null,
  );
  const payslips = files.filter((f) => f.category === "bulletin");
  const others = files.filter((f) => f.category !== "contrat" && f.category !== "bulletin");
  return (
    <>
      <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">Mes documents</h1>
      <Link
        href="/mon-planning/transport"
        className="mb-4 flex items-center justify-between rounded-2xl border border-border bg-surface px-4 py-3 text-sm font-semibold shadow-xs hover:bg-surface-2"
        data-transport-link
      >
        Navigo et transport : déposer un justificatif
        <span aria-hidden className="text-muted">
          ›
        </span>
      </Link>
      {toSign.length > 0 && (
        <section className="mb-5 rounded-2xl border border-wait-gold bg-wait-soft-3 px-4 py-3 shadow-xs" data-to-sign>
          <h2 className="text-body font-bold text-fg">
            {toSign.length} document{toSign.length > 1 ? "s" : ""} à signer
          </h2>
          <p className="text-xs text-muted">
            Signez en un clic avec votre signature enregistrée :{" "}
            <Link href="/mon-planning/signature" className="font-semibold underline" data-ma-signature-link>
              Ma signature
            </Link>
            .
          </p>
          <ul className="divide-y divide-wait-gold">
            {toSign.map((x) => (
              <li key={x.id} className="flex items-center gap-3 py-2.5">
                <span className="min-w-0 flex-1 text-sm">
                  <span className="block font-semibold text-fg">{x.title}</span>
                  <span className="block text-xs text-muted">À signer avant le {day(x.expiresAt)}</span>
                </span>
                <Link
                  href={`/mon-planning/documents/signer/${x.id}`}
                  className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl bg-accent px-3 text-meta font-semibold text-white shadow-accent hover:bg-accent-strong"
                >
                  <PenLine className="h-4 w-4" aria-hidden />
                  Lire et signer
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Section title="Mon contrat" empty={contractEmpty} files={contracts} label={(f) => f.title} />
      <Section
        title="Mes fiches de paie"
        empty="Aucune fiche de paie pour l'instant."
        files={payslips}
        label={(f) => (f.period ? `Fiche de paie ${deMois(monthLabel(f.period) ?? f.period)}` : f.title)}
        foot={
          payslips[0]?.period && (
            <Link
              href={`/mon-planning/heures?mois=${payslips[0].period}`}
              className="-mb-2 inline-flex min-h-11 items-center text-sm font-medium text-accent"
              data-payslip-hours
            >
              <span>Comparer avec mes heures {deMois(monthLabel(payslips[0].period) ?? payslips[0].period)}</span>
            </Link>
          )
        }
      />
      <Section
        title="Autres documents"
        empty="Aucun autre document."
        files={others}
        label={(f) => f.title || fileCategoryLabel(f.category)}
      />
      {postings.length > 0 && (
        // v0.394 : affichage obligatoire, lisible aussi sur le téléphone du salarié.
        // v0.679 : la liste (une dizaine de textes) s'ouvre d'un toucher, pour ne pas allonger la page.
        <details
          className="group mb-4 rounded-2xl border border-border bg-surface px-4 py-3 shadow-xs"
          data-my-postings
        >
          <summary className="-my-3 flex min-h-12 cursor-pointer list-none items-center justify-between text-body font-bold text-fg">
            Affichage du restaurant
            <span className="text-sm font-semibold text-muted">
              {postings.length}{" "}
              <span aria-hidden className="inline-block transition-transform group-open:rotate-90">
                ›
              </span>
            </span>
          </summary>
          <ul className="mt-1 divide-y divide-border">
            {postings.map((p) => (
              <li key={p.code} className="py-2.5">
                <details>
                  <summary className="-my-2.5 cursor-pointer py-3 text-sm font-semibold text-fg">{p.title}</summary>
                  <div className="mt-1.5 space-y-1 whitespace-pre-line text-sm text-muted">
                    {p.lines.map((l, i) => (
                      <p key={i}>{l}</p>
                    ))}
                    {p.links.map((x) => (
                      <p key={x.url}>
                        <a href={x.url} target="_blank" rel="noopener" className="font-semibold text-accent underline">
                          {x.label}
                        </a>
                      </p>
                    ))}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </details>
      )}

      {duerp && (
        <a
          href="/moi/document-unique"
          target="_blank"
          rel="noopener"
          className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3 shadow-xs hover:bg-surface-2"
          data-my-duerp
        >
          <span className="min-w-0">
            <span className="block text-body font-bold text-fg">Risques au travail</span>
            <span className="block text-xs text-muted">
              Document unique du restaurant (DUERP), version du {day(duerp.publishedAt)}
            </span>
          </span>
          <Eye className="h-4 w-4 shrink-0" aria-hidden />
        </a>
      )}

      <section className="mb-6" data-generate>
        <h2 className="mb-1 text-body font-bold text-fg">À générer</h2>
        <ul className="divide-y divide-border rounded-2xl border border-border bg-surface px-4 shadow-xs">
          <li className="flex flex-wrap items-center gap-3 py-3">
            <span className="min-w-32 flex-1 text-sm font-semibold text-fg">
              Attestation employeur{" "}
              <span
                className="block text-xs font-normal text-muted"
                data-attestation-blocker={blocker ? "" : undefined}
              >
                {blocker ?? "Datée du jour"}
              </span>
            </span>
            {blocker ? (
              <span aria-disabled="true" className={gen + " cursor-not-allowed opacity-50"}>
                Générer
              </span>
            ) : (
              <a href="/moi/document?type=attestation" target="_blank" rel="noopener" className={gen}>
                Générer
              </a>
            )}
          </li>
          {leftOn && (
            <li className="flex flex-wrap items-center gap-3 py-3">
              <span className="min-w-32 flex-1 text-sm font-semibold text-fg">
                Certificat de travail
                <span className="block text-xs font-normal text-muted">
                  Emploi terminé le {leftOn.split("-").reverse().join("/")}
                </span>
              </span>
              <a href="/moi/document?type=certificat" target="_blank" rel="noopener" className={gen}>
                Générer
              </a>
            </li>
          )}
        </ul>
      </section>

      <section
        className="rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs scroll-mt-20"
        id="envoyer"
        data-depot
      >
        <h2 className="mb-1 text-body font-bold text-fg">Envoyer un document</h2>
        <p className="mb-3 text-xs text-muted">
          Arrêt maladie, pièce d&apos;identité… Il arrive sur votre fiche, votre responsable est prévenu.
        </p>
        <ActionForm
          action={uploadMyFileAction}
          submit="Envoyer"
          uneFois
          pending="Envoi…"
          reset
          className="space-y-3"
          buttonClass={mySubmit}
        >
          <ChampsDepot categories={SELF_UPLOAD_CATEGORIES} planned={planned} />
          <div>
            <Label htmlFor="d-title">Précision (facultatif)</Label>
            <Input id="d-title" name="title" maxLength={120} placeholder="Ex. prolongation, recto verso" />
          </div>
          <div>
            <Label htmlFor="d-file" required>
              Fichier ou photo
            </Label>
            <PhoneFileInput
              id="d-file"
              name="file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              hint="PDF ou photo, 5 Mo au plus"
            />
          </div>
        </ActionForm>
      </section>
    </>
  );
}
