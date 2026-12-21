// https://learn.chatgpt.com/docs/agent-configuration/subagents
import fs from 'node:fs';
import path from 'node:path';
import { aDemander } from '../politique.mjs';
import { chaineJs, dossiersDepuisLaRacine, fusionnerHooks, lancerParNode, trouverDansLeDepot } from './hooks.mjs';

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
// Codex lance le hook depuis le dossier de la session.
function commandes(depot) {
  const trouver = `let f;${trouverDansLeDepot(depot)}`;
  return { command: `${lancerParNode('codex', trouver)} || exit 2`, commandWindows: lancerParNode('codex', trouver, REFUS_WINDOWS) };
}
// PowerShell peut changer le code 2 en 1, que Codex laisse passer : tout échec, celui du contrôle compris, devient un « deny » avec le code 0.
const REFUS_WINDOWS = `process.on('exit',function(c){if(c){require('fs').writeSync(1,JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:${chaineJs('Garde-fous : contrôle impossible, action refusée par prudence.')}}}));process.exitCode=0}});`;

// Lignes TOML complètes, sans commentaires : un tableau ou une table en ligne répartis sur plusieurs lignes n'en font qu'une.
// null si une chaîne ou un crochet reste ouvert : on ne sait plus ce que le fichier dit.
function lignesToml(texte) {
  const lignes = []; let courante = ''; let profondeur = 0;
  for (const brut of texte.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    let guillemet = null;
    for (let i = 0; i < brut.length; i++) {
      const c = brut[i];
      if (guillemet) { courante += c; if (c === '\\' && guillemet === '"') courante += brut[++i] ?? ''; else if (c === guillemet) guillemet = null; } else if (c === '#') break;
      else { if (c === '"' || c === "'") guillemet = c; else if (c === '[' || c === '{') profondeur++; else if (c === ']' || c === '}') profondeur--; courante += c; }
    }
    if (guillemet || profondeur < 0) return null;
    if (profondeur === 0) { lignes.push(courante.trim()); courante = ''; } else courante += ' ';
  }
  return profondeur === 0 ? lignes.filter(Boolean) : null;
}
const CLES_HOOKS = ['hooks', 'codex_hooks']; // le second est l'ancien nom

// Réglages d'un config.toml qui parlent des hooks de Codex, lus sans bibliothèque : { coupe } ou { incertain: raison } ou null.
// Le lecteur ne comprend pas tout le TOML : ce qu'il ne comprend pas est « incertain », jamais « hooks actifs ».
export function lireReglagesHooks(texte) {
  const lignes = lignesToml(texte);
  if (lignes === null) return { incertain: 'une chaîne ou un tableau reste ouvert' };
  const cles = (t) => t.split('.').map((x) => x.trim().replace(/^(["'])(.*)\1$/, '$2'));
  let table = []; let incertain = null;
  const valeur = (v, quoi) => { if (v === 'false') return true; if (v !== 'true') incertain ??= `${quoi} vaut « ${v} »`; return false; };
  for (const l of lignes) {
    const entete = /^\[\[?([^[\]]+)\]\]?$/.exec(l);
    const egal = l.indexOf('=');
    const cle = entete ? entete[1] : l.slice(0, Math.max(egal, 0));
    if (l.startsWith('[') && !entete) { incertain ??= 'en-tête illisible'; continue; }
    if (egal < 0 && !entete) continue;
    if (/\\/.test(cle)) { incertain ??= 'une clé ou un en-tête contient une barre oblique inverse'; continue; }
    if (/["'][^"']*\.[^"']*["']/.test(cle)) { incertain ??= 'une clé entre guillemets contient un point'; continue; }
    if (entete) { table = cles(entete[1]); continue; }
    const chemin = [...table, ...cles(cle)]; const v = l.slice(egal + 1).trim();
    if (chemin[0] !== 'features') continue;
    if (chemin.length === 2 && CLES_HOOKS.includes(chemin[1])) { if (valeur(v, `features.${chemin[1]}`)) return { coupe: true }; } else if (chemin.length === 1) {
      if (!v.startsWith('{') || !v.endsWith('}')) { incertain ??= 'features n’est pas une table en ligne lisible'; continue; }
      for (const m of v.matchAll(/(?:^|[{,])\s*(["']?)(hooks|codex_hooks)\1\s*=\s*([^,}]+)/g)) if (valeur(m[3].trim(), `features.${m[2]}`)) return { coupe: true };
    }
  }
  if (!incertain && /(\"\"\"|''')/.test(texte) && /hooks/.test(texte)) incertain = 'le fichier contient des textes sur plusieurs lignes';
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
      // Codex lit le .codex/config.toml de chaque dossier, de la racine du dépôt jusqu'au dossier de la session.
      const reglages = dossiersDepuisLaRacine(racine).map((dir) => {
        const rel = path.relative(racine, path.join(dir, REGLAGES)).split(path.sep).join('/');
        try { return { rel, ...(lireReglagesHooks(fs.readFileSync(path.join(dir, REGLAGES), 'utf8')) ?? {}) }; } catch (e) { return e.code === 'ENOENT' ? {} : { rel, incertain: 'fichier illisible' }; }
      });
      return [
        ...reglages.filter((g) => g.coupe).map((g) => ({ texte: `${g.rel} coupe les hooks de Codex ([features] hooks = false) : le contrôle ne tournera pas.`, coupe: true })),
        ...reglages.filter((g) => g.incertain).map((g) => ({ texte: `${g.rel} parle des hooks de Codex sans qu’on puisse conclure (${g.incertain}) : non prouvé.`, incertain: true })),
        ...(demandes.length ? [{ texte: `Codex ne sait pas demander : ces actions y seront bloquées (${demandes.join(' ; ')}). Pour en faire une, « appliquer » compris, la lancer soi-même dans un terminal.` }] : []),
        ...(depot === null ? [{ texte: 'Codex : ce projet n’est pas un dépôt Git, le contrôle ne marche que si Codex est ouvert à la racine du projet. Après la création d’un dépôt, relancer brouillon.', condition: 'à condition d’être ouvert à la racine du projet' }] : []),
      ];
    },
  },
};
