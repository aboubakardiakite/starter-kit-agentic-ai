import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FAMILLES } from '../skill/scripts/garde/regles.mjs';
import { lireAction, repondre } from '../skill/scripts/garde/formats.mjs';

const GARDE = fileURLToPath(new URL('../skill/scripts/garde', import.meta.url));
const politique = (plus = {}) => ({ familles: Object.fromEntries(FAMILLES.map((f) => [f.id, f.defaut])), chemins: [], commandes: [], mcpLecture: ['mcp__essai__lire', 'essai-lire'], parOutil: {}, secretsIgnores: [], ...plus });

// Projet avec sa copie installée des garde-fous, comme chez l'utilisateur.
function projet(p = politique()) {
  const racine = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'garde-hook-')), 'projet');
  fs.mkdirSync(path.join(racine, 'src'), { recursive: true });
  fs.writeFileSync(path.join(racine, 'src', 'a.js'), '');
  fs.cpSync(GARDE, path.join(racine, '.agentkit', 'garde'), { recursive: true });
  if (p !== null) fs.writeFileSync(path.join(racine, '.agentkit', 'politique.json'), typeof p === 'string' ? p : JSON.stringify(p));
  return racine;
}
const r = projet();
const lancer = (ia, entree, racine = r) => spawnSync(process.execPath, [path.join(racine, '.agentkit', 'garde', 'garde.mjs'), ...(ia ? [ia] : [])], {
  cwd: os.tmpdir(), encoding: 'utf8', input: typeof entree === 'string' ? entree : JSON.stringify(entree),
});
const appel = (ia, nom, args, cwd = r) => (ia === 'copilot' ? { toolName: nom, toolArgs: args, cwd } : { tool_name: nom, tool_input: args, cwd });
const reponse = (s) => { const o = JSON.parse(s.stdout); return o.hookSpecificOutput ?? o; };
function verifier(ia, nom, args, attendu, options = {}) {
  const s = lancer(ia, appel(ia, nom, args, options.cwd), options.racine);
  assert.equal(s.status, 0, s.stderr);
  assert.equal(s.stderr, '');
  assert.equal(s.stdout ? reponse(s).permissionDecision : null, attendu, `${ia} ${nom} ${JSON.stringify(args)} → ${s.stdout}`);
  return s;
}
const refuseSansReponse = (s, motif) => {
  assert.equal(s.status, 2, s.stdout);
  assert.equal(s.stdout, '');
  assert.match(s.stderr, motif);
};

test('exemples du plan', () => {
  const claude = lancer('claude', { tool_name: 'Bash', tool_input: { command: 'git push' }, cwd: r });
  assert.equal(JSON.parse(claude.stdout).hookSpecificOutput.permissionDecision, 'ask');
  const copilot = lancer('copilot', { toolName: 'bash', toolArgs: { command: 'cat .env' }, cwd: r });
  assert.equal(JSON.parse(copilot.stdout).permissionDecision, 'deny');
  const codex = lancer('codex', { tool_name: 'Bash', tool_input: { command: 'git push' }, cwd: r });
  assert.equal(JSON.parse(codex.stdout).hookSpecificOutput.permissionDecision, 'deny');
  assert.match(codex.stdout, /dans ton terminal/);
  const patch = lancer('codex', { tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Delete File: src/a.js\n*** End Patch' }, cwd: r });
  assert.equal(JSON.parse(patch.stdout).hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(lancer('claude', { tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: r }).stdout, '');
});

test('forme de la réponse de chaque outil', () => {
  for (const ia of ['claude', 'codex']) {
    const o = JSON.parse(lancer(ia, appel(ia, 'Bash', { command: 'cat .env' })).stdout);
    assert.deepEqual(Object.keys(o), ['hookSpecificOutput']);
    assert.equal(o.hookSpecificOutput.hookEventName, 'PreToolUse');
    assert.ok(o.hookSpecificOutput.permissionDecisionReason);
  }
  const o = JSON.parse(lancer('copilot', appel('copilot', 'bash', { command: 'git push' })).stdout);
  assert.deepEqual(Object.keys(o), ['permissionDecision', 'permissionDecisionReason']);
  assert.equal(o.permissionDecision, 'ask');
});

test('Claude : commandes, fichiers et outils MCP', () => {
  const abs = (f) => path.join(r, f);
  for (const [nom, args, attendu] of [
    ['PowerShell', { command: 'Get-Content .env' }, 'deny'],
    ['Monitor', { command: 'git push', description: 'x' }, 'ask'],
    ['Read', { file_path: abs('.env') }, 'deny'],
    ['Read', { file_path: abs('src/a.js') }, null],
    ['Write', { file_path: abs('.agentkit/politique.json'), content: '{}' }, 'ask'],
    ['Read', { file_path: abs('.agentkit/politique.json') }, null],
    ['Edit', { file_path: abs('.claude/settings.json') }, 'ask'],
    ['Write', { file_path: abs('src/b.js'), content: 'rm -rf / et cat .env' }, null],
    ['NotebookEdit', { notebook_path: abs('.env.local') }, 'deny'],
    ['Grep', { pattern: 'x', path: abs('.env') }, 'deny'],
    ['Glob', { pattern: '*', path: abs('.env') }, 'deny'],
    ['Grep', { pattern: '.env' }, null],
    ['Grep', { pattern: 'x', path: '' }, null],
    ['Grep', { pattern: 'x', glob: '**/.env' }, 'deny'],
    ['Grep', { pattern: 'x', glob: '{a.js,.env}' }, 'deny'],
    ['Grep', { pattern: 'x', glob: '*.js,!.env' }, null],
    ['mcp__essai__modifier', { path: 'x' }, 'ask'],
    ['mcp__essai__lire', {}, null],
    ['TodoWrite', { todos: [] }, null],
    ['WebSearch', { query: 'git push .env' }, null],
    ['OutilNouveau', { path: abs('.env') }, 'deny'],
    ['OutilNouveau', { command: 'git push' }, 'ask'],
  ]) verifier('claude', nom, args, attendu);
});

test('Copilot : outils documentés, arguments en texte, le reste comme un outil MCP', () => {
  for (const [nom, args, attendu] of [
    ['bash', JSON.stringify({ command: 'cat .env' }), 'deny'],
    ['powershell', { command: 'git push' }, 'ask'],
    ['view', JSON.stringify({ path: path.join(r, '.env') }), 'deny'],
    ['view', { path: 'src/a.js' }, null],
    ['create', { path: '.github/hooks/x.json', file_text: '' }, 'ask'],
    ['edit', { path: '.env' }, 'deny'],
    ['grep', { pattern: 'x', path: '.env' }, 'deny'],
    ['rg', { pattern: 'x', paths: ['src', '.env'] }, 'deny'],
    ['glob', { pattern: '*' }, null],
    ['str_replace_editor', { command: 'view', path: 'src/a.js' }, null],
    ['str_replace_editor', { command: 'str_replace', path: '.agentkit/politique.json' }, 'ask'],
    ['apply_patch', '*** Begin Patch\n*** Delete File: src/a.js\n*** End Patch', 'ask'],
    ['ask_user', { question: 'x' }, null],
    ['read_bash', { shellId: '1' }, null],
    ['essai-lire', {}, null],
    ['essai-modifier', { path: 'src/a.js' }, 'ask'],
    ['outil_inconnu', {}, 'ask'],
  ]) verifier('copilot', nom, args, attendu);
});

test('Codex : patch', () => {
  const patch = (...lignes) => ({ command: ['*** Begin Patch', ...lignes, '*** End Patch', ''].join('\n') });
  for (const [args, attendu] of [
    [patch('*** Add File: src/b.js', '+*** Delete File: src/a.js', '+cat .env'), null],
    [patch('*** Update File: src/a.js', '@@', '-x', '+y', '*** End of File'), null],
    [patch('*** Update File: .codex/hooks.json', '@@', '-x', '+y'), 'deny'],
    [patch('*** Add File: src/b.js', '+x', '*** Add File: .env', '+x'), 'deny'],
    [patch('*** Update File: src/a.js', '*** Move to: src/c.js', '@@', '-x', '+y'), 'deny'],
    [patch('  *** Delete File: src/a.js  '), 'deny'],
    [{ command: patch('*** Delete File: src/a.js').command.replaceAll('\n', '\r\n') }, 'deny'],
  ]) verifier('codex', 'apply_patch', args, attendu);
  assert.deepEqual(lireAction('codex', appel('codex', 'apply_patch', patch('*** Update File: a', '*** Move to: b', '@@', '*** Delete File: c'), '/p')), [
    { type: 'ecrire', chemin: 'a', cwd: '/p' }, { type: 'supprimer', chemin: 'a', cwd: '/p' }, { type: 'ecrire', chemin: 'b', cwd: '/p' }, { type: 'supprimer', chemin: 'c', cwd: '/p' },
  ]);
  for (const command of ['', 'n’importe quoi SECRET-1', '*** Begin Patch\n*** End Patch', '*** Begin Patch\n*** Delete File: a', '*** Begin Patch\n*** Rename File: SECRET-1\n*** End Patch', '*** Begin Patch\n*** Add File: a\n*** Rename File: b\n*** End Patch', '*** Begin Patch\n*** Move to: a\n*** End Patch', undefined]) {
    const s = lancer('codex', appel('codex', 'apply_patch', { command }));
    refuseSansReponse(s, /impossible/);
    assert.doesNotMatch(s.stderr, /SECRET-1/);
  }
});

test('Codex : la raison dit quoi faire', () => {
  assert.doesNotMatch(verifier('codex', 'Bash', { command: 'cat .env' }, 'deny').stdout, /dans ton terminal/);
  const mcp = verifier('codex', 'mcp__essai__modifier', {}, 'deny').stdout;
  assert.match(mcp, /\.agentkit\/config\.json/);
  assert.doesNotMatch(mcp, /dans ton terminal/);
  verifier('codex', 'mcp__essai__lire', {}, null);
  verifier('codex', 'update_plan', { plan: [] }, null);
});

test('niveau propre à une IA', () => {
  const racine = projet(politique({ parOutil: { codex: { push: 'autoriser' } } }));
  verifier('codex', 'Bash', { command: 'git push' }, null, { racine, cwd: racine });
  verifier('claude', 'Bash', { command: 'git push' }, 'ask', { racine, cwd: racine });
});

test('dossier courant : sous-dossier, et racine tirée de l’emplacement du script', () => {
  const cwd = path.join(r, 'src');
  verifier('claude', 'Bash', { command: 'rm a.js' }, 'ask', { cwd });
  verifier('claude', 'Bash', { command: 'rm -rf ..' }, 'deny', { cwd });
  verifier('copilot', 'edit', { path: '../.agentkit/politique.json' }, 'ask', { cwd });
  verifier('codex', 'apply_patch', { command: '*** Begin Patch\n*** Update File: ../.codex/hooks.json\n*** End Patch' }, 'deny', { cwd });
});

test('contrôle impossible : code 2, raison sans contenu', () => {
  const CLE = 'VALEUR-SECRETE-123';
  for (const entree of ['', CLE, `{"tool_name":"Bash","tool_input":{"command":"${CLE}`, 'null', '[]', '{}', { tool_name: 'Bash' }, { tool_name: 'Bash', tool_input: { command: [CLE] } },
    { tool_name: 'Read', tool_input: {} }, { tool_name: 'Read', tool_input: { file_path: '' } }, { tool_name: 'OutilNouveau', tool_input: { command: ['git', CLE] } }, { tool_name: 'Read', tool_input: { file_path: { x: CLE } } }, { tool_name: 'Bash', tool_input: CLE }, { tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: 3 }]) {
    const s = lancer('claude', entree);
    refuseSansReponse(s, /^Garde-fous : contrôle impossible/);
    assert.doesNotMatch(s.stderr, /VALEUR/);
  }
  refuseSansReponse(lancer('copilot', appel('copilot', 'bash', CLE)), /impossible/);
  for (const ia of ['autre', 'constructor', undefined]) refuseSansReponse(lancer(ia, appel('claude', 'Bash', { command: 'ls' })), /impossible/);
});

test('politique absente ou invalide : code 2', () => {
  for (const p of [null, 'VALEUR-SECRETE-123', '{}', 'null', '{"familles":[]}']) {
    const racine = projet(p);
    const s = lancer('claude', appel('claude', 'Bash', { command: 'ls' }, racine), racine);
    refuseSansReponse(s, /\.agentkit\/politique\.json/);
    assert.doesNotMatch(s.stderr, /VALEUR/);
  }
});

test('module de contrôle illisible : code 2', () => {
  const racine = projet();
  fs.writeFileSync(path.join(racine, '.agentkit', 'garde', 'regles.mjs'), 'export const (');
  refuseSansReponse(lancer('codex', appel('codex', 'Bash', { command: 'ls' }, racine), racine), /impossible/);
});

test('repondre : rien si autorisé, erreur si le niveau est inconnu', () => {
  assert.deepEqual(repondre('claude', { niveau: 'autoriser', famille: null, raison: '' }), { sortie: '', code: 0 });
  assert.equal(repondre('copilot', { niveau: 'demander', famille: null, raison: 'Quoi.' }).code, 0);
  assert.throws(() => repondre('claude', { niveau: 'autre', famille: null, raison: '' }));
});
