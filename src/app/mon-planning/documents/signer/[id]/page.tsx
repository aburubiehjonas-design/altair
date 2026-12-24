import { Img } from "@/components/ui/img";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { SignerFlow } from "@/app/signer/signer-flow";
import { mySignatureOnFile } from "@/lib/services/team/planning-signatures";
import { mySignatures } from "@/lib/services/team/signatures";
import { ActionForm } from "@/components/ui/action-form";
import { signWithMySignatureAction } from "../../../actions";
import { logged } from "@/lib/fallback";

export const metadata = { title: "Document à signer" };

/** « Mon espace » (v0.271) : lire et signer un document envoyé par l'employeur (avant : /moi/signer/[id]). */
export default async function SignInMySpace({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("self.view");
  const { id } = await params;
  const [onFile, mine] = await Promise.all([
    mySignatureOnFile(s.ctx).catch(logged("signer/[id]", null)),
    mySignatures(s.ctx),
  ]);
  // Déjà signé, refusé, annulé ou expiré : plus de bouton « Je signe », seulement l'état du document.
  const doc = mine.find((x) => x.id === id);
  const open = doc?.status === "en_attente" && doc.expiresAt > new Date();
  return (
    <>
      <Link
        href="/mon-planning/documents"
        className="-mt-3 inline-flex min-h-11 items-center gap-1 pr-3 text-sm font-medium text-muted hover:text-fg"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden />
        Documents
      </Link>
      <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">Document à signer</h1>
      {/* v0.286 : signature enregistrée (Ma signature) → un clic, depuis son compte. */}
      {onFile && open && (
        <section
          className="mb-4 max-w-lg rounded-2xl border border-accent/40 bg-accent-soft px-4 py-4 shadow-xs"
          data-quick-sign
        >
          <p className="mb-2 text-sm text-fg">
            Lisez le document ci-dessous, puis signez en un clic avec votre signature enregistrée.
          </p>
          <Img src={onFile.dataUrl} alt="Ma signature" className="mb-3 h-14 rounded-lg bg-white object-contain px-2" />
          <ActionForm
            action={signWithMySignatureAction}
            hidden={{ id }}
            submit="Je signe avec ma signature"
            pending="Signature…"
            confirm="Signer ce document avec votre signature enregistrée ?"
            buttonClass="inline-flex h-11 w-full items-center justify-center rounded-xl bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
          />
        </section>
      )}
      <section className="max-w-lg rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs">
        {/* La clé change avec l'état : après une signature en un clic, le parcours par code laisse la place à l'exemplaire signé. */}
        <SignerFlow key={doc?.status ?? "ferme"} id={id} />
      </section>
    </>
  );
}
