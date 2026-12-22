import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parcourir, scanner } from '../skill/scripts/scan.mjs';
import { init, verifier, chargerConfig } from '../skill/scripts/agentkit.mjs';
import { migrer, correspond } from '../skill/scripts/politique.mjs';
import { chrono } from './duree.mjs';

function projet(fichiers) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-'));
  for (const [f, t] of Object.entries(fichiers)) { fs.mkdirSync(path.dirname(path.join(r, f)), { recursive: true }); fs.writeFileSync(path.join(r, f), t); }
  return r;
}
const regler = (r, f) => { const p = path.join(r, '.agentkit/config.json'); const c = JSON.parse(fs.readFileSync(p)); f(c); fs.writeFileSync(p, JSON.stringify(c)); };
const NODE = { 'package.json': '{"scripts":{"test":"jest"}}' };

test('les secrets sont trouvés à toute profondeur, pas dans les dossiers ignorés ou cachés', () => {
  const r = projet({ ...NODE, 'a/b/c/d/.env': 'X=1', 'a/b/c/d/.env.example': '', 'node_modules/x/.env': '', '.cache/.env': '' });
  assert.deepEqual(scanner(r).secrets, ['a/b/c/d/.env']);
});

test('un dossier illisible est signalé sans faire échouer le scan', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const r = projet({ ...NODE, 'prive/.env': 'X=1' });
  fs.chmodSync(path.join(r, 'prive'), 0);
  try { assert.deepEqual(scanner(r).illisibles, ['prive']); } finally { fs.chmodSync(path.join(r, 'prive'), 0o755); }
});

test('les liens symboliques de dossier ne sont pas suivis', { skip: process.platform === 'win32' }, () => {
  const r = projet({ ...NODE, 'reel/.env': 'X=1' });
  fs.symlinkSync(path.join(r, 'reel'), path.join(r, 'lien'));
  assert.deepEqual(scanner(r).secrets, ['reel/.env']);
});

test('un .env en lien symbolique est trouvé, même cassé, sauf vers un dossier', { skip: process.platform === 'win32' }, () => {
  const r = projet({ ...NODE, 'ailleurs/valeurs': 'X=1' });
  fs.mkdirSync(path.join(r, 'a')); fs.mkdirSync(path.join(r, 'b')); fs.mkdirSync(path.join(r, 'c'));
  fs.symlinkSync(path.join(r, 'ailleurs/valeurs'), path.join(r, '.env'));
  fs.symlinkSync(path.join(r, 'ailleurs/valeurs'), path.join(r, '.env.example'));
  fs.symlinkSync(path.join(r, 'absent'), path.join(r, 'a/.env'));
  fs.symlinkSync(path.join(r, 'c'), path.join(r, 'b/.env'));
  assert.deepEqual(scanner(r).secrets, ['.env', 'a/.env']);
});

test('deploy compte seulement dans les scripts de package.json', () => {
  const indices = (texte) => scanner(projet({ 'package.json': texte })).indices.deploiement;
  assert.deepEqual(indices('{"dependencies":{"deploy":"1"},"config":{"deploy":"x"}}'), []);
  assert.deepEqual(indices('{"scripts":{"deploy":"x"}}'), ['package.json']);
  assert.deepEqual(indices('{"deploy": illisible'), []);
  assert.deepEqual(indices('null'), []);
});

test('un dossier illisible, racine comprise, est nommé dans init et verifier', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  const r = projet({ ...NODE, 'prive/x': '' }); init(r, ['claude']);
  fs.chmodSync(path.join(r, 'prive'), 0);
  try {
    assert.match(init(r).infos.join('\n'), /Dossier illisible, non analysé : prive$/m);
    assert.match((await verifier(r)).alertes.join('\n'), /Dossier illisible, non analysé : prive$/m);
  } finally { fs.chmodSync(path.join(r, 'prive'), 0o755); }
  fs.chmodSync(r, 0o300);
  try { assert.match(init(r).infos.join('\n'), /Dossier illisible, non analysé : \.$/m); } finally { fs.chmodSync(r, 0o755); }
});

test('indices de base de données et de déploiement', () => {
  const r = projet({ 'package.json': '{"scripts":{"deploy":"x"}}', 'prisma/schema.prisma': '', 'prisma/migrations/1/m.sql': '', 'docker-compose.yml': '', 'api/compose.dev.yaml': '', 'firebase.json': '{}', 'infra/main.tf': '', 'k8s/app.yml': '' });
  const { indices } = scanner(r);
  assert.deepEqual(indices.base.sort(), ['api/compose.dev.yaml', 'docker-compose.yml', 'prisma/migrations/', 'prisma/schema.prisma']);
  assert.deepEqual(indices.deploiement.sort(), ['firebase.json', 'infra/main.tf', 'k8s/', 'package.json']);
});

test('un secret apparu après init est signalé, sauf s\'il est ignoré', async () => {
  const r = projet(NODE); init(r, ['claude']);
  fs.writeFileSync(path.join(r, '.env'), 'X=1');
  assert.doesNotMatch(init(r).infos.join(), /Secret non protégé/, 'couvert par la famille secrets');
  regler(r, (c) => { c.gardeFous.familles = {}; });
  assert.match(init(r).infos.join(), /Secret non protégé : \.env/);
  assert.match((await verifier(r)).alertes.join(), /Secret non protégé : \.env/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(r, '.agentkit/config.json'))).gardeFous.chemins, []);
  regler(r, (c) => { c.secretsIgnores = ['.env']; });
  assert.doesNotMatch(init(r).infos.join(), /Secret non protégé/);
  assert.doesNotMatch((await verifier(r)).alertes.join(), /Secret non protégé/);
});

test('init protège les secrets trouvés par la famille secrets, sans doublon', () => {
  const r = projet({ ...NODE, '.env': 'X=1', 'api/.env.local': 'X=1' });
  const { config, infos } = init(r, ['claude']);
  assert.deepEqual(config.gardeFous.chemins, []);
  assert.equal(config.gardeFous.familles.secrets, 'bloquer');
  assert.doesNotMatch(infos.join(), /Secret non protégé/);
  assert.equal(config.interdits, undefined);
});

test('migration de la version 1 vers la version 2, sans perte et idempotente', () => {
  const v1 = { version: 1, outils: ['claude'], interdits: ['.env'] };
  assert.deepEqual(migrer(v1).gardeFous.chemins, [{ motif: '.env', niveau: 'bloquer' }]);
  assert.equal(migrer(v1).version, 2);
  assert.equal('interdits' in migrer(v1), false);
  assert.deepEqual(migrer(v1).secretsIgnores, []);
  assert.deepEqual(migrer(migrer(v1)), migrer(v1));
  assert.deepEqual(v1.interdits, ['.env']);
  const r = projet(NODE); fs.mkdirSync(path.join(r, '.agentkit'));
  fs.writeFileSync(path.join(r, '.agentkit/config.json'), JSON.stringify(v1));
  assert.deepEqual(chargerConfig(r).gardeFous.chemins, [{ motif: '.env', niveau: 'bloquer' }]);
  assert.equal(init(r).config.version, 2);
});

test('correspondance des motifs', () => {
  assert.ok(correspond('.env', '.env'));
  assert.ok(!correspond('.env', 'a/.env'));
  assert.ok(correspond('**/.env', '.env'));
  assert.ok(correspond('**/.env', 'a/b/.env'));
  assert.ok(correspond('*.pem', 'cle.pem'));
  assert.ok(!correspond('*.pem', 'a/cle.pem'));
  assert.ok(correspond('secrets', 'secrets/x/y'));
  assert.ok(!correspond('secrets', 'secrets2'));
});

// --- Projets Java à plusieurs modules ---

const pom = (...modules) => `<project><!-- <module>ancien</module> --><modules>${modules.map((m) => `<module>${m}</module>`).join('')}</modules></project>`;
const MAVEN = {
  'pom.xml': pom('api', 'coeur', 'outils/pom.xml'), mvnw: '', 'docker-compose.yml': '', 'api/pom.xml': '<project>quarkus</project>', 'coeur/pom.xml': '<project/>', 'outils/pom.xml': '<project/>',
  'api/src/main/resources/application-local.yml': 'motdepasse: factice',
};
const noms = (r) => Object.keys(scanner(r).commandes).sort();

test('Maven : les modules déclarés par un parent n’ajoutent ni build ni test', () => {
  const r = projet({ ...MAVEN, 'ancien/pom.xml': '<project/>', 'coeur/package.json': '{"scripts":{"test":"jest"}}' });
  const { commandes, modules } = scanner(r);
  assert.deepEqual(noms(r), ['ancien:build', 'ancien:test', 'build', 'coeur:install', 'coeur:test', 'test']);
  assert.equal(commandes.build.commande, './mvnw package');
  assert.equal(commandes['ancien:build'].commande, 'mvn package');
  assert.equal(commandes['coeur:test'].commande, 'npm run test');
  assert.deepEqual(modules.map((m) => m.dossier), ['.', 'ancien', 'api', 'coeur', 'outils']);
});

test('Maven : parents imbriqués, dossier voisin, module qui se cite lui-même', () => {
  assert.deepEqual(noms(projet({ 'pom.xml': pom('a'), 'a/pom.xml': pom('b', '../c'), 'a/b/pom.xml': '', 'c/pom.xml': '' })), ['build', 'test']);
  assert.deepEqual(noms(projet({ 'x/pom.xml': pom('.', '${module}') })), ['x:build', 'x:test']);
});

test('Gradle : les sous-projets de settings.gradle n’ajoutent ni build ni test', () => {
  const g = 'plugins { id("java") }';
  const r = projet({ 'settings.gradle': "/* include 'autre' */\ninclude 'api', ':libs:coeur'\n// include 'autre'\nincludeBuild 'plugins'", gradlew: '', 'api/build.gradle': g, 'libs/coeur/build.gradle': g, 'autre/build.gradle': g, 'plugins/settings.gradle': '', 'plugins/build.gradle': g });
  assert.deepEqual(noms(r), ['autre:build', 'autre:test', 'build', 'plugins:build', 'plugins:test', 'test']);
  assert.equal(scanner(r).commandes.build.commande, './gradlew build');
  assert.deepEqual(noms(projet({ 'settings.gradle.kts': 'include(\n  ":api",\n  ":web",\n)', 'build.gradle.kts': g, 'api/build.gradle.kts': g, 'web/build.gradle.kts': g, 'buildSrc/build.gradle.kts': g })), ['build', 'test']);
  // Liste calculée : impossible à lire, seuls les dossiers qui ont leurs propres réglages restent indépendants.
  assert.deepEqual(noms(projet({ 'settings.gradle': 'dossiers.each { include it }', 'a/build.gradle': g, 'b/build.gradle': g, 'b/settings.gradle': '' })), ['b:build', 'b:test', 'build', 'test']);
  assert.deepEqual(noms(projet({ 'a/settings.gradle': "includeFlat 'b'", 'a/build.gradle': g, 'b/build.gradle': g })), ['a:build', 'a:test']);
  const duree = chrono();
  assert.deepEqual(noms(projet({ 'settings.gradle': `include '${':a'.repeat(100_000)}'`, 'a/build.gradle': g })), ['build', 'test']);
  assert.ok(duree() < 6000, `${duree()} ms`);
});

test('une commande déjà validée d’un module couvert par son parent n’est pas une erreur', async () => {
  const r = projet(MAVEN);
  init(r, ['claude']);
  regler(r, (c) => {
    for (const m of ['api', 'disparu']) c.commandes[`${m}:build`] = { commande: 'mvn package', source: `${m}/pom.xml`, dossier: m, statut: 'valide' };
  });
  const erreurs = (await verifier(r)).erreurs.join('\n');
  assert.doesNotMatch(erreurs, /api:build/);
  assert.match(erreurs, /commande disparu:build introuvable/);
  assert.equal(init(r).config.commandes['api:build'].statut, 'valide');
});

test('fichiers Java qui contiennent souvent des mots de passe : relevés par leur nom, sans être ouverts', () => {
  const r = projet({
    ...MAVEN, 'coeur/src/application-dev.properties': '', 'coeur/src/application-dev-eu.yaml': '', 'settings.xml': '', '.mvn/settings.xml': '', 'db/liquibase.properties': '', 'db/flyway.conf': '', 'db/flyway.toml': '',
    'api/src/main/resources/application.yml': '', 'api/src/main/resources/application-prod.yml': '', 'target/classes/application-local.yml': '', 'src/application-local.java': '',
  });
  const s = scanner(r);
  assert.deepEqual(s.sensibles.map((x) => `${x.chemin} ${x.motif}`).sort(), [
    '.mvn/settings.xml **/settings.xml', 'api/src/main/resources/application-local.yml **/application-local.*', 'coeur/src/application-dev-eu.yaml **/application-dev-*', 'coeur/src/application-dev.properties **/application-dev.*',
    'db/flyway.conf **/flyway.conf', 'db/flyway.toml **/flyway.toml', 'db/liquibase.properties **/liquibase.properties', 'settings.xml **/settings.xml',
  ]);
  for (const { chemin, motif } of s.sensibles) assert.ok(correspond(motif, chemin), chemin);
  assert.doesNotMatch(JSON.stringify(s), /factice/);
});

test('fichiers sensibles des dossiers cachés : relevés, sans y chercher de modules ni de .env', () => {
  const r = projet({ ...NODE, '.github/settings.xml': '', '.circleci/a/flyway.conf': '', '.github/package.json': '{"scripts":{"test":"x"}}', '.github/pom.xml': '', '.github/.env': '', '.git/settings.xml': '', '.gradle/settings.xml': '', '.cache/x/settings.xml': '', '.github/node_modules/settings.xml': '' });
  const s = scanner(r);
  assert.deepEqual(s.sensibles.map((x) => x.chemin).sort(), ['.circleci/a/flyway.conf', '.github/settings.xml']);
  assert.deepEqual([s.modules.map((m) => m.dossier), s.secrets, Object.keys(s.commandes).sort()], [['.'], [], ['install', 'test']]);
  const { config, infos } = init(r, ['claude']);
  assert.deepEqual(config.gardeFous.chemins.map((c) => c.motif), ['**/flyway.conf', '**/settings.xml']);
  assert.match(infos.join('\n'), /^2 fichiers contiennent souvent/m);
});

test('dossiers cachés : le nombre de dossiers parcourus est borné et n’empêche pas de trouver les modules', () => {
  const r = projet({ ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`.a/${i}/x`, ''])), 'api/pom.xml': '' });
  const { dossiers, illisibles } = parcourir(r, 10);
  assert.deepEqual(dossiers.map((d) => d.rel), ['', 'api']);
  assert.deepEqual(illisibles, ['au-delà de 10 dossiers cachés']);
});

test('motifs des fichiers de configuration locale : ni application-device ni application-development', () => {
  const r = projet({ 'a/application-dev.yml': '', 'a/application-dev-eu.properties': '', 'a/application-local.yaml': '', 'a/application-local-x.yml': '', 'a/application-device.yml': '', 'a/application-development.yml': '', 'a/application-localisation.yml': '' });
  const { sensibles } = scanner(r); const motifs = [...new Set(sensibles.map((s) => s.motif))].sort();
  assert.deepEqual(motifs, ['**/application-dev-*', '**/application-dev.*', '**/application-local-*', '**/application-local.*']);
  assert.equal(sensibles.length, 4);
  for (const n of ['device', 'development', 'localisation']) assert.ok(!motifs.some((m) => correspond(m, `a/application-${n}.yml`)), n);
});

test('Maven : deux parents qui se citent l’un l’autre laissent les commandes de l’un d’eux', () => {
  assert.deepEqual(noms(projet({ 'a/pom.xml': pom('../b'), 'b/pom.xml': pom('../a', 'c'), 'b/c/pom.xml': '' })), ['a:build', 'a:test']);
});

test('une commande couverte n’excuse que le fichier du module, pas une autre source', async () => {
  const r = projet(MAVEN); init(r, ['claude']);
  regler(r, (c) => { c.commandes['api:build'] = { commande: 'npm run build', source: 'api/package.json', dossier: 'api', statut: 'valide' }; });
  assert.match((await verifier(r)).erreurs.join('\n'), /commande api:build introuvable dans api\/package\.json/);
});
