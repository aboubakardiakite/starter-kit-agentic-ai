// Fil lancé par garde.mjs : juge l'action et rend { sortie, code }, ou { panne } avec l'étape qui a échoué, sans montrer l'entrée ni le contenu d'un fichier.
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';

const POLITIQUE_MAX = 1024 * 1024;
const RANG = ['autoriser', 'demander', 'bloquer'];
const { ia, entree, racine } = workerData;
let panne = 'le hook doit nommer claude, copilot ou codex';

async function juger() {
  if (!['claude', 'copilot', 'codex'].includes(ia)) throw new Error('IA inconnue');

  panne = 'les fichiers de .agentkit/garde sont absents ou abîmés';
  const { lireAction, repondre } = await import('./formats.mjs'); // import tardif : l'étape en panne doit être connue
  const { decider } = await import('./regles.mjs');
  const { lireOrdinaire } = await import('./chemins.mjs');

  panne = '.agentkit/politique.json est absent, invalide, trop gros ou un lien';
  const politique = JSON.parse(lireOrdinaire(path.join(racine, '.agentkit', 'politique.json'), POLITIQUE_MAX));
  if (typeof politique.familles !== 'object' || !politique.familles || Array.isArray(politique.familles)) throw new Error('Politique invalide');

  panne = 'l’action reçue est illisible';
  const actions = lireAction(ia, JSON.parse(entree));

  panne = 'l’analyse de l’action a échoué';
  let pire = { niveau: 'autoriser', famille: null, raison: '' };
  for (const action of actions) {
    const decision = decider(action, politique, racine, ia);
    if (!RANG.includes(decision.niveau)) throw new Error('Niveau inconnu');
    if (RANG.indexOf(decision.niveau) > RANG.indexOf(pire.niveau)) pire = decision;
  }
  return repondre(ia, pire);
}

parentPort.postMessage(await juger().catch(() => ({ panne })));
