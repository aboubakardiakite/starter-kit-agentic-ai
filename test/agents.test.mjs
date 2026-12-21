import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { init, planifier, brouillon, appliquer, verifier, nouvelAgent } from '../skill/scripts/agentkit.mjs';
import { essai, empreinte } from '../skill/scripts/agents.mjs';

const KIT = fileURLToPath(new URL('../skill/scripts/agentkit.mjs', import.meta.url));
const TOUS = ['claude', 'copilot', 'codex'];
const PAQUET = { 'package.json': '{"scripts":{"test":"jest","build":"nest build"}}', 'src/api/a.ts': 'x', 'src/b.js': 'x', '.env': 'SECRET=abc', '.env.example': 'SECRET=' };
function projet(fichiers = PAQUET) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-'));
  for (const [f, t] of Object.entries(fichiers)) { fs.mkdirSync(path.dirname(path.join(r, f)), { recursive: true }); fs.writeFileSync(path.join(r, f), t); }
  return r;
}
const lire = (r, f) => fs.readFileSync(path.join(r, f), 'utf8');
const json = (r, f) => JSON.parse(lire(r, f));
const DEF = (nom) => `.agentkit/agents/${nom}.json`;
const regler = (r, f) => { const c = json(r, '.agentkit/config.json'); f(c); fs.writeFileSync(path.join(r, '.agentkit/config.json'), JSON.stringify(c)); };
const modifier = (r, nom, f) => { const a = json(r, DEF(nom)); f(a); fs.writeFileSync(path.join(r, DEF(nom)), JSON.stringify(a)); };
const poser = (r) => appliquer(r, planifier(r).code);
function equipe(plus = {}, nom = 'relecteur') {
  const r = projet(); init(r, TOUS);
  regler(r, (c) => { c.commandes.test.statut = 'valide'; });
  nouvelAgent(r, nom, { description: 'Relit', instructions: 'Lis le code.' });
  modifier(r, nom, (a) => Object.assign(a, plus));
  return r;
}
const refuse = (r, motif) => assert.throws(() => brouillon(r), motif);
const lignes = (r) => planifier(r).agents;

test('nouvel-agent crée sources, commandes et essai non_fait', () => {
  const r = projet(); init(r, ['claude']); nouvelAgent(r, 'relecteur', { description: 'd', instructions: 'i' });
  const a = json(r, DEF('relecteur'));
  assert.deepEqual(a.sources, []); assert.deepEqual(a.commandes, []); assert.deepEqual(a.essai, { etat: 'non_fait' });
});

test('une source inexistante, hors projet, secrète ou en motif fait échouer brouillon en la nommant', () => {
  for (const [source, motif] of [['src/absent.ts', /relecteur.*src\/absent\.ts/s], ['../dehors.txt', /relecteur.*dehors\.txt.*hors du projet/s], ['.env', /relecteur.*\.env.*secret/s], ['config/.env', /relecteur.*\.env/s], ['src/**/*.ts', /relecteur.*src\/\*\*\/\*\.ts.*motif/s], ['/etc/hostname', /relecteur.*hostname.*hors du projet/s]]) {
    const r = equipe({ sources: ['src/b.js', source] });
    refuse(r, motif);
    assert.ok(!fs.existsSync(path.join(r, '.agentkit/brouillon')), source);
  }
});

test('voisins autorisés : fichier, dossier, modèle .env.example, secret déclaré ignoré', () => {
  const r = equipe({ sources: ['src/b.js', 'src/api', 'src/api/', './src/b.js', '.env.example'] });
  assert.deepEqual(lignes(r).erreurs, []);
  const s = equipe({ sources: ['.env'] }); regler(s, (c) => { c.secretsIgnores = ['.env']; });
  assert.deepEqual(lignes(s).erreurs, []);
});

test('un lien symbolique qui sort du projet n\'est pas une source', { skip: process.platform === 'win32' }, () => {
  const r = equipe({ sources: ['lien'] });
  fs.symlinkSync(projet({ 'x.txt': 'x' }), path.join(r, 'lien'));
  refuse(r, /relecteur.*lien.*hors du projet/s);
});

test('une commande absente ou non validée fait échouer en la nommant', () => {
  refuse(equipe({ commandes: ['deploy'] }), /relecteur.*deploy.*absente/s);
  refuse(equipe({ commandes: ['build'] }), /relecteur.*build.*pas validée/s);
  assert.deepEqual(lignes(equipe({ commandes: ['test'] })).erreurs, []);
});

test('chemins entre accents graves dans instructions : voisins', () => {
  const erreurs = (instructions) => lignes(equipe({ sources: ['src/b.js'], instructions })).erreurs;
  for (const ok of ['`npm test`', '`application/json`', '`/api/users`', '`@scope/pkg`', '`foo.bar()`', '`http://x.io/a.js`', '`inconnu/chose`', '`a/b c.js`', '`src/b.js`', '`src/b.js:12`', '`src/api/`', '`src/**/*.ts`', '`./src/b.js`', '`~/x/y.js`', '`C:\\x\\y.js`', 'src/absent.js sans accents graves']) assert.deepEqual(erreurs(`Voir ${ok}.`), [], ok);
  for (const ko of ['src/absent.js', 'src/absent', 'inconnu/chose.js', 'inconnu/**/*.ts', 'src/absent.js:12', '../dehors/x.js']) {
    const e = erreurs(`Voir \`${ko}\`.`);
    assert.equal(e.length, 1, ko);
    assert.match(e[0], /relecteur/); assert.ok(e[0].includes(ko), ko); assert.match(e[0], /sans accents graves/);
  }
});

test('les problèmes de plusieurs agents sont listés ensemble, chacun nommé', () => {
  const r = equipe({ sources: ['absent-1'] }, 'un');
  nouvelAgent(r, 'deux', { description: 'd', instructions: 'i' });
  modifier(r, 'deux', (a) => { a.sources = ['absent-2', 'absent-3']; a.commandes = ['nulle']; });
  let m; try { brouillon(r); } catch (e) { m = e.message; }
  for (const x of ['un', 'deux', 'absent-1', 'absent-2', 'absent-3', 'nulle']) assert.ok(m?.includes(x), x);
  assert.equal(m.split('\n').filter((l) => l.startsWith('- ')).length, 4);
});

test('tailles bornées', () => {
  refuse(equipe({ sources: Array.from({ length: 101 }, (_, i) => `s${i}`) }), /relecteur.*trop de sources/s);
  refuse(equipe({ sources: ['x'.repeat(600)] }), /relecteur.*trop long/s);
  refuse(equipe({ instructions: 'a '.repeat(60000) }), /relecteur.*instructions.*trop longues/s);
});

test('essai : écrit seulement la définition de l\'agent, avec résumé et empreinte', () => {
  const r = equipe({ sources: ['src/b.js'] }); nouvelAgent(r, 'autre', { description: 'd', instructions: 'i' });
  const autre = lire(r, DEF('autre')); const config = json(r, '.agentkit/config.json');
  const avant = fs.readdirSync(path.join(r, '.agentkit/agents')).sort();
  essai(r, config, 'relecteur', { etat: 'reussi', resume: 'a lu\nle code\t ok' });
  const a = json(r, DEF('relecteur'));
  assert.deepEqual(a.essai, { etat: 'reussi', resume: 'a lu le code ok', empreinte: empreinte(a) });
  assert.equal(lire(r, DEF('autre')), autre);
  assert.deepEqual(fs.readdirSync(path.join(r, '.agentkit/agents')).sort(), avant);
});

test('essai : refuse un état, un résumé ou une définition invalides', () => {
  const r = equipe({ sources: ['absent'] }); const config = json(r, '.agentkit/config.json');
  assert.throws(() => essai(r, config, 'relecteur', { etat: 'reussi', resume: 'ok' }), /relecteur.*absent/s);
  modifier(r, 'relecteur', (a) => { a.sources = []; });
  assert.throws(() => essai(r, config, 'relecteur', { etat: 'peut-etre', resume: 'ok' }), /--etat/);
  assert.throws(() => essai(r, config, 'relecteur', { etat: 'reussi', resume: '  ' }), /--resume/);
  assert.throws(() => essai(r, config, 'relecteur', { etat: 'reussi', resume: 'x'.repeat(501) }), /500/);
  assert.throws(() => essai(r, config, 'inconnu', { etat: 'reussi', resume: 'ok' }), /inconnu/);
  assert.throws(() => essai(r, config, '../x', { etat: 'reussi', resume: 'ok' }), /Nom invalide/);
  essai(r, config, 'relecteur', { etat: 'reussi', resume: 'x'.repeat(500) });
});

test('empreinte : indépendante de l\'ordre des clés et de la mise en forme', () => {
  const r = equipe({ sources: ['src/b.js'] }); const config = json(r, '.agentkit/config.json');
  essai(r, config, 'relecteur', { etat: 'reussi', resume: 'ok' });
  const a = json(r, DEF('relecteur'));
  const melange = Object.fromEntries(Object.entries(a).reverse());
  fs.writeFileSync(path.join(r, DEF('relecteur')), JSON.stringify(melange, null, 8));
  assert.equal(lignes(r).etats.relecteur.etat, 'reussi');
  modifier(r, 'relecteur', (x) => { x.instructions += ' '; });
  assert.equal(lignes(r).etats.relecteur.etat, 'non_fait');
});

test('echoue : appliquer refuse sans rien écrire ; corriger l\'agent débloque avec une alerte', () => {
  const r = equipe({ sources: ['src/b.js'] }); const config = json(r, '.agentkit/config.json');
  essai(r, config, 'relecteur', { etat: 'echoue', resume: 'a inventé un fichier' });
  const { code } = planifier(r);
  assert.throws(() => appliquer(r, code), /relecteur.*échoué/s);
  assert.ok(!fs.existsSync(path.join(r, 'AGENTS.md')) && !fs.existsSync(path.join(r, '.claude/agents')));
  brouillon(r); // le brouillon reste possible, pour montrer l'échec
  modifier(r, 'relecteur', (a) => { a.instructions = 'Lis le code, sans rien inventer.'; });
  const apres = planifier(r);
  assert.equal(apres.agents.etats.relecteur.etat, 'non_fait');
  assert.match(apres.agents.alertes.join('\n'), /relecteur.*essai/s);
  appliquer(r, apres.code);
  assert.ok(fs.existsSync(path.join(r, '.claude/agents/relecteur.md')));
});

test('non_fait : alerte seulement ; essai périmé après réussite aussi', async () => {
  const r = equipe({ sources: ['src/b.js'] }); const config = json(r, '.agentkit/config.json');
  assert.match(lignes(r).alertes.join('\n'), /relecteur.*essai non fait/s);
  poser(r);
  essai(r, config, 'relecteur', { etat: 'reussi', resume: 'ok' });
  assert.ok(!lignes(r).alertes.some((a) => /essai/.test(a)));
  modifier(r, 'relecteur', (a) => { a.instructions = 'Autre chose.'; });
  assert.match(lignes(r).alertes.join('\n'), /relecteur.*modifié depuis l'essai/s);
  poser(r);
  assert.match((await verifier(r)).alertes.join('\n'), /relecteur.*essai/s);
});

test('agent version 1 sans sources : fonctionne, une alerte', () => {
  const r = projet(); init(r, TOUS);
  fs.mkdirSync(path.join(r, '.agentkit/agents'), { recursive: true });
  fs.writeFileSync(path.join(r, DEF('ancien')), JSON.stringify({ nom: 'ancien', description: 'd', acces: 'lecture', instructions: 'Fais ceci.' }));
  const a = lignes(r);
  assert.deepEqual(a.erreurs, []);
  assert.equal(a.alertes.filter((x) => /sources/.test(x)).length, 1);
  assert.match(a.alertes.join('\n'), /ancien/);
  poser(r);
  assert.equal(lire(r, '.claude/agents/ancien.md'), `---\n# Généré par agentkit : modifier .agentkit/agents/ancien.json\nname: ancien\ndescription: "d"\ntools: Read, Grep, Glob\n---\n\nFais ceci.\n`);
});

test('sources: [] fournie : même alerte, pas de repères', () => {
  const r = equipe({}); assert.equal(lignes(r).alertes.filter((x) => /sources/.test(x)).length, 1);
  poser(r); assert.ok(!lire(r, '.claude/agents/relecteur.md').includes('Repères du projet'));
});

test('Repères du projet : mêmes lignes dans les trois IA, commande réelle de la config', () => {
  const r = equipe({ sources: ['src/b.js', 'src/api'], commandes: ['test'] }); poser(r);
  const commande = json(r, '.agentkit/config.json').commandes.test.commande;
  assert.ok(commande);
  const repere = `## Repères du projet\n\nSources :\n- \`src/b.js\`\n- \`src/api\`\n\nCommandes :\n- test : \`${commande}\`\n`;
  for (const f of ['.claude/agents/relecteur.md', '.github/agents/relecteur.agent.md']) assert.ok(lire(r, f).endsWith(`Lis le code.\n\n${repere}`), f);
  assert.ok(lire(r, '.codex/agents/relecteur.toml').includes(`Lis le code.\n\n${repere}`));
});

test('verifier : source supprimée après appliquer, erreur nommant l\'agent et la source, preuves conservées', async () => {
  const r = equipe({ sources: ['src/b.js'], commandes: ['test'] }); poser(r);
  assert.deepEqual((await verifier(r)).erreurs, []);
  fs.rmSync(path.join(r, 'src/b.js'));
  regler(r, (c) => { c.commandes.test.statut = 'a_valider'; });
  const v = await verifier(r);
  const e = v.erreurs.join('\n');
  assert.match(e, /relecteur.*src\/b\.js/s); assert.match(e, /relecteur.*test/s);
  assert.ok(v.preuves.length > 0);
});

test('verifier : essai echoue signalé en erreur', async () => {
  const r = equipe({ sources: ['src/b.js'] }); poser(r);
  essai(r, json(r, '.agentkit/config.json'), 'relecteur', { etat: 'echoue', resume: 'non' });
  assert.match((await verifier(r)).erreurs.join('\n'), /relecteur.*échoué/s);
});

test('ligne de commande : essai puis brouillon avec la déclaration de l\'IA', () => {
  const r = equipe({ sources: ['src/b.js'] });
  const kit = (...a) => spawnSync(process.execPath, [KIT, ...a, '--racine', r], { encoding: 'utf8' });
  const e = kit('essai', 'relecteur', '--etat', 'reussi', '--resume', 'a relu src/b.js');
  assert.equal(e.status, 0, e.stderr);
  const b = kit('brouillon');
  assert.equal(b.status, 0, b.stderr);
  assert.match(b.stdout, /relecteur : Essai déclaré réussi par l'IA : a relu src\/b\.js/);
  const mauvais = kit('essai', 'relecteur', '--etat', 'bof', '--resume', 'x');
  assert.equal(mauvais.status, 1); assert.match(mauvais.stderr, /--etat/);
  const sans = kit('brouillon', '--remplacer', '');
  assert.equal(sans.status, 0);
});
