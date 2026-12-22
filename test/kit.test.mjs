import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanner } from '../skill/scripts/scan.mjs';
import { init, planifier, brouillon, appliquer, verifier, nouvelAgent } from '../skill/scripts/agentkit.mjs';
import { chrono } from './duree.mjs';

const depot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOUS = ['claude', 'copilot', 'codex'];
function projet(fichiers) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-'));
  for (const [f, t] of Object.entries(fichiers)) { fs.mkdirSync(path.dirname(path.join(r, f)), { recursive: true }); fs.writeFileSync(path.join(r, f), t); }
  return r;
}
const lire = (r, f) => fs.readFileSync(path.join(r, f), 'utf8');
const NODE = { 'package.json': '{"scripts":{"test":"jest","build":"nest build"},"dependencies":{"@nestjs/core":"1"}}', '.env': 'SECRET=abc', '.env.example': 'SECRET=' };
const regler = (r, f) => { const p = path.join(r, '.agentkit/config.json'); const c = JSON.parse(fs.readFileSync(p)); f(c); fs.writeFileSync(p, JSON.stringify(c)); };
const poser = (r) => appliquer(r, planifier(r).code);
const agent = (r, plus = {}) => nouvelAgent(r, 'relecteur', { description: 'Relit "tout" : vite', instructions: "Lis C:\\x puis l'API.", ...plus });

test('scan : modules, secrets sans contenu', () => {
  const r = projet({ ...NODE, 'app/pubspec.yaml': 'dependencies:\n  flutter:\n    sdk: flutter\n', 'api/pom.xml': 'org.springframework.boot', 'node_modules/x/package.json': '{}' });
  const s = scanner(r);
  assert.deepEqual(s.modules.map((m) => m.dossier), ['.', 'api', 'app']);
  assert.equal(s.commandes['app:test'].commande, 'flutter test');
  assert.equal(s.commandes['api:test'].commande, 'mvn test');
  assert.deepEqual(s.secrets, ['.env']);
  assert.ok(!JSON.stringify(s).includes('abc'));
});

test('seul ce qui est validé est généré, et rien sans le bon code', async () => {
  const r = projet(NODE); init(r, TOUS);
  regler(r, (c) => { c.commandes.test.statut = 'valide'; });
  brouillon(r);
  assert.ok(!fs.existsSync(path.join(r, 'AGENTS.md')));
  assert.throws(() => appliquer(r, undefined), /Code absent/);
  const { code } = planifier(r);
  regler(r, (c) => { c.description = 'changé'; });
  assert.throws(() => appliquer(r, code), /périmé/);
  poser(r);
  assert.match(lire(r, 'AGENTS.md'), /npm run test/);
  assert.doesNotMatch(lire(r, 'AGENTS.md'), /npm run build/);
  assert.ok(JSON.parse(lire(r, '.claude/settings.json')).permissions.deny.includes('Read(.env)'));
  assert.deepEqual((await verifier(r)).erreurs, []);
});

test('le texte et les réglages existants sont conservés', () => {
  const r = projet({ ...NODE, 'CLAUDE.md': 'Mes consignes\n', '.claude/settings.json': '{"model":"x","permissions":{"deny":["Read(./a)"],"allow":["Bash(ls)"]}}' });
  init(r, ['claude']); poser(r);
  assert.equal(lire(r, 'CLAUDE.md'), '@AGENTS.md\n\nMes consignes\n');
  regler(r, (c) => { c.gardeFous.familles = {}; }); poser(r);
  assert.deepEqual(JSON.parse(lire(r, '.claude/settings.json')), { model: 'x', permissions: { deny: ['Read(./a)'], allow: ['Bash(ls)'] } });
  assert.equal(lire(r, 'CLAUDE.md').match(/@AGENTS/g).length, 1);
});

test('AGENTS.md et CLAUDE.md déjà remplis : seule la section est ajoutée, une fois', async () => {
  const r = projet({ ...NODE, 'AGENTS.md': 'Doc A\n', 'CLAUDE.md': `Doc C\n${'x'.repeat(50000)}\n` });
  init(r, ['claude']); poser(r);
  const c = lire(r, 'CLAUDE.md');
  assert.match(c, /^Doc C/);
  assert.doesNotMatch(c, /@AGENTS\.md/);
  assert.equal(c.match(/agentkit:debut/g).length, 1);
  assert.deepEqual((await verifier(r)).erreurs, []);
  assert.match((await verifier(r)).alertes.join(), /CLAUDE\.md pèse 49 Ko/);
});

test('scan : pas de doublon natif ni de sous-module Gradle', () => {
  const r = projet({ 'app/pubspec.yaml': 'name: x', 'app/android/build.gradle': '', 'api/build.gradle': '', 'api/core/build.gradle': '' });
  assert.deepEqual(scanner(r).modules.map((m) => m.dossier), ['api', 'app']);
});

test('relancer init garde les choix', () => {
  const r = projet(NODE); init(r, ['codex']);
  regler(r, (c) => { c.commandes.test = { ...c.commandes.test, commande: 'npm test -- --ci', statut: 'valide' }; });
  const { config } = init(r);
  assert.deepEqual(config.outils, ['codex']);
  assert.equal(config.commandes.test.commande, 'npm test -- --ci');
});

test('un agent est traduit pour chaque IA', () => {
  const r = projet(NODE); init(r, TOUS); agent(r); poser(r);
  assert.match(lire(r, '.claude/agents/relecteur.md'), /tools: Read, Grep, Glob\n/);
  assert.match(lire(r, '.github/agents/relecteur.agent.md'), /tools: \["read","search"\]/);
  assert.match(lire(r, '.codex/agents/relecteur.toml'), /Ne modifie aucun fichier/);
});

test('une modification à la main bloque tout, sauf remplacement demandé', async () => {
  const r = projet(NODE); init(r, ['claude']); agent(r); poser(r);
  const f = '.claude/agents/relecteur.md';
  fs.appendFileSync(path.join(r, f), 'ajout');
  assert.throws(() => poser(r), /Modifié à la main/);
  assert.match((await verifier(r)).erreurs.join(), /modifié à la main/);
  appliquer(r, planifier(r, [f]).code, [f]);
  assert.doesNotMatch(lire(r, f), /ajout/);
});

test('verifier repère une commande disparue et un agent orphelin', async () => {
  const r = projet(NODE); init(r, TOUS); agent(r);
  regler(r, (c) => { c.commandes.test.statut = 'valide'; }); poser(r);
  fs.writeFileSync(path.join(r, 'package.json'), '{}');
  regler(r, (c) => { c.outils = ['claude']; });
  const v = (await verifier(r));
  assert.match(v.erreurs.join(), /commande test introuvable/);
  assert.match(v.alertes.join(), /relecteur\.toml/);
});

test('entrées refusées', () => {
  const r = projet(NODE);
  assert.throws(() => init(r, ['gemini']), /non prise en charge/);
  assert.throws(() => init(r, ['constructor']), /non prise en charge/);
  assert.throws(() => nouvelAgent(r, '../x', {}), /Nom invalide/);
});

test('pas d\'écriture hors du projet par lien symbolique', { skip: process.platform === 'win32' }, () => {
  const r = projet(NODE); init(r, ['claude']); agent(r);
  fs.symlinkSync(projet({}), path.join(r, '.claude'));
  assert.throws(() => planifier(r), /sort du projet/);
});

test('installation puis lancement en ligne de commande', () => {
  const r = projet(NODE);
  const lancer = (...a) => spawnSync(process.execPath, a, { cwd: r, encoding: 'utf8' });
  assert.equal(lancer(path.join(depot, 'installer.mjs'), '--outils', 'claude,codex').status, 0);
  assert.ok(fs.existsSync(path.join(r, '.agents/skills/starter-kit-agentique/SKILL.md')));
  const kit = '.claude/skills/starter-kit-agentique/scripts/agentkit.mjs';
  assert.equal(lancer(kit, 'init', '--outils', 'claude').status, 0);
  const b = lancer(kit, 'brouillon');
  const code = b.stdout.match(/--code (\w+)/)[1];
  assert.equal(lancer(kit, 'appliquer', '--code', code).status, 0);
  assert.equal(lancer(kit, 'verifier').status, 0);
  assert.equal(lancer(kit, 'inconnu').status, 1);
});

test('installateur : une option inconnue ou sans valeur arrête tout, et une copie déjà présente est rafraîchie', () => {
  const lancer = (r, ...options) => spawnSync(process.execPath, [path.join(depot, 'installer.mjs'), ...options], { cwd: r, encoding: 'utf8', env: { ...process.env, HOME: r, USERPROFILE: r } });
  for (const options of [['--outils', 'claude', '--globla'], ['--outils', 'claude', '--project', 'x'], ['--outils', 'claude', '-g'], ['--outils', 'claude', '--projet'], ['--projet', '--outils', 'claude']]) {
    const r = projet({}); const s = lancer(r, ...options);
    assert.equal(s.status, 1, options.join(' ')); assert.match(s.stderr, /(Option inconnue|Valeur manquante) : --?\w+[^]*Usage/); assert.deepEqual(fs.readdirSync(r), []);
  }
  for (const [outils, autre, choisi] of [['claude', '.agents', '.claude'], ['codex', '.claude', '.agents']]) {
    const kit = 'skills/starter-kit-agentique'; const r = projet({ [`${autre}/${kit}/SKILL.md`]: 'ancien', [`${autre}/${kit}/vieux.mjs`]: '', [`${autre}/skills/mien/SKILL.md`]: 'à moi' });
    const s = lancer(r, '--outils', outils); assert.equal(s.status, 0, s.stderr);
    for (const d of [autre, choisi]) assert.equal(fs.readFileSync(path.join(r, d, kit, 'SKILL.md'), 'utf8'), fs.readFileSync(path.join(depot, 'skill/SKILL.md'), 'utf8'));
    assert.ok(!fs.existsSync(path.join(r, autre, kit, 'vieux.mjs'))); assert.equal(fs.readFileSync(path.join(r, autre, 'skills/mien/SKILL.md'), 'utf8'), 'à moi');
  }
});

test('installateur : chaque IA trouve le kit, avec des virgules ou des espaces entre les noms', () => {
  const installer = (...options) => {
    const [r, maison] = [projet({}), projet({})];
    const { status, stderr } = spawnSync(process.execPath, [path.join(depot, 'installer.mjs'), ...options], { cwd: r, encoding: 'utf8', env: { ...process.env, HOME: maison, USERPROFILE: maison } });
    const poses = (base) => ['.agents', '.claude'].filter((d) => fs.existsSync(path.join(base, d, 'skills/starter-kit-agentique/SKILL.md')));
    return { status, stderr, projet: poses(r), maison: poses(maison) };
  };
  const pose = (options, dansProjet, dansMaison = []) => { const { status, projet: p, maison } = installer(...options); assert.deepEqual([status, p, maison], [0, dansProjet, dansMaison], options.join(' ')); };
  pose(['--outils', 'claude,copilot'], ['.claude']); // dans un projet, Copilot lit aussi .claude/skills
  pose(['--outils', 'claude,copilot', '--global'], [], ['.agents', '.claude']); // pas dans le dossier personnel
  pose(['--outils', 'claude', '--global'], [], ['.claude']);
  pose(['--global', '--outils', 'claude', 'copilot', 'codex'], [], ['.agents', '.claude']); // PowerShell sépare une liste sans guillemets
  pose(['--outils', 'claude,', 'codex'], ['.agents', '.claude']);
  for (const options of [['--outils', 'claude', 'autre'], ['--outils'], []]) { const { status, stderr, projet: p } = installer(...options); assert.deepEqual([status, p], [1, []]); assert.match(stderr, /^Usage/); }
});

// --- diff.mjs : les différences montrées avant accord sont calculées sans Git ---

const PAIRES = {
  ajout: ['a\nb\n', 'a\nb\nc\n'],
  retrait: ['a\nb\nc\n', 'a\nc\n'],
  début: ['x\nb\nc\nd\ne\nf\ng\nh\n', 'y\nb\nc\nd\ne\nf\ng\nh\n'],
  milieu: ['1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12\n', '1\n2\n3\n4\n5\nsix\n7\n8\n9\n10\n11\n12\n'],
  fin: ['1\n2\n3\n4\n5\n6\n7\n8\n', '1\n2\n3\n4\n5\n6\n7\nhuit\n'],
  'deux zones': [Array.from({ length: 30 }, (_, i) => i).join('\n') + '\n', Array.from({ length: 30 }, (_, i) => (i === 2 || i === 27 ? 'X' : i)).join('\n') + '\n'],
  'fichier vide avant': ['', 'a\nb\n'],
  'fichier vide après': ['a\nb\n', ''],
  'sans saut final': ['a\nb', 'a\nb\n'],
  'sans saut final des deux côtés': ['a\nb', 'a\nc'],
  CRLF: ['a\r\nb\r\n', 'a\nb\n'],
  'CRLF partiel': ['a\r\nb\r\nc\r\n', 'a\r\nB\r\nc\r\n'],
  identiques: ['a\nb\n', 'a\nb\n'],
  répétitions: ['a\na\na\nb\na\na\n', 'a\na\nb\nb\na\n'],
};
// Applique les blocs d'un diff unifié à l'ancien texte (les caractères de contrôle rendus visibles sont remis).
function appliquerBlocs(avant, diff) {
  const brut = (t) => t.replace(/<U\+([0-9A-F]+)>/g, (_, h) => String.fromCodePoint(parseInt(h, 16)));
  const lignes = avant === '' ? [] : avant.match(/[^\n]*\n|[^\n]+$/g);
  const sortie = []; let i = 0; let derniere = null; let dansUnBloc = false;
  for (const l of diff.split('\n')) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(l);
    if (m) { dansUnBloc = true; const debut = m[2] === '0' ? Number(m[1]) : Number(m[1]) - 1; while (i < debut) sortie.push(lignes[i++]); derniere = null; continue; }
    if (!dansUnBloc || l === '') continue;
    if (l.startsWith('\\')) { if (derniere !== null) sortie[derniere] = sortie[derniere].replace(/\n$/, ''); continue; }
    if (l[0] === ' ') { sortie.push(lignes[i++]); derniere = sortie.length - 1; } else if (l[0] === '-') { i++; derniere = null; } else { sortie.push(`${brut(l.slice(1))}\n`); derniere = sortie.length - 1; }
  }
  while (i < lignes.length) sortie.push(lignes[i++]);
  return sortie.join('');
}
const compter = (diff) => ({ plus: diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).length, moins: diff.split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---')).length });

for (const [nom, [avant, apres]] of Object.entries(PAIRES)) {
  test(`diff : ${nom} — mêmes lignes changées que git diff --no-index, et les blocs redonnent le nouveau contenu`, async () => {
    const { diffUnifie } = await import('../skill/scripts/diff.mjs');
    const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'diff-'));
    fs.writeFileSync(path.join(dossier, 'a'), avant); fs.writeFileSync(path.join(dossier, 'b'), apres);
    const reference = spawnSync('git', ['--no-pager', 'diff', '--no-index', '--no-color', '--', 'a', 'b'], { cwd: dossier, encoding: 'utf8' }).stdout;
    const mien = diffUnifie(avant, apres, 'a', 'b');
    if (avant === apres) { assert.equal(mien, ''); return; }
    if (reference) assert.deepEqual(compter(mien), compter(reference), `\n${mien}\n---\n${reference}`); // git peut ignorer une différence de seul retour chariot selon sa configuration
    assert.equal(appliquerBlocs(avant, mien), apres, mien);
    assert.match(mien, /^--- a\/a\n\+\+\+ b\/b\n@@ /);
    assert.ok(mien.split('\n').every((l) => !/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(l.replace(/\t/g, ''))), 'caractère de contrôle non rendu visible');
  });
}

test('diff : trois lignes de contexte, blocs séparés si les zones sont loin', async () => {
  const { diffUnifie } = await import('../skill/scripts/diff.mjs');
  const [avant, apres] = PAIRES['deux zones'];
  const d = diffUnifie(avant, apres, 'a', 'b');
  assert.equal(d.split('\n').filter((l) => l.startsWith('@@')).length, 2);
  assert.match(d, /@@ -1,6 \+1,6 @@/);
});

test('diff : une différence de seule fin de ligne ou de dernière ligne sans saut est montrée', async () => {
  const { diffUnifie } = await import('../skill/scripts/diff.mjs');
  assert.notEqual(diffUnifie('a\r\n', 'a\n', 'a', 'b'), '');
  assert.match(diffUnifie('a\r\n', 'a\n', 'a', 'b'), /-a<U\+000D>/);
  assert.match(diffUnifie('a', 'a\n', 'a', 'b'), /\\ No newline at end of file/);
});

test('diff : un fichier nouveau est montré en entier, sans dossier de départ', async () => {
  const { diffUnifie } = await import('../skill/scripts/diff.mjs');
  const d = diffUnifie(null, 'x\ny\n', null, 'f');
  assert.match(d, /^--- \/dev\/null\n\+\+\+ b\/f\n@@ -0,0 \+1,2 @@\n\+x\n\+y\n$/);
});

test('diff : les échappements de terminal du contenu sont rendus visibles', async () => {
  const { diffUnifie } = await import('../skill/scripts/diff.mjs');
  const d = diffUnifie('a\n', 'a\n\u001b[2Jb\u0007\u009b\n', 'a', 'b');
  assert.doesNotMatch(d, /[\u001b\u0007\u009b]/);
  assert.match(d, /<U\+001B>\[2Jb<U\+0007>/);
});

test('diff : au-delà de la limite, le milieu est montré retiré puis ajouté, sans rien omettre', async () => {
  const { diffUnifie } = await import('../skill/scripts/diff.mjs');
  const avant = Array.from({ length: 40 }, (_, i) => `a${i}\n`).join(''); const apres = Array.from({ length: 40 }, (_, i) => (i % 3 ? `a${i}\n` : `b${i}\n`)).join('');
  const d = diffUnifie(avant, apres, 'a', 'b', { limite: 10 });
  assert.equal(appliquerBlocs(avant, d), apres);
  assert.ok(compter(d).moins >= 38);
});

test('diff : 150 000 lignes communes et 1 900 lignes changées, sans plantage et vite', async () => {
  const { diffUnifie } = await import('../skill/scripts/diff.mjs');
  const lignes = Array.from({ length: 150_000 }, (_, i) => `ligne ${i}\n`); const duree = chrono();
  for (const pas of [150_000, 78]) {
    const apres = lignes.map((l, i) => (i % pas === 1 ? `changée ${i}\n` : l)).join('');
    const d = diffUnifie(lignes.join(''), apres, 'a', 'b');
    if (pas > 1000) assert.equal(d.split('\n').length, 10);
    assert.equal(appliquerBlocs(lignes.join(''), d), apres);
  }
  // Beaucoup de blocs, sous la limite de calcul : les changements sont serrés au milieu de lignes communes.
  const serres = lignes.slice(); for (let i = 100_000; i < 101_900; i += 10) serres[i] = `changée ${i}\n`;
  const d = diffUnifie(lignes.join(''), serres.join(''), 'a', 'b');
  assert.equal(d.split('\n').filter((l) => l.startsWith('@@')).length, 190);
  assert.equal(appliquerBlocs(lignes.join(''), d), serres.join(''));
  assert.ok(duree() < 15_000, `${duree()} ms`);
});

test('texte affiché : les caractères invisibles ou trompeurs sont montrés par leur code, le reste est intact', async () => {
  const { visible } = await import('../skill/scripts/garde/affichage.mjs');
  const caches = ['\0', '\r', '\u001b', '\u007f', '\u009b', '\u00ad', '\u200b', '\u200e', '\u202e', '\u2066', '\u2028', '\u2029', '\ufeff', '\ufe0f', '\u180b', '\ue000', '\ud800', '\u3164', '\u{e0041}', '\u{e0100}', '\u{f0000}'];
  for (const c of caches) assert.equal(visible(`a${c}b`), `a<U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>b`);
  const intact = 'Été, œuvre « ça » — 日本 😀 \t\n';
  assert.equal(visible(intact), intact);
  assert.equal(visible(visible('a\u202eb')), 'a<U+202E>b');
});

test('repère du kit écrit dans une règle, une description ou une commande : AGENTS.md ne grossit pas', () => {
  const r = projet({ ...NODE, 'AGENTS.md': 'Avant\n', 'CLAUDE.md': 'Pour Claude\n' }); init(r, ['claude']);
  const f = path.join(r, '.agentkit/config.json'); const c = JSON.parse(fs.readFileSync(f, 'utf8'));
  const [debut, fin] = ['<!-- agentkit:debut (section générée, modifier .agentkit/config.json) -->', '<!-- agentkit:fin -->'];
  Object.assign(c, { description: `Garder ${debut} ici`, regles: [{ texte: `Ne pas retirer ${fin} ni <!--agentkit:fin-->`, statut: 'valide' }], commandes: { [`x ${fin}`]: { commande: `echo '${fin}'`, dossier: fin, source: 'utilisateur', statut: 'valide' } } });
  fs.writeFileSync(f, JSON.stringify(c));
  appliquer(r, planifier(r).code);
  for (const m of ['AGENTS.md', 'CLAUDE.md']) {
    const texte = fs.readFileSync(path.join(r, m), 'utf8');
    assert.equal(texte.split('<!-- agentkit:').length, 3, m); assert.ok(texte.endsWith(`${fin}\n`));
    assert.ok(texte.includes('Ne pas retirer &lt;!-- agentkit:fin -->'));
  }
  assert.deepEqual(planifier(r).plan.filter((p) => p.etat !== 'identique'), []);
  c.regles.push({ texte: 'Une de plus', statut: 'valide' }); fs.writeFileSync(f, JSON.stringify(c)); appliquer(r, planifier(r).code);
  const texte = fs.readFileSync(path.join(r, 'AGENTS.md'), 'utf8');
  assert.equal(texte.split('Une de plus').length, 2); assert.equal(texte.split('# Instructions du projet').length, 2);
});

test('configuration abîmée : une erreur lisible, jamais une panne', () => {
  const lancer = (r, ...a) => spawnSync(process.execPath, [path.join(depot, 'skill/scripts/agentkit.mjs'), ...a], { cwd: r, encoding: 'utf8' });
  const cas = {
    regles: [[null], 5, {}, ['x'], [{ texte: 5, statut: 'valide' }], null], commandes: [null, 5, [], { test: null }], gardeFous: [5, [], null, 'x', { chemins: 5 }, { chemins: {} }, { chemins: null }, { chemins: [null] }, { commandes: 5 }, { commandes: [null] }, { familles: null }, { parOutil: null }], secretsIgnores: [5, {}], description: [5, {}],
  };
  for (const [champ, valeurs] of Object.entries(cas)) for (const valeur of valeurs) {
    const r = projet(NODE); init(r, ['claude']);
    const f = path.join(r, '.agentkit/config.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), [champ]: valeur })); const avant = fs.readFileSync(f, 'utf8');
    for (const commande of ['init', 'brouillon', 'verifier']) {
      const s = lancer(r, commande); const ou = `${commande} ${champ} ${JSON.stringify(valeur)}`;
      assert.equal(s.status, 1, `${ou}\n${s.stdout}${s.stderr}`); assert.match(s.stderr, /^Erreur : [^\n]*config\.json/, `${ou}\n${s.stderr}`); assert.match(s.stderr, new RegExp(champ), ou); assert.doesNotMatch(s.stderr, /\n\s+at /);
    }
    assert.equal(fs.readFileSync(f, 'utf8'), avant);
  }
});

test('dossier des agents illisible ou remplacé par un fichier : erreur lisible', () => {
  const lancer = (r) => spawnSync(process.execPath, [path.join(depot, 'skill/scripts/agentkit.mjs'), 'brouillon'], { cwd: r, encoding: 'utf8' });
  const r = projet(NODE); init(r, ['claude']); fs.writeFileSync(path.join(r, '.agentkit/agents'), 'x');
  const cas = [r];
  if (process.platform !== 'win32' && process.getuid() !== 0) { const d = projet(NODE); init(d, ['claude']); fs.mkdirSync(path.join(d, '.agentkit/agents')); fs.chmodSync(path.join(d, '.agentkit/agents'), 0); cas.push(d); }
  for (const x of cas) { const s = lancer(x); assert.equal(s.status, 1); assert.match(s.stderr, /^Erreur : \.agentkit\/agents [^\n]*\n$/); }
});
