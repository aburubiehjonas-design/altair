import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { Card, PageHeader } from "@/components/ui/primitives";
import { SignerFlow } from "@/app/signer/signer-flow";

export const metadata: Metadata = { title: "Document à signer" };

export default async function SignInApp({ params }: { params: Promise<{ id: string }> }) {
  await requirePage("self.view");
  const { id } = await params;
  return (
    <>
      <PageHeader
        eyebrow="Mon espace"
        title="Document à signer"
        actions={
          <Link href="/moi/profil" className="text-sm text-muted hover:text-fg">
            Retour à mon profil
          </Link>
        }
      />
      <Card className="max-w-lg">
        <SignerFlow id={id} />
      </Card>
    </>
  );
}
