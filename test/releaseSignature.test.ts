import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { runIn } from '../server/launcher.ts';
import { SIGNERS, verifyTag } from '../server/update.ts';
import { removeTemp } from './temp.ts';

const temp = mkdtempSync(join(tmpdir(), 'mira-signed-'));
after(() => removeTemp(temp));

/** A repository with a key that signs releases, one that does not belong, and tags of each kind. */
function repository() {
  const dir = mkdtempSync(join(temp, 'repo-'));
  const key = (name: string) => {
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', join(temp, name)]);
    return join(temp, name);
  };
  const [ours, theirs] = [key(`ours-${Date.now()}`), key(`theirs-${Date.now()}`)];
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd: dir, stdio: 'pipe' });
  git('init', '-q');
  writeFileSync(join(dir, SIGNERS), `# the keys\nmira-task-release namespaces="git" ${readFileSync(`${ours}.pub`, 'utf8').split(' ').slice(0, 2).join(' ')}\n`);
  git('add', '.');
  git('commit', '-q', '-m', 'first');
  const signed = (tag: string, keyFile: string) => git('-c', 'gpg.format=ssh', '-c', `user.signingkey=${keyFile}`, 'tag', '-s', tag, '-m', tag);
  signed('v1.0.0', ours);
  signed('v1.0.1', theirs);
  git('tag', '-a', 'v1.0.2', '-m', 'not signed');
  git('tag', 'v1.0.3');
  return dir;
}

test('the Update button takes a release only where its tag is signed by a key of release-signers', async () => {
  const dir = repository();
  const run = runIn(dir);
  await verifyTag(run, dir, '1.0.0');
  for (const [version, why] of [['1.0.1', 'a key not named'], ['1.0.2', 'not signed'], ['1.0.3', 'no tag object'], ['9.9.9', 'no such tag']]) {
    await assert.rejects(verifyTag(run, dir, version), /서명이 이 서버가 믿는 키/, why);
  }
});

test('without release-signers, as in a fork that took it out, a tag is not asked about', async () => {
  const dir = mkdtempSync(join(temp, 'fork-'));
  const ran: string[] = [];
  await verifyTag(async (command, args) => { ran.push([command, ...args].join(' ')); return ''; }, dir, '1.0.0');
  assert.deepEqual(ran, []);
});
