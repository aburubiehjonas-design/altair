import type { Metadata } from "next";
import { QuoteClientView } from "./view";

export const metadata: Metadata = { title: "Votre devis", robots: { index: false } };

export default function QuoteClientPage() {
  return (
    <main className="relative min-h-dvh px-4 py-8">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgb(47_123_255/0.14),transparent_60%)]" />
      <div className="relative mx-auto w-full max-w-2xl"><QuoteClientView /></div>
    </main>
  );
}
