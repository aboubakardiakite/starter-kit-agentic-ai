// https://learn.chatgpt.com/docs/agent-configuration/subagents
import { instructionsCompletes } from '../agents.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { aDemander } from '../politique.mjs';
import { exigerUtf8, lire } from '../fichiers.mjs';
import { parcourir } from '../scan.mjs';
import { dossiersDuDepot } from '../garde/chemins.mjs';
import { chaineJs, fusionnerHooks, lancerParNode, trouverDansLeDepot } from './hooks.mjs';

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

// Ce qu'un config.toml dit des hooks. Le TOML n'est pas compris : couper les hooks demande d'écrire « hooks », en clair ou avec un échappement (codex.md, « Turn hooks off »).
function reglageHooks(dossiers, dossier) {
  let texte; const rel = path.relative(dossiers[0], path.join(dossier, REGLAGES));
  try { texte = lire(dossiers[0], rel); if (texte !== null) exigerUtf8(dossiers[0], rel); } catch { return { incertain: true, texte: 'est illisible, n’est pas en UTF-8 ou sort du dépôt : ses réglages de hooks sont inconnus, non prouvé.' }; }
  if (texte === null || !/hooks|\\[ux]/i.test(texte)) return null;
  if (/^[ \t]*(features\.)?(codex_)?hooks[ \t]*=[ \t]*false[ \t]*(#.*)?\r?$/m.test(texte)) return { coupe: true, texte: 'coupe les hooks de Codex (hooks = false) : le contrôle ne tournera pas.' };
  return { incertain: true, texte: 'parle peut-être des hooks de Codex (le mot « hooks » ou un caractère échappé) : non prouvé.' };
}

// Une session ouverte dans un sous-dossier lit aussi le .codex/config.toml de celui-ci : la protection a alors une condition.
function reservesSousDossiers(dossiers) {
  const racine = dossiers.at(-1); const { codex, illisibles } = parcourir(racine);
  const sous = codex.map((d) => [d, reglageHooks(dossiers, path.join(racine, d))]).filter(([, r]) => r);
  const noms = sous.slice(0, 5).map(([d]) => d).join(', '); const reste = sous.length - 5;
  return [
    ...sous.map(([d, r], i) => ({ reserve: true, texte: `Session de Codex ouverte dans ${d} : ${d}/${REGLAGES} ${r.texte}`, ...(i === 0 && { condition: `à condition de ne pas ouvrir Codex dans ${noms}${reste > 0 ? ` et ${reste} autres` : ''}` }) })),
    ...(illisibles.length ? [{ reserve: true, texte: `Codex : recherche incomplète de réglages dans les sous-dossiers (${illisibles.slice(0, 5).join(', ')}).`, condition: 'à condition de ne pas ouvrir Codex dans un sous-dossier non analysé' }] : []),
  ];
}

export default {
  nom: 'Codex',
  chemin: (a) => `.codex/agents/${a.nom}.toml`,
  rendre: (a, config) => `# Généré par agentkit : modifier .agentkit/agents/${a.nom}.json\nname = ${chaine(a.nom)}\ndescription = ${chaine(a.description)}\ndeveloper_instructions = ${bloc([CONSIGNE[a.acces], instructionsCompletes(a, config)].filter(Boolean).join('\n\n'))}\n`,
  hooks: {
    chemin: CHEMIN,
    activer: 'approuver le projet, puis taper /hooks, relire le hook et l’approuver (à refaire si le hook change)',
    // Sans matcher : tous les outils passent par le contrôle.
    fusionner: (existant, { actif = true, depot = '' } = {}) => fusionnerHooks(existant, CHEMIN, actif ? { hooks: [{ type: 'command', ...commandes(depot), timeout: 10 }] } : null),
    avertir({ depot, politique, racine }) {
      const demandes = aDemander(politique, 'codex');
      // Codex lit le .codex/config.toml de chaque dossier, de la racine du dépôt jusqu'au dossier de la session.
      const dossiers = dossiersDuDepot(fs.realpathSync(racine));
      const reglages = dossiers.map((d) => [d, reglageHooks(dossiers, d)]).filter(([, r]) => r)
        .map(([d, r]) => ({ ...r, texte: `${path.relative(dossiers.at(-1), path.join(d, REGLAGES)).split(path.sep).join('/')} ${r.texte}` }));
      return [
        ...reglages, ...reservesSousDossiers(dossiers),
        ...(demandes.length ? [{ texte: `Codex ne sait pas demander : ces actions y seront bloquées (${demandes.join(' ; ')}). Pour en faire une, « appliquer » compris, la lancer soi-même dans un terminal.` }] : []),
        ...(depot === null ? [{ texte: 'Codex : ce projet n’est pas un dépôt Git, le contrôle ne marche que si Codex est ouvert à la racine du projet. Après la création d’un dépôt, relancer brouillon.', condition: 'à condition d’être ouvert à la racine du projet' }] : []),
      ];
    },
  },
};
