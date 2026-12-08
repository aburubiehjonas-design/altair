import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { SignerFlow } from "@/app/signer/signer-flow";

export const metadata = { title: "Document à signer" };

/** « Mon espace » (v0.271) : lire et signer un document envoyé par l'employeur (avant : /moi/signer/[id]). */
export default async function SignInMySpace({ params }: { params: Promise<{ id: string }> }) {
  await requirePage("self.view");
  const { id } = await params;
  return (
    <>
      <Link href="/mon-planning/documents" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-fg"><ChevronLeft className="h-4 w-4" aria-hidden />Documents</Link>
      <h1 className="mb-4 text-[22px] font-bold tracking-[-0.02em] text-fg">Document à signer</h1>
      <section className="max-w-lg rounded-[16px] border border-border bg-surface px-4 py-4 shadow-xs"><SignerFlow id={id} /></section>
    </>
  );
}
