// https://learn.chatgpt.com/docs/agent-configuration/subagents
import fs from 'node:fs';
import path from 'node:path';
import { aDemander } from '../politique.mjs';
import { GARDE, chaineJs, fusionnerHooks, lancerParNode } from './hooks.mjs';

// Codex n'a pas de liste d'outils par agent : l'accès est une consigne, la vraie limite est le sandbox de la session.
const CONSIGNE = {
  lecture: 'Ne modifie aucun fichier et ne lance aucune commande qui change le projet.',
  edition: 'Tu peux modifier des fichiers. Ne lance pas de commande qui change le projet.',
  complet: '',
};
// Les échappements JSON sont valides dans une chaîne TOML, sauf DEL qu'il faut échapper en plus.
const chaine = (s) => JSON.stringify(s).replace(/\x7f/g, '\\u007F');
const bloc = (s) => (/'''|[\x00-\x08\x0b-\x1f\x7f]/.test(s) || s.endsWith("'") ? chaine(s) : `'''\n${s}\n'''`);

const CHEMIN = '.codex/hooks.json';
const REGLAGES = '.codex/config.toml';
// Codex lance le hook depuis le dossier de la session. La racine du dépôt est cherchée dans Node, en remontant jusqu'au premier dossier qui contient .git,
// sans appeler Git : un faux dépôt cloné ne peut pas désigner une autre racine. Le chemin enregistré à l'installation y est ajouté.
function commandes(depot) {
  const rel = `${depot ?? ''}${GARDE}`;
  const trouver = depot === null
    ? `const f=p.resolve('.',${chaineJs(rel)});`
    : `let d=p.resolve('.');while(require('fs').existsSync(p.join(d,'.git'))===false){if(p.dirname(d)===d)non();d=p.dirname(d)}const f=p.join(d,${chaineJs(rel)});`;
  return { command: `${lancerParNode('codex', trouver)} || exit 2`, commandWindows: lancerParNode('codex', trouver, REFUS_WINDOWS) };
}
// PowerShell peut changer le code 2 en 1, que Codex laisse passer : tout échec, celui du contrôle compris, devient un « deny » avec le code 0.
const REFUS_WINDOWS = `process.on('exit',function(c){if(c){require('fs').writeSync(1,JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:${chaineJs('Garde-fous : contrôle impossible, action refusée par prudence.')}}}));process.exitCode=0}});`;

const sansCommentaire = (ligne) => {
  let guillemet = null;
  for (let i = 0; i < ligne.length; i++) {
    const c = ligne[i];
    if (guillemet) { if (c === '\\' && guillemet === '"') i++; else if (c === guillemet) guillemet = null; } else if (c === '"' || c === "'") guillemet = c; else if (c === '#') return ligne.slice(0, i);
  }
  return ligne;
};
const cles = (texte) => texte.split('.').map((x) => x.trim().replace(/^(["'])(.*)\1$/, '$2'));
const CLES_HOOKS = ['hooks', 'codex_hooks']; // le second est l'ancien nom

// Réglages du projet qui parlent des hooks de Codex, lus sans bibliothèque TOML : 'coupe', 'incertain' (avec la raison) ou null.
export function lireReglagesHooks(texte) {
  const brut = texte.replace(/^\uFEFF/, '');
  let table = []; let incertain = null;
  const valeurs = (v, quoi) => {
    if (v === 'false') return 'coupe';
    if (v !== 'true') incertain ??= `${quoi} vaut « ${v} »`;
    return null;
  };
  const lignes = brut.split(/\r?\n/);
  for (const ligne of lignes) {
    const l = sansCommentaire(ligne).trim();
    if (!l) continue;
    const entete = /^\[\[?(.+?)\]\]?$/.exec(l);
    if (entete) { table = cles(entete[1]); continue; }
    const egal = l.indexOf('=');
    if (egal < 0) continue;
    const chemin = [...table, ...cles(l.slice(0, egal))]; const valeur = l.slice(egal + 1).trim();
    if (chemin[0] !== 'features') continue;
    if (chemin.length === 2 && CLES_HOOKS.includes(chemin[1])) { if (valeurs(valeur, `features.${chemin[1]}`) === 'coupe') return { coupe: true }; } else if (chemin.length === 1) {
      if (!valeur.startsWith('{') || !valeur.endsWith('}')) { incertain ??= 'features n’est pas une table en ligne lisible'; continue; }
      for (const m of valeur.matchAll(/(?:^|[{,])\s*(["']?)(hooks|codex_hooks)\1\s*=\s*([^,}]+)/g)) if (valeurs(m[3].trim(), `features.${m[2]}`) === 'coupe') return { coupe: true };
    }
  }
  if (!incertain && /(\"\"\"|''')/.test(brut) && /hooks/.test(brut)) incertain = 'le fichier contient des textes sur plusieurs lignes';
  return incertain ? { incertain } : null;
}

export default {
  nom: 'Codex',
  chemin: (a) => `.codex/agents/${a.nom}.toml`,
  rendre: (a) => `# Généré par agentkit : modifier .agentkit/agents/${a.nom}.json\nname = ${chaine(a.nom)}\ndescription = ${chaine(a.description)}\ndeveloper_instructions = ${bloc([CONSIGNE[a.acces], a.instructions.trim()].filter(Boolean).join('\n\n'))}\n`,
  hooks: {
    chemin: CHEMIN,
    activer: 'approuver le projet, puis taper /hooks, relire le hook et l’approuver (à refaire si le hook change)',
    // Sans matcher : tous les outils passent par le contrôle.
    fusionner: (existant, { actif = true, depot = '' } = {}) => fusionnerHooks(existant, CHEMIN, actif ? { hooks: [{ type: 'command', ...commandes(depot), timeout: 10 }] } : null),
    avertir({ depot, politique, racine }) {
      const demandes = aDemander(politique, 'codex');
      let reglages = null;
      try { reglages = fs.existsSync(path.join(racine, REGLAGES)) ? lireReglagesHooks(fs.readFileSync(path.join(racine, REGLAGES), 'utf8')) : null; } catch { reglages = { incertain: 'fichier illisible' }; }
      return [
        ...(reglages?.coupe ? [{ texte: `${REGLAGES} coupe les hooks de Codex ([features] hooks = false) : le contrôle ne tournera pas.`, coupe: true }] : []),
        ...(reglages?.incertain ? [{ texte: `${REGLAGES} parle des hooks de Codex sans qu’on puisse conclure (${reglages.incertain}) : non prouvé.`, incertain: true }] : []),
        ...(demandes.length ? [{ texte: `Codex ne sait pas demander : ces actions y seront bloquées (${demandes.join(' ; ')}). Pour en faire une, « appliquer » compris, la lancer soi-même dans un terminal.` }] : []),
        ...(depot === null ? [{ texte: 'Codex : ce projet n’est pas un dépôt Git, le contrôle ne marche que si Codex est ouvert à la racine du projet. Après la création d’un dépôt, relancer brouillon.', condition: 'à condition d’être ouvert à la racine du projet' }] : []),
      ];
    },
  },
};
