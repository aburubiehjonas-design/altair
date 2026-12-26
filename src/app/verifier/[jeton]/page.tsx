import type { Metadata } from "next";
import { AltairMark } from "@/components/brand/logo";
import { publicSeal } from "@/lib/services/haccp/haccp-seal";
import { FileCheck } from "./file-check";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Vérifier un dossier HACCP", robots: { index: false } };
export const dynamic = "force-dynamic";
const fr = (iso: string) => iso.split("-").reverse().join("/");

/** Page publique : un inspecteur vérifie qu'un dossier HACCP remis n'a pas été modifié depuis son édition. */
export default async function VerifyPage({ params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const seal = await publicSeal(jeton);
  return (
    <main className="mx-auto min-h-dvh w-full max-w-xl px-4 py-8">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
        Vérification d&apos;un dossier HACCP
      </p>
      {!seal ? (
        <div
          className="mt-4 rounded-tile border border-danger/25 bg-danger/8 px-4 py-3 text-sm leading-relaxed text-fg"
          role="alert"
        >
          Numéro de vérification inconnu. Vérifiez d&apos;abord qu&apos;il est bien recopié. S&apos;il est exact, ALTAIR
          ne peut pas confirmer ce document : il n&apos;a pas été édité ici, ou le compte du restaurant a été supprimé.
        </div>
      ) : (
        <>
          <h1 className="mt-2 text-h2 font-bold leading-tight tracking-[-0.025em] text-fg">{seal.establishmentName}</h1>
          <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-[var(--radius-card)] border border-border bg-surface p-5 text-sm text-fg shadow-xs sm:p-6">
            <dt className="text-muted">Document</dt>
            <dd>{seal.kind === "pms" ? "Plan de maîtrise sanitaire" : "Dossier HACCP"}</dd>
            {seal.kind !== "pms" && (
              <>
                <dt className="text-muted">Période</dt>
                <dd>
                  du {fr(seal.periodFrom)} au {fr(seal.periodTo)}
                </dd>
              </>
            )}
            <dt className="text-muted">Édité le</dt>
            <dd>
              {dateFr({
                timeZone: "Europe/Paris",
                dateStyle: "long",
                timeStyle: "short",
              }).format(seal.createdAt)}
            </dd>
            <dt className="text-muted">Numéro</dt>
            <dd className="font-mono text-xs break-all">{jeton}</dd>
            <dt className="text-muted">Empreinte</dt>
            <dd className="font-mono text-xs break-all">{seal.sha256}</dd>
          </dl>
          {seal.closed && (
            <p className="mt-4 text-sm leading-relaxed text-muted">
              Cet établissement a depuis été retiré d&apos;ALTAIR. L&apos;empreinte de ses dossiers est gardée : le
              fichier remis reste vérifiable.
            </p>
          )}
          <FileCheck sha256={seal.sha256} />
          <p className="mt-6 text-xs leading-relaxed text-muted">
            Le fichier est vérifié dans votre navigateur : il n&apos;est pas envoyé. Seule l&apos;empreinte du document
            d&apos;origine est conservée par ALTAIR ; aucun enregistrement du restaurant n&apos;est affiché ici.
          </p>
        </>
      )}
      <p className="mt-6 flex items-center gap-2 text-xs text-muted">
        <AltairMark className="h-4 w-4" /> Registre HACCP tenu avec ALTAIR.
      </p>
    </main>
  );
}
