import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { InvoiceLink } from "@/components/purchasing/invoice-link";

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".tsx") ? [join(dir, e.name)] : [],
  );

describe("C19-025 : la fiche d'une facture d'achat est réservée à l'administration ALTAIR", () => {
  it("un restaurant lit le texte sans lien, l'administration garde le lien", () => {
    expect(InvoiceLink({ id: "f1", central: false, children: "n° 12" }).type).toBe("span");
    expect(InvoiceLink({ id: "f1", central: true, children: "n° 12" }).props.href).toBe("/achats/factures/f1");
  });

  it("aucune page Finance ou Trésorerie ne pose ce lien directement", () => {
    const direct = ["src/app/(app)/finance", "src/app/(app)/banque"]
      .flatMap(files)
      .filter((f) => readFileSync(f, "utf8").includes("/achats/factures/"));
    expect(direct).toEqual([]);
  });
});
