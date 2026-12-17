import type { Metadata } from "next";
import { UnsubscribeView } from "./view";

export const metadata: Metadata = { title: "Désabonnement", robots: { index: false } };

export default function UnsubscribePage() {
  return (
    <main className="relative min-h-dvh px-4 py-12">
      <div className="relative mx-auto w-full max-w-md">
        <UnsubscribeView />
      </div>
    </main>
  );
}
