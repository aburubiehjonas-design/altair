import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { FORUM_CATEGORIES, FORUM_CATEGORY_CODES, moduleOptions } from "@/lib/feedback/rules";
import { Card, PageHeader } from "@/components/ui/primitives";
import { TopicForm } from "../forms";

export const metadata: Metadata = { title: "Nouveau sujet d'entraide" };

export default async function NewTopicPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePage("feedback.use");
  const sp = await searchParams;
  const cat = typeof sp.categorie === "string" && (FORUM_CATEGORY_CODES as readonly string[]).includes(sp.categorie) ? sp.categorie : "question";
  return (
    <>
      <PageHeader eyebrow="Entraide" title="Nouveau sujet" description="Visible par toute votre équipe. La direction et les ambassadeurs sont prévenus pour vous répondre vite." />
      <Card className="max-w-2xl min-w-0"><TopicForm categories={FORUM_CATEGORIES} modules={moduleOptions()} defaultCategory={cat} /></Card>
    </>
  );
}
