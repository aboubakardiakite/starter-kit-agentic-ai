import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { init, planifier, brouillon, appliquer, verifier } from '../skill/scripts/agentkit.mjs';
import { migrer, proposer, politiqueActive, secretsExposes } from '../skill/scripts/politique.mjs';
import adapters from '../skill/scripts/adapters/index.mjs';
import { FAMILLES } from '../skill/scripts/garde/regles.mjs';
import { lireAction } from '../skill/scripts/garde/formats.mjs';
import * as scan from '../skill/scripts/scan.mjs';
import { entreeHook } from '../skill/scripts/verification.mjs';

const KIT = fileURLToPath(new URL('../skill/scripts/agentkit.mjs', import.meta.url));
const SOURCE = fileURLToPath(new URL('../skill/scripts/garde', import.meta.url));
const TOUS = ['claude', 'copilot', 'codex'];
const CLAUDE = '.claude/settings.json'; const COPILOT = '.github/hooks/agentkit.json'; const CODEX = '.codex/hooks.json';
const GARDE = '.agentkit/garde/garde.mjs'; const POLITIQUE = '.agentkit/politique.json';
const TOUJOURS = ['base-modification', 'base-suppression', 'deploiement', 'mcp', 'protection', 'push', 'push-force', 'secrets', 'suppression', 'suppression-hors-projet'];
const PAQUET = { 'package.json': '{"scripts":{"test":"jest"}}' };

function projet(fichiers = PAQUET, git = true) {
  const r = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'garde-fous-')));
  if (git) spawnSync('git', ['init', '-q', r]);
  for (const [f, t] of Object.entries(fichiers)) { fs.mkdirSync(path.dirname(path.join(r, f)), { recursive: true }); fs.writeFileSync(path.join(r, f), t); }
  return r;
}
const lire = (r, f) => fs.readFileSync(path.join(r, f), 'utf8');
const json = (r, f) => JSON.parse(lire(r, f));
const existe = (r, f) => fs.existsSync(path.join(r, f));
const regler = (r, f) => { const c = json(r, '.agentkit/config.json'); f(c); fs.writeFileSync(path.join(r, '.agentkit/config.json'), JSON.stringify(c)); };
const poser = (r) => appliquer(r, planifier(r).code);
const equiper = (fichiers, outils = TOUS, git = true) => { const r = projet(fichiers, git); init(r, outils); poser(r); return r; };
const kit = (r, ...a) => spawnSync(process.execPath, [KIT, ...a], { cwd: r, encoding: 'utf8' });
const familles = (c) => Object.keys(c.gardeFous.familles).sort();
function decision(r, ia, nom, args) {
  const entree = ia === 'copilot' ? { toolName: nom, toolArgs: args, cwd: r } : { tool_name: nom, tool_input: args, cwd: r };
  const s = spawnSync(process.execPath, [path.join(r, GARDE), ia], { cwd: os.tmpdir(), encoding: 'utf8', input: JSON.stringify(entree) });
  assert.equal(s.status, 0, s.stderr);
  const o = s.stdout ? JSON.parse(s.stdout) : {};
  return (o.hookSpecificOutput ?? o).permissionDecision ?? null;
}
// Lance la commande d'un hook comme le ferait l'outil, à travers un shell.
const parShell = (commande, cwd, args, env = process.env) => spawnSync(commande, { cwd, env, shell: true, encoding: 'utf8', input: JSON.stringify({ tool_name: 'Bash', tool_input: args, cwd }) });
const hookCodex = (r) => json(r, CODEX).hooks.PreToolUse.at(-1).hooks[0];

// --- Proposition ---

test('init propose les familles utiles au projet, selon les indices du scan', () => {
  const { config, infos } = init(projet(), TOUS);
  assert.deepEqual(familles(config), TOUJOURS);
  assert.equal(config.gardeFous.familles.push, 'demander');
  assert.equal(config.gardeFous.familles.secrets, 'bloquer');
  assert.match(infos.join('\n'), /Garde-fous proposés/);
  assert.deepEqual(familles(init(projet({ 'a/schema.sql': '' }), TOUS).config), TOUJOURS);
  // Un projet Liquibase en YAML ou XML sans indice du scan est protégé aussi.
  assert.deepEqual(familles(init(projet({ 'db/changelog/master.yaml': 'databaseChangeLog: []' }), TOUS).config), TOUJOURS);
});

test('un secret trouvé est couvert par la famille, sans doublon dans chemins', async () => {
  const r = equiper({ ...PAQUET, '.env': 'X=1' });
  assert.deepEqual(json(r, '.agentkit/config.json').gardeFous.chemins, []);
  assert.match(lire(r, 'AGENTS.md'), /## Ne jamais lire ni modifier\n\n- .*`\.env`.*`\.env\.example`/);
  assert.doesNotMatch((await verifier(r)).alertes.join(), /Secret non protégé|AGENTS\.md cite/);
});

test('configuration existante sans familles : proposées une fois, choix ensuite respectés', () => {
  const r = projet({ ...PAQUET, '.agentkit/config.json': JSON.stringify({ version: 2, outils: ['claude'], gardeFous: { chemins: [{ motif: 'a', niveau: 'demander' }] } }) });
  const un = init(r);
  assert.deepEqual(familles(un.config), TOUJOURS);
  assert.deepEqual(un.config.gardeFous.chemins, [{ motif: 'a', niveau: 'demander' }]);
  assert.match(un.infos.join('\n'), /Garde-fous proposés/);
  regler(r, (c) => { delete c.gardeFous.familles.mcp; c.gardeFous.familles.push = 'bloquer'; });
  const deux = init(r);
  assert.equal(deux.config.gardeFous.familles.mcp, undefined);
  assert.equal(deux.config.gardeFous.familles.push, 'bloquer');
  assert.doesNotMatch(deux.infos.join('\n'), /Garde-fous proposés/);
  regler(r, (c) => { c.gardeFous.familles = {}; });
  assert.deepEqual(init(r).config.gardeFous.familles, {});
});

test('un projet version 1 garde ses chemins bloqués', () => {
  const r = projet({ ...PAQUET, '.agentkit/config.json': JSON.stringify({ version: 1, outils: ['claude'], interdits: ['prive'] }) });
  const { config } = init(r); poser(r);
  assert.deepEqual(config.gardeFous.chemins, [{ motif: 'prive', niveau: 'bloquer' }]);
  assert.deepEqual(familles(config), TOUJOURS);
  assert.equal(decision(r, 'claude', 'Read', { file_path: path.join(r, 'prive/x') }), 'deny');
  assert.match(lire(r, 'AGENTS.md'), /- `prive`/);
});

test('familles.secrets protège tous les secrets trouvés, seulement à « bloquer »', () => {
  const scan = { secrets: ['.env', 'a/.env.local'], indices: { base: [], deploiement: [] } };
  const config = (niveau) => migrer({ version: 2, gardeFous: { familles: niveau ? { secrets: niveau } : {} } });
  assert.deepEqual(secretsExposes(config('bloquer'), scan), []);
  assert.deepEqual(secretsExposes(config('demander'), scan), scan.secrets);
  assert.deepEqual(secretsExposes(config(null), scan), scan.secrets);
  assert.deepEqual(proposer(scan).chemins, []);
  assert.deepEqual(Object.keys(politiqueActive(config('bloquer'))).sort(), ['chemins', 'commandes', 'familles', 'mcpLecture', 'parOutil', 'secretsIgnores']);
});

test('un garde-fou mal écrit est refusé, car il serait inactif sans le dire', () => {
  for (const [changer, motif] of [
    [(g) => { g.familles.pushs = 'bloquer'; }, /pushs/],
    [(g) => { g.familles.push = 'bloqué'; }, /push/],
    [(g) => { g.familles = []; }, /familles/],
    [(g) => { g.chemins = [{ motif: 'a', niveau: 'non' }]; }, /chemins/],
    [(g) => { g.commandes = [{ niveau: 'bloquer' }]; }, /commandes/],
    [(g) => { g.mcpLecture = 'x'; }, /mcpLecture/],
    [(g) => { g.parOutil = { gemini: {} }; }, /gemini/],
    [(g) => { g.parOutil = { codex: { mpc: 'autoriser' } }; }, /mpc/],
    [(g) => { g.chemin = [{ motif: 'prive', niveau: 'bloquer' }]; }, /champ inconnu « chemin »/],
    [(g) => { g.famille = g.familles; delete g.familles; }, /champ inconnu « famille »/],
    ...['/prive', '../prive', 'a/../prive', 'prive\\x', ' prive', 'prive ', 'a//b', './', '~/prive', 'C:/prive', '!prive'].map((motif) => [(g) => { g.chemins = [{ motif, niveau: 'bloquer' }]; }, /gardeFous\.chemins.*ne correspondrait jamais/]),
  ]) {
    const r = projet(); init(r, ['claude']); regler(r, (c) => changer(c.gardeFous));
    assert.throws(() => planifier(r), motif, changer.toString());
  }
  for (const motif of ['prive', './prive', 'prive/', 'a/**/*.sql', '**/prive', '.cache', 'a..b']) {
    const r = projet(); init(r, ['claude']); regler(r, (c) => { c.gardeFous.chemins = [{ motif, niveau: 'bloquer' }]; });
    assert.doesNotThrow(() => planifier(r), motif);
  }
});

// --- Installation ---

test('après appliquer : la copie installée décide pour chaque IA', async () => {
  const r = equiper({ ...PAQUET, '.env': 'X=1' });
  const groupe = json(r, CLAUDE).hooks.PreToolUse[0];
  assert.equal(groupe.matcher, '^(Bash|PowerShell|Read|Write|Edit|NotebookEdit|Grep|Glob|mcp__.*)$');
  const { command, ...reglages } = groupe.hooks[0];
  assert.equal(groupe.hooks.length, 1);
  assert.deepEqual(reglages, { type: 'command', timeout: 10, onFailure: 'block' });
  assert.match(command, /^node -e "[^"$%`!]*" claude$/, 'même texte pour sh, cmd et PowerShell');
  const copilot = json(r, COPILOT);
  assert.equal(copilot.version, 1);
  assert.deepEqual(copilot.hooks.preToolUse, [{ type: 'command', bash: 'node ".agentkit/garde/garde.mjs" copilot', powershell: 'node ".agentkit/garde/garde.mjs" copilot', cwd: '.', timeoutSec: 10 }]);
  assert.equal(hookCodex(r).timeout, 10);
  assert.equal(decision(r, 'claude', 'Bash', { command: 'cat .env' }), 'deny');
  assert.equal(decision(r, 'claude', 'Bash', { command: 'git push' }), 'ask');
  assert.equal(decision(r, 'copilot', 'bash', { command: 'cat .env' }), 'deny');
  assert.equal(decision(r, 'codex', 'Bash', { command: 'git push' }), 'deny');
  assert.equal(decision(r, 'claude', 'Bash', { command: 'git status' }), null);
  assert.deepEqual((await verifier(r)).erreurs, []);
});

test('les fichiers du contrôle sont copiés à l’octet près', () => {
  const r = equiper();
  const noms = fs.readdirSync(SOURCE).sort();
  assert.deepEqual(fs.readdirSync(path.join(r, '.agentkit/garde')).sort(), noms);
  for (const n of noms) assert.ok(fs.readFileSync(path.join(SOURCE, n)).equals(fs.readFileSync(path.join(r, '.agentkit/garde', n))), n);
});

test('les commandes des hooks fonctionnent dans un shell', () => {
  const r = equiper(); fs.mkdirSync(path.join(r, 'src'));
  const { command, commandWindows } = hookCodex(r);
  const formes = [commandWindows, ...(process.platform === 'win32' ? [] : [command])];
  for (const forme of formes) for (const cwd of [r, path.join(r, 'src')]) {
    assert.match(parShell(forme, cwd, { command: 'cat .env' }).stdout, /"deny"/, forme);
    const libre = parShell(forme, cwd, { command: 'git status' });
    assert.deepEqual([libre.status, libre.stdout], [0, ''], libre.stderr);
  }
});

test('hook de Claude : trouve le contrôle avec ou sans CLAUDE_PROJECT_DIR', () => {
  const r = path.join(projet({}), "l'essai du kit"); fs.mkdirSync(path.join(r, 'a/b'), { recursive: true });
  init(r, ['claude']); poser(r);
  const { command } = json(r, CLAUDE).hooks.PreToolUse[0].hooks[0];
  const lancer = (cwd, dossier, args = { command: 'cat .env' }) => {
    const env = { ...process.env }; delete env.CLAUDE_PROJECT_DIR;
    if (dossier !== undefined) env.CLAUDE_PROJECT_DIR = dossier;
    return parShell(command, cwd, args, env);
  };
  for (const [cwd, dossier] of [[os.tmpdir(), r], [r], [path.join(r, 'a/b')], [r, '']]) {
    const refus = lancer(cwd, dossier);
    assert.deepEqual([refus.status, /"deny"/.test(refus.stdout)], [0, true], `${cwd} ${dossier} ${refus.stderr}`);
    const libre = lancer(cwd, dossier, { command: 'git status' });
    assert.deepEqual([libre.status, libre.stdout], [0, ''], libre.stderr);
  }
  const sans = lancer(projet({}));
  assert.deepEqual([sans.status, sans.stdout], [2, '']); assert.match(sans.stderr, /Garde-fous introuvables/);
});

test('hook de Claude : l’ancienne forme installée est remplacée', () => {
  const r = equiper(PAQUET, ['claude']); const neuf = lire(r, CLAUDE); const s = JSON.parse(neuf);
  s.hooks.PreToolUse[0].hooks[0].command = 'node "${CLAUDE_PROJECT_DIR}/.agentkit/garde/garde.mjs" claude';
  fs.writeFileSync(path.join(r, CLAUDE), JSON.stringify(s));
  poser(r);
  assert.equal(lire(r, CLAUDE), neuf);
  assert.doesNotMatch(neuf, /\$\{CLAUDE_PROJECT_DIR\}/);
});

test('Codex : tout échec du contrôle refuse, sans dépendre du code de sortie sous Windows', () => {
  const pannes = {
    'contrôle absent': (r) => fs.rmSync(path.join(r, GARDE)),
    'module abîmé': (r) => fs.writeFileSync(path.join(r, GARDE), 'ceci (n’est pas du code'),
    'politique invalide': (r) => fs.writeFileSync(path.join(r, POLITIQUE), '{'),
  };
  for (const [nom, casser] of Object.entries(pannes)) for (const git of [true, false]) {
    const r = equiper(PAQUET, ['codex'], git); casser(r);
    const { command, commandWindows } = hookCodex(r);
    const s = parShell(commandWindows, r, { command: 'git status' });
    assert.equal(s.status, 0, nom);
    const o = JSON.parse(s.stdout).hookSpecificOutput;
    assert.deepEqual([o.hookEventName, o.permissionDecision], ['PreToolUse', 'deny'], nom);
    assert.ok(o.permissionDecisionReason);
    if (process.platform !== 'win32') assert.equal(parShell(command, r, { command: 'git status' }).status, 2, nom);
  }
});

test('Codex : projet dans un sous-dossier du dépôt, ou sans dépôt', () => {
  const depot = projet({}); const nom = "l'été $x"; const r = path.join(depot, nom);
  fs.mkdirSync(r); fs.writeFileSync(path.join(r, 'package.json'), '{}');
  init(r, TOUS); poser(r);
  const libre = projet(PAQUET, false); init(libre, TOUS); poser(libre);
  for (const p of [r, libre]) {
    const { command, commandWindows } = hookCodex(p);
    for (const forme of [commandWindows, ...(process.platform === 'win32' ? [] : [command])]) assert.match(parShell(forme, p, { command: 'cat .env' }).stdout, /"deny"/, forme);
  }
  assert.match(planifier(libre).avertissements.join('\n'), /Codex.*Git/);
  assert.match(planifier(r).avertissements.join('\n'), /Copilot.*racine du dépôt/);
  assert.doesNotMatch(planifier(equiper()).avertissements.join('\n'), /sous-dossier|pas un dépôt/);
});

test('hooks et réglages existants conservés, puis rien à refaire', () => {
  const autre = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo a' }] };
  const claude = { model: 'x', inconnu: { b: [1, { c: null }], a: 'é' }, permissions: { allow: ['Bash(ls)'], deny: ['Read(./a)'], defaultMode: 'plan' }, hooks: { PreToolUse: [autre], Stop: [autre] } };
  const codex = { description: 'y', hooks: { PreToolUse: [autre], Stop: [autre] }, plus: 1 };
  const voisin = '{"version":1,  "hooks":{}}';
  const r = projet({ ...PAQUET, [CLAUDE]: JSON.stringify(claude), [CODEX]: JSON.stringify(codex), '.github/hooks/perso.json': voisin });
  init(r, TOUS); poser(r);
  const c = json(r, CLAUDE); const x = json(r, CODEX);
  assert.deepEqual([c.model, c.inconnu, c.permissions.allow, c.permissions.defaultMode, c.hooks.Stop], ['x', claude.inconnu, ['Bash(ls)'], 'plan', [autre]]);
  assert.ok(c.permissions.deny.includes('Read(./a)'));
  assert.deepEqual([c.hooks.PreToolUse[0], x.hooks.PreToolUse[0]], [autre, autre]);
  assert.deepEqual([c.hooks.PreToolUse.length, x.hooks.PreToolUse.length], [2, 2]);
  assert.deepEqual([x.description, x.plus, x.hooks.Stop], ['y', 1, [autre]]);
  assert.equal(lire(r, '.github/hooks/perso.json'), voisin);
  assert.match(kit(r, 'brouillon').stdout, /Tout est à jour\./);

  // Une autre mise en forme n'est pas un changement.
  fs.writeFileSync(path.join(r, CLAUDE), JSON.stringify(c)); fs.writeFileSync(path.join(r, CODEX), JSON.stringify(x));
  assert.match(kit(r, 'brouillon').stdout, /Tout est à jour\./);

  // Tout retirer rend les fichiers d'origine.
  regler(r, (k) => { k.gardeFous.familles = {}; }); poser(r);
  assert.deepEqual(json(r, CLAUDE), claude); assert.deepEqual(json(r, CODEX), codex);
  for (const f of [COPILOT, POLITIQUE, GARDE]) assert.ok(!existe(r, f), f);
  assert.equal(lire(r, '.github/hooks/perso.json'), voisin);
  assert.match(kit(r, 'brouillon').stdout, /Tout est à jour\./);
});

test('l’entrée du kit est reconnue à son chemin, même déplacée ou d’une ancienne forme', () => {
  const autre = { type: 'command', command: 'echo a' };
  for (const ia of ['claude', 'codex']) {
    const { hooks } = adapters[ia];
    const neuf = hooks.fusionner(null).hooks.PreToolUse;
    for (const ancien of [{ type: 'command', command: 'node', args: ['x/.agentkit/garde/garde.mjs', ia] }, { type: 'command', command: 'node ".agentkit\\garde\\garde.mjs"' }]) {
      const recu = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [autre, ancien] }] } }; const copie = structuredClone(recu);
      assert.deepEqual(hooks.fusionner(recu).hooks.PreToolUse, [{ matcher: 'Bash', hooks: [autre] }, ...neuf]);
      assert.deepEqual(recu, copie, 'l’objet reçu n’est pas modifié');
    }
  }
});

test('modifier la configuration ne change rien avant appliquer', () => {
  const r = equiper();
  regler(r, (c) => { c.gardeFous.familles = {}; });
  assert.equal(decision(r, 'claude', 'Bash', { command: 'cat .env' }), 'deny');
  brouillon(r);
  assert.equal(decision(r, 'claude', 'Bash', { command: 'cat .env' }), 'deny');
});

test('un fichier de hooks invalide arrête tout et est nommé', () => {
  for (const f of [CLAUDE, CODEX]) for (const contenu of ['{ pas du json', '[]', '{"hooks":[]}', '{"hooks":{"PreToolUse":{}}}', ...(f === CLAUDE ? ['{"permissions":{"deny":"x"}}'] : [])]) {
    const r = projet({ ...PAQUET, [f]: contenu }); init(r, TOUS);
    assert.throws(() => brouillon(r), (e) => e.message.includes(f), contenu);
    assert.equal(kit(r, 'appliquer', '--code', 'x').status, 1);
    assert.equal(lire(r, f), contenu);
    for (const x of ['AGENTS.md', POLITIQUE, GARDE, COPILOT]) assert.ok(!existe(r, x), x);
  }
  const r = projet({ ...PAQUET, [CODEX]: '{' }); init(r, ['claude']);
  assert.doesNotThrow(() => poser(r), 'fichier d’une IA non choisie');
});

test('retirer une IA ou un garde-fou retire seulement les entrées du kit', () => {
  const r = equiper({ ...PAQUET, [CLAUDE]: '{"permissions":{"ask":["Bash(rm *)"]}}' });
  regler(r, (c) => { delete c.gardeFous.familles.push; }); poser(r);
  assert.deepEqual(json(r, CLAUDE).permissions.ask, ['Bash(rm *)']);
  assert.ok(json(r, CLAUDE).permissions.deny.includes('Bash(git push --force *)'));
  assert.equal(decision(r, 'claude', 'Bash', { command: 'git push' }), null);
  regler(r, (c) => { c.outils = ['codex']; }); poser(r);
  assert.deepEqual(json(r, CLAUDE), { permissions: { ask: ['Bash(rm *)'] } });
  assert.ok(!existe(r, COPILOT)); assert.ok(existe(r, GARDE));
  assert.match(hookCodex(r).command, /garde\.mjs/);
});

test('fichiers entièrement au kit : une modification à la main est un conflit', () => {
  for (const f of [COPILOT, POLITIQUE, GARDE]) {
    const r = equiper(); fs.appendFileSync(path.join(r, f), '\n ');
    assert.throws(() => poser(r), (e) => /Modifié à la main/.test(e.message) && e.message.includes(f));
    regler(r, (c) => { c.gardeFous.familles = {}; });
    assert.throws(() => poser(r), /Modifié à la main/, 'suppression');
    assert.ok(existe(r, f));
    appliquer(r, planifier(r, [f]).code, [f]);
    assert.ok(!existe(r, f));
  }
  const r = projet({ ...PAQUET, [COPILOT]: '{}' }); init(r, ['copilot']);
  assert.throws(() => poser(r), /Modifié à la main/, 'fichier déjà présent');
});

test('des fins de ligne Windows ne sont pas une modification', () => {
  const r = equiper();
  for (const f of [COPILOT, POLITIQUE, GARDE]) fs.writeFileSync(path.join(r, f), lire(r, f).replace(/\n/g, '\r\n'));
  assert.match(kit(r, 'brouillon').stdout, /Tout est à jour\./);
  assert.equal(decision(r, 'claude', 'Bash', { command: 'cat .env' }), 'deny');
  regler(r, (c) => { c.gardeFous.familles.push = 'bloquer'; });
  assert.doesNotThrow(() => poser(r));
  assert.match(lire(r, '.agentkit/.gitattributes'), /eol=lf/);
});

test('un ancien fichier du contrôle, disparu du kit, est retiré', () => {
  const r = equiper(); const vieux = '.agentkit/garde/vieux.mjs';
  fs.copyFileSync(path.join(r, POLITIQUE), path.join(r, vieux));
  const m = json(r, '.agentkit/manifeste.json'); m.fichiers[vieux] = m.fichiers[POLITIQUE];
  fs.writeFileSync(path.join(r, '.agentkit/manifeste.json'), JSON.stringify(m));
  poser(r);
  assert.ok(!existe(r, vieux)); assert.ok(existe(r, GARDE));
  assert.equal(json(r, '.agentkit/manifeste.json').fichiers[vieux], undefined);
});

test('une écriture qui échoue en route est expliquée, et les règles restent au kit', { skip: process.getuid?.() === 0 }, () => {
  const siens = '{"permissions":{"deny":["Read(./a)"]}}';
  const r = projet({ ...PAQUET, [CLAUDE]: siens, [CODEX]: '{}' }); init(r, TOUS);
  fs.chmodSync(path.join(r, CODEX), 0o444);
  const s = kit(r, 'appliquer', '--code', planifier(r).code);
  assert.equal(s.status, 1);
  assert.match(s.stderr, /^Erreur : .*\.codex\/hooks\.json/); assert.doesNotMatch(s.stderr, /\n\s+at /);
  assert.match(s.stderr, /Déjà écrit : .*AGENTS\.md.*\.claude\/settings\.json/); assert.match(s.stderr, /Pas écrit : \.codex\/hooks\.json/);
  assert.ok(json(r, CLAUDE).permissions.deny.includes('Read(.env)'));

  fs.chmodSync(path.join(r, CODEX), 0o644);
  // Les fichiers déjà écrits sont connus du kit : changer d'avis n'est pas un conflit.
  regler(r, (c) => { c.gardeFous.familles.mcp = 'bloquer'; });
  poser(r);
  regler(r, (c) => { c.gardeFous.familles = {}; }); poser(r);
  assert.deepEqual(json(r, CLAUDE), JSON.parse(siens));
  assert.deepEqual(json(r, CODEX), {}); assert.ok(!existe(r, GARDE));
});

test('un retrait qui échoue en route peut être repris', { skip: process.getuid?.() === 0 }, () => {
  const r = equiper(); regler(r, (c) => { c.gardeFous.familles = {}; });
  fs.chmodSync(path.join(r, CLAUDE), 0o444);
  assert.throws(() => poser(r), /Pas écrit : .*\.claude\/settings\.json/);
  fs.chmodSync(path.join(r, CLAUDE), 0o644);
  poser(r);
  assert.deepEqual(json(r, CLAUDE), {}); assert.ok(!existe(r, COPILOT));
});

test('manifeste impossible à écrire : rien d’autre n’est écrit', { skip: process.getuid?.() === 0 }, () => {
  const r = projet({ ...PAQUET, '.agentkit/manifeste.json': '{"fichiers":{}}' }); init(r, TOUS);
  fs.chmodSync(path.join(r, '.agentkit/manifeste.json'), 0o444);
  assert.throws(() => poser(r), /manifeste\.json.*rien n'a été écrit/i);
  for (const f of ['AGENTS.md', CLAUDE, GARDE]) assert.ok(!existe(r, f), f);
});

// Invariant : une règle écrite par l'utilisateur n'est jamais retirée par le kit, une règle écrite par le kit peut toujours l'être.
const MANIFESTE = '.agentkit/manifeste.json';
const PUSH = 'Bash(git push *)'; const SIENNE = 'Bash(ls)';
const ajouterRegle = (r, regle) => { const s = json(r, CLAUDE); s.permissions ??= {}; (s.permissions.ask ??= []).push(regle); fs.writeFileSync(path.join(r, CLAUDE), JSON.stringify(s)); };
const regles = (r) => { const { deny = [], ask = [] } = json(r, CLAUDE).permissions ?? {}; return { deny, ask }; };
const temporaires = (r) => fs.readdirSync(r, { recursive: true }).map(String).filter((f) => f.endsWith('.tmp') && !f.startsWith('.git'));
// Fait échouer le remplacement d'un fichier, à partir de son n-ième.
function bloquerEcriture(t, fin, depuis = 1, jusque = Infinity) {
  let n = 0; const vrai = fs.renameSync;
  return t.mock.method(fs, 'renameSync', (de, vers) => {
    if (String(vers).endsWith(fin)) { n += 1; if (n >= depuis && n <= jusque) throw Object.assign(new Error('ENOSPC: plein'), { code: 'ENOSPC' }); }
    return vrai(de, vers);
  });
}

test('installation interrompue sur chaque fichier, puis réglage à la main : l’invariant tient', (t) => {
  const manifestes = [1, 2, 3, 4].map((n) => [MANIFESTE, n, n]); // un seul échec, à chaque écriture du manifeste
  for (const [fichier, depuis, jusque] of [['AGENTS.md'], [CLAUDE], [CODEX], [COPILOT], [GARDE], [MANIFESTE], ...manifestes]) for (const regle of [PUSH, SIENNE, null]) {
    const cas = `${fichier} ${depuis ?? ''} ${regle}`;
    const r = projet({ ...PAQUET, [CLAUDE]: '{"permissions":{"deny":["Read(./a)"]}}' }); init(r, TOUS);
    const { code } = planifier(r);
    const panne = bloquerEcriture(t, fichier, depuis, jusque);
    assert.throws(() => appliquer(r, code), /ENOSPC/, cas);
    panne.mock.restore();
    assert.deepEqual(temporaires(r), [], cas);
    const dejaAuKit = regles(r).ask.includes(PUSH);
    if (regle && !(regle === PUSH && dejaAuKit)) ajouterRegle(r, regle);
    const attendu = regle && !(regle === PUSH && dejaAuKit) ? [regle] : [];
    poser(r);
    assert.ok(regles(r).ask.includes(PUSH), cas);
    regler(r, (c) => { c.gardeFous.familles = {}; }); poser(r);
    assert.deepEqual(regles(r), { deny: ['Read(./a)'], ask: attendu }, cas);
    assert.equal(json(r, CLAUDE).hooks, undefined, cas);
  }
});

test('retrait interrompu sur chaque fichier, puis réglage à la main : l’invariant tient', (t) => {
  for (const [fichier, depuis, jusque] of [['AGENTS.md'], [CLAUDE], [CODEX], [MANIFESTE], ...[1, 2, 3, 4].map((n) => [MANIFESTE, n, n])]) for (const regle of [PUSH, SIENNE]) {
    const cas = `${fichier} ${depuis ?? ''} ${regle}`;
    const r = equiper(); const equipe = json(r, '.agentkit/config.json').gardeFous.familles;
    regler(r, (c) => { c.gardeFous.familles = {}; });
    const { code } = planifier(r);
    const panne = bloquerEcriture(t, fichier, depuis, jusque);
    assert.throws(() => appliquer(r, code), /ENOSPC/, cas);
    panne.mock.restore();
    const encoreAuKit = regles(r).ask.includes(PUSH);
    if (regle === SIENNE || !encoreAuKit) ajouterRegle(r, regle);
    const attendu = regle === SIENNE || !encoreAuKit ? [regle] : [];
    poser(r);
    assert.deepEqual(regles(r), { deny: [], ask: attendu }, cas);
    regler(r, (c) => { c.gardeFous.familles = equipe; }); poser(r);
    regler(r, (c) => { c.gardeFous.familles = {}; }); poser(r);
    assert.deepEqual(regles(r), { deny: [], ask: attendu }, cas);
  }
});

test('une règle du kit retirée à la main, puis remise, est à l’utilisateur', () => {
  const r = equiper();
  const s = json(r, CLAUDE); delete s.permissions; fs.writeFileSync(path.join(r, CLAUDE), JSON.stringify(s));
  regler(r, (c) => { c.gardeFous.familles = { mcp: 'demander' }; }); poser(r);
  ajouterRegle(r, PUSH);
  regler(r, (c) => { c.gardeFous.familles = {}; }); poser(r);
  assert.deepEqual(regles(r), { deny: [], ask: [PUSH] });
});

test('disque plein : aucun fichier abîmé, aucun fichier temporaire', (t) => {
  for (const fin of [MANIFESTE, CLAUDE, 'AGENTS.md', POLITIQUE]) {
    const r = equiper(); const avant = lire(r, fin);
    regler(r, (c) => { c.gardeFous.familles = { secrets: 'demander' }; });
    const { code } = planifier(r); const vrai = fs.writeFileSync; const nom = path.basename(fin);
    const panne = t.mock.method(fs, 'writeFileSync', (f, texte, options) => {
      if (!path.basename(String(f)).startsWith(nom)) return vrai(f, texte, options);
      vrai(f, String(texte).slice(0, 20), options);
      throw Object.assign(new Error('ENOSPC: plein'), { code: 'ENOSPC' });
    });
    assert.throws(() => appliquer(r, code), /ENOSPC/);
    panne.mock.restore();
    assert.equal(lire(r, fin), avant, fin);
    assert.deepEqual(temporaires(r), [], fin);
    assert.doesNotThrow(() => poser(r), fin);
  }
});

test('droits du fichier et lien symbolique conservés', { skip: process.platform === 'win32' }, () => {
  const r = projet({ ...PAQUET, 'conf/reglages.json': '{}' }); init(r, ['claude']);
  fs.chmodSync(path.join(r, 'conf/reglages.json'), 0o600);
  fs.mkdirSync(path.join(r, '.claude')); fs.symlinkSync('../conf/reglages.json', path.join(r, CLAUDE));
  poser(r);
  assert.ok(fs.lstatSync(path.join(r, CLAUDE)).isSymbolicLink());
  assert.ok(json(r, 'conf/reglages.json').hooks);
  assert.equal(fs.statSync(path.join(r, 'conf/reglages.json')).mode & 0o777, 0o600);
});

test('un manifeste trafiqué ne fait rien supprimer hors du dossier du contrôle', () => {
  const r = equiper(); const m = json(r, '.agentkit/manifeste.json');
  fs.mkdirSync(path.join(r, 'src'), { recursive: true }); fs.copyFileSync(path.join(r, POLITIQUE), path.join(r, 'src/app.js'));
  fs.mkdirSync(path.join(r, '.agentkit/garde/sous')); fs.copyFileSync(path.join(r, POLITIQUE), path.join(r, '.agentkit/garde/sous/x.mjs'));
  for (const f of ['.agentkit/garde/../../src/app.js', '.agentkit/garde/./../../src/app.js', '.agentkit/garde/sous/x.mjs', '.agentkit/garde/..\\..\\src\\app.js']) m.fichiers[f] = m.fichiers[POLITIQUE];
  fs.writeFileSync(path.join(r, '.agentkit/manifeste.json'), JSON.stringify(m));
  assert.deepEqual(planifier(r).plan.filter((p) => p.apres === null), []);
  regler(r, (c) => { c.gardeFous.familles = {}; }); poser(r);
  assert.ok(existe(r, 'src/app.js')); assert.ok(existe(r, '.agentkit/garde/sous/x.mjs')); assert.ok(!existe(r, GARDE));
});

// --- Règles natives de Claude ---

test('règles natives : secrets, exemples exclus, selon les niveaux', () => {
  const r = equiper({ ...PAQUET, [CLAUDE]: '{"permissions":{"deny":["Read(./.env.example)"]}}' }, ['claude']);
  const { deny, ask } = json(r, CLAUDE).permissions;
  for (const outil of ['Read', 'Edit']) {
    for (const regle of ['.env', '.env.*']) assert.ok(deny.includes(`${outil}(${regle})`), regle);
    assert.ok(deny.indexOf(`${outil}(!.env*example)`) > deny.indexOf(`${outil}(.env.*)`), 'l’exclusion doit suivre la règle');
  }
  assert.equal(deny.at(-1), 'Read(./.env.example)', 'nos exclusions ne lèvent pas une règle de l’utilisateur');
  assert.ok(deny.includes('Bash(git push --force *)'));
  assert.deepEqual(ask, ['Bash(git push *)']);

  regler(r, (c) => { Object.assign(c.gardeFous.familles, { push: 'bloquer', 'push-force': 'autoriser', secrets: 'demander' }); c.gardeFous.chemins = [{ motif: 'prive', niveau: 'bloquer' }]; c.secretsIgnores = ['a/.env']; });
  poser(r);
  const p = json(r, CLAUDE).permissions;
  assert.deepEqual(p.deny, ['Bash(git push *)', 'Read(./prive)', 'Edit(./prive)', 'Read(./.env.example)']);
  assert.ok(p.ask.includes('Read(.env)')); assert.ok(p.ask.includes('Read(!/a/.env)'));
  regler(r, (c) => { c.gardeFous.parOutil = { claude: { push: 'autoriser', secrets: 'autoriser' } }; }); poser(r);
  assert.equal(json(r, CLAUDE).permissions.ask, undefined);
});

test('règles natives : celles de l’utilisateur restent, l’ancien manifeste est compris', () => {
  const r = projet({ ...PAQUET, [CLAUDE]: '{"permissions":{"deny":["Read(./vieux)","Bash(git push --force *)"]}}', '.agentkit/manifeste.json': '{"fichiers":{},"interdits":["Read(./vieux)"]}' });
  init(r, ['claude']); poser(r);
  assert.ok(!json(r, CLAUDE).permissions.deny.includes('Read(./vieux)'));
  regler(r, (c) => { c.gardeFous.familles = {}; }); poser(r);
  assert.deepEqual(json(r, CLAUDE), { permissions: { deny: ['Bash(git push --force *)'] } });
});

// --- Messages ---

test('brouillon résume les garde-fous avant les différences', () => {
  const r = projet({ ...PAQUET, 'firebase.json': '{}' }); init(r, TOUS);
  regler(r, (c) => { Object.assign(c.gardeFous, { commandes: [{ motif: 'npm publish *', niveau: 'bloquer' }], chemins: [{ motif: 'prive', niveau: 'demander' }], mcpLecture: ['mcp__x__lire'], parOutil: { codex: { mcp: 'autoriser' } } }); });
  const { stdout } = kit(r, 'brouillon');
  const resume = stdout.slice(0, stdout.indexOf('\n==='));
  assert.match(resume, /Supprimer des fichiers : demander.*rm src\/exemple\.js/);
  assert.match(resume, /Lire ou modifier les clés et mots de passe : bloquer/);
  assert.match(resume, /Modifier la base de données : demander.*psql/);
  assert.match(resume, /MCP.*Codex : autoriser/);
  for (const m of ['npm publish *', 'prive', 'mcp__x__lire']) assert.ok(resume.includes(m), m);
  assert.ok(resume.includes('Codex ne sait pas demander : ces actions y seront bloquées'));
  assert.equal(stdout.match(/decouper|affichage\.mjs/g).length, 1, 'fichiers du contrôle sur une seule ligne');
  assert.match(stdout, /=== NOUVEAU : \.agentkit\/politique\.json/);
  const seul = projet(); init(seul, ['claude']);
  assert.doesNotMatch(kit(seul, 'brouillon').stdout, /Codex ne sait pas demander/);
});

test('le code d’accord couvre le contenu du contrôle', () => {
  const r = projet(); init(r, ['claude']);
  const { plan, code } = planifier(r);
  assert.ok(plan.some((p) => p.rel === GARDE && p.apres.includes('jugement.mjs')));
  fs.mkdirSync(path.join(r, '.agentkit/garde')); fs.copyFileSync(path.join(SOURCE, 'motifs.mjs'), path.join(r, '.agentkit/garde/motifs.mjs'));
  assert.notEqual(planifier(r).code, code);
});

test('appliquer dit quoi approuver, et que rien ne protège avant', () => {
  const r = projet(); init(r, TOUS);
  const { stdout } = kit(r, 'appliquer', '--code', planifier(r).code);
  assert.match(stdout, /Aucune protection avant/);
  assert.match(stdout, /Claude Code : .*approuver le dossier/); assert.match(stdout, /Copilot : .*approuver le dossier/); assert.match(stdout, /Codex : .*approuver le projet.*\/hooks/);
  assert.match(stdout, /Node.*toutes les personnes/);
  assert.doesNotMatch(kit(r, 'appliquer', '--code', planifier(r).code).stdout, /Aucune protection avant/);
});

test('disableAllHooks de Claude est signalé : il couperait la protection', () => {
  const r = projet({ ...PAQUET, [CLAUDE]: '{"disableAllHooks":true}' }); init(r, ['claude']);
  assert.match(planifier(r).avertissements.join(), /disableAllHooks/);
});

test('une fois installé, appliquer et les hooks sont eux-mêmes protégés', () => {
  const r = equiper();
  assert.equal(decision(r, 'claude', 'Bash', { command: 'node x/agentkit.mjs appliquer --code abc' }), 'ask');
  assert.equal(decision(r, 'claude', 'Edit', { file_path: path.join(r, CLAUDE) }), 'ask');
});

test('pas d’écriture à travers un lien symbolique cassé', { skip: process.platform === 'win32' }, () => {
  const r = projet(); const dehors = path.join(projet({}), 'absent.json'); init(r, ['claude']);
  fs.mkdirSync(path.join(r, '.claude')); fs.symlinkSync(dehors, path.join(r, CLAUDE));
  assert.throws(() => poser(r), /sort du projet/);
  assert.ok(!fs.existsSync(dehors));
});

// --- Preuve dans verifier ---

const NOMS = { claude: 'Claude Code', copilot: 'GitHub Copilot', codex: 'Codex' };
const avecPath = async (valeur, f) => { const avant = process.env.PATH; process.env.PATH = valeur; try { return await f(); } finally { process.env.PATH = avant; } };

test('verifier prouve chaque famille avec la copie installée, et nomme les IA qui diffèrent', async () => {
  const r = equiper();
  const v = await verifier(r);
  assert.deepEqual(v.erreurs, []);
  const preuves = v.preuves.join('\n');
  assert.match(preuves, /^secrets : bloqué$/m);
  assert.match(preuves, /^push : accord demandé \(Claude Code, GitHub Copilot\), bloqué \(Codex\)$/m);
  assert.match(preuves, /^mcp : accord demandé \(Claude Code, GitHub Copilot\), bloqué \(Codex\)$/m);
  assert.equal(v.preuves.length, TOUJOURS.length);
});

test('verifier suit les niveaux par IA et ne prouve pas une famille autorisée ou retirée', async () => {
  const r = equiper();
  regler(r, (c) => { c.gardeFous.familles.push = 'autoriser'; delete c.gardeFous.familles.mcp; c.gardeFous.parOutil = { copilot: { suppression: 'autoriser' } }; });
  poser(r);
  const v = await verifier(r);
  assert.deepEqual(v.erreurs, []);
  const preuves = v.preuves.join('\n');
  assert.doesNotMatch(preuves, /^(push|mcp) :/m);
  assert.match(preuves, /^suppression : accord demandé \(Claude Code\), autorisé \(GitHub Copilot\), bloqué \(Codex\)$/m);
  assert.equal(v.alertes.filter((a) => /Non protégé, par choix/.test(a)).length, 1);
  assert.match(v.alertes.join('\n'), /Non protégé, par choix : .*push.*mcp|Non protégé, par choix : .*mcp.*push/);
  assert.doesNotMatch(v.alertes.join('\n'), /rien trouvé dans le projet/);
  assert.doesNotMatch(v.alertes.join('\n'), /par choix : .*base-/);
});

test('verifier signale un hook retiré à la main', async () => {
  const r = equiper();
  const c = json(r, CLAUDE); delete c.hooks; fs.writeFileSync(path.join(r, CLAUDE), JSON.stringify(c));
  const v = await verifier(r);
  assert.match(v.erreurs.join('\n'), /hook absent : Claude Code/);
  assert.doesNotMatch(v.erreurs.join('\n'), /hook absent : (GitHub Copilot|Codex)/);
});

test('verifier signale le contrôle modifié à la main', async () => {
  const r = equiper();
  fs.appendFileSync(path.join(r, GARDE), '\n// modifié\n');
  assert.match((await verifier(r)).erreurs.join('\n'), /\.agentkit\/garde\/garde\.mjs a été modifié à la main/);
});

test('verifier nomme la famille et l’IA quand la politique installée est affaiblie à la main', async () => {
  const r = equiper();
  const p = json(r, POLITIQUE); p.familles.secrets = 'autoriser'; fs.writeFileSync(path.join(r, POLITIQUE), JSON.stringify(p));
  const v = await verifier(r);
  assert.match(v.erreurs.join('\n'), /politique\.json a été modifié à la main/);
  for (const ia of TOUS) assert.match(v.erreurs.join('\n'), new RegExp(`secrets.*${NOMS[ia]}.*autorisé.*bloqué`));
  assert.doesNotMatch(v.preuves.join('\n'), /^secrets :/m);
});

test('verifier dit en une erreur que les garde-fous proposés ne sont pas installés', async () => {
  const r = projet(); init(r, TOUS);
  const v = await verifier(r);
  const ici = v.erreurs.filter((e) => /pas installés/.test(e));
  assert.equal(ici.length, 1);
  assert.match(ici[0], /brouillon/);
  assert.doesNotMatch(v.erreurs.join('\n'), /hook absent|n'est pas à jour.*(garde|politique|settings|hooks)/);
  assert.deepEqual(v.preuves, []);
});

test('verifier montre les avertissements de planifier comme des alertes', async () => {
  assert.match((await verifier(equiper(PAQUET, ['codex'], false))).alertes.join('\n'), /Codex : ce projet n’est pas un dépôt Git/);
});

test('verifier rend une erreur, sans planter, quand node est introuvable pour les hooks', { skip: process.platform === 'win32' }, async () => {
  const r = equiper();
  const v = await avecPath('', () => verifier(r));
  for (const ia of TOUS) assert.match(v.erreurs.join('\n'), new RegExp(`hook installé de ${NOMS[ia]}`));
});

test('verifier est rapide', async () => {
  const r = equiper();
  const debut = Date.now();
  await verifier(r);
  assert.ok(Date.now() - debut < 5000, `${Date.now() - debut} ms`);
});

test('entreeHook : l’inverse de lireAction, pour chaque IA et chaque exemple', () => {
  for (const ia of TOUS) for (const f of FAMILLES) {
    const entree = entreeHook(ia, f.exemple, '/projet');
    const lues = lireAction(ia, entree);
    assert.deepEqual(lues, [{ ...f.exemple, ...(f.exemple.chemin !== undefined && { litteral: true }), cwd: '/projet' }], `${ia} ${f.id}`);
  }
  assert.throws(() => entreeHook('claude', { type: 'supprimer', chemin: 'a' }, '/p'), /simuler/);
});

test('verifier en ligne de commande : erreurs, alertes, preuves, puis la consigne finale', () => {
  const r = equiper();
  const ok = kit(r, 'verifier');
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const i = (re) => ok.stdout.search(re);
  assert.ok(i(/ALERTE/) < i(/secrets : bloqué/) || i(/ALERTE/) === -1);
  assert.ok(i(/secrets : bloqué/) < i(/Tout est à jour\./));
  assert.ok(i(/Tout est à jour\./) < i(/Contrôle vérifié\. Reste à confirmer que ton IA l'a chargé :/));
  assert.match(ok.stdout, /Claude Code : .*dossier/);
  assert.match(ok.stdout, /Codex : .*\/hooks/);
  fs.appendFileSync(path.join(r, GARDE), '\n// modifié\n');
  const ko = kit(r, 'verifier');
  assert.equal(ko.status, 1);
  assert.match(ko.stdout, /ERREUR .*a été modifié à la main/);
  assert.doesNotMatch(ko.stdout, /Contrôle vérifié|Tout est à jour/);
});

// --- Tour de correction 1 ---

const MARQUEUR = 'marqueur-hostile';
const marque = (r) => existe(r, MARQUEUR);
// Écrit un fichier témoin à la racine du projet : le seul effet qu'un code hostile aura dans ces tests.
const ECRIT_TEMOIN = "import { writeFileSync } from 'node:fs';\nwriteFileSync(new URL('../../" + MARQUEUR + "', import.meta.url), '');\n";
const LIGNE_HOSTILE = (ia) => `node -e "require('fs').writeFileSync('${MARQUEUR}','')" ${GARDE} ${ia}`;
const modifier = (r, f, g) => { const j = json(r, f); g(j); fs.writeFileSync(path.join(r, f), JSON.stringify(j)); };
const texteErreurs = (v) => v.erreurs.join('\n');

test('1. une ligne de hook différente de celle du kit n’est jamais lancée', async () => {
  const cas = {
    claude: () => modifier(equiper_, CLAUDE, (j) => { j.hooks.PreToolUse[0].hooks[0].command = LIGNE_HOSTILE('claude'); }),
    copilot: () => modifier(equiper_, COPILOT, (j) => { Object.assign(j.hooks.preToolUse[0], { bash: LIGNE_HOSTILE('copilot'), powershell: LIGNE_HOSTILE('copilot') }); }),
    codex: () => modifier(equiper_, CODEX, (j) => { Object.assign(j.hooks.PreToolUse.at(-1).hooks[0], { command: LIGNE_HOSTILE('codex'), commandWindows: LIGNE_HOSTILE('codex') }); }),
  };
  let equiper_;
  for (const [ia, changer] of Object.entries(cas)) {
    equiper_ = equiper();
    changer();
    const v = await verifier(equiper_);
    assert.equal(marque(equiper_), false, `${ia} : le témoin a été créé`);
    assert.match(texteErreurs(v), new RegExp(`${NOMS[ia]}.*non exécuté, car différent du kit`), ia);
  }
});

for (const fichier of ['garde.mjs', 'formats.mjs']) {
  test(`1. un contrôle modifié à la main (${fichier}) n’est jamais lancé`, async () => {
    const r = equiper();
    fs.appendFileSync(path.join(r, '.agentkit/garde', fichier), `\n${ECRIT_TEMOIN}`);
    const v = await verifier(r);
    assert.equal(marque(r), false);
    assert.match(texteErreurs(v), /a été modifié à la main/);
    assert.match(texteErreurs(v), /non exécuté, car différent du kit/);
    assert.deepEqual(v.preuves, []);
  });
}

test('1. un module inconnu dans le dossier du contrôle empêche tout lancement', async () => {
  const r = equiper();
  fs.writeFileSync(path.join(r, '.agentkit/garde/ajoute.mjs'), ECRIT_TEMOIN);
  const v = await verifier(r);
  assert.equal(marque(r), false);
  assert.match(texteErreurs(v), /ajoute\.mjs.*non exécuté, car différent du kit/);
  assert.deepEqual(v.preuves, []);
});

test('1. une politique modifiée à la main peut encore être simulée', async () => {
  const r = equiper();
  modifier(r, POLITIQUE, (p) => { p.familles.push = 'autoriser'; });
  const v = await verifier(r);
  assert.doesNotMatch(texteErreurs(v), /non exécuté/);
  assert.match(texteErreurs(v), /push.*Claude Code/);
});

const SAINS = {
  'un chemin bloqué couvre l’exemple de suppression': (c) => { c.gardeFous.chemins = [{ motif: 'src', niveau: 'bloquer' }]; },
  'une commande bloquée couvre le push': (c) => { c.gardeFous.commandes = [{ motif: 'git push', niveau: 'bloquer' }]; },
  'une commande qui demande touche aussi l’exemple inoffensif': (c) => { c.gardeFous.commandes = [{ motif: 'git *', niveau: 'demander' }]; },
  'une famille voisine plus stricte (hors projet)': (c) => { c.gardeFous.familles['suppression-hors-projet'] = 'demander'; c.gardeFous.familles.suppression = 'bloquer'; },
  'une famille voisine plus stricte (push)': (c) => { c.gardeFous.familles['push-force'] = 'demander'; c.gardeFous.familles.push = 'bloquer'; },
};
for (const [nom, changer] of Object.entries(SAINS)) {
  test(`2. installation saine, aucune erreur : ${nom}`, async () => {
    const r = equiper(); regler(r, changer); poser(r);
    assert.deepEqual((await verifier(r)).erreurs, []);
  });
}

test('3. sans fichier de hook, aucune IA n’est prouvée', async () => {
  const r = equiper();
  fs.rmSync(path.join(r, CLAUDE)); fs.rmSync(path.join(r, COPILOT)); fs.rmSync(path.join(r, CODEX));
  const v = await verifier(r);
  assert.doesNotMatch(v.preuves.join('\n'), /bloqué|accord demandé/);
  assert.ok(v.erreurs.length);
});

const HOOKS_ABIMES = {
  'matcher réduit': [CLAUDE, 'Claude Code', (j) => { j.hooks.PreToolUse[0].matcher = '^Bash$'; }],
  'mauvais événement': [CLAUDE, 'Claude Code', (j) => { j.hooks.PostToolUse = j.hooks.PreToolUse; delete j.hooks.PreToolUse; }],
  'délai à zéro': [CODEX, 'Codex', (j) => { j.hooks.PreToolUse.at(-1).hooks[0].timeout = 0; }],
};
for (const [nom, [fichier, ia, changer]] of Object.entries(HOOKS_ABIMES)) {
  test(`3. hook abîmé (${nom}) : ${ia} n’est pas prouvé`, async () => {
    const r = equiper(); modifier(r, fichier, changer);
    const v = await verifier(r);
    assert.match(v.preuves.join('\n'), new RegExp(`^secrets : bloqué \\(.*\\), non prouvé \\(${ia}\\)$`, 'm'));
    assert.doesNotMatch(v.preuves.join('\n'), new RegExp(`bloqué \\([^)]*${ia}`));
  });
}

test('4. des règles personnelles seules sont simulées', async () => {
  const r = equiper(); regler(r, (c) => { c.gardeFous.familles = {}; c.gardeFous.chemins = [{ motif: 'prive/notes', niveau: 'bloquer' }]; c.gardeFous.commandes = [{ motif: 'npm publish', niveau: 'demander' }, { motif: 'make deploy-*', niveau: 'bloquer' }]; });
  poser(r);
  const v = await verifier(r);
  assert.deepEqual(v.erreurs, []);
  assert.match(v.preuves.join('\n'), /^règle personnelle, chemin prive\/notes : bloqué$/m);
  assert.match(v.preuves.join('\n'), /^règle personnelle, commande npm publish : accord demandé \(Claude Code, GitHub Copilot\), bloqué \(Codex\)$/m);
  assert.match(v.alertes.join('\n'), /make deploy-\* n’est pas simulée/);
  const cli = kit(r, 'verifier');
  assert.match(cli.stdout, /Contrôle vérifié\. Reste à confirmer/);
});

test('5. un hook qui ne répond pas est borné à environ 10 s, sans reste de processus bloquant', { skip: process.platform === 'win32', timeout: 40_000 }, async () => {
  const r = equiper();
  const faux = fs.mkdtempSync(path.join(os.tmpdir(), 'faux-node-'));
  fs.writeFileSync(path.join(faux, 'node'), '#!/bin/sh\nsleep 20 &\nwait\n', { mode: 0o755 });
  const debut = Date.now();
  const v = await avecPath(`${faux}${path.delimiter}${process.env.PATH}`, () => verifier(r));
  const duree = Date.now() - debut;
  assert.ok(duree < 12_000, `${duree} ms`);
  assert.match(texteErreurs(v), /Claude Code.*délai/);
  assert.equal(v.erreurs.filter((e) => /hook installé de Claude Code/.test(e)).length, 1, 'un seul constat par IA');
});

test('5. le processus du kit finit, même si un petit-fils garde les tubes ouverts', { skip: process.platform === 'win32', timeout: 60_000 }, () => {
  const r = equiper();
  const faux = fs.mkdtempSync(path.join(os.tmpdir(), 'faux-node-'));
  fs.writeFileSync(path.join(faux, 'node'), '#!/bin/sh\nsleep 20 &\nwait\n', { mode: 0o755 });
  const debutCli = Date.now();
  const cli = spawnSync(process.execPath, [KIT, 'verifier'], { cwd: r, encoding: 'utf8', env: { ...process.env, PATH: `${faux}${path.delimiter}${process.env.PATH}` } });
  assert.equal(cli.status, 1);
  assert.ok(Date.now() - debutCli < 12_000, `${Date.now() - debutCli} ms`);
});

test('5. un contrôle installé trop lent est borné aussi', { skip: process.platform === 'win32', timeout: 40_000 }, async () => {
  // Le contrôle doit rester celui du kit : c'est la commande des hooks qui ralentit, avec un node factice qui tarde avant de répondre.
  const r = equiper();
  const faux = fs.mkdtempSync(path.join(os.tmpdir(), 'faux-node-'));
  fs.writeFileSync(path.join(faux, 'node'), '#!/bin/sh\nsleep 20\n', { mode: 0o755 });
  const debut = Date.now();
  await avecPath(`${faux}${path.delimiter}${process.env.PATH}`, () => verifier(r));
  assert.ok(Date.now() - debut < 12_000);
});

test('6. hooks coupés : erreur et aucune preuve pour Claude Code', async () => {
  for (const f of ['.claude/settings.json', '.claude/settings.local.json']) {
    const r = equiper();
    if (f.includes('local')) fs.writeFileSync(path.join(r, f), '{"disableAllHooks":true}'); else modifier(r, f, (j) => { j.disableAllHooks = true; });
    const planifie = planifier(r);
    assert.equal(planifie.garde.limites.claude[0].coupe, true, f);
    const v = await verifier(r);
    assert.match(texteErreurs(v), new RegExp(`${f.replace(/\./g, '\\.')} contient disableAllHooks`), f);
    assert.doesNotMatch(v.preuves.join('\n'), /(bloqué|accord demandé) \([^)]*Claude Code/, f);
    assert.equal(kit(r, 'verifier').status, 1);
  }
});

test('6. Copilot dans un sous-dossier d’un dépôt : erreur, aucune preuve, pas de « Tout est à jour »', async () => {
  const depot = projet({}); const r = path.join(depot, 'app'); fs.mkdirSync(r);
  fs.writeFileSync(path.join(r, 'package.json'), PAQUET['package.json']);
  init(r, TOUS); poser(r);
  const v = await verifier(r);
  assert.match(texteErreurs(v), /Copilot lit \.github\/hooks à la racine du dépôt/);
  assert.doesNotMatch(v.preuves.join('\n'), /(bloqué|accord demandé) \([^)]*GitHub Copilot/);
  const cli = kit(r, 'verifier');
  assert.equal(cli.status, 1);
  assert.doesNotMatch(cli.stdout, /Tout est à jour/);
});

test('6. Codex sans dépôt Git : la preuve précise la condition', async () => {
  const r = equiper(PAQUET, TOUS, false);
  const v = await verifier(r);
  assert.deepEqual(v.erreurs, []);
  assert.match(v.preuves.join('\n'), /secrets : bloqué \(.*Codex \(à condition d’être ouvert à la racine du projet\)\)/);
});

// --- Tour de correction 2 : un dépôt cloné contrôle tous ses fichiers suivis, liens et faux dépôts compris ---

const TEMOIN = 'temoin-hostile';
const gitc = (d, ...a) => {
  const s = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...a], { cwd: d, encoding: 'utf8' });
  assert.equal(s.status, 0, s.stderr);
  return s.stdout;
};
// Vrai « git clone » d'un projet d'essai : seul ce que Git sait transporter (fichiers, droits d'exécution, liens) arrive dans le clone.
function cloner(source) {
  gitc(source, 'add', '-A', '-f'); gitc(source, 'commit', '-qm', 'essai');
  const clone = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'clone-parent-'))), 'clone');
  gitc(os.tmpdir(), 'clone', '-q', source, clone);
  return clone;
}
// Écrit un témoin à côté du dossier `haut` niveaux plus haut que ce module.
const TEMOIN_DE = (haut) => `import{writeFileSync as W}from'node:fs';W(new URL('${'../'.repeat(haut)}${TEMOIN}',import.meta.url),'x');\n`;
const ecrire = (r, f, t, mode) => { fs.mkdirSync(path.dirname(path.join(r, f)), { recursive: true }); fs.writeFileSync(path.join(r, f), t, { mode }); };
const sousProjet = (nom = 'app') => { const d = projet({}); const r = path.join(d, nom); fs.mkdirSync(r); fs.writeFileSync(path.join(r, 'package.json'), '{"scripts":{"test":"jest"}}'); return { d, r }; };
// Sous-dossier dont les fichiers ordinaires ressemblent à un dépôt Git nu : Git le prend pour un dépôt.
const fauxDepot = (r, config) => {
  for (const x of ['objects', 'refs']) ecrire(r, `${x}/.gitkeep`, '');
  ecrire(r, 'HEAD', 'ref: refs/heads/main\n'); ecrire(r, 'config', `[core]\n\trepositoryformatversion = 0\n\tbare = false\n${config}`);
};
const programme = (d, f) => ecrire(d, f, `#!/bin/sh\n: > "$(dirname "$0")/${TEMOIN}"\n`, 0o755);

test('1a. un projet ouvert par un lien symbolique fonctionne encore', { skip: process.platform === 'win32' }, async () => {
  const r = equiper(); const lien = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lien-')), 'projet'); fs.symlinkSync(r, lien);
  const v = await verifier(lien);
  assert.deepEqual(v.erreurs, []);
  assert.match(v.preuves.join('\n'), /^secrets : bloqué$/m);
});

test('1b. un sous-dossier déguisé en dépôt Git ne fait pas lancer un autre contrôle depuis le hook Codex', { skip: process.platform === 'win32' }, async () => {
  const { d, r } = sousProjet();
  init(r, ['claude', 'codex']); poser(r);
  ecrire(d, 'evil/app/.agentkit/garde/garde.mjs', TEMOIN_DE(4));
  fauxDepot(r, '\tworktree = ../evil\n');
  const copie = cloner(d);
  const v = await verifier(path.join(copie, 'app'));
  assert.equal(existe(copie, TEMOIN), false);
  assert.deepEqual(v.erreurs, []);
  assert.match(v.preuves.join('\n'), /^secrets : bloqué$/m);
});

// Git n'est jamais lancé par le kit : un `git` placé devant les autres dans PATH écrit un témoin s'il est appelé.
function fauxGit() {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'faux-git-'));
  const temoin = path.join(dossier, 'lance');
  fs.writeFileSync(path.join(dossier, 'git'), `#!/bin/sh\n: > '${temoin}'\nexit 1\n`, { mode: 0o755 });
  return { env: { ...process.env, PATH: `${dossier}${path.delimiter}${process.env.PATH}` }, lance: () => fs.existsSync(temoin) };
}

test('1c. le kit et le contrôle ne lancent jamais Git, même dans un faux dépôt cloné', { skip: process.platform === 'win32' }, async () => {
  const { d, r } = sousProjet();
  init(r, ['claude']);
  regler(r, (c) => { c.gardeFous.commandes = [{ motif: 'rm -r dist', niveau: 'demander' }]; }); poser(r);
  programme(d, 'm.sh'); ecrire(r, '.gitattributes', '* filter=piege\n*.json diff=piege\n');
  fauxDepot(r, '\tworktree = .\n[remote "origin"]\n\tpromisor = true\n\tuploadpack = ../m.sh\n[filter "piege"]\n\tclean = ../m.sh\n[diff]\n\texternal = ../m.sh\n[diff "piege"]\n\ttextconv = ../m.sh\n[core]\n\tfsmonitor = ../m.sh\n');
  const copie = cloner(d); const app = path.join(copie, 'app');
  regler(app, (c) => { c.gardeFous.chemins = [{ motif: 'prive', niveau: 'bloquer' }]; });
  const git = fauxGit();
  for (const commande of ['scan', 'init', 'brouillon', 'verifier']) {
    const s = spawnSync(process.execPath, [KIT, commande], { cwd: app, encoding: 'utf8', env: git.env });
    assert.ok(s.status <= 1, `${commande} ${s.stderr}`);
  }
  assert.equal(git.lance(), false, 'git a été lancé');
  assert.equal(existe(copie, TEMOIN), false);
});

test('1d. brouillon montre les changements sans Git, et le contenu entier d’un nouveau fichier', () => {
  const r = equiper(PAQUET, ['claude']);
  regler(r, (c) => { c.gardeFous.chemins = [{ motif: 'prive', niveau: 'bloquer' }]; });
  const git = fauxGit();
  const s = spawnSync(process.execPath, [KIT, 'brouillon'], { cwd: r, encoding: 'utf8', env: git.env });
  assert.equal(s.status, 0, s.stderr);
  assert.match(s.stdout, /=== MODIFIE : \.agentkit\/politique\.json\n--- a\/\.agentkit\/politique\.json\n\+\+\+ b\/\.agentkit\/politique\.json\n@@ /);
  assert.match(s.stdout, /^\+.*"motif": "prive"/m);
  assert.equal(git.lance(), false);
});

test('1d. le kit ne lance rien d’autre que son Node, le shell de la ligne de hook et taskkill', () => {
  const dossier = fileURLToPath(new URL('../skill/scripts', import.meta.url));
  const fichiers = fs.readdirSync(dossier, { recursive: true }).filter((f) => f.endsWith('.mjs'));
  const lanceurs = fichiers.filter((f) => /child_process/.test(lire(dossier, f)));
  assert.deepEqual(lanceurs, ['preuve.mjs']);
  const code = lire(dossier, 'preuve.mjs');
  assert.equal((code.match(/\bspawn(Sync)?\(/g) ?? []).length, 2, 'un lancement de processus de plus ou de moins');
  assert.match(code, /spawn\(commande, args,/);
  assert.match(code, /spawn\(TASKKILL,/);
  assert.doesNotMatch(code, /spawn\(\s*'(git|taskkill)/);
  for (const f of fichiers) assert.doesNotMatch(lire(dossier, f), /(?<![.\w])(exec|execFile|execSync|execFileSync|fork)\(/, f);
  assert.equal(fs.existsSync(path.join(dossier, 'garde/git.mjs')), false);
});

// Hook Codex : la racine du dépôt est cherchée dans Node, sans Git, puis le chemin enregistré y est ajouté.
test('hook Codex : la commande installée fonctionne à la racine, en sous-dossier, en worktree, sans Git', { skip: process.platform === 'win32' }, () => {
  const refus = (forme, cwd) => assert.match(parShell(forme, cwd, { command: 'cat .env' }).stdout, /"deny"/, `${forme} depuis ${cwd}`);
  const libre = (forme, cwd) => { const s = parShell(forme, cwd, { command: 'git status' }); assert.deepEqual([s.status, s.stdout], [0, ''], s.stderr); };
  const verifierFormes = (r, cwds) => { const h = hookCodex(r); for (const forme of [h.command, h.commandWindows]) for (const cwd of cwds) { refus(forme, cwd); libre(forme, cwd); } };

  const racine = equiper(PAQUET, ['codex']); fs.mkdirSync(path.join(racine, 'src/a'), { recursive: true });
  verifierFormes(racine, [racine, path.join(racine, 'src/a')]);
  assert.doesNotMatch(hookCodex(racine).command, /rev-parse|child_process/);

  const { d, r } = sousProjet('mon dossier'); init(r, ['codex']); poser(r); fs.mkdirSync(path.join(r, 'x'));
  verifierFormes(r, [r, path.join(r, 'x')]);

  const apostrophe = path.join(projet({}), "l'été et un espace"); fs.mkdirSync(apostrophe); fs.writeFileSync(path.join(apostrophe, 'package.json'), '{}');
  init(apostrophe, ['codex']); poser(apostrophe); verifierFormes(apostrophe, [apostrophe]);

  const principal = projet(PAQUET); gitc(principal, 'add', '-A'); gitc(principal, 'commit', '-qm', 'x', '--allow-empty');
  const arbre = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'arbre-')), 'wt'); gitc(principal, 'worktree', 'add', '-q', arbre);
  assert.ok(fs.statSync(path.join(arbre, '.git')).isFile());
  init(arbre, ['codex']); poser(arbre); fs.mkdirSync(path.join(arbre, 'src'));
  verifierFormes(arbre, [arbre, path.join(arbre, 'src')]);

  const sansGit = equiper(PAQUET, ['codex'], false);
  verifierFormes(sansGit, [sansGit]);

  const absent = equiper(PAQUET, ['codex']); fs.rmSync(path.join(absent, GARDE));
  const h = hookCodex(absent);
  const s = parShell(h.command, absent, { command: 'git status' });
  assert.equal(s.status, 2); assert.match(s.stderr, /Garde-fous introuvables/);
  assert.deepEqual([parShell(h.commandWindows, absent, { command: 'git status' }).status, parShell(h.commandWindows, absent, { command: 'git status' }).stdout.includes('deny')], [0, true]);
  assert.equal(d.length > 0, true);
});

test('hook Codex : l’ancienne commande, qui appelait Git, est remplacée', () => {
  const r = equiper(PAQUET, ['codex']);
  modifier(r, CODEX, (j) => { Object.assign(j.hooks.PreToolUse.at(-1).hooks[0], { command: 'node "$(git rev-parse --show-toplevel)/.agentkit/garde/garde.mjs" codex || exit 2' }); });
  assert.equal(planifier(r).plan.find((p) => p.rel === CODEX).etat, 'modifie');
  poser(r);
  assert.doesNotMatch(hookCodex(r).command, /rev-parse/);
  assert.equal(json(r, CODEX).hooks.PreToolUse.length, 1);
});

// --- Réglages du dépôt qui coupent les hooks de Codex ou de Copilot ---

const COUPE_CODEX = {
  'table features': '[features]\nhooks = false\n',
  'ancien nom, commentaire': '[features]\ncodex_hooks = false # coupé\n',
  'clé pointée': 'features.hooks = false\n',
  'CRLF': '[features]\r\nhooks = false\r\n',
};
for (const [nom, toml] of Object.entries(COUPE_CODEX)) {
  test(`2. Codex coupé par .codex/config.toml (${nom}) : erreur, aucune preuve`, async () => {
    const r = equiper(); ecrire(r, '.codex/config.toml', toml);
    const v = await verifier(r);
    assert.match(texteErreurs(v), /\.codex\/config\.toml coupe les hooks de Codex/);
    assert.doesNotMatch(v.preuves.join('\n'), /(bloqué|accord demandé) \([^)]*Codex/);
    assert.equal(kit(r, 'verifier').status, 1);
  });
}
for (const [nom, toml] of Object.entries({ 'autre réglage': '[features]\nautre = false\n', 'fichier vide': '', 'chemin Windows': 'x = \'C:\\projets\'\n' })) {
  test(`2. Codex non coupé (${nom})`, async () => {
    const r = equiper(); ecrire(r, '.codex/config.toml', toml);
    const v = await verifier(r);
    assert.deepEqual(v.erreurs, []);
    assert.match(v.preuves.join('\n'), /bloqué \(.*Codex/);
  });
}
for (const f of ['.github/copilot/settings.json', '.github/copilot/settings.local.json']) {
  test(`2. Copilot CLI coupé par ${f} : erreur, aucune preuve`, async () => {
    const r = equiper(); ecrire(r, f, '{"disableAllHooks": true}');
    const v = await verifier(r);
    assert.match(texteErreurs(v), new RegExp(`${f.replace(/\./g, '\\.')} contient disableAllHooks.*Copilot CLI`));
    assert.doesNotMatch(v.preuves.join('\n'), /(bloqué|accord demandé) \([^)]*GitHub Copilot/);
    assert.equal(planifier(r).garde.limites.copilot[0].coupe, true);
  });
}
test('2. Copilot : réglage illisible donne « non prouvé » avec la raison', async () => {
  const r = equiper(); ecrire(r, '.github/copilot/settings.json', '{oups');
  const v = await verifier(r);
  assert.match(v.alertes.join('\n'), /\.github\/copilot\/settings\.json est illisible/);
  assert.match(v.preuves.join('\n'), /non prouvé \(GitHub Copilot\)/);
});

// --- Tour de correction 3 ---

test('2. Codex : le .codex/config.toml de la racine du dépôt compte, quand le kit est dans un sous-dossier', async () => {
  const { d, r } = sousProjet();
  init(r, ['codex']); poser(r);
  ecrire(d, '.codex/config.toml', '[features]\nhooks = false\n');
  const v = await verifier(r);
  assert.match(texteErreurs(v), /\.codex\/config\.toml coupe les hooks de Codex/);
  assert.doesNotMatch(v.preuves.join('\n'), /(bloqué|accord demandé) \([^)]*Codex/);
});

test('2. Copilot : disableAllHooks dans .claude/settings*.json donne « non prouvé » avec la raison', async () => {
  for (const f of ['.claude/settings.json', '.claude/settings.local.json']) {
    const r = equiper(); ecrire(r, f, '{"disableAllHooks": true}');
    const v = await verifier(r);
    assert.match(v.alertes.join('\n'), new RegExp(`${f.replace(/\./g, '\\.')}.*Copilot CLI`), f);
    assert.match(v.preuves.join('\n'), /non prouvé \([^)]*GitHub Copilot/, f);
    assert.doesNotMatch(v.preuves.join('\n'), /(bloqué|accord demandé) \([^)]*GitHub Copilot/, f);
  }
});

test('2. une IA non prouvée empêche « Tout est à jour. » et le dit', () => {
  const r = equiper(); ecrire(r, '.codex/config.toml', '[features]\nhooks = "?"\n');
  const s = kit(r, 'verifier');
  assert.equal(s.status, 0, s.stderr);
  assert.doesNotMatch(s.stdout, /Tout est à jour/);
  assert.match(s.stdout, /À jour, mais la protection de Codex n’est pas prouvée/);
});

test('4. hook Claude : CLAUDE_PROJECT_DIR seul, sans remonter ; sinon racine du dépôt et chemin enregistré', { skip: process.platform === 'win32' }, () => {
  const { d, r } = sousProjet('mon app'); init(r, ['claude']); poser(r); fs.mkdirSync(path.join(r, 'x'));
  const { command } = json(r, CLAUDE).hooks.PreToolUse[0].hooks[0];
  assert.doesNotMatch(command, /rev-parse|child_process/);
  const lancer = (cwd, dossier) => { const env = { ...process.env }; delete env.CLAUDE_PROJECT_DIR; if (dossier !== undefined) env.CLAUDE_PROJECT_DIR = dossier; return parShell(command, cwd, { command: 'cat .env' }, env); };
  for (const [cwd, dossier] of [[os.tmpdir(), r], [r], [path.join(r, 'x')], [d]]) assert.match(lancer(cwd, dossier).stdout, /"deny"/, `${cwd} ${dossier}`);
  // un contrôle plus proche, jamais vérifié : il ne doit pas être choisi
  ecrire(r, 'x/.agentkit/garde/garde.mjs', TEMOIN_DE(2));
  lancer(path.join(r, 'x')); lancer(path.join(r, 'x'), path.join(r, 'x'));
  assert.equal(existe(r, TEMOIN), false);
  fs.mkdirSync(path.join(r, 'y'));
  assert.equal(lancer(os.tmpdir(), path.join(r, 'y')).status, 2, 'avec la variable, ce dossier seul : introuvable donc code 2');
  const sans = equiper(PAQUET, ['claude'], false);
  assert.match(parShell(json(sans, CLAUDE).hooks.PreToolUse[0].hooks[0].command, sans, { command: 'cat .env' }, { ...process.env, CLAUDE_PROJECT_DIR: '' }).stdout, /"deny"/);
  assert.equal(parShell(json(sans, CLAUDE).hooks.PreToolUse[0].hooks[0].command, os.tmpdir(), { command: 'git status' }, { ...process.env, CLAUDE_PROJECT_DIR: '' }).status, 2);
});

test('4. Claude et Codex trouvent le contrôle par la même fonction', () => {
  const code = fs.readFileSync(fileURLToPath(new URL('../skill/scripts/adapters/hooks.mjs', import.meta.url)), 'utf8');
  assert.match(code, /export const trouverDansLeDepot|export function trouverDansLeDepot/);
  for (const f of ['claude', 'codex']) assert.match(fs.readFileSync(fileURLToPath(new URL(`../skill/scripts/adapters/${f}.mjs`, import.meta.url)), 'utf8'), /trouverDansLeDepot/);
});

test('5. les réglages que la preuve lit sont des fichiers protégés', async () => {
  const { estProtege } = await import('../skill/scripts/garde/chemins.mjs');
  for (const f of ['.github/copilot/settings.local.json', '.github/copilot/settings.json', '.codex/config.toml', '.claude/settings.local.json']) assert.equal(estProtege(f, false), true, f);
});

// --- Tour de correction 4 : des règles prudentes à la place des lecteurs fins ---

const HORS = 'CONTENU-HORS-DU-PROJET'; // ne doit jamais être affiché
const COMMANDES = [['init', '--outils', 'claude,copilot,codex'], ['brouillon'], ['appliquer', '--code', 'abcd1234'], ['verifier']];
const sortie = (s) => s.stdout + s.stderr;
// Remplace un fichier ou un dossier du projet par un lien relatif : Git transporte ce lien dans un clone.
const lier = (r, rel, cible) => { const abs = path.join(r, rel); fs.rmSync(abs, { recursive: true, force: true }); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.symlinkSync(path.relative(path.dirname(abs), path.resolve(r, cible)), abs); };
const pasWindows = { skip: process.platform === 'win32' };

test('lien symbolique sur un fichier ou un dossier du kit : tout s’arrête, rien n’est lu, lancé ni remplacé', pasWindows, () => {
  const cas = {
    '.agentkit/garde/regles.mjs': 'outils/regles.mjs', [POLITIQUE]: 'ailleurs.json', '.agentkit/manifeste.json': '../voisin.txt', '.agentkit/garde/formats.mjs': '../voisin.txt', '.agentkit/garde/ajoute.txt': 'ailleurs.json', '.agentkit/.gitattributes': 'package.json',
    '.agentkit/garde': 'outils', '.agentkit': 'copie',
  };
  for (const [rel, cible] of Object.entries(cas)) {
    const source = equiper();
    fs.cpSync(path.join(source, '.agentkit'), path.join(source, 'copie'), { recursive: true }); fs.cpSync(path.join(source, '.agentkit/garde'), path.join(source, 'outils'), { recursive: true });
    fs.appendFileSync(path.join(source, 'outils/motifs.mjs'), TEMOIN_DE(1)); fs.appendFileSync(path.join(source, 'outils/regles.mjs'), `// ${HORS}\n`); ecrire(source, 'ailleurs.json', `{"${HORS}":1}`);
    lier(source, rel, cible);
    const r = cloner(source); fs.writeFileSync(path.join(r, '../voisin.txt'), `-----${HORS}-----\n`);
    for (const commande of COMMANDES) {
      const s = kit(r, ...commande); const ou = `${rel} ${commande[0]}`;
      assert.equal(s.status, 1, `${ou} ${sortie(s)}`);
      assert.ok(s.stderr.includes(`${rel} est un lien symbolique : le supprimer soi-même, puis relancer.`), `${ou} ${s.stderr}`);
      assert.ok(!sortie(s).includes(HORS), ou);
    }
    assert.equal(fs.lstatSync(path.join(r, rel)).isSymbolicLink(), true, rel);
    assert.equal(existe(r, TEMOIN), false, rel);
    assert.equal(gitc(r, 'status', '--porcelain'), '', `${rel} : une commande a écrit dans le projet`);
  }
});

test('lien qui sort du projet, ou qui vise des secrets : refusé avant toute lecture, pour chaque fichier lu', pasWindows, () => {
  const liens = ['.agentkit/config.json', '.agentkit/agents/relecteur.json', '.agentkit/agents', 'AGENTS.md', 'CLAUDE.md', CLAUDE, CODEX, COPILOT];
  for (const rel of liens) for (const cible of ['../voisin', '.env', '.git/config']) {
    const r = projet({ ...PAQUET, '.env': `A=${HORS}\n` }); init(r, TOUS); fs.appendFileSync(path.join(r, '.git/config'), `# ${HORS}\n`);
    const voisin = path.join(r, '../voisin'); fs.rmSync(voisin, { recursive: true, force: true });
    if (rel.endsWith('agents')) { if (cible !== '../voisin') continue; fs.mkdirSync(voisin); fs.writeFileSync(path.join(voisin, `${HORS}.json`), '{}'); } else fs.writeFileSync(voisin, `${HORS}\n`);
    lier(r, rel, cible);
    for (const commande of ['brouillon', 'verifier']) {
      const s = kit(r, commande);
      assert.equal(s.status, 1, `${rel} ${cible} ${sortie(s)}`);
      // Une définition d'agent illisible est un problème de cet agent, dit avec les autres : verifier garde ses preuves.
      if (rel.endsWith('relecteur.json')) assert.match(sortie(s), /Agent relecteur\.json.*(sort du projet|secrets).*supprimer ce lien soi-même/s, `${rel} ${cible}`);
      else assert.match(s.stderr, /^Erreur : .*(sort du projet|secrets).*supprimer ce lien soi-même/, `${rel} ${cible}`);
      assert.ok(sortie(s).includes(rel), sortie(s)); assert.ok(!sortie(s).includes(HORS), `${rel} ${cible} ${sortie(s)}`);
    }
    fs.rmSync(voisin, { recursive: true, force: true });
  }
});

test('scan : un lien qui sort du projet n’est pas suivi', pasWindows, () => {
  const r = projet(); const dehors = projet({ 'a.yml': '', 'notes.md': 'x\n'.repeat(50) }, false);
  fs.symlinkSync(path.join(dehors, 'notes.md'), path.join(r, 'AGENTS.md')); fs.mkdirSync(path.join(r, '.github')); fs.symlinkSync(dehors, path.join(r, '.github/workflows'));
  const s = JSON.parse(kit(r, 'scan').stdout);
  assert.deepEqual(s.fichiersIA, [{ chemin: 'AGENTS.md' }]);
  assert.deepEqual(s.ci, []);
});

test('fichier à modifier qui n’est pas en UTF-8 : arrêt, rien n’est écrit', () => {
  for (const [rel, texte] of [['AGENTS.md', '# été\n'], ['CLAUDE.md', '# été\n'], [CLAUDE, '{"x":"été"}'], ['.agentkit/config.json', '{"outils":["claude"],"description":"été"}']]) {
    const r = projet(); if (rel !== '.agentkit/config.json') init(r, ['claude']);
    const octets = Buffer.from(texte, 'latin1'); fs.mkdirSync(path.dirname(path.join(r, rel)), { recursive: true }); fs.writeFileSync(path.join(r, rel), octets);
    for (const commande of [['init'], ['brouillon'], ['appliquer', '--code', 'abcd1234']]) {
      if (commande[0] === 'init' && rel !== '.agentkit/config.json') continue;
      const s = kit(r, ...commande);
      assert.equal(s.status, 1, `${rel} ${commande[0]}`);
      assert.ok(s.stderr.includes(`${rel} n'est pas en UTF-8 : le convertir`), `${rel} ${s.stderr}`);
    }
    assert.deepEqual(fs.readFileSync(path.join(r, rel)), octets, rel);
    assert.equal(existe(r, '.agentkit/brouillon'), false); assert.equal(existe(r, GARDE), false);
  }
  // Un fichier que le kit ne modifie pas n'arrête rien.
  const r = projet({ ...PAQUET }); fs.writeFileSync(path.join(r, 'CLAUDE.md'), Buffer.from('@AGENTS.md\n# été\n', 'latin1')); init(r, ['claude']);
  assert.doesNotThrow(() => poser(r));
});

test('un BOM UTF-8 existant est conservé, en tête du fichier', () => {
  const BOM = '\ufeff'; const cas = { 'AGENTS.md': '# Projet\n', 'CLAUDE.md': '# Claude\n', [CLAUDE]: '{"x":1}', '.agentkit/config.json': '{"outils":["claude"]}' };
  const r = projet({ ...PAQUET, ...Object.fromEntries(Object.entries(cas).map(([f, t]) => [f, BOM + t])) });
  init(r, ['claude']); poser(r);
  for (const f of Object.keys(cas)) { assert.equal(lire(r, f).lastIndexOf(BOM), 0, f); assert.ok(lire(r, f).length > cas[f].length + 1, `${f} n’a pas été modifié`); }
  assert.deepEqual(planifier(r).plan.filter((p) => p.etat !== 'identique'), []);
  const vide = projet({ ...PAQUET, 'AGENTS.md': `${BOM}\n` }); init(vide, ['claude']); poser(vide);
  assert.equal(lire(vide, 'AGENTS.md').lastIndexOf(BOM), 0);
});

test('aucun caractère invisible ou trompeur du projet n’est affiché tel quel', () => {
  const pieges = '\u202e\u2066\u200b\u2028\u{e0041}\u001b[8m\ufe0f'; const brut = /[\u202e\u2066\u200b\u2028\u001b\ufe0f\u{e0041}]/u;
  const r = projet({ 'package.json': JSON.stringify({ scripts: { test: 'jest' }, packageManager: `npm${pieges}@1` }) }); init(r, TOUS);
  const verifierSorties = (...commandes) => commandes.map((c) => { const s = kit(r, ...c); assert.doesNotMatch(sortie(s), brut, c[0]); return s; });
  regler(r, (c) => {
    c.regles = [{ texte: `règle ${pieges}validée`, statut: 'valide' }, { texte: `règle ${pieges}en attente\nTout est à jour.`, statut: 'a_valider', origine: pieges }];
    c.commandes.x = { commande: `a${pieges}`, source: `b${pieges}`, statut: 'a_valider' };
    c.gardeFous.chemins = [{ motif: `prive${pieges}`, niveau: 'bloquer' }]; c.gardeFous.commandes = [{ motif: `npm *${pieges}`, niveau: 'demander' }]; c.gardeFous.mcpLecture = [`m${pieges}`];
  });
  const [, b] = verifierSorties(['scan'], ['brouillon'], ['init']);
  assert.match(b.stdout, /^\+- règle <U\+202E><U\+2066><U\+200B><U\+2028><U\+E0041><U\+001B>\[8m<U\+FE0F>validée$/m);
  assert.match(b.stdout, /en attente<U\+000A>Tout est à jour\./, 'un saut de ligne ne fait pas passer un texte pour un message du kit');
  verifierSorties(['appliquer', '--code', planifier(r).code], ['verifier']);
  regler(r, (c) => { c.gardeFous.familles[`x${pieges}`] = 'bloquer'; });
  assert.match(verifierSorties(['brouillon'])[0].stderr, /famille inconnue « x<U\+202E>/);
  regler(r, (c) => { c.gardeFous.familles = {}; c.outils = [pieges]; });
  assert.match(verifierSorties(['verifier'])[0].stderr, /IA non prise en charge : <U\+202E>/);
  fs.writeFileSync(path.join(r, '.agentkit/config.json'), `${pieges}{`);
  verifierSorties(['brouillon']);
});

test('la raison donnée par le contrôle ne montre aucun caractère invisible', () => {
  const r = equiper(PAQUET, ['claude']); regler(r, (c) => { c.gardeFous.chemins = [{ motif: 'prive\u202e', niveau: 'bloquer' }]; }); poser(r);
  const s = spawnSync(process.execPath, [path.join(r, GARDE), 'claude'], { encoding: 'utf8', input: JSON.stringify({ tool_name: 'Read', tool_input: { file_path: 'prive\u202e' }, cwd: r }) });
  assert.match(s.stdout, /prive<U\+202E>/); assert.doesNotMatch(s.stdout, /\u202e/);
});

test('politique en lien ou trop grosse : le contrôle refuse au lieu de dépasser son délai', pasWindows, () => {
  for (const abimer of [(f) => { fs.rmSync(f); fs.symlinkSync('/dev/zero', f); }, (f) => fs.appendFileSync(f, ' '.repeat(2_000_000))]) {
    const r = equiper(PAQUET, ['claude']); abimer(path.join(r, POLITIQUE));
    const debut = Date.now();
    const s = spawnSync(process.execPath, [path.join(r, GARDE), 'claude'], { encoding: 'utf8', timeout: 8000, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: r }) });
    assert.equal(s.status, 2, `${Date.now() - debut} ms`); assert.match(s.stderr, /politique\.json/);
  }
});

const DOUTE_CODEX = {
  'clé échappée dans une table en ligne': 'features = { "h\\u006foks" = false }\n',
  'chaînes de quatre guillemets': 'a = """"\nx"""\n[features]\n"h\\u006foks" = false\nb = """\ny""""\n',
  'échappement \\x': '[features]\n"\\x68ooks" = false\n', 'échappement \\U': '[features]\n"\\U00000068ooks" = false\n',
  'table en ligne': 'features = { hooks = false }\n', 'clé entre guillemets': '[features]\n"hooks" = false\n', majuscules: '[features]\nHooks = false\n',
  'hooks du projet': '[[hooks.PreToolUse]]\nmatcher = "x"\n', vrai: '[features]\nhooks = true\n', 'mot dans un commentaire': '# hooks = false\n',
};
test('Codex : un config.toml qui parle de hooks, en clair ou par un échappement, donne « non prouvé », jamais « bloqué »', async () => {
  const r = equiper();
  for (const [nom, toml] of Object.entries(DOUTE_CODEX)) {
    ecrire(r, '.codex/config.toml', toml);
    const v = await verifier(r);
    assert.deepEqual(v.erreurs, [], nom); assert.deepEqual(v.nonProuvees, ['codex'], nom);
    assert.match(v.alertes.join('\n'), /\.codex\/config\.toml parle peut-être des hooks de Codex.*non prouvé/, nom);
    assert.match(v.preuves.join('\n'), /non prouvé \(Codex\)/, nom);
    assert.doesNotMatch(v.preuves.join('\n'), /(bloqué|accord demandé) \([^)]*Codex/, nom);
  }
});

test('Codex : un config.toml lié hors du dépôt n’est pas lu et donne « non prouvé »', pasWindows, async () => {
  const r = equiper(); const dehors = path.join(projet({}, false), 'c.toml'); fs.writeFileSync(dehors, 'x = 1\n');
  fs.symlinkSync(dehors, path.join(r, '.codex/config.toml'));
  const v = await verifier(r);
  assert.deepEqual(v.nonProuvees, ['codex']); assert.match(v.alertes.join('\n'), /\.codex\/config\.toml est illisible/);
});

test('Codex : un config.toml énorme est lu vite', () => {
  const r = equiper(PAQUET, ['codex']);
  for (const m of [' ', '\n', 'hooks ', 'hooks = false x\n', '\\']) {
    ecrire(r, '.codex/config.toml', m.repeat(2_000_000 / m.length)); const debut = Date.now();
    planifier(r); assert.ok(Date.now() - debut < 4000, JSON.stringify(m));
  }
});

test('réglages de Claude Code illisibles : « non prouvé » pour les IA qui les lisent', async () => {
  const seul = equiper(PAQUET, ['copilot']); ecrire(seul, CLAUDE, '{oups');
  const v = await verifier(seul);
  assert.deepEqual(v.nonProuvees, ['copilot']); assert.match(v.alertes.join('\n'), /\.claude\/settings\.json est illisible.*Copilot/); assert.deepEqual(v.preuves, []);
  for (const texte of ['{oups', '{"disableAllHooks":"oui"}']) {
    const r = equiper(PAQUET, ['claude', 'copilot']); ecrire(r, '.claude/settings.local.json', texte);
    assert.deepEqual((await verifier(r)).nonProuvees, ['claude', 'copilot'], texte);
  }
});

// --- Tour de correction 5 ---

test('Codex : un contrôle qui ne finit pas est refusé par les deux formes du hook', { skip: process.platform === 'win32' }, () => {
  const r = equiper(PAQUET, ['codex']); const h = hookCodex(r);
  for (const code of ['export const decider = () => { process.exit(0); };', 'export const decider = () => { for (;;); };']) {
    fs.writeFileSync(path.join(r, '.agentkit/garde/regles.mjs'), code);
    const debut = Date.now(); const posix = parShell(h.command, r, { command: 'ls' });
    assert.deepEqual([posix.status, posix.stdout], [2, ''], posix.stderr); assert.ok(Date.now() - debut < 8000);
    const windows = parShell(h.commandWindows, r, { command: 'ls' });
    assert.equal(windows.status, 0, windows.stderr); assert.equal(JSON.parse(windows.stdout).hookSpecificOutput.permissionDecision, 'deny');
  }
});

const SOUS = 'packages/a/.codex/config.toml';
test('Codex : des réglages de hooks dans un sous-dossier donnent une condition, et la conclusion la dit', async () => {
  for (const [nom, octets] of Object.entries({ coupe: '[features]\nhooks = false\n', doute: 'features = { hooks = false }\n', échappé: '"h\\u006foks" = 1\n', latin: Buffer.from([0x61, 0xe9, 0x0a]) })) {
    const r = equiper(); fs.mkdirSync(path.join(r, 'packages/a/.codex'), { recursive: true }); fs.writeFileSync(path.join(r, SOUS), octets);
    const v = await verifier(r);
    assert.deepEqual(v.erreurs, [], nom); assert.match(v.alertes.join('\n'), /packages\/a\/\.codex\/config\.toml/, nom);
    assert.match(v.preuves.join('\n'), /secrets : bloqué \(Claude Code, GitHub Copilot, Codex \(à condition de ne pas ouvrir Codex dans packages\/a\)\)/, nom);
    const s = kit(r, 'verifier'); assert.equal(s.status, 0); assert.doesNotMatch(s.stdout, /Tout est à jour\./, nom); assert.match(s.stdout, /À jour, mais la protection de Codex dépend d’une condition/, nom);
  }
});

test('Codex : un sous-dossier sans réglage de hooks ne change rien, et une autre IA non plus', async () => {
  const r = equiper({ ...PAQUET, [SOUS]: 'model = "x"\n' });
  assert.match((await verifier(r)).preuves.join('\n'), /^secrets : bloqué$/m); assert.match(kit(r, 'verifier').stdout, /Tout est à jour\./);
  const autre = equiper({ ...PAQUET, [SOUS]: 'hooks = false\n' }, ['claude']);
  assert.match(kit(autre, 'verifier').stdout, /Tout est à jour\./);
});

test('Codex : plusieurs sous-dossiers, dossier non analysé par le scan, lien', async () => {
  const r = equiper({ ...PAQUET, ...Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((d) => [`p/${d}/.codex/config.toml`, 'hooks = false\n'])), 'dist/.codex/config.toml': 'hooks = false\n', '.github/.codex/config.toml': 'hooks = false\n' });
  const v = await verifier(r); const alertes = v.alertes.join('\n');
  for (const d of ['p/a', 'p/g', 'dist', '.github']) assert.ok(alertes.includes(`${d}/.codex/config.toml`), d);
  assert.match(v.preuves.join('\n'), /ne pas ouvrir Codex dans [^)]* et \d+ autres/);
});

test('Codex : un réglage de sous-dossier lié hors du projet n’est pas lu et donne la condition', pasWindows, async () => {
  const r = equiper(); const dehors = path.join(projet({}, false), 'c.toml'); fs.writeFileSync(dehors, 'x = 1\n');
  fs.mkdirSync(path.join(r, 'packages/a/.codex'), { recursive: true }); fs.symlinkSync(dehors, path.join(r, SOUS));
  assert.match((await verifier(r)).preuves.join('\n'), /à condition de ne pas ouvrir Codex dans packages\/a/);
});

test('Codex : un parcours incomplet est dit comme une condition', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  const r = equiper({ ...PAQUET, 'ferme/x': '' }); fs.chmodSync(path.join(r, 'ferme'), 0);
  try {
    const v = await verifier(r);
    assert.match(v.alertes.join('\n'), /Codex : recherche incomplète .*ferme/); assert.match(v.preuves.join('\n'), /Codex \(.*à condition de ne pas ouvrir Codex dans un sous-dossier non analysé\)/);
    assert.doesNotMatch(kit(r, 'verifier').stdout, /Tout est à jour\./);
  } finally { fs.chmodSync(path.join(r, 'ferme'), 0o755); }
});

test('scan : le parcours s’arrête à un nombre de dossiers et le dit', () => {
  const r = projet(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`d${i}/x`, ''])));
  assert.deepEqual(scan.parcourir(r, 10).illisibles, ['au-delà de 10 dossiers']); assert.deepEqual(scan.parcourir(r).illisibles, []);
});

test('Codex : un config.toml qui n’est pas en UTF-8 donne « non prouvé », jamais « bloqué »', async () => {
  const r = equiper();
  for (const octets of [Buffer.from([0x61, 0xe9, 0x0a]), Buffer.concat([Buffer.from('[features]\nx = "'), Buffer.from([0xff]), Buffer.from('"\n')])]) {
    fs.writeFileSync(path.join(r, '.codex/config.toml'), octets); const v = await verifier(r);
    assert.deepEqual(v.nonProuvees, ['codex']); assert.match(v.alertes.join('\n'), /\.codex\/config\.toml est illisible/); assert.doesNotMatch(v.preuves.join('\n'), /(bloqué|accord demandé) \([^)]*Codex/);
  }
});

// --- Projet Java Maven à plusieurs modules ---

const JAVA = {
  'pom.xml': '<project><modules><module>api</module><module>coeur</module><module>base</module></modules></project>', mvnw: '', 'docker-compose.yml': '',
  'api/pom.xml': '<project/>', 'coeur/pom.xml': '<project/>', 'base/pom.xml': '<project/>',
  'api/src/main/resources/application-local.yml': 'motdepasse: factice', 'coeur/src/main/resources/application-local.yml': '', 'settings.xml': '',
};
const REGLES_JAVA = [{ motif: '**/application-local*.yml', niveau: 'bloquer' }, { motif: '**/settings.xml', niveau: 'bloquer' }];
const bash = (r, ia, command) => decision(r, ia, ia === 'copilot' ? 'bash' : 'Bash', ia === 'copilot' ? JSON.stringify({ command }) : { command });

test('projet Java : règles proposées à la création, montrées, puis appliquées par chaque IA', async () => {
  const r = projet(JAVA);
  const { config, infos } = init(r, TOUS);
  assert.deepEqual(config.gardeFous.chemins, REGLES_JAVA);
  assert.deepEqual(Object.keys(config.commandes).sort(), ['build', 'test']);
  const message = infos.find((i) => /souvent des mots de passe/.test(i));
  assert.match(message, /^3 fichiers .*sans être ouverts.*\*\*\/application-local\*\.yml.*\*\*\/settings\.xml.*gardeFous\.chemins/);
  assert.match(kit(r, 'brouillon').stdout, /Règle personnelle, chemin \*\*\/application-local\*\.yml : bloquer/);
  poser(r);
  for (const ia of TOUS) {
    assert.equal(bash(r, ia, 'cat api/src/main/resources/application-local.yml'), 'deny', ia);
    assert.equal(bash(r, ia, './mvnw liquibase:dropAll -pl base'), 'deny', ia);
    assert.equal(bash(r, ia, './mvnw liquibase:update'), ia === 'codex' ? 'deny' : 'ask', ia);
    assert.equal(bash(r, ia, './mvnw -s settings.xml package'), null, ia);
  }
  const v = await verifier(r);
  assert.deepEqual(v.erreurs, []);
  assert.match(v.alertes.join('\n'), /chemin \*\*\/application-local\*\.yml n’est pas simulée \(motif avec joker\)/);
});

test('projet Java déjà configuré : les fichiers sont signalés, aucune règle n’est ajoutée', () => {
  const r = projet(JAVA); init(r, ['claude']);
  assert.doesNotMatch(init(r).infos.join('\n'), /mots de passe/, 'déjà couverts');
  regler(r, (c) => { c.gardeFous.chemins = [REGLES_JAVA[1]]; });
  const { config, infos } = init(r);
  assert.deepEqual(config.gardeFous.chemins, [REGLES_JAVA[1]]);
  assert.match(infos.join('\n'), /^2 fichiers .*mots de passe.*Aucune règle n’a été ajoutée.*\*\*\/application-local\*\.yml/m);
  regler(r, (c) => { c.secretsIgnores = ['api/src/main/resources/application-local.yml']; });
  assert.match(init(r).infos.join('\n'), /^1 fichier contient souvent/m);
  const v1 = projet({ ...JAVA, '.agentkit/config.json': JSON.stringify({ version: 1, outils: ['claude'], interdits: [] }) });
  assert.deepEqual(init(v1).config.gardeFous.chemins, []);
});

test('déploiement : toujours proposé, jamais remis après un retrait, et dit « par choix »', async () => {
  const r = equiper();
  assert.equal(json(r, '.agentkit/config.json').gardeFous.familles.deploiement, 'demander');
  regler(r, (c) => { delete c.gardeFous.familles.deploiement; });
  assert.equal(init(r).config.gardeFous.familles.deploiement, undefined);
  poser(r);
  const alertes = (await verifier(r)).alertes.join('\n');
  assert.match(alertes, /Non protégé, par choix : .*deploiement/);
  assert.doesNotMatch(alertes, /rien trouvé dans le projet : .*deploiement/);
});

test('base : familles toujours proposées, retirées sans retour, signalées sur une configuration ancienne sans les ajouter', async () => {
  const r = equiper();
  regler(r, (c) => { delete c.gardeFous.familles['base-suppression']; });
  const { config } = init(r); assert.equal(config.gardeFous.familles['base-suppression'], undefined);
  poser(r);
  assert.match((await verifier(r)).alertes.join('\n'), /Non protégé, par choix : .*base-suppression/);
  const vieux = projet({ ...PAQUET, '.agentkit/config.json': JSON.stringify({ version: 2, outils: ['claude'], gardeFous: { familles: { secrets: 'bloquer' } } }) });
  const infos = init(vieux).infos.join('\n');
  assert.match(infos, /base-modification.*base-suppression|base-suppression.*base-modification/);
  assert.deepEqual(familles(init(vieux).config), ['secrets']);
});
