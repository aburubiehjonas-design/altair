/**
 * Fichier de la page perdu en route (C12-395) : réseau faible en cuisine, serveur qui redémarre. Le navigateur ne redemande
 * jamais un script perdu : la page s'affichait, mais aucun bouton ne répondait, sans un mot. Ce script, placé en tête de
 * page, redemande le fichier (Next attend son arrivée, la page devient active sans être rechargée ni rien perdre de tapé).
 *
 * - Hors ligne : attend le retour du réseau. Après trois essais, un bandeau le dit ; il s'efface quand tout est arrivé.
 * - Les fichiers demandés plus tard par la page ont leur propre reprise (`onerror` posé par Next, `nouvelle-version.ts`).
 */
export const PAGE_INCOMPLETE = "La page finit de se charger : ses boutons ne répondent pas encore.";
const DELAIS = [300, 1000, 2000, 4000, 8000, 15000];

export const fichierPerduScript = `(function(){try{
var D=${JSON.stringify(DELAIS)},A=new Set(),B=null,X=new WeakMap();
function V(){
if(B||!document.body)return;
B=document.createElement("div");B.setAttribute("role","status");
B.style.cssText="position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:2147483647;margin:auto;max-width:480px;padding:12px 16px;border-radius:12px;background:#0b1b3a;color:#fff;font:500 15px/1.4 system-ui,sans-serif;display:flex;gap:12px;align-items:center;justify-content:space-between";
var t=document.createElement("span");t.textContent=${JSON.stringify(PAGE_INCOMPLETE)};
var b=document.createElement("button");b.type="button";b.textContent="Rouvrir la page";
b.style.cssText="flex:none;min-height:44px;padding:0 14px;border:1px solid #fff;border-radius:10px;background:transparent;color:#fff;font:inherit";
b.onclick=function(){location.reload()};
B.appendChild(t);B.appendChild(b);document.body.appendChild(B)}
function F(u){A.delete(u);if(!A.size&&B){B.remove();B=null}}
function G(s,u,k){
if(navigator.onLine===false){addEventListener("online",function(){G(s,u,k)},{once:true});return}
var n=document.createElement(s.tagName);
["src","href","rel","as","integrity","crossorigin","data-precedence"].forEach(function(a){if(s.hasAttribute(a))n.setAttribute(a,s.getAttribute(a))});
if(s.nonce)n.nonce=s.nonce;
if(s.tagName==="SCRIPT")n.async=true;
X.set(n,k);
n.addEventListener("load",function(){F(u)});
if(s.tagName==="SCRIPT"){s.remove();document.head.appendChild(n)}else s.after(n)}
addEventListener("error",function(e){
var s=e.target,g=s&&s.tagName,u=g==="SCRIPT"?s.src:g==="LINK"&&s.rel==="stylesheet"?s.href:"";
if(!u||u.indexOf("/_next/static/")<0||s.onerror)return;
var k=X.get(s)||0;A.add(u);
if(k>=2)V();
if(k<D.length)setTimeout(function(){G(s,u,k+1)},D[k])},true);
}catch(e){}})();`;
