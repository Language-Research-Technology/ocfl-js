import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createStorageRoot, type StorageRoot } from '../src/index.ts';
import { createObject, everything, textFiles, useTempRoots, workspaceOf } from './helpers/drafts.ts';
import { PATH_DIRECT } from './helpers/layouts.ts';
import { ocflError } from './helpers/ocfl-error.ts';

/** Linux's PATH_MAX: the longest path, counting its terminating NUL */
const PATH_MAX = 4096;
/** The longest path a name can be looked up at */
const LONGEST_PATH = PATH_MAX - 1;
const OBJECT_SUFFIX = '/__object__';
const SEGMENT = 'x'.repeat(200);
const STAGED_LOCK_NAME = `/.lock-${randomUUID()}`;

const incompatible = ocflError('ID_INCOMPATIBLE_WITH_LAYOUT');

const bytes = (text: string): number => Buffer.byteLength(text);

/** A path-direct `urn:` id, with every segment short enough to be a name, whose object root in `root` is `length` bytes long */
function idWithObjectRootOf(root: StorageRoot, length: number): string {
  const pathLength = length - bytes(root.path) - '/urn/'.length - OBJECT_SUFFIX.length;
  const idPath = Array(Math.ceil(pathLength / (SEGMENT.length + 1)))
    .fill(SEGMENT)
    .join('/')
    .slice(0, pathLength)
    .replace(/\/$/, 'x');
  return `urn:${idPath}`;
}

/** How much longer than its object root in `root` the content staged beside the object's lock in the workspace is */
function stagedLockExtra(root: StorageRoot): number {
  return bytes(workspaceOf(root)) - bytes(root.path) + STAGED_LOCK_NAME.length;
}

describe('an id whose paths are too long for the file system', () => {
  const temp = useTempRoots('ocfl-id-path-too-long-');

  const tooLong = (root: StorageRoot) => idWithObjectRootOf(root, PATH_MAX + 100);
  const lockTooLong = (root: StorageRoot) => idWithObjectRootOf(root, LONGEST_PATH - stagedLockExtra(root) + 1);
  type Check = (root: StorageRoot, id: string) => Promise<unknown>;
  const createRefused: Check = (root, id) => assert.rejects(createObject(root, id, { 'a.txt': 'a' }), incompatible);
  const outcomesByIdKind: [string, (root: StorageRoot) => string, [string, string, Check][]][] = [
    [
      'whose object root is too long',
      tooLong,
      [
        ['create', 'throws ID_INCOMPATIBLE_WITH_LAYOUT', createRefused],
        ['open', 'throws OBJECT_NOT_FOUND', (root, id) => assert.rejects(root.open(id), ocflError('OBJECT_NOT_FOUND'))],
        ['purge', 'throws OBJECT_NOT_FOUND', (root, id) => assert.rejects(root.purge(id), ocflError('OBJECT_NOT_FOUND'))],
        ['has', 'is false', async (root, id) => assert.strictEqual(await root.has(id), false)],
        ['unfinishedWrite', 'is undefined', async (root, id) => assert.strictEqual(await root.unfinishedWrite(id), undefined)],
      ],
    ],
    [
      'whose object root fits, but whose lock in the workspace does not',
      lockTooLong,
      [
        ['create', 'throws ID_INCOMPATIBLE_WITH_LAYOUT', createRefused],
        ['purge', 'throws ID_INCOMPATIBLE_WITH_LAYOUT', (root, id) => assert.rejects(root.purge(id), incompatible)],
      ],
    ],
  ];

  for (const [which, idOf, outcomes] of outcomesByIdKind) {
    for (const [name, outcome, check] of outcomes) {
      it(`${name} ${outcome} for an id ${which}, touching nothing`, async () => {
        const root = await temp.newRoot({ extensionName: PATH_DIRECT });
        const before = await everything(path.dirname(root.path));

        await check(root, idOf(root));

        assert.deepStrictEqual(await everything(path.dirname(root.path)), before);
      });
    }
  }

  describe('whose object root fits, but whose lock in the workspace does not', () => {
    it('finds no object and no unfinished write when nothing is there', async () => {
      const root = await temp.newRoot({ extensionName: PATH_DIRECT });
      const id = lockTooLong(root);

      await assert.rejects(root.open(id), ocflError('OBJECT_NOT_FOUND'));
      assert.strictEqual(await root.unfinishedWrite(id), undefined);
    });

    it('opens the object another tool wrote there', async () => {
      const root = await createStorageRoot(path.join(temp.dir, 'd'.repeat(100), 'root'), { layout: { extensionName: PATH_DIRECT } });
      const id = lockTooLong(root);
      const shallower = await temp.newRoot({ extensionName: PATH_DIRECT });
      await createObject(shallower, id, { 'a.txt': 'a' });
      await fs.promises.rename(path.join(shallower.path, 'urn'), path.join(root.path, 'urn'));

      assert.deepStrictEqual(await textFiles((await root.open(id)).head), { 'a.txt': 'a' });
      assert.strictEqual(await root.unfinishedWrite(id), undefined);
      await assert.rejects(root.purge(id), incompatible);
    });
  });

  it('leaves the longest id that fits to create, open and purge', async () => {
    const root = await temp.newRoot({ extensionName: PATH_DIRECT });
    const id = idWithObjectRootOf(root, LONGEST_PATH - stagedLockExtra(root));

    await createObject(root, id, { 'a.txt': 'a' });
    assert.deepStrictEqual(await textFiles((await root.open(id)).head), { 'a.txt': 'a' });
    assert.strictEqual(await root.unfinishedWrite(id), undefined);
    await root.purge(id);
    await assert.rejects(root.open(id), ocflError('OBJECT_NOT_FOUND'));
  });

  it("doesn't blame the id when a file the draft writes has a path too long", async () => {
    const root = await temp.newRoot({ extensionName: PATH_DIRECT });
    const logicalPath = Array(20).fill('y'.repeat(250)).join('/');
    const before = await everything(root.path);

    await assert.rejects(createObject(root, 'urn:a', { [logicalPath]: 'a' }), { code: 'ENAMETOOLONG' });

    assert.deepStrictEqual(await everything(root.path), before);
  });
});
