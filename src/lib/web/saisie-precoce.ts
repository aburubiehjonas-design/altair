/**
 * Saisie faite pendant le chargement (audit 360°, chantier 11) : la page s'affiche avant d'être active. Sur un appareil lent
 * ou un réseau faible, un fournisseur choisi ou un texte tapé à ce moment-là était effacé, ou restait à l'écran sans être pris
 * en compte. Ce script, placé en tête de page, note ces saisies puis les rejoue dès que le champ est actif.
 *
 * - Rien n'est gardé hors de la mémoire de la page, 20 secondes au plus.
 * - Une saisie reçue par le formulaire n'est jamais rejouée : `W` enveloppe la fonction `onChange` du champ pour savoir
 *   si React l'a vraiment appelée. Au premier appel, le champ est « actif » (A) et n'est plus suivi.
 * - React pose `__reactProps$…` sur un champ un peu avant de l'écouter, et remet les listes à leur valeur d'origine entre
 *   les deux, parfois entre l'événement « input » et l'événement « change » d'un même geste : la valeur du premier est
 *   alors remise avant que le second soit lu. Sans appel reçu, on réessaie. `_valueTracker` lui fait voir comme nouvelle une valeur déjà affichée.
 */
export const saisiePrecoceScript = `(function(){try{
var M=new Map(),A=new WeakSet(),T=0;
function K(t){return Object.keys(t).find(function(k){return k.indexOf("__reactProps$")===0})}
function C(t){return t.type==="checkbox"||t.type==="radio"}
function E(t,n){t.dispatchEvent(new Event(n,{bubbles:true}))}
function W(t,k){var p=t[k],o=p.onChange;if(o.saisie)return;
function f(){A.add(t);M.delete(t);return o.apply(this,arguments)}
f.saisie=1;t[k]=Object.assign({},p,{onChange:f})}
function V(t,x){if(t.value!==x)Object.getOwnPropertyDescriptor(Object.getPrototypeOf(t),"value").set.call(t,x)}
function J(t,v){var o=t[K(t)].onChange;
if(t.disabled)return;
if(t.type==="file"){if(t.files.length)E(t,"change");return}
if(C(t)){if(t.type==="radio"&&!v.c||!o&&t.checked===v.c)return;t.checked=!v.c;t.click();return}
if(!o&&t.value===v.x)return;
V(t,v.x);
if(t._valueTracker)t._valueTracker.setValue(v.x+" ");
F=v.f;E(t,"input");E(t,"change");F=0}
var F=0;
function R(){M.forEach(function(v,t){
if(!t.isConnected||Date.now()>v.f){M.delete(t);return}
if(!K(t))return;
if(!v.p){v.p=1;return}
M.delete(t);J(t,v)});
if(!M.size){clearInterval(T);T=0}}
function N(e){var t=e.target;
if(!t||!/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)||t.multiple||A.has(t)||e.type==="click"&&!C(t))return;
var k=K(t),v=M.get(t);
if(e.type==="change"&&v&&v.n&&!C(t)&&t.type!=="file")V(t,v.x);
if(k){if(t[k].onChange)W(t,k);else if(!M.has(t)&&t.tagName!=="SELECT")return}
M.set(t,{n:e.type==="input",x:t.value,c:t.checked,f:F||Date.now()+20000});
if(!T)T=setInterval(R,50)}
["click","input","change"].forEach(function(n){document.addEventListener(n,N,true)})
}catch(e){}})();`;
