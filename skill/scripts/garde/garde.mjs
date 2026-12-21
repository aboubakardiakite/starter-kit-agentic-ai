// Appelé par le hook de chaque IA avant une action : node .agentkit/garde/garde.mjs <claude|copilot|codex>, JSON sur l'entrée standard.
// Aucune sortie : action autorisée. Tout échec rend le code 2, qui refuse l'action, sans montrer l'entrée ni le contenu d'un fichier.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.NoDefaultCurrentDirectoryInExePath = '1'; // Windows : ne pas lancer un node.exe ou git.exe posé dans le dossier courant

const RANG = ['autoriser', 'demander', 'bloquer'];
const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let etape = 'l’entrée du hook est illisible';

async function controler() {
  const morceaux = [];
  for await (const m of process.stdin) morceaux.push(m);
  const entree = Buffer.concat(morceaux).toString('utf8');

  const ia = process.argv[2];
  etape = 'le hook doit nommer claude, copilot ou codex';
  if (!['claude', 'copilot', 'codex'].includes(ia)) throw new Error('IA inconnue');

  etape = 'les fichiers de .agentkit/garde sont absents ou abîmés';
  const { lireAction, repondre } = await import('./formats.mjs'); // import tardif : un module abîmé doit aussi rendre le code 2
  const { decider } = await import('./regles.mjs');

  etape = '.agentkit/politique.json est absent ou invalide';
  const politique = JSON.parse(fs.readFileSync(path.join(racine, '.agentkit', 'politique.json'), 'utf8'));
  if (typeof politique.familles !== 'object' || !politique.familles || Array.isArray(politique.familles)) throw new Error('Politique invalide');

  etape = 'l’action reçue est illisible';
  const actions = lireAction(ia, JSON.parse(entree));

  etape = 'l’analyse de l’action a échoué';
  let pire = { niveau: 'autoriser', famille: null, raison: '' };
  for (const action of actions) {
    const decision = decider(action, politique, racine, ia);
    if (!RANG.includes(decision.niveau)) throw new Error('Niveau inconnu');
    if (RANG.indexOf(decision.niveau) > RANG.indexOf(pire.niveau)) pire = decision;
  }
  return repondre(ia, pire);
}

try {
  const { sortie, code } = await controler();
  if (sortie) process.stdout.write(`${sortie}\n`);
  process.exitCode = code;
} catch {
  process.stderr.write(`Garde-fous : contrôle impossible, ${etape}. L’action est refusée par prudence. L’utilisateur peut relancer le kit pour réparer les garde-fous.\n`);
  process.exitCode = 2;
}
