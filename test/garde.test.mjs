import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FAMILLES } from '../skill/scripts/garde/regles.mjs';
import { lireAction, repondre } from '../skill/scripts/garde/formats.mjs';

const GARDE = fileURLToPath(new URL('../skill/scripts/garde', import.meta.url));
const politique = (plus = {}) => ({ familles: Object.fromEntries(FAMILLES.map((f) => [f.id, f.defaut])), chemins: [], commandes: [], mcpLecture: ['mcp__essai__lire', 'essai-lire'], parOutil: {}, secretsIgnores: [], ...plus });

// Projet avec sa copie installée des garde-fous, comme chez l'utilisateur.
function projet(p = politique(), nom = 'projet') {
  const racine = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'garde-hook-')), nom);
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
    ['ecrire', 'a'], ['supprimer', 'a'], ['ecrire', 'b'], ['supprimer', 'c'],
  ].map(([type, chemin]) => ({ type, chemin, litteral: true, cwd: '/p' })));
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

test('chemin d’outil : littéral, sans développement du shell', () => {
  const ajout = (f) => ({ command: `*** Begin Patch\n*** Add File: ${f}\n+x\n*** End Patch` });
  for (const nom of ['$dev', '%dev%', '`dev`', '[dev]']) {
    const racine = projet(politique(), nom); const abs = (f) => path.join(racine, f); const o = { racine, cwd: racine };
    verifier('claude', 'Write', { file_path: abs('.agentkit/politique.json') }, 'ask', o);
    verifier('claude', 'Edit', { file_path: abs('.claude/settings.json') }, 'ask', o);
    verifier('claude', 'Write', { file_path: abs('src/a.js') }, null, o);
    verifier('claude', 'Grep', { pattern: 'x', path: racine, glob: '*.pem' }, 'deny', o);
  }
  const racine = projet(politique({ chemins: [{ motif: 'app/**', niveau: 'bloquer' }] })); const o = { racine, cwd: racine };
  for (const f of ['app/$id.tsx', 'app/[id].tsx', 'app/id.tsx']) {
    verifier('claude', 'Write', { file_path: path.join(racine, f) }, 'deny', o);
    verifier('codex', 'apply_patch', ajout(f), 'deny', o);
  }
  for (const f of ['src/$id.tsx', 'src/[...slug].tsx', '~/x.js']) verifier('claude', 'Write', { file_path: f }, null, o);
  verifier('copilot', 'edit', { path: '$x/../.agentkit/politique.json' }, 'ask', o);
  verifier('copilot', 'edit', { path: '~/../.agentkit/politique.json' }, 'ask', o);
  verifier('copilot', 'apply_patch', '*** Begin Patch\n*** Delete File: src/*\n*** End Patch', 'ask', o);
});

test('patch de Copilot reçu par le hook de Claude sous le nom Edit', () => {
  const patch = (f) => `*** Begin Patch\n*** Update File: ${f}\n@@\n-x\n+y\n*** End Patch`;
  for (const forme of [(p) => p, (p) => ({ command: p }), (p) => JSON.stringify({ command: p })]) {
    verifier('claude', 'Edit', forme(patch('src/a.js')), null);
    verifier('claude', 'Edit', forme(patch('.env')), 'deny');
    verifier('claude', 'Edit', forme(patch('.agentkit/politique.json')), 'ask');
  }
  for (const args of ['autre texte', { command: 'ls' }, { command: '*** Begin Patch' }]) refuseSansReponse(lancer('claude', appel('claude', 'Edit', args)), /impossible/);
});

test('filtre de Grep : comparé aux secrets, fichiers cachés compris', () => {
  const filtre = (glob, attendu, ia = 'claude') => verifier(ia, ia === 'claude' ? 'Grep' : 'grep', { pattern: 'x', glob }, attendu);
  for (const glob of ['*.env', '**/*.env', 'src/*.env', '?env', '*env*', '[.]env', '*.local', '*.{js,env}', '*.{js,{ts,env}}', '*.js *.env', '.env*', '**/.env', '.env{,.local}', '*.pem', 'id_*']) filtre(glob, 'deny');
  for (const glob of ['*', '**', '**/*', 'src/**', 'src/**/*', '*.ts', '*.{js,ts}', '**/*.{js,ts}', '*.json', '!*.env', '*.env.example', '$x.js']) filtre(glob, null);
  filtre('*.env', 'deny', 'copilot');
  fs.writeFileSync(path.join(r, 'cle.pem'), '');
  for (const glob of ['*', '**', '**/*']) filtre(glob, null);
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

// --- Jugement dans un fil séparé : 5 s et une mémoire bornée, sinon refus ---

const PANNES = {
  'boucle sans fin': ['export const decider = () => { for (;;); };', /délai/],
  'boucle sans fin au chargement': ['for (;;);\nexport const decider = null;', /délai/],
  'attente sans fin': ['await new Promise((r) => { setTimeout(r, 1e8); });\nexport const decider = null;', /délai/],
  'allocation sans fin': ['export const decider = () => { const l = []; for (;;) l.push(new Array(1e4).fill(l.length)); };', /mémoire/],
  'arrêt sans réponse': ['export const decider = () => { process.exit(0); };', /sans réponse/],
  'réponse partielle': ['export const decider = () => { process.stdout.write(\'{"permissionDecision":"allow"\'); throw new Error("VALEUR-SECRETE"); };', /analyse de l’action a échoué/],
};
for (const [nom, [code, motif]] of Object.entries(PANNES)) {
  test(`contrôle en panne, ${nom} : refus en moins de 8 s, sans autre sortie`, () => {
    const racine = projet(); fs.writeFileSync(path.join(racine, '.agentkit', 'garde', 'regles.mjs'), code);
    for (const ia of ['claude', 'copilot', 'codex']) {
      const debut = Date.now(); const s = spawnSync(process.execPath, [path.join(racine, '.agentkit', 'garde', 'garde.mjs'), ia], { encoding: 'utf8', input: JSON.stringify(appel(ia, ia === 'copilot' ? 'bash' : 'Bash', { command: 'ls' }, racine)), timeout: 20_000, killSignal: 'SIGKILL' });
      refuseSansReponse(s, motif); assert.match(s.stderr, /^Garde-fous : contrôle impossible, .*refusée par prudence/); assert.doesNotMatch(s.stderr, /VALEUR/); assert.equal(s.stderr.trim().split('\n').length, 1);
      assert.ok(Date.now() - debut < 8000, `${Date.now() - debut} ms`);
    }
  });
}

test('entrée jamais fermée : refus en moins de 8 s', async () => {
  const debut = Date.now(); const enfant = spawn(process.execPath, [path.join(r, '.agentkit', 'garde', 'garde.mjs'), 'claude'], { stdio: ['pipe', 'pipe', 'pipe'] });
  const secours = setTimeout(() => enfant.kill('SIGKILL'), 12_000);
  enfant.stdin.write('{'); let sortie = ''; enfant.stdout.on('data', (d) => { sortie += d; });
  const code = await new Promise((fin) => { enfant.on('close', fin); }); clearTimeout(secours);
  assert.deepEqual([code, sortie], [2, '']); assert.ok(Date.now() - debut < 8000);
});

test('contenu hostile du projet : refus en moins de 8 s', () => {
  const racine = projet(); const script = (texte) => { fs.writeFileSync(path.join(racine, 'x.sh'), texte); return 'bash x.sh'; };
  const cas = {
    'script de 181 Ko': () => script(`V=/${'a'.repeat(1000)}\n: ${'$V '.repeat(60_000)}\nrm -rf ~\n`),
    'groupe à redirections nombreuses, 100 Ko': () => `{ ${'a;'.repeat(25_000)} } ${'>f '.repeat(17_000)}`,
    'le même dans un script': () => script(`{ ${'a;'.repeat(25_000)} } ${'>f '.repeat(17_000)}`),
  };
  for (const [nom, commande] of Object.entries(cas)) {
    const command = commande();
    const debut = Date.now(); const s = spawnSync(process.execPath, [path.join(racine, '.agentkit', 'garde', 'garde.mjs'), 'copilot'], { encoding: 'utf8', input: JSON.stringify(appel('copilot', 'bash', { command }, racine)), timeout: 40_000, killSignal: 'SIGKILL' });
    const duree = Date.now() - debut;
    assert.ok(duree < 8000, `${nom} : ${duree} ms, code ${s.status}, signal ${s.signal}`);
    if (s.status !== 2) { assert.equal(s.status, 0, `${nom} ${s.signal}`); assert.equal(reponse(s).permissionDecision, 'deny', nom); }
  }
});
