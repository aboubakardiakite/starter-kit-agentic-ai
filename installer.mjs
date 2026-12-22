#!/usr/bin/env node
// Copie le skill là où les IA choisies le cherchent.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const val = (n) => { const i = args.indexOf(n); return i < 0 ? undefined : args[i + 1]; };
// PowerShell transforme une liste sans guillemets en plusieurs arguments : tout ce qui suit --outils, jusqu'à l'option suivante, est lu.
const apres = args.includes('--outils') ? args.slice(args.indexOf('--outils') + 1) : [];
const fin = apres.findIndex((a) => a.startsWith('--'));
const outils = apres.slice(0, fin < 0 ? undefined : fin).join(',').split(',').map((s) => s.trim()).filter(Boolean);
const connus = ['claude', 'copilot', 'codex'];
const refuser = (raison) => { console.error(`${raison}Usage : installer --outils claude,copilot,codex [--projet <dossier> | --global]`); process.exit(1); };
const inconnue = args.find((a) => a.startsWith('-') && !['--outils', '--projet', '--global'].includes(a));
if (inconnue) refuser(`Option inconnue : ${inconnue}\n`);
if (args.includes('--projet') && (val('--projet') ?? '--').startsWith('--')) refuser('Valeur manquante : --projet\n');
if (!outils.length || outils.some((o) => !connus.includes(o))) refuser('');
const global = args.includes('--global');
const base = global ? os.homedir() : path.resolve(val('--projet') ?? '.');
if (!fs.existsSync(base)) { console.error(`Dossier introuvable : ${base}`); process.exit(1); }
const dossiers = new Set();
if (outils.includes('claude')) dossiers.add('.claude/skills');
// Copilot lit les deux emplacements dans un projet, mais pas ~/.claude/skills dans le dossier personnel.
if (outils.includes('codex') || (outils.includes('copilot') && (global || !dossiers.size))) dossiers.add('.agents/skills');
// Une copie déjà présente dans l'autre dossier est rafraîchie aussi : ancienne, elle pourrait défaire ce que la nouvelle écrit.
for (const d of ['.claude/skills', '.agents/skills']) if (fs.existsSync(path.join(base, d, 'starter-kit-agentique'))) dossiers.add(d);
const source = path.join(path.dirname(fileURLToPath(import.meta.url)), 'skill');
for (const d of dossiers) {
  const dest = path.join(base, d, 'starter-kit-agentique');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(source, dest, { recursive: true });
  console.log(`Installé : ${dest}`);
}
console.log('Ouvre ton IA dans le projet et dis : « Lance le starter kit agentique ».');
