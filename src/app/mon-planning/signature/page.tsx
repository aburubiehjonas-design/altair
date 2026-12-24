import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { mySignatures } from "@/lib/services/team/signatures";
import { myAutoInitials, mySignatureOnFile } from "@/lib/services/team/planning-signatures";
import { myEmployee } from "@/lib/services/team/employee-space";
import { ActionForm } from "@/components/ui/action-form";
import { signWithMySignatureAction } from "../actions";
import { MySignatureForm } from "./my-signature-form";
import { NotLinked } from "@/components/team/my-space/not-linked";

export const metadata = { title: "Ma signature" };
const card = "rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs";
const day = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });

/**
 * Mon planning › Ma signature (v0.286, maquette validée le 08/12) : le salarié trace sa signature une fois ; elle sert au
 * planning ET à tous ses documents (contrats, avenants…), avec son paraphe. Un clic « Je signe avec ma signature ».
 */
export default async function MySignaturePage() {
  const s = await requirePage("self.view");
  const me = await myEmployee(s.ctx);
  if (!me) return <NotLinked title="Ma signature" />;
  const [onFile, auto, signatures] = await Promise.all([
    mySignatureOnFile(s.ctx),
    myAutoInitials(s.ctx),
    mySignatures(s.ctx),
  ]);
  const toSign = signatures.filter((x) => x.status === "en_attente" && x.expiresAt > new Date());
  return (
    <>
      <Link
        href="/mon-planning/moi"
        className="-mt-3 inline-flex min-h-11 items-center gap-1 pr-3 text-sm font-medium text-muted hover:text-fg"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden />
        Moi
      </Link>
      <h1 className="text-h3 font-bold tracking-[-0.02em] text-fg">Ma signature</h1>
      <p className="mb-4 text-sm text-muted">
        Tracée une fois, elle sert au planning et à tous vos documents (contrats, avenants…).
      </p>
      <div className="grid gap-4 md:grid-cols-2 md:items-start">
        <section className={card} data-ma-signature>
          <MySignatureForm
            // Signature enregistrée ou refaite : le cadre à tracer laisse la place à la nouvelle signature.
            key={onFile?.createdAt.getTime() ?? 0}
            dataUrl={onFile?.dataUrl ?? null}
            initials={onFile?.initials ?? auto}
            autoInitials={auto}
            custom={!!onFile?.initialsCustom}
          />
        </section>
        <section className={card} data-docs-a-signer>
          <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">Document à signer</h2>
          {toSign.length ? (
            <ul className="space-y-3">
              {toSign.map((x) => (
                <li key={x.id} className="rounded-xl border border-border px-3 py-3">
                  <p className="text-sm font-semibold text-fg">{x.title}</p>
                  <p className="mb-2 text-xs text-muted">
                    À signer avant le {day(x.expiresAt)} ·{" "}
                    <Link href={`/mon-planning/documents/signer/${x.id}`} className="underline">
                      lire le document
                    </Link>
                  </p>
                  {onFile ? (
                    <ActionForm
                      action={signWithMySignatureAction}
                      hidden={{ id: x.id }}
                      submit="Je signe avec ma signature"
                      pending="Signature…"
                      confirm={`Signer « ${x.title} » avec votre signature enregistrée ?`}
                      buttonClass="inline-flex h-11 w-full items-center justify-center rounded-xl bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
                    />
                  ) : (
                    <p className="text-xs text-muted">
                      Enregistrez d&apos;abord votre signature dans « Ma signature ».
                    </p>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Aucun document à signer.</p>
          )}
          <p className="mt-3 text-xs text-muted">
            Preuve gardée : compte, date et heure, adresse IP, appareil, empreinte du document. Un document ouvert
            depuis le lien reçu par e-mail se signe toujours avec le code envoyé par e-mail.
          </p>
        </section>
      </div>
    </>
  );
}
