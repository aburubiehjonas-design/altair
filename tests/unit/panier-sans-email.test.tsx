import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CartSummary } from "@/app/(app)/achats/catalogue/panier-recap";
import type { CartGroup } from "@/app/(app)/achats/catalogue/commun";
import { Money } from "@/lib/finance";

vi.mock("server-only", () => ({}));

const groupe = (id: string, email: string | null) =>
  ({ s: { id, name: `Fournisseur ${id}`, email }, ht: Money.of("10") }) as unknown as CartGroup;
const recap = (groups: CartGroup[], email = true) =>
  renderToStaticMarkup(
    <CartSummary
      groups={groups}
      fees={Money.zero()}
      total={Money.of("10")}
      poste="cuisine"
      setPosteChoice={() => {}}
      posteBudget={undefined}
      canManage
      offline={false}
      s={{ status: "idle", message: null, results: [] } as never}
      badDate={undefined}
      email={email}
      setEmail={() => {}}
      below={[]}
      pending={false}
      submit={() => {}}
      toValidate={false}
      francoAsk={false}
      setFrancoAsk={() => {}}
      onClose={() => {}}
    />,
  );

/** Tour 118 de l'appli Commande : le bouton dit ce qui part vraiment. */
describe("panier : envoi au fournisseur", () => {
  it("sans e-mail sur la fiche : ni case, ni « envoyer »", () => {
    const html = recap([groupe("a", null)]);
    expect(html).toContain("Valider la commande");
    expect(html).toContain("Aucun e-mail ne partira");
    expect(html).not.toContain("Valider et envoyer");
  });
  it("une partie des fournisseurs seulement : le nombre est dit", () => {
    const html = recap([groupe("a", "a@b.test"), groupe("b", null)]);
    expect(html).toContain("1 fournisseur sur 2");
    expect(html).toContain("Valider et envoyer");
  });
  it("tous joignables : comme avant, et la case décochée reste respectée", () => {
    expect(recap([groupe("a", "a@b.test")])).toContain("Envoyer chaque bon");
    expect(recap([groupe("a", "a@b.test")], false)).toContain("Valider la commande");
  });
});
