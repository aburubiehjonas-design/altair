import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { Check, ChevronLeft } from "lucide-react";
import { hasPermission } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label } from "@/components/ui/primitives";
import { PasswordInput } from "@/components/ui/password-input";
import { ponctuation } from "@/lib/format/ponctuation";
import { SettingsPage } from "@/components/ui/settings-list";
import { cn } from "@/components/ui/cn";
import { ArchiveStep } from "@/components/admin/archive-step";
import { recentExportAt } from "@/lib/services/account/export-archive-gate";
import { CLOSURE_DAYS, closureBlockedBy, closureDate } from "@/lib/services/account/account-closure";
import { cancelClosureAction, requestClosureAction } from "./actions";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Fermer le compte du restaurant" };

const fr = (d: Date | null) =>
  d ? d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }) : null;
const day = (d: Date) => dateFr({ timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" }).format(d);

const panel = "rounded-[var(--radius-card)] border border-border bg-surface p-5";

/** Même retour que sur les autres pages de réglages : au-dessus du titre, avec le nom de la page (C07-125). */
const Back = ({ journal }: { journal: boolean }) => (
  <Link
    href={journal ? "/administration/journal" : "/"}
    className="mb-3 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted hover:text-fg"
  >
    <ChevronLeft aria-hidden className="h-4 w-4" /> {journal ? "Journal et données" : "Accueil"}
  </Link>
);

/** Étape numérotée : cochée une fois faite, en gris tant que la précédente manque. */
function Step({
  n,
  title,
  done,
  waiting,
  children,
  ...data
}: { n: number; title: string; done?: boolean; waiting?: boolean; children: ReactNode } & Record<
  `data-${string}`,
  boolean | undefined
>) {
  return (
    <li className={cn("flex gap-4 p-5", waiting && "bg-surface-2/60")} {...data}>
      <span
        aria-hidden
        className={cn(
          "grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-bold",
          done ? "bg-success text-white" : waiting ? "bg-surface-2 text-muted" : "bg-accent text-white",
        )}
      >
        {done ? <Check className="h-4 w-4" /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <h2 className={cn("mb-2 text-lead font-semibold", waiting ? "text-muted" : "text-fg")}>
          <span className="sr-only">Étape {n} : </span>
          {title}
        </h2>
        {children}
      </div>
    </li>
  );
}

/** Fermeture du compte par le propriétaire (AUTONOMIE-004) : archive, nom retapé, effacement 30 jours plus tard (annulable). */
export default async function CloseAccountPage() {
  const s = await requirePage(undefined, { arret: true });
  const owner = s.ctx.role === "owner" && s.ctx.establishmentIds === null;
  const journal = hasPermission(s.ctx, "audit.view");
  if (!owner || s.org.isTest) {
    return (
      <>
        <Back journal={journal} />
        <PageHeader eyebrow="Réglages" title="Fermer le compte du restaurant" />
        <Alert
          tone="warning"
          title={
            s.org.isTest
              ? "Compte de test interne : il ne se ferme pas."
              : "Seul le propriétaire du compte peut le fermer."
          }
        />
      </>
    );
  }
  if (s.org.closureRequestedAt) {
    return (
      <>
        <Back journal={journal} />
        <PageHeader eyebrow="Réglages" title="Fermer le compte du restaurant" />
        <SettingsPage>
          <section className={panel} data-closure-pending>
            <h2 className="text-lead font-semibold text-fg">
              Fermeture prévue le {day(closureDate(s.org.closureRequestedAt))}
            </h2>
            <p className="mb-4 mt-1 text-sm text-muted">
              Tout fonctionne jusque-là. Ensuite, toutes les données sont effacées.
            </p>
            <ActionForm action={cancelClosureAction} submit="Annuler la fermeture" pending="Annulation…" />
          </section>
          <section className={panel}>
            <h2 className="mb-2 text-lead font-semibold text-fg">Votre archive</h2>
            <ArchiveStep archivedAt={fr(await recentExportAt(s.org.id))} />
          </section>
        </SettingsPage>
      </>
    );
  }
  const [archivedAt, subscription] = await Promise.all([recentExportAt(s.org.id), closureBlockedBy(s.ctx)]);
  return (
    <>
      <Back journal={journal} />
      <PageHeader
        eyebrow="Réglages"
        title="Fermer le compte du restaurant"
        description={`Compte effacé dans ${CLOSURE_DAYS} jours. Vous pouvez annuler d'ici là.`}
      />
      <SettingsPage>
        {subscription && (
          <Alert tone="warning" title="Fermeture impossible pour le moment.">
            <span data-closure-subscription>{subscription}</span>{" "}
            <Link href="/administration/abonnement" className="underline">
              Ouvrir Abonnement
            </Link>
          </Alert>
        )}
        <section className={panel} aria-labelledby="ce-qui-se-passe">
          <h2 id="ce-qui-se-passe" className="mb-3 text-lead font-semibold text-fg">
            Ce qui se passe
          </h2>
          <dl className="space-y-3 text-sm">
            {[
              ["Aujourd'hui", "Rien ne change : l'équipe continue de travailler dans ALTAIR."],
              [`Pendant ${CLOSURE_DAYS} jours`, "Vous pouvez annuler d'un bouton, sur cette page."],
              [
                `Le ${day(closureDate(new Date()))}`,
                "Restaurants, équipe, HACCP, achats et documents sont effacés, sans retour possible.",
              ],
            ].map(([when, what]) => (
              <div key={when} className="grid gap-x-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
                <dt className="font-semibold text-fg">{when}</dt>
                <dd className="text-muted">{what}</dd>
              </div>
            ))}
          </dl>
        </section>
        <ol className="divide-y divide-border overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface">
          <Step n={1} title="Gardez une archive" done={archivedAt !== null} data-archive-card>
            <ArchiveStep archivedAt={fr(archivedAt)} />
          </Step>
          <Step n={2} title="Confirmez la fermeture" waiting={!archivedAt || !!subscription} data-closure-confirm>
            {subscription ? (
              <p className="text-sm text-muted">Possible une fois l&apos;abonnement terminé.</p>
            ) : archivedAt ? (
              <ActionForm
                action={requestClosureAction}
                submit={`Fermer dans ${CLOSURE_DAYS} jours`}
                pending="Enregistrement…"
                buttonClass="inline-flex h-10 items-center justify-center rounded-btn bg-danger px-4 text-sm font-semibold text-white shadow-xs hover:brightness-110 disabled:opacity-50"
                confirm={`Fermer le compte « ${s.org.name} » ? Toutes les données seront effacées dans ${CLOSURE_DAYS} jours.`}
              >
                <div>
                  <Label htmlFor="close-name" required>
                    {ponctuation(`Retapez le nom du compte : « ${s.org.name} »`)}
                  </Label>
                  <Input id="close-name" name="confirmName" autoComplete="off" spellCheck={false} required />
                </div>
                <div>
                  <Label htmlFor="close-password" required>
                    Votre mot de passe
                  </Label>
                  <PasswordInput id="close-password" name="password" autoComplete="current-password" required />
                </div>
              </ActionForm>
            ) : (
              <p className="text-sm text-muted" data-archive-needed>
                Téléchargez d&apos;abord l&apos;archive (étape 1).
              </p>
            )}
          </Step>
        </ol>
      </SettingsPage>
    </>
  );
}
