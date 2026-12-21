import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanner } from '../skill/scripts/scan.mjs';
import { init, verifier, chargerConfig } from '../skill/scripts/agentkit.mjs';
import { migrer, correspond } from '../skill/scripts/politique.mjs';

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

test('indices de base de données et de déploiement', () => {
  const r = projet({ 'package.json': '{"scripts":{"deploy":"x"}}', 'prisma/schema.prisma': '', 'prisma/migrations/1/m.sql': '', 'docker-compose.yml': '', 'api/compose.dev.yaml': '', 'firebase.json': '{}', 'infra/main.tf': '', 'k8s/app.yml': '' });
  const { indices } = scanner(r);
  assert.deepEqual(indices.base.sort(), ['api/compose.dev.yaml', 'docker-compose.yml', 'prisma/migrations/', 'prisma/schema.prisma']);
  assert.deepEqual(indices.deploiement.sort(), ['firebase.json', 'infra/main.tf', 'k8s/', 'package.json']);
});

test('un secret apparu après init est signalé, sauf s\'il est ignoré', () => {
  const r = projet(NODE); init(r, ['claude']);
  fs.writeFileSync(path.join(r, '.env'), 'X=1');
  assert.match(init(r).infos.join(), /Secret non protégé : \.env/);
  assert.match(verifier(r).alertes.join(), /Secret non protégé : \.env/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(r, '.agentkit/config.json'))).gardeFous.chemins, []);
  regler(r, (c) => { c.secretsIgnores = ['.env']; });
  assert.doesNotMatch(init(r).infos.join(), /Secret non protégé/);
  assert.doesNotMatch(verifier(r).alertes.join(), /Secret non protégé/);
});

test('init bloque les secrets trouvés à la première création', () => {
  const r = projet({ ...NODE, '.env': 'X=1', 'api/.env.local': 'X=1' });
  const { config, infos } = init(r, ['claude']);
  assert.deepEqual(config.gardeFous.chemins, [{ motif: '.env', niveau: 'bloquer' }, { motif: 'api/.env.local', niveau: 'bloquer' }]);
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
