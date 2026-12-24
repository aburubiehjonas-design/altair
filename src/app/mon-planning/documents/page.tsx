import { deMois } from "@/lib/home/dates";
import Link from "next/link";
import { Download, Eye, FileText, PenLine } from "lucide-react";
import { mySignatures } from "@/lib/services/team/signatures";
import { myProfile } from "@/lib/services/team/employee-space";
import { todayParis } from "@/lib/web/scope";
import { requirePage } from "@/lib/auth/session";
import { SELF_UPLOAD_CATEGORIES, fileCategoryLabel, myEmployee, myFiles } from "@/lib/services/team/employee-space";
import { contractKindLabel } from "@/lib/team/hr";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select } from "@/components/ui/primitives";
import { PhoneFileInput } from "@/components/team/phone-file-input";
import { myEstablishmentPostings } from "@/lib/services/compliance/compliance-postings";
import { uploadMyFileAction, withdrawMyFileAction } from "../actions";
import { ownAttestationBlocker } from "@/lib/services/team/hr-documents";
import { logged } from "@/lib/fallback";
import { NotLinked } from "@/components/team/my-space/not-linked";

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
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      {/* Largeur minimale : sans elle, « Retirer ce document » réduisait le titre à une lettre par ligne sur téléphone. */}
      <a
        href={`/fichiers/${f.id}`}
        target="_blank"
        rel="noopener"
        className="flex min-w-[8rem] flex-1 items-center gap-3"
      >
        <span aria-hidden className="grid h-10 w-9 shrink-0 place-items-center rounded-btn bg-accent-soft text-accent">
          <FileText className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold leading-snug text-fg">{label}</span>
          <span className="block text-xs text-muted">Ajouté le {day(f.createdAt)}</span>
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
          confirm={{
            title: "Retirer ce document ?",
            message: "Il disparaît de votre fiche et votre responsable ne le verra plus.",
            confirmLabel: "Retirer le document",
          }}
          className="space-y-0"
          buttonClass="min-h-11 rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-muted shadow-xs hover:border-border-strong hover:bg-surface-2 hover:text-fg"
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
}: {
  title: string;
  empty: string;
  files: File[];
  label: (f: File) => string;
}) {
  // Trois ans de fiches de paie poussaient « Envoyer un document » très bas : les six dernières, puis le reste d'un toucher.
  const recent = files.length > 8 ? files.slice(0, 6) : files;
  const older = files.slice(recent.length);
  return (
    <section className="mb-4 rounded-2xl border border-border bg-surface px-4 py-3 shadow-xs">
      <h2 className="text-body font-bold text-fg">{title}</h2>
      {files.length ? (
        <>
          <ul className="divide-y divide-border">
            {recent.map((f) => (
              <FileRow key={f.id} f={f} label={label(f)} />
            ))}
          </ul>
          {older.length > 0 && (
            <details className="group border-t border-border" data-older-files>
              <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between text-sm font-semibold text-fg">
                Plus anciens
                <span className="text-sm font-semibold text-muted">
                  {older.length}{" "}
                  <span aria-hidden className="inline-block transition-transform group-open:rotate-90">
                    ›
                  </span>
                </span>
              </summary>
              <ul className="divide-y divide-border">
                {older.map((f) => (
                  <FileRow key={f.id} f={f} label={label(f)} />
                ))}
              </ul>
            </details>
          )}
        </>
      ) : (
        <p className="py-2 text-sm text-muted">{empty}</p>
      )}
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
  const [files, signatures, profile, postings, blocker] = await Promise.all([
    myFiles(s.ctx),
    mySignatures(s.ctx),
    myProfile(s.ctx),
    myEstablishmentPostings(s.ctx),
    // AP2-08 (v0.741) : raison en clair si l'attestation ne peut pas encore être générée (bouton grisé).
    ownAttestationBlocker(s.ctx).catch(logged("mes-documents", null)),
  ]);
  // v0.276 (Mon espace) : documents à signer et attestations à générer, repris de l'Espace salarié.
  const toSign = signatures.filter((x) => x.status === "en_attente" && x.expiresAt > new Date());
  const lastContract = profile?.contracts[0];
  const left = !profile?.current && !!lastContract?.endDate && lastContract.endDate <= todayParis();
  const gen =
    "inline-flex h-11 shrink-0 items-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";
  const contracts = files.filter((f) => f.category === "contrat");
  // Audit RH du 21/12 (RH-07) : un contrat existe sur la fiche mais son document n'est pas encore déposé.
  const cur = profile?.current ?? null;
  const fr = (d: string) => d.split("-").reverse().join("/");
  const contractEmpty = cur
    ? `${contractKindLabel(cur.kind)}${cur.weeklyHours ? ` ${String(Number(cur.weeklyHours)).replace(".", ",")} h` : ""} depuis le ${fr(cur.startDate)}${cur.endDate ? `, jusqu'au ${fr(cur.endDate)}` : ""}. Le document signé n'est pas encore déposé : votre responsable l'ajoute sur votre fiche.`
    : "Pas encore de contrat : votre responsable l'ajoute sur votre fiche.";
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
        Navigo et transport : déposer un justificatif{" "}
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
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-btn bg-accent px-3 text-meta font-semibold text-white shadow-accent hover:bg-accent-strong"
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

      <section className="mb-6" data-generate>
        <h2 className="mb-1 text-body font-bold text-fg">À générer</h2>
        <ul className="divide-y divide-border rounded-2xl border border-border bg-surface px-4 shadow-xs">
          <li className="flex flex-wrap items-center gap-3 py-3">
            <span className="min-w-[8rem] flex-1 text-sm font-semibold text-fg">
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
          {left && (
            <li className="flex flex-wrap items-center gap-3 py-3">
              <span className="min-w-[8rem] flex-1 text-sm font-semibold text-fg">Certificat de travail</span>
              <a href="/moi/document?type=certificat" target="_blank" rel="noopener" className={gen}>
                Générer
              </a>
            </li>
          )}
        </ul>
      </section>

      <section className="rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs" data-depot>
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
          buttonClass="inline-flex h-11 w-full items-center justify-center rounded-xl bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
        >
          <div>
            <Label htmlFor="d-cat" required>
              Type de document
            </Label>
            <Select id="d-cat" name="category" required defaultValue="sante">
              {SELF_UPLOAD_CATEGORIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="d-title">Précision (facultatif)</Label>
            <Input id="d-title" name="title" maxLength={120} placeholder="Ex. arrêt du 8 au 12 décembre" />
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
