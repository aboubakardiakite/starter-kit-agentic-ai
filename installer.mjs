#!/usr/bin/env node
// Copie le skill là où les IA choisies le cherchent.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const val = (n) => { const i = args.indexOf(n); return i < 0 ? undefined : args[i + 1]; };
const outils = (val('--outils') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const connus = ['claude', 'copilot', 'codex'];
if (!outils.length || outils.some((o) => !connus.includes(o))) {
  console.error('Usage : installer --outils claude,copilot,codex [--projet <dossier> | --global]');
  process.exit(1);
}
const base = args.includes('--global') ? os.homedir() : path.resolve(val('--projet') ?? '.');
if (!fs.existsSync(base)) { console.error(`Dossier introuvable : ${base}`); process.exit(1); }
const dossiers = new Set();
if (outils.includes('claude')) dossiers.add('.claude/skills');
if (outils.includes('codex')) dossiers.add('.agents/skills');
if (!dossiers.size) dossiers.add('.agents/skills'); // Copilot lit les deux emplacements
const source = path.join(path.dirname(fileURLToPath(import.meta.url)), 'skill');
for (const d of dossiers) {
  const dest = path.join(base, d, 'starter-kit-agentique');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(source, dest, { recursive: true });
  console.log(`Installé : ${dest}`);
}
console.log('Ouvre ton IA dans le projet et dis : « Lance le starter kit agentique ».');
