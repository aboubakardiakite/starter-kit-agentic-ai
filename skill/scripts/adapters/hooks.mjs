// Fusion de l'entrée du kit dans un fichier de hooks partagé avec l'utilisateur (Claude Code et Codex ont la même structure).
import fs from 'node:fs';
import path from 'node:path';
import { Erreur } from '../erreur.mjs';
import { lireJson } from '../fichiers.mjs';
import { racineDepot } from '../garde/chemins.mjs';

export const GARDE = '.agentkit/garde/garde.mjs';
export const DOSSIER_GARDE = path.posix.dirname(GARDE);
export const POLITIQUE = '.agentkit/politique.json';
// Directement dans le dossier du contrôle : un manifeste trafiqué (« garde/../../src/app.js ») ne doit rien faire supprimer d'autre.
export const estControle = (rel) => rel.startsWith(`${DOSSIER_GARDE}/`) && /^[\w-]+\.mjs$/.test(rel.slice(DOSSIER_GARDE.length + 1));

const estObjet = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);

// L'entrée du kit se reconnaît à son chemin, quelle que soit la forme de la commande.
const duKit = (hook) => [hook?.command, hook?.commandWindows, ...[hook?.args].flat()].some((t) => typeof t === 'string' && t.replace(/\\/g, '/').includes(GARDE));

export function verifierObjet(valeur, fichier, champ = 'le fichier') {
  if (valeur !== undefined && !estObjet(valeur)) throw new Erreur(`${fichier} : format inattendu, ${champ} doit être un objet`);
  return valeur ?? {};
}
export function verifierListe(valeur, fichier, champ) {
  if (valeur !== undefined && !Array.isArray(valeur)) throw new Erreur(`${fichier} : format inattendu, ${champ} doit être une liste`);
  return valeur ?? [];
}

// Copie de l'objet avec cette valeur, ou sans la clé si la valeur est vide.
export function poserCle(objet, cle, valeur) {
  if (Object.keys(valeur).length) return { ...objet, [cle]: valeur };
  const { [cle]: _, ...reste } = objet;
  return reste;
}

// groupe : entrée PreToolUse du kit, ou null pour la retirer. Tout le reste est conservé.
export function fusionnerHooks(existant, fichier, groupe) {
  const json = verifierObjet(existant ?? undefined, fichier);
  const hooks = verifierObjet(json.hooks, fichier, 'hooks');
  const groupes = verifierListe(hooks.PreToolUse, fichier, 'hooks.PreToolUse');
  const aNous = (g) => Array.isArray(g?.hooks) && g.hooks.some(duKit);
  const kit = groupes.filter(aNous);
  if (groupe ? kit.length === 1 && JSON.stringify(kit[0]) === JSON.stringify(groupe) : !kit.length) return json;
  const autres = groupes.flatMap((g) => {
    if (!aNous(g)) return [g];
    const siens = g.hooks.filter((h) => !duKit(h));
    return siens.length ? [{ ...g, hooks: siens }] : [];
  });
  return poserCle(json, 'hooks', poserCle(hooks, 'PreToolUse', groupe ? [...autres, groupe] : autres));
}

// Commande qui trouve le contrôle depuis Node : le même texte, sans « $ », « % », « ! », accent grave ni guillemet interne, passe dans sh, cmd et PowerShell.
// trouver : code qui définit f, le chemin du contrôle, ou appelle non(). debut : code placé avant tout le reste.
export const chaineJs = (texte) => `'${texte.replace(/[^\w./ :,-]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}'`;
export const lancerParNode = (ia, trouver, debut = '') => `node -e "${debut}function non(){console.error(${chaineJs(`Garde-fous introuvables : ${GARDE}`)});process.exit(2)}try{const p=require('path');${trouver}process.argv.splice(1,0,f);import(require('url').pathToFileURL(f).href).catch(non)}catch(e){non()}" ${ia}`;

// Code Node qui donne à f le chemin du contrôle : racine du dépôt (premier dossier qui contient .git en remontant, comme dansDepot) puis chemin enregistré.
// Git n'est pas appelé : un faux dépôt cloné ne peut pas désigner une autre racine. Sans dépôt, le dossier courant seul. Introuvable : non().
export const trouverDansLeDepot = (depot) => {
  const rel = chaineJs(`${depot ?? ''}${GARDE}`);
  return depot === null ? `f=p.resolve('.',${rel});` : `let d=p.resolve('.');while(require('fs').existsSync(p.join(d,'.git'))===false){if(p.dirname(d)===d)non();d=p.dirname(d)}f=p.join(d,${rel});`;
};

// Position du projet dans son dépôt Git : '' à la racine, 'dossier/' dans un sous-dossier, null sans dépôt.
export function dansDepot(racine) {
  const reelle = fs.realpathSync(racine); const depot = racineDepot(reelle);
  return depot && path.relative(depot, reelle).split(path.sep).map((s) => s && `${s}/`).join('');
}

// Ce que des fichiers de réglages disent de disableAllHooks pour cette IA. siCoupe : ce qu'il faut en conclure quand il vaut true.
export const coupures = (racine, fichiers, nom, siCoupe) => fichiers.flatMap((f) => {
  let valeur; try { valeur = lireJson(racine, f, null)?.disableAllHooks ?? false; } catch { /* illisible */ }
  if (valeur === false) return [];
  return valeur === true ? [{ ...siCoupe, texte: `${f} contient disableAllHooks : ${siCoupe.texte}` }] : [{ incertain: true, texte: `${f} est illisible ou contient un disableAllHooks inattendu : les hooks de ${nom} sont peut-être coupés, non prouvé.` }];
});
