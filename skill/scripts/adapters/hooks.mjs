// Fusion de l'entrée du kit dans un fichier de hooks partagé avec l'utilisateur (Claude Code et Codex ont la même structure).
import fs from 'node:fs';
import path from 'node:path';
import { Erreur } from '../erreur.mjs';

export const GARDE = '.agentkit/garde/garde.mjs';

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

// Position du projet dans son dépôt Git : '' à la racine, 'dossier/' dans un sous-dossier, null sans dépôt.
export function dansDepot(racine) {
  const reelle = fs.realpathSync(racine);
  for (let d = reelle; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) { const r = path.relative(d, reelle).split(path.sep).join('/'); return r && `${r}/`; }
    if (path.dirname(d) === d) return null;
  }
}
