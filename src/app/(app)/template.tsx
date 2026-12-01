/** Transition entre les écrans : le contenu de la page apparaît en montant de quelques pixels (désactivé si « réduire les animations »). */
export default function AppTemplate({ children }: { children: React.ReactNode }) {
  return <div className="page-enter">{children}</div>;
}
