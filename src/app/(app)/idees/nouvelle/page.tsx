import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import {
  FEEDBACK_KINDS,
  FEEDBACK_STATUSES,
  KIND_CODES,
  moduleForPath,
  moduleOptions,
  safePagePath,
} from "@/lib/feedback/rules";
import { Card, PageHeader } from "@/components/ui/primitives";
import { SubmitForm } from "../forms";

export const metadata: Metadata = { title: "Proposer une idée" };

export default async function NewIdeaPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  await requirePage("feedback.use");
  const pagePath = safePagePath(typeof sp.depuis === "string" ? sp.depuis : null);
  const kind = typeof sp.type === "string" && (KIND_CODES as readonly string[]).includes(sp.type) ? sp.type : "idee";
  return (
    <>
      <PageHeader
        eyebrow="Idées et suggestions"
        title="Une idée ? Un souci ?"
        description="Trente secondes suffisent. Vous recevez une réponse sous 7 jours et vous êtes prévenu à chaque étape."
      />
      <Card className="max-w-2xl min-w-0">
        <SubmitForm
          kinds={FEEDBACK_KINDS}
          modules={moduleOptions()}
          pagePath={pagePath}
          defaultModule={moduleForPath(pagePath)}
          defaultKind={kind}
          statusLabels={Object.fromEntries(FEEDBACK_STATUSES.map((x) => [x.code, x.label]))}
        />
      </Card>
    </>
  );
}
