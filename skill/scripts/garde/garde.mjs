// Appelé par le hook de chaque IA avant une action : node .agentkit/garde/garde.mjs <claude|copilot|codex>, JSON sur l'entrée standard.
// Aucune sortie : action autorisée. Tout échec rend le code 2, qui refuse l'action, sans montrer l'entrée ni le contenu d'un fichier.
// L'action est jugée dans un fil séparé : une IA laisse passer l'action si le contrôle dépasse son délai ou s'écroule, et un contenu du projet peut le provoquer.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

const DELAI_MS = 5000; // les hooks laissent 10 s
const MEMOIRE = { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 };
const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPARER = 'L’utilisateur peut relancer le kit pour réparer les garde-fous.';
const TERMINAL = 'Si l’utilisateur veut cette action, il peut la lancer lui-même dans son terminal.';
let fil; let minuteur;

async function lireEntree() {
  const morceaux = [];
  for await (const m of process.stdin) morceaux.push(m);
  return Buffer.concat(morceaux).toString('utf8');
}

// Rend { sortie, code } ou { panne, conseil }. stdout et stderr du fil sont gardés à part : lui seul ne peut rien écrire dans la réponse.
const juger = (entree) => new Promise((rendre) => {
  fil = new Worker(new URL('./jugement.mjs', import.meta.url), { workerData: { ia: process.argv[2], entree, racine }, resourceLimits: MEMOIRE, execArgv: [], stdout: true, stderr: true });
  fil.on('message', rendre);
  fil.on('error', (e) => rendre(e?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? { panne: 'l’analyse a épuisé sa mémoire', conseil: TERMINAL } : { panne: 'les fichiers de .agentkit/garde sont absents ou abîmés' }));
  fil.on('exit', () => rendre({ panne: 'l’analyse s’est arrêtée sans réponse' }));
});

const { panne, conseil = REPARER, sortie, code } = await Promise.race([
  new Promise((rendre) => { minuteur = setTimeout(rendre, DELAI_MS, { panne: `le délai de ${DELAI_MS / 1000} s est dépassé`, conseil: TERMINAL }); }),
  lireEntree().then(juger),
]).catch(() => ({ panne: 'l’entrée du hook est illisible' }));
if (panne || code !== 0) process.stderr.write(`Garde-fous : contrôle impossible, ${panne}. L’action est refusée par prudence. ${conseil}\n`);
else if (sortie) process.stdout.write(`${sortie}\n`);
process.exitCode = code === 0 && !panne ? 0 : 2;
clearTimeout(minuteur);
process.stdin.destroy();
await fil?.terminate();
