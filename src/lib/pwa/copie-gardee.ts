/** La page affichée vient-elle de la copie gardée ? (Wi-Fi sans internet : le téléphone se dit pourtant connecté) */
export function vientDeLaCopie(): Promise<boolean> {
  const sw = "serviceWorker" in navigator ? navigator.serviceWorker.controller : null;
  if (!sw) return Promise.resolve(false);
  return new Promise((ok) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = (e) => ok(e.data === true);
    sw.postMessage("copie-gardee", [ch.port2]);
  });
}
