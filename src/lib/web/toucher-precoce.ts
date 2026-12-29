/**
 * Bouton touché pendant le chargement (C11-194) : la page s'affiche avant d'être active. Sur un réseau faible, « Actions
 * rapides » ou « Ajouter » touché à ce moment-là ne faisait rien, il fallait recommencer. Ce script, placé en tête de page,
 * note le dernier bouton touché et refait le clic dès que React l'écoute.
 *
 * - Un seul clic rejoué, 10 secondes au plus ; un autre toucher ou une touche du clavier entre-temps l'annule.
 * - Boutons `type="button"` seulement : les liens et les replis marchent sans script, et React rejoue lui-même l'envoi des formulaires.
 * - `onClick` est enveloppé, pour savoir si React l'a vraiment appelé ; sinon on réessaie. React repose parfois les propriétés
 *   du bouton pendant le clic : l'enveloppe est donc posée sur l'accès aux propriétés, pas dans leur valeur, sinon elle était
 *   effacée et le menu s'ouvrait puis se refermait (C11-196).
 */
export const toucherPrecoceScript = `(function(){try{
var b=null,f=0,v=0,T=0,D=null;
function K(t){return Object.keys(t).find(function(k){return k.indexOf("__reactProps$")===0})}
function X(){b=null;clearInterval(T);T=0;if(D){D();D=null}}
function S(t,k){var q=t[k],w,l;
Object.defineProperty(t,k,{configurable:true,enumerable:true,set:function(n){q=n},get:function(){
var o=q&&q.onClick;if(!o)return q;
if(l!==q){l=q;w=Object.assign({},q,{onClick:function(){if(b===t)X();return o.apply(this,arguments)}})}
return w}});
D=function(){Object.defineProperty(t,k,{configurable:true,enumerable:true,writable:true,value:q})}}
function R(){
if(!b.isConnected||b.disabled||Date.now()>f)return X();
var t=b,k=K(t);
if(!k)return;
if(!v){v=1;return}
if(!t[k]||!t[k].onClick)return X();
if(!D)S(t,k);
t.click()}
["pointerdown","keydown"].forEach(function(n){document.addEventListener(n,X,true)});
document.addEventListener("click",function(e){
if(!e.isTrusted)return;
X();
var t=e.target&&e.target.closest&&e.target.closest("button");
if(!t||t.type!=="button"||t.disabled||K(t))return;
b=t;v=0;f=Date.now()+10000;T=setInterval(R,50)},true)
}catch(e){}})();`;
