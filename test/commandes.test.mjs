import test from 'node:test';
import assert from 'node:assert/strict';
import { decouper } from '../skill/scripts/garde/commandes.mjs';

const mots = (t) => decouper(t).appels.map((a) => a.mots);
const contient = (t, attendu) => assert.ok(mots(t).some((m) => JSON.stringify(m) === JSON.stringify(attendu)), `${t}\n→ ${JSON.stringify(mots(t))}`);
const absent = (t, programme) => assert.ok(!mots(t).some((m) => m[0] === programme), `${t}\n→ ${JSON.stringify(mots(t))}`);
const doute = (t, attendu = true) => assert.equal(decouper(t).douteux, attendu, t);
const PUSH = ['git', 'push'];

test('exemples du plan', () => {
  assert.deepEqual(mots('cd app && rm -rf "mon dossier"; ls'), [['cd', 'app'], ['rm', '-rf', 'mon dossier'], ['ls']]);
  assert.deepEqual(mots('sudo -u x env A=1 rm f'), [['rm', 'f']]);
  assert.deepEqual(mots(`bash -c "git push"`), [PUSH]);
  assert.deepEqual(mots('/usr/bin/git -C . push'), [['git', '-C', '.', 'push']]);
  assert.deepEqual(mots('echo $(git push)').at(-1), PUSH);
  assert.equal(decouper('echo "DROP TABLE x" | psql').appels.at(-1).entree.trim(), 'DROP TABLE x');
  assert.deepEqual(decouper('cat < .env').appels[0].redirections, ['.env']);
  doute('eval "$X"');
  doute('rm "non fermé');
});

test('forme exacte du résultat', () => {
  assert.deepEqual(decouper('ls -a'), { appels: [{ mots: ['ls', '-a'], entree: '', entreeInconnue: false, redirections: [] }], douteux: false, incomplet: false });
  for (const t of ['', '   ', '\n\n', '# rm x', 'A=1']) assert.deepEqual(decouper(t), { appels: [], douteux: false, incomplet: false });
});

test('séparateurs et commentaires', () => {
  for (const s of [';', '&&', '||', '|', '|&', '&', '\n', '\r\n', ' ; ', '|\n']) {
    assert.deepEqual(mots(`ls${s}git push`), [['ls'], PUSH], JSON.stringify(s));
  }
  assert.deepEqual(mots('ls # ; git push\nrm a#b'), [['ls'], ['rm', 'a#b']]);
  assert.deepEqual(mots('git \\\n push'), [PUSH]);
});

test('guillemets et échappements', () => {
  assert.deepEqual(mots(`g"i"t 'pu'sh`), [PUSH]);
  assert.deepEqual(mots('\\rm mon\\ dossier'), [['rm', 'mon dossier']]);
  assert.deepEqual(mots(`echo "a \\"b\\" ; rm x" ''`), [['echo', 'a "b" ; rm x', '']]);
  assert.deepEqual(mots(`$'\\x72m' f`), [['rm', 'f']]);
  doute(`git commit -m "retire rm -rf et DROP TABLE"`, false);
});

test('le texte cité ne devient pas une commande', () => {
  for (const t of [`echo '$(rm x)'`, "echo '`rm x`'", 'echo "\\$(rm x)"', 'echo \\; rm x', `git commit -m "a && rm x; b | rm y"`,
    `git commit -m "$(cat <<'EOF'\nfix: l'effet de $(rm x)\nrm y\nEOF\n)"`, '[[ a && rm || rm ]]', 'echo $((rm / 2))']) { absent(t, 'rm'); doute(t, false); }
});

test('substitutions exécutées', () => {
  for (const t of ['echo "$(git push)"', 'echo `git push`', 'echo "`git push`"', 'A=$(git push)', 'A=(x $(git push))', 'echo ${X:-$(git push)}',
    'echo "${X:-$(git push)}"', 'cat <(git push)', 'tee >(git push)', 'echo $(( $(git push) + 1 ))', 'ls > $(git push)', 'echo $(echo "$(git push)")',
    'echo `echo \\`git push\\``', 'for f in $(git push); do ls; done', 'case $(git push) in a) ls;; esac', 'case a in $(git push)) ls;; esac', 'echo ${x:-<(git push)}', 'a=${x:->(git push)}', 'echo ${x:-${y:-<(git push)}}', '[[ $(git push) ]]', 'cat <<EOF\n$(git push)\nEOF', 'cat <<< "$(git push)"',
    '$((git push); ls)', 'echo ${ git push; }']) contient(t, PUSH);
});

test('les mots-clés ne cachent pas la commande', () => {
  for (const t of ['if git push; then ls; fi', 'if ls; then git push; fi', 'if ls; then ls; else git push; fi', 'while git push; do ls; done', 'for f in a b; do git push; done',
    'for f do git push; done', 'for ((i=0;i<3;i++)); do git push; done', '{ git push; }', '(git push)', '((git push); ls)', '! git push', 'time git push', 'time (git push)', 'time { git push; }',
    'f() { git push; }; f', 'function f { git push; }', 'case x in a) ls;; b|c) git push;; esac', 'case x in (a) git push ;; esac', 'if (ls) then git push; fi',
    'coproc git push', 'echo $(case x in a) git push;; esac)', 'until ls\ndo\n  git push\ndone']) { contient(t, PUSH); }
  doute('if ls; then git push; fi', false);
  doute('case x in a) ls;; b|c) git push;; esac', false);
});

test('préfixes et leurs options', () => {
  for (const p of ['sudo', 'sudo -E', 'sudo -nu x', 'sudo --user x --', 'sudo --user=x', 'env', 'env -i A=1', 'env -u A', 'command', 'command -p', 'nohup', 'time -p', '/usr/bin/time -f %e',
    'xargs', 'xargs -n 1 -P4', 'xargs -0', 'A=1 B="x y"', 'exec', 'nice -n 5', 'timeout -k 5 10s', 'stdbuf -oL', 'sudo nohup env A=1 time']) contient(`${p} git push`, PUSH);
  assert.deepEqual(mots('env'), [['env']]);
  assert.deepEqual(mots('sudo env'), [['env']]);
  assert.deepEqual(mots('command -v rm'), [['command', '-v', 'rm']]);
  contient(`env -S "git push"`, PUSH);
  doute('sudo --inconnue x git push');
});

test('xargs reçoit ses arguments par le tube', () => {
  contient('echo .env | xargs cat', ['cat', '.env']);
  contient('echo x | xargs -I{} rm {}/f', ['rm', 'x/f']);
  contient(`echo f | xargs sh -c 'git push'`, PUSH);
  doute('git ls-files | xargs rm');
});

test('xargs -I lance une commande par ligne', () => {
  assert.deepEqual(mots(`printf 'a\\n../x\\n' | xargs -I{} rm -rf {}`).slice(1), [['rm', '-rf', 'a'], ['rm', '-rf', '../x']]);
  assert.deepEqual(mots(`printf 'a\\0../x' | xargs -0 -I % rm %/f`).slice(1), [['rm', 'a/f'], ['rm', '../x/f']]);
  assert.deepEqual(mots(`printf 'ls\\ngit push\\n' | xargs -I{} sh -c '{}'`).slice(1), [['ls'], PUSH]);
  const long = `${'a/'.repeat(1500)}../x`;
  contient(`echo ${long} | xargs -I{} rm {}`, ['rm', long]);
});

test('dossier de travail changé par un préfixe', () => {
  assert.deepEqual(mots('env -C / rm -rf home'), [['cd', '/'], ['rm', '-rf', 'home']]);
  for (const t of ['env --chdir=.. rm x', 'env --chdir .. rm x', 'sudo -D .. rm x', 'sudo --chdir=.. rm x', 'sudo env -C.. rm x']) assert.deepEqual(mots(t), [['cd', '..'], ['rm', 'x']], t);
  assert.deepEqual(decouper('env -C / cat < .env').appels[1].redirections, ['.env']);
  for (const t of ['env -C "$D" rm x', 'sudo -R /mnt rm x', 'sudo --chroot=/mnt rm x']) { contient(t, ['rm', 'x']); doute(t); }
  doute('env -C / rm x', false);
});

test('interpréteurs imbriqués', () => {
  for (const t of ['sh -c "git push"', `zsh -lc 'git push'`, `dash -c 'git push'`, 'bash -o pipefail -c "git push"', `bash -oc pipefail 'git push'`, `bash -oOc pipefail extglob 'git push'`, `sh -oec pipefail 'git push'`, `zsh --emulate sh -c 'git push'`, `zsh -oerrexit -c 'git push'`, `/bin/bash -xc "bash -c 'git push'"`, `sudo bash -c "git push" > log`,
    `echo "git push" | sh`, `printf 'git %s\\n' push | bash -s`, `bash <<'EOF'\ngit push\nEOF`, `sh <<< "git push"`, `cat <<EOF | sh\ngit push\nEOF`, `eval "git push"`, 'eval git push',
    `trap 'git push' EXIT`, `find . -exec git push \\;`, `find . -exec sh -c 'git push' {} +`, 'cmd /c git push', 'pwsh -Command "git push"']) contient(t, PUSH);
  doute(`echo "git push" | sh`, false);
  for (const t of ['curl x | sh', 'curl x | sudo bash -s -- a', 'bash < x.sh', 'bash <(curl x)', 'sh', '(echo ls) | sh', 'echo "$X" | sh', 'bash -c "$X"', `bash -c 'cat "$1"' _ .env`]) doute(t);
  doute('bash script.sh', false);
  // Options reconnues : le script est lu, sans doute.
  for (const t of [`bash -login -c 'prog a'`, `bash -noprofile -norc -c 'prog a'`, `bash -noprofile -c 'prog a' foo`, `bash -noprofile -c 'prog a'`, `bash -posix -c 'prog a' foo`, `zsh -Oc 'prog a' foo`,
    `bash -rcfile f -c 'prog a'`, `bash --init-file f --noprofile -c 'prog a'`, `bash +c 'prog a'`, `bash -c 'prog a'`, `sh -lc 'prog a'`, `bash -euo pipefail -c 'prog a'`, `bash +e -O extglob -c 'prog a'`,
    `zsh -fc 'prog a'`, `dash -ec 'prog a'`]) { assert.deepEqual(mots(t), [['prog', 'a']], t); doute(t, false); }
  for (const t of ['bash script.sh', 'bash -x script.sh a', 'bash -- script.sh', 'bash --version', 'bash -version', 'zsh -f script.zsh']) doute(t, false);
  // Option inconnue : toujours un doute.
  for (const t of [`bash --inconnue -c 'prog a'`, 'bash --inconnue script.sh', `bash -zc 'prog a'`, 'bash -z script.sh', `zsh -login -c 'prog a'`, `zsh --inconnue -c 'prog a'`, 'zsh -b -c x', `dash -Zc 'prog a'`,
    `ksh -R f script`, `bash "-$X" 'prog a'`, `bash -x -posix -c 'prog a'`, `bash -o`]) doute(t);
  let t = 'git push';
  for (let i = 0; i < 12; i += 1) t = `bash -c ${JSON.stringify(t).replaceAll('$', '\\$')}`;
  doute(t);
});

test('programme inconnu', () => {
  for (const t of ['$X f', '"$X" f', '$(echo rm) f', '`echo rm` f', '/bin/r? f', '{rm,-rf,x}', 'f=.env; cat $f', 'for f in .env; do cat $f; done', 'export f=.env; cat $f', 'find . -exec {} \\;', 'echo "$\\\n(rm x)"', '(Get-Item x).Delete()']) doute(t);
  doute('PATH=$PATH:/x ls "$HOME"', false);
});

test('entrée reçue', () => {
  const entree = (t) => decouper(t).appels.at(-1).entree.trim();
  assert.equal(entree('psql <<EOF\nDROP TABLE x;\nEOF'), 'DROP TABLE x;');
  assert.equal(entree('psql <<-"EOF"\n\t$(rm x)\n\tEOF'), '$(rm x)');
  assert.equal(entree('cat <<EOF | psql\nDROP TABLE x;\nEOF'), 'DROP TABLE x;');
  assert.equal(entree(`printf '%s\\n' "DROP TABLE x" | psql`), 'DROP TABLE x');
  assert.equal(entree('(echo "DROP TABLE x") | psql'), 'DROP TABLE x');
  assert.equal(entree('echo "DROP TABLE x" | { psql; }'), 'DROP TABLE x');
  assert.equal(entree(`echo "DROP TABLE x" | bash -c 'psql'`), 'DROP TABLE x');
  assert.equal(entree('psql <<< "DROP TABLE x"'), 'DROP TABLE x');
  assert.equal(entree('echo a | cat; psql'), '');
  assert.equal(decouper('cat <<EOF\na\nEOF').appels[0].entree, 'a\n');
  assert.deepEqual(mots('cat <<A <<B\n1\nA\n2\nB\ngit push'), [['cat'], PUSH]);
  doute('cat <<EOF\nsans fin');
  doute('cat <<EOF\nE\\\nOF\nls'); // dash ne joint pas les lignes
  doute('cat <<EOF\na \\\nb\nEOF', false);
  assert.deepEqual(mots('cat <<EOF\nE\\\nOF\ngit push\nEOF'), [['cat'], PUSH, ['EOF']]);
  assert.deepEqual(mots('cat <<EOF\nfoo\\\nEOF\nrm x\nEOF\ngit push'), [['cat'], PUSH]);
  assert.deepEqual(mots('cat <<EOF\nfoo\\\\\nEOF\ngit push'), [['cat'], PUSH]);
  assert.deepEqual(mots(`cat <<'EOF'\nfoo\\\nEOF\ngit push`), [['cat'], PUSH]);
});

test('entrée inconnue : seulement un tube au contenu imprévisible', () => {
  const inconnue = (t) => decouper(t).appels.filter((a) => /^(psql|mysql)$/.test(a.mots[0])).at(-1).entreeInconnue;
  for (const t of ['cat drop.sql | psql', 'gunzip -c x | mysql', 'cat < drop.sql | psql', 'cat drop.sql | tee copie | psql', 'echo "$SQL" | psql', 'echo "$(cat x)" | psql', 'cat x | sudo psql',
    'cat x | { psql; }', 'cat x | while read l; do psql -c "$l"; done', `cat x | bash -c 'psql'`, '(cat x) | psql', '(echo a; cat x) | psql', `echo 'DR\\x4fP' | psql`, 'cat <<EOF | psql\n$SQL\nEOF']) {
    assert.equal(inconnue(t), true, t); doute(t, false);
  }
  for (const t of ['psql', 'psql -f drop.sql', 'cat drop.sql; psql', 'psql < drop.sql', 'echo "DROP" | psql', `echo '\\dt' | psql`, `printf 'DROP %s' x | psql`, 'psql <<EOF\nDROP\nEOF', 'psql <<EOF\n$SQL\nEOF',
    'cat <<EOF | psql\nDROP\nEOF', 'cat x | psql <<< "DROP"', 'cat x | psql < y', '(echo "DROP") | psql', `bash -c 'echo DROP' | psql`, 'echo DROP | cat | psql', 'echo x | xargs psql']) assert.equal(inconnue(t), false, t);
  assert.equal(decouper('cat drop.sql | psql').appels[0].entreeInconnue, false);
});

test('redirections', () => {
  const redir = (t) => decouper(t).appels[0].redirections;
  assert.deepEqual(redir('ls >a 2>>b <c &>d >|e'), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(redir('ls 2>&1 >&- <<< x'), []);
  assert.deepEqual(redir('ls >& "a b"'), ['a b']);
  assert.deepEqual(mots('ls 2>&1 -a'), [['ls', '-a']]);
  assert.deepEqual(redir('while read l; do echo $l; done < .env'), ['.env']);
  assert.deepEqual(redir('bash -c "cat" < .env'), ['.env']);
  assert.deepEqual(decouper('> .env').appels, [{ mots: [':'], entree: '', entreeInconnue: false, redirections: ['.env'] }]);
  assert.deepEqual(decouper('echo "$(< .env)"').appels.at(-1).redirections, ['.env']);
});

test('Windows et PowerShell', () => {
  assert.deepEqual(mots(`cat 'C:\\p\\.env'; type "C:\\p\\.env" | more`), [['cat', 'C:\\p\\.env'], ['type', 'C:\\p\\.env'], ['more']]);
  assert.deepEqual(mots('& "C:\\Program Files\\Git\\bin\\git.exe" push'), [PUSH]);
  assert.deepEqual(mots('git.EXE push'), [PUSH]);
  assert.deepEqual(mots('type C:\\p\\.env'), [['type', 'C:\\p\\.env']]);
  doute('type .\\.env');
  doute('cd C:\\p\\; git push');
  contient('ls | ForEach-Object { git push }', PUSH);
});

test('ne lève jamais et finit vite sur toute entrée', () => {
  const debut = Date.now();
  const n = 20000;
  for (const m of ['(', '((', '$(', '$((', '`', '"', "'", '"$(', '${', '${a:-', '{ ', 'sudo ', 'eval ', 'xargs ', 'find -exec ', 'bash -c "', 'if ', 'case a in ', '<<E ', '<(', 'a=(', '[[ ', '\\', '$', ')', ';;', '| (cat|cat) ', '(a|', 'f() ', 'echo x | ']) {
    for (const t of [m.repeat(n), `${m.repeat(n)}rm x`, `echo x ${m.repeat(n)}`]) assert.equal(typeof decouper(t).douteux, 'boolean', m);
  }
  let t = 'git push';
  for (let i = 0; i < 30; i += 1) t = `bash -c "$(${t})"`;
  doute(t);
  for (const t of [`echo '${'a;'.repeat(5000)}' | { ${'sh;'.repeat(5000)} }`, `echo '${'a '.repeat(5000)}' | { ${'xargs b;'.repeat(5000)} }`, `echo '${'a'.repeat(5000)}' | xargs -I{} b ${'{}'.repeat(5000)}`,
    `cat <<EOF\n${'a\\\n'.repeat(100000)}EOF`, `${'xargs '.repeat(100000)}rm`, `printf '${'a\\n'.repeat(5000)}' | xargs -I{} b ${'{} '.repeat(5000)}`, `echo '${`printf ${'%sabc'.repeat(100)}${' x'.repeat(400)};`.repeat(20)}' | { ${'sh;'.repeat(5000)} }`]) {
    const depart = Date.now();
    doute(t);
    assert.ok(Date.now() - depart < 3000, `${t.slice(0, 20)} : ${Date.now() - depart} ms`);
  }
  const alphabet = ['$', '(', ')', '`', '"', "'", '\\', '{', '}', '<', '>', '|', '&', ';', '\n', ' ', '#', '=', 'a', 'case ', ' in ', 'esac', '[[', ']]', 'sh -c ', 'EOF', '<<', '-', '%s', 'echo ', 'xargs ', '!'];
  let graine = 7;
  for (let k = 0; k < 20000; k += 1) {
    let s = '';
    for (let j = 0; j < 25; j += 1) { graine = (graine * 1103515245 + 12345) % 2147483648; s += alphabet[Math.floor(graine / 65536) % alphabet.length]; }
    const r = decouper(s);
    for (const a of r.appels) assert.ok(a.mots.length && a.mots.every((x) => typeof x === 'string') && typeof a.entree === 'string', s);
  }
  for (const v of [undefined, null, 3, {}]) assert.equal(typeof decouper(v).douteux, 'boolean');
  assert.ok(Date.now() - debut < 20000, `${Date.now() - debut} ms`);
});

test('incomplet : seulement quand le budget de travail est dépassé', () => {
  const r = decouper(`echo '${'a;'.repeat(3000)}' | { ${'sh;'.repeat(3000)} }`);
  assert.deepEqual([r.douteux, r.incomplet], [true, true]);
  for (const t of ['ls', 'eval "$X"', 'rm "non fermé']) assert.equal(decouper(t).incomplet, false, t);
});
