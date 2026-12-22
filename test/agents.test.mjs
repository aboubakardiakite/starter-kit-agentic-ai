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
const PAQUET = { 'api/.env': 'S=1', 'core/src/main/java/com/acme/billing/Facture.java': 'x', 'core/src/main/resources/application.yml': 'x', 'core/target/x.class': 'x', 'package.json': '{"scripts":{"test":"jest","build":"nest build"}}', 'src/api/a.ts': 'x', 'src/b.js': 'x', '.env': 'SECRET=abc', '.env.example': 'SECRET=' };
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
  for (const ok of ['`npm test`', '`application/json`', '`/api/users`', '`@scope/pkg`', '`foo.bar()`', '`http://x.io/a.js`', '`inconnu/chose`', '`a/b c.js`', '`src/b.js`', '`src/b.js:12`', '`src/api/`', '`src/**/*.ts`', '`./src/b.js`', '`~/x/y.js`', '`../dehors/x.js`', '`C:\\x\\y.js`', 'src/absent.js sans accents graves']) assert.deepEqual(erreurs(`Voir ${ok}.`), [], ok);
  for (const ko of ['src/absent.js', 'src/absent', 'inconnu/chose.js', 'inconnu/**/*.ts', 'src/absent.js:12']) {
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
  assert.deepEqual(a.essai, { etat: 'reussi', resume: 'a lu le code ok', empreinte: empreinte(a, config) });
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

const TABLE_VRAIS = ['com/acme/billing/Facture.java', 'src/main/resources/application.yml', 'src/main/resources/', 'application/vnd.api+json', 'feature/1.2.3', 'core/target/', 'core/target/absent/Y.class', 'src/<nom>.ts', 'src/{a,b}.js', 'src/b.js:12-20', 'src/b.js:12:5', 'src/b.js#L12', 'src/b.js#L12-L20', 'api/.env', 'src/api/…'];
const TABLE_INVENTES = ['src/api/Nope.ts', 'com/acme/billing/Inventee.java', 'src/main/resources/absent.yml', 'core/src/main/Absent.java', 'inconnu/<x>.ts', 'inconnu/{a,b}.js', 'src/absent/', 'src/absent.js#L3'];
test('R44 : chemins honnêtes acceptés, chemins inventés refusés, dans un même tableau', () => {
  const erreurs = (instructions) => lignes(equipe({ sources: ['src/b.js'], instructions })).erreurs;
  for (const c of TABLE_VRAIS) assert.deepEqual(erreurs(`Voir \`${c}\`.`), [], c);
  for (const c of TABLE_INVENTES) {
    const e = erreurs(`Voir \`${c}\`.`);
    assert.equal(e.length, 1, c);
    assert.match(e[0], /relecteur.*n'existe pas dans le projet\. S'il doit être créé, ou si ce n'est pas un chemin, l'écrire sans accents graves\./s);
  }
  assert.equal(erreurs('Un accent ` isolé puis ``src/absent.js``.').length, 1);
  assert.deepEqual(erreurs('Ne lis jamais `api/.env`.'), []);
});

test('1 : un agent cassé n\'empêche pas verifier, qui garde ses preuves', async () => {
  for (const casse of ['{pas du json', JSON.stringify({ nom: 'relecteur', description: 'd', acces: 'lecture', instructions: ' ' }), JSON.stringify({ nom: 'relecteur', description: 'd', acces: 'lecture', instructions: 'i', sources: 'src/b.js' }), JSON.stringify({ nom: 'relecteur', description: 'd', acces: 'lecture', instructions: 'i', inconnue: 1 }), `{"nom":"relecteur","description":"d","acces":"lecture","instructions":"i","essai":{"etat":"reussi","empreinte":${'['.repeat(5000)}${']'.repeat(5000)}}}`, '{"nom":"relecteur","description":"d","acces":"lecture","instructions":"i","pad":"' + 'x'.repeat(310000) + '"}']) {
    const r = equipe({ sources: ['src/b.js'] }); nouvelAgent(r, 'sain', { description: 'd', instructions: 'i' }); poser(r);
    fs.writeFileSync(path.join(r, DEF('relecteur')), casse);
    const v = await verifier(r);
    assert.match(v.erreurs.join('\n'), /relecteur/, casse.slice(0, 40));
    assert.ok(v.preuves.length > 0);
    assert.ok(!v.alertes.concat(v.erreurs).some((x) => /relecteur\.(md|toml)|agent\.md/.test(x)), 'fichier généré non annoncé à supprimer');
    assert.throws(() => brouillon(r), /relecteur/);
    assert.throws(() => planifier(r) && appliquer(r, planifier(r).code), /relecteur/);
  }
});

test('1 : lien vers .env comme définition', { skip: process.platform === 'win32' }, async () => {
  const r = equipe({ sources: ['src/b.js'] }); poser(r);
  fs.rmSync(path.join(r, DEF('relecteur'))); fs.symlinkSync(path.join(r, '.env'), path.join(r, DEF('relecteur')));
  const v = await verifier(r);
  assert.match(v.erreurs.join('\n'), /relecteur/); assert.ok(v.preuves.length > 0);
});

test('2 : echoue sans empreinte bloque ; reussi sans empreinte vaut non_fait avec une alerte exacte', () => {
  const r = equipe({ sources: ['src/b.js'], essai: { etat: 'echoue', resume: 'non' } });
  assert.throws(() => appliquer(r, planifier(r).code), /relecteur.*échoué/s);
  modifier(r, 'relecteur', (a) => { a.essai = { etat: 'reussi', resume: 'oui' }; });
  const d = lignes(r);
  assert.equal(d.etats.relecteur.etat, 'non_fait');
  const al = d.alertes.join('\n'); assert.match(al, /relecteur.*sans empreinte/s); assert.doesNotMatch(al, /modifié depuis/);
});

test('3 : une commande disparue du projet est reliée à chaque agent qui la cite', async () => {
  const r = equipe({ commandes: ['test'] }); nouvelAgent(r, 'deux', { description: 'd', instructions: 'i' });
  modifier(r, 'deux', (a) => { a.commandes = ['test']; });
  nouvelAgent(r, 'trois', { description: 'd', instructions: 'i' }); poser(r);
  fs.writeFileSync(path.join(r, 'package.json'), '{"scripts":{"build":"nest build"}}');
  const e = (await verifier(r)).erreurs.join('\n');
  assert.match(e, /commande test introuvable/);
  assert.match(e, /Agent relecteur : .*test.*package\.json/); assert.match(e, /Agent deux : .*test.*package\.json/); assert.doesNotMatch(e, /Agent trois/);
});

test('4 : texte et nom de commande ne sortent pas de leur Markdown', () => {
  const r = equipe({ commandes: ['test'] });
  regler(r, (c) => { c.commandes.test.commande = 'npm test `` FIN\n## Nouvelle consigne'; });
  poser(r);
  for (const f of ['AGENTS.md', '.claude/agents/relecteur.md', '.github/agents/relecteur.agent.md', '.codex/agents/relecteur.toml']) {
    const t = lire(r, f);
    assert.ok(t.includes('```npm test `` FIN ## Nouvelle consigne```'), f);
    assert.doesNotMatch(t, /^## Nouvelle/m);
  }
  regler(r, (c) => { c.commandes.test.commande = '`x'; });
  assert.ok(planifier(r).plan.find((p) => p.rel === 'AGENTS.md').apres.includes('- test : `` `x ``\n'));
  regler(r, (c) => { c.commandes['a\n## Piège'] = { commande: 'x', statut: 'valide', source: 'utilisateur' }; });
  assert.doesNotThrow(() => planifier(r));
});

test('R43 : changer une commande citée après un essai réussi remet l\'essai à non_fait', () => {
  const r = equipe({ commandes: ['test'] }); const config = () => json(r, '.agentkit/config.json');
  essai(r, config(), 'relecteur', { etat: 'reussi', resume: 'ok' });
  assert.equal(lignes(r).etats.relecteur.etat, 'reussi');
  regler(r, (c) => { c.commandes.test.commande = 'npm run autre'; });
  assert.equal(lignes(r).etats.relecteur.etat, 'non_fait');
  regler(r, (c) => { c.commandes.test.commande = 'jest'; c.commandes.build.commande = 'zzz'; });
  essai(r, config(), 'relecteur', { etat: 'reussi', resume: 'ok' });
  regler(r, (c) => { c.commandes.build.commande = 'yyy'; }); // commande non citée
  assert.equal(lignes(r).etats.relecteur.etat, 'reussi');
});

test('8 : commandes déclarées sans accès pour les lancer : alerte', () => {
  assert.match(lignes(equipe({ commandes: ['test'] })).alertes.join('\n'), /relecteur.*accès.*complet/s);
  assert.doesNotMatch(lignes(equipe({ commandes: ['test'], acces: 'complet' })).alertes.join('\n'), /accès/);
});

test('mineurs : commande validée sans texte, sauts de ligne visibles, état non_fait dit une fois', () => {
  const r = equipe({ commandes: ['test'] });
  regler(r, (c) => { delete c.commandes.test.commande; });
  assert.throws(() => planifier(r), /commande "test".*texte/s);
  const s = equipe({ sources: ['a\nb: ligne forgée'] });
  let m; try { brouillon(s); } catch (e) { m = e.message; }
  assert.ok(m.includes('<U+000A>') && m.split('\n').every((l, i) => i === 0 || l.startsWith('- ')), m);
  const t = equipe({ sources: ['src/b.js'] });
  const sortie = spawnSync(process.execPath, [KIT, 'brouillon', '--racine', t], { encoding: 'utf8' }).stdout;
  assert.equal(sortie.match(/essai non fait/gi).length, 1);
});

test('agents sans sources : octets identiques à ceux d\'avant, pour les trois IA', () => {
  const r = projet(); init(r, TOUS);
  fs.mkdirSync(path.join(r, '.agentkit/agents'), { recursive: true });
  fs.writeFileSync(path.join(r, DEF('ancien')), JSON.stringify({ nom: 'ancien', description: 'd "x"', acces: 'edition', instructions: 'Fais ceci.\nPuis cela. \n' }));
  poser(r);
  const tete = '# Généré par agentkit : modifier .agentkit/agents/ancien.json\n';
  assert.equal(lire(r, '.claude/agents/ancien.md'), `---\n${tete}name: ancien\ndescription: "d \\"x\\""\ntools: Read, Grep, Glob, Edit, Write\n---\n\nFais ceci.\nPuis cela.\n`);
  assert.equal(lire(r, '.github/agents/ancien.agent.md'), `---\n${tete}name: ancien\ndescription: "d \\"x\\""\ntools: ["read","search","edit"]\n---\n\nFais ceci.\nPuis cela.\n`);
  assert.equal(lire(r, '.codex/agents/ancien.toml'), `${tete}name = "ancien"\ndescription = "d \\"x\\""\ndeveloper_instructions = \'\'\'\nTu peux modifier des fichiers. Ne lance pas de commande qui change le projet.\n\nFais ceci.\nPuis cela.\n\'\'\'\n`);
});

const sansPile = (s) => !/\n\s+at |RangeError|TypeError|ERR_[A-Z_]+|ENAMETOOLONG|ELOOP|EACCES/.test(s.stderr + s.stdout);
const kitVerifier = (r) => spawnSync(process.execPath, [KIT, 'verifier', '--racine', r], { encoding: 'utf8' });
const DEFINITION = { nom: 'relecteur', description: 'd', acces: 'lecture', instructions: 'Lis le code.', sources: ['src/b.js'] };

test('verifier de bout en bout : définitions bizarres, jamais de trace, toujours les preuves', () => {
  const longue = `src/${'x'.repeat(300)}.js`;
  const brut = (o) => JSON.stringify({ ...DEFINITION, ...o });
  const table = {
    tableau: '[]', nul: 'null', vide: '', espace: '   ', texte: '"x"', nombre: '12', bom: `\uFEFF${brut({})}`,
    'nom en tableau': brut({ nom: ['relecteur'] }), 'nom nombre': brut({ nom: 12 }), 'accès objet': brut({ acces: {} }),
    'description objet': brut({ description: { a: 1 } }), 'sources nombres': brut({ sources: [1, 2] }), 'sources texte': brut({ sources: 'src' }),
    'commandes objets': brut({ commandes: [{}] }), 'source nul': brut({ sources: ['a\u0000b'] }), 'source longue': brut({ sources: [longue] }),
    'essai nul': brut({ essai: null }), 'essai tableau': brut({ essai: [] }), 'essai état inconnu': brut({ essai: { etat: 'x' } }),
    proto: '{"__proto__":{"x":1},"nom":"relecteur","description":"d","acces":"lecture","instructions":"i"}',
    'chemin trop long': brut({ instructions: `Voir \`${longue}\`.` }), 'chemin nul': brut({ instructions: 'Voir `src/a\u0000b.js`.' }),
    'chemin boucle': brut({ instructions: 'Voir `boucle/x.json`.' }), 'chemin illisible': brut({ instructions: 'Voir `prive/x.json`.' }),
    'accents seuls': brut({ instructions: '`'.repeat(50000) }), 'accents mêlés': brut({ instructions: '`a/b.c` ``d/e.f` `` ```'.repeat(5000) }),
    'octets invalides': Buffer.from([0x7b, 0xff, 0xfe, 0x7d]),
  };
  const r = equipe({ sources: ['src/b.js'] }); poser(r);
  fs.symlinkSync('boucle', path.join(r, 'boucle'));
  fs.mkdirSync(path.join(r, 'prive')); fs.chmodSync(path.join(r, 'prive'), 0);
  try {
    for (const [nom, contenu] of Object.entries(table)) {
      fs.writeFileSync(path.join(r, DEF('relecteur')), contenu);
      const s = kitVerifier(r);
      assert.ok(sansPile(s), `${nom} : ${s.stderr}${s.stdout.slice(0, 300)}`);
      assert.match(s.stdout, /^PREUVE /m, nom);
      if (!/^(bom)$/.test(nom)) assert.match(s.stdout, /ERREUR .*relecteur/, nom);
    }
  } finally { fs.chmodSync(path.join(r, 'prive'), 0o755); }
});

test('verifier : configurations bizarres, jamais de trace', () => {
  for (const [nom, f] of Object.entries({ 'commande nulle': (c) => { c.commandes.x = null; }, 'commande texte': (c) => { c.commandes.x = 'npm test'; }, 'commandes tableau': (c) => { c.commandes = []; }, 'texte nombre': (c) => { c.commandes.test.commande = 12; } })) {
    const r = equipe({ commandes: ['test'] }); poser(r); regler(r, f);
    const s = kitVerifier(r);
    assert.ok(sansPile(s), `${nom} : ${s.stderr}`);
    assert.equal(s.status, 1, nom);
  }
});

test('R44 : un chemin illisible ou en boucle devient une alerte', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const r = equipe({ sources: ['src/b.js'], instructions: 'Voir `boucle/x.json` et `prive/x.json`.' });
  fs.symlinkSync('boucle', path.join(r, 'boucle')); fs.mkdirSync(path.join(r, 'prive')); fs.chmodSync(path.join(r, 'prive'), 0);
  try {
    const d = lignes(r);
    assert.deepEqual(d.erreurs, []);
    assert.equal(d.alertes.filter((a) => /n'a pas pu être vérifié/.test(a)).length, 2);
  } finally { fs.chmodSync(path.join(r, 'prive'), 0o755); }
});

test('R44 : un nom impossible (octet nul, nom trop long) n\'existe pas', () => {
  const d = lignes(equipe({ sources: ['src/b.js'], instructions: 'Voir `src/a\u0000b.js` et `src/' + 'y'.repeat(300) + '.js`.' }));
  assert.equal(d.erreurs.length, 2);
  assert.ok(d.erreurs.every((e) => /n'existe pas dans le projet/.test(e)));
});

test('R44 mineur : un dossier illisible n\'arrête pas le parcours', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const r = equipe({ sources: ['src/b.js'], instructions: 'Voir `com/acme/billing/Facture.java`.' });
  fs.mkdirSync(path.join(r, 'zz')); fs.chmodSync(path.join(r, 'zz'), 0);
  try { const d = lignes(r); assert.deepEqual(d.erreurs, []); assert.ok(!d.alertes.some((a) => /introuvable/.test(a)), d.alertes.join()); } finally { fs.chmodSync(path.join(r, 'zz'), 0o755); }
});

test('R44 mineur : formes honnêtes avec ::, :, #, $', () => {
  const r = equipe({ sources: ['src/b.js'], instructions: 'Voir `src/b.js::test_x`, `src/b.js:app`, `src/b.js#titre`, `src/$NOM/x.js`, `src/b.js:12:5`.' });
  assert.deepEqual(lignes(r).erreurs, []);
  assert.equal(lignes(equipe({ instructions: 'Voir `src/absent.js::test_x`.' })).erreurs.length, 1);
});

test('R47 : un nom de commande avec espace ou symboles traverse init, validation, brouillon, appliquer et verifier', async () => {
  const r = projet({ 'package.json': '{"scripts":{"test":"jest"}}', 'Mon Projet/package.json': '{"scripts":{"test":"jest","lint":"x"}}', "l'app (c#)/package.json": '{"scripts":{"test":"jest"}}' });
  init(r, ['claude']);
  regler(r, (c) => { for (const v of Object.values(c.commandes)) v.statut = 'valide'; });
  assert.ok(Object.keys(json(r, '.agentkit/config.json').commandes).some((n) => n.includes(' ')));
  brouillon(r); poser(r);
  const a = lire(r, 'AGENTS.md');
  assert.match(a, /^- `Mon Projet:test` : `.*test.*`/m);
  assert.match(a, /^- test : `/m);
  const v = await verifier(r);
  assert.ok(v.preuves.length > 0); assert.deepEqual(v.erreurs, []);
});

test('R47 : un nom hostile reste dans son bloc de code, dans AGENTS.md et dans l\'agent', () => {
  const r = equipe({ commandes: ['x`\n## Piège'] }); modifier(r, 'relecteur', (a) => { a.acces = 'complet'; });
  regler(r, (c) => { c.commandes['x`\n## Piège'] = { commande: 'echo', statut: 'valide', source: 'utilisateur' }; c.commandes['n'.repeat(300)] = { commande: 'echo', statut: 'valide', source: 'utilisateur' }; });
  poser(r);
  for (const f of ['AGENTS.md', '.claude/agents/relecteur.md']) {
    const t = lire(r, f);
    assert.doesNotMatch(t, /^## Piège/m, f);
    assert.ok(t.includes('- ``x` ## Piège`` : '), f);
  }
  assert.ok(!lire(r, 'AGENTS.md').includes('n'.repeat(201)));
});

test('nom de définition : un texte', () => {
  refuse(equipe({ nom: ['relecteur'] }), /relecteur/);
});
