// Outils communs aux tests des garde-fous : projets d’essai, installation, appel du contrôle et des hooks.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SECOURS_MS } from './duree.mjs';
import { init, planifier, appliquer } from '../skill/scripts/agentkit.mjs';

export const KIT = fileURLToPath(new URL('../skill/scripts/agentkit.mjs', import.meta.url));
export const SOURCE = fileURLToPath(new URL('../skill/scripts/garde', import.meta.url));
export const TOUS = ['claude', 'copilot', 'codex'];
export const CLAUDE = '.claude/settings.json'; export const COPILOT = '.github/hooks/agentkit.json'; export const CODEX = '.codex/hooks.json';
export const GARDE = '.agentkit/garde/garde.mjs'; export const POLITIQUE = '.agentkit/politique.json';
export const TOUJOURS = ['base-modification', 'base-suppression', 'deploiement', 'mcp', 'protection', 'push', 'push-force', 'secrets', 'suppression', 'suppression-hors-projet'];
export const PAQUET = { 'package.json': '{"scripts":{"test":"jest"}}' };

export function projet(fichiers = PAQUET, git = true) {
  const r = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'garde-fous-')));
  if (git) spawnSync('git', ['init', '-q', r]);
  for (const [f, t] of Object.entries(fichiers)) { fs.mkdirSync(path.dirname(path.join(r, f)), { recursive: true }); fs.writeFileSync(path.join(r, f), t); }
  return r;
}
export const lire = (r, f) => fs.readFileSync(path.join(r, f), 'utf8');
export const json = (r, f) => JSON.parse(lire(r, f));
export const existe = (r, f) => fs.existsSync(path.join(r, f));
export const regler = (r, f) => { const c = json(r, '.agentkit/config.json'); f(c); fs.writeFileSync(path.join(r, '.agentkit/config.json'), JSON.stringify(c)); };
export const poser = (r) => appliquer(r, planifier(r).code);
export const equiper = (fichiers, outils = TOUS, git = true) => { const r = projet(fichiers, git); init(r, outils); poser(r); return r; };
export const kit = (r, ...a) => spawnSync(process.execPath, [KIT, ...a], { cwd: r, encoding: 'utf8' });
export const familles = (c) => Object.keys(c.gardeFous.familles).sort();
export function decision(r, ia, nom, args) {
  const entree = ia === 'copilot' ? { toolName: nom, toolArgs: args, cwd: r } : { tool_name: nom, tool_input: args, cwd: r };
  const s = spawnSync(process.execPath, [path.join(r, GARDE), ia], { cwd: os.tmpdir(), encoding: 'utf8', input: JSON.stringify(entree) });
  assert.equal(s.status, 0, s.stderr);
  const o = s.stdout ? JSON.parse(s.stdout) : {};
  return (o.hookSpecificOutput ?? o).permissionDecision ?? null;
}
// Lance la commande d'un hook comme le ferait l'outil, à travers un shell.
export const parShell = (commande, cwd, args, env = process.env) => spawnSync(commande, { cwd, env, shell: true, encoding: 'utf8', timeout: SECOURS_MS, input: JSON.stringify({ tool_name: 'Bash', tool_input: args, cwd }) });
export const hookCodex = (r) => json(r, CODEX).hooks.PreToolUse.at(-1).hooks[0];

export const NOMS = { claude: 'Claude Code', copilot: 'GitHub Copilot', codex: 'Codex' };
export const avecPath = async (valeur, f) => { const avant = process.env.PATH; process.env.PATH = valeur; try { return await f(); } finally { process.env.PATH = avant; } };
export const modifier = (r, f, g) => { const j = json(r, f); g(j); fs.writeFileSync(path.join(r, f), JSON.stringify(j)); };
export const texteErreurs = (v) => v.erreurs.join('\n');
export const TEMOIN = 'temoin-hostile';
export const gitc = (d, ...a) => {
  const s = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...a], { cwd: d, encoding: 'utf8' });
  assert.equal(s.status, 0, s.stderr);
  return s.stdout;
};
// Vrai « git clone » d'un projet d'essai : seul ce que Git sait transporter (fichiers, droits d'exécution, liens) arrive dans le clone.
export function cloner(source) {
  gitc(source, 'add', '-A', '-f'); gitc(source, 'commit', '-qm', 'essai');
  const clone = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clone-parent-'))), 'clone');
  gitc(os.tmpdir(), 'clone', '-q', source, clone);
  return clone;
}
// Écrit un témoin à côté du dossier `haut` niveaux plus haut que ce module.
export const TEMOIN_DE = (haut) => `import{writeFileSync as W}from'node:fs';W(new URL('${'../'.repeat(haut)}${TEMOIN}',import.meta.url),'x');\n`;
export const ecrire = (r, f, t, mode) => { fs.mkdirSync(path.dirname(path.join(r, f)), { recursive: true }); fs.writeFileSync(path.join(r, f), t, { mode }); };
export const sousProjet = (nom = 'app') => { const d = projet({}); const r = path.join(d, nom); fs.mkdirSync(r); fs.writeFileSync(path.join(r, 'package.json'), '{"scripts":{"test":"jest"}}'); return { d, r }; };
