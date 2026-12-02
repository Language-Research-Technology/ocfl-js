import assert from 'node:assert';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it, mock } from 'node:test';
import { createStorageRoot, type LayoutConfig, type OcflError, openStorageRoot, type StorageRoot } from '../src/index.ts';
import { DIGESTS_OF_ABC } from './helpers/digests-of-abc.ts';
import { lockObject } from './helpers/drafts.ts';
import { withFsFailure } from './helpers/fs-failures.ts';
import { HASHED, PATH_DIRECT } from './helpers/layouts.ts';
import { ocflError, rejection } from './helpers/ocfl-error.ts';
import {
  rewriteInventory,
  SPEC_EX_FULL_ID,
  STORAGE_FIXTURE,
  writeFiles,
  writeForeignObject,
  writeInventory,
  writeSpecExFullRoot,
  writeStorageRoot,
  writeVersions,
} from './helpers/storage-roots.ts';

const FLAT: LayoutConfig = { extensionName: '0002-flat-direct-storage-layout' };

describe('opening an object', () => {
  let tempdir: string;
  let rootCount = 0;
  const newRoot = (layout: LayoutConfig = FLAT) => createStorageRoot(path.join(tempdir, `root-${rootCount++}`), { layout });

  before(async () => {
    tempdir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ocfl-open-object-'));
  });
  after(async () => {
    await fs.promises.rm(tempdir, { recursive: true, force: true });
  });

  it('opens an object by its id', async () => {
    const root = await openStorageRoot(STORAGE_FIXTURE);
    const object = await root.open('http://example.org/minimal_no_content');
    assert.strictEqual(object.id, 'http://example.org/minimal_no_content');
    assert.strictEqual(object.ocflVersion, '1.1');
    assert.strictEqual(object.digestAlgorithm, 'sha512');
    assert.strictEqual(object.head.number, 1);
    assert.strictEqual(object.head.files.size, 0);
  });

  it('opens an object in a storage root with a hashed layout', async () => {
    const root = await newRoot({ extensionName: HASHED });
    await writeVersions(root.path, 'http://example.org/hashed', [{ 'a.txt': 'abc' }]);
    const object = await root.open('http://example.org/hashed');
    assert.strictEqual(object.id, 'http://example.org/hashed');
    assert.deepStrictEqual([...object.head.files.keys()], ['a.txt']);
  });

  it('requires an id', async () => {
    const root = await openStorageRoot(STORAGE_FIXTURE);
    await assert.rejects(root.open(''), TypeError);
    await assert.rejects(root.open(undefined as never), TypeError);
  });

  it('throws a TypeError for an id with a lone surrogate', async () => {
    const root = await openStorageRoot(STORAGE_FIXTURE);
    await assert.rejects(root.open('http://example.org/a\uD800'), TypeError);
  });

  it('cannot have its properties changed', async () => {
    const root = await openStorageRoot(STORAGE_FIXTURE);
    const object = await root.open('http://example.org/minimal_no_content');
    assert.ok(Object.isFrozen(object));
    assert.ok(Object.isFrozen(object.head));
    assert.ok(Object.isFrozen(object.head.user));
  });

  it('shows nothing of where it is stored', async () => {
    const root = await openStorageRoot(STORAGE_FIXTURE);
    const object = await root.open('http://example.org/minimal_no_content');
    assert.deepStrictEqual(Object.keys(object).sort(), ['digestAlgorithm', 'head', 'id', 'ocflVersion', 'versions']);
    assert.ok(!JSON.stringify(object).includes(root.path));
  });

  it('does not change when a later version is committed, and shows the new version when opened again', async () => {
    const root = await newRoot();
    await writeVersions(root.path, 'unchanging', [{ 'a.txt': 'one' }]);
    const object = await root.open('unchanging');
    await writeVersions(root.path, 'unchanging', [{ 'a.txt': 'two', 'b.txt': 'new' }]);
    assert.deepStrictEqual([...object.versions.keys()], [1]);
    assert.strictEqual(object.head.number, 1);
    assert.deepStrictEqual([...object.head.files.keys()], ['a.txt']);
    assert.strictEqual(await object.head.files.get('a.txt')!.text(), 'one');

    const reopened = await root.open('unchanging');
    assert.deepStrictEqual([...reopened.versions.keys()], [1, 2]);
    assert.strictEqual(reopened.head.number, 2);
    assert.strictEqual(await reopened.head.files.get('a.txt')!.text(), 'two');
  });

  describe('versions', () => {
    let root: StorageRoot;
    before(async () => {
      const rootPath = path.join(tempdir, 'spec-ex-full-root');
      await writeSpecExFullRoot(rootPath);
      root = await openStorageRoot(rootPath);
    });

    it('lists every version by its number, oldest first', async () => {
      const object = await root.open(SPEC_EX_FULL_ID);
      assert.deepStrictEqual([...object.versions.keys()], [1, 2, 3]);
      assert.deepStrictEqual(
        [...object.versions.values()].map((version) => version.number),
        [1, 2, 3],
      );
    });

    it('has the latest version as its head', async () => {
      const object = await root.open(SPEC_EX_FULL_ID);
      assert.strictEqual(object.head, object.versions.get(3));
    });

    it('has no version for a number that does not exist', async () => {
      const object = await root.open(SPEC_EX_FULL_ID);
      assert.strictEqual(object.versions.get(9), undefined);
      assert.strictEqual(object.versions.get(0), undefined);
    });

    it('gives a version by its number, the head included', async () => {
      const object = await root.open(SPEC_EX_FULL_ID);
      assert.strictEqual(object.version(1), object.versions.get(1));
      assert.strictEqual(object.version(3), object.head);
    });

    it('throws VERSION_NOT_FOUND, naming the object and the number, for a number that is not a version', async () => {
      const object = await root.open(SPEC_EX_FULL_ID);
      for (const number of [0, -1, 1.5, 4, Number.NaN]) {
        assert.throws(() => object.version(number), ocflError('VERSION_NOT_FOUND', { objectId: SPEC_EX_FULL_ID }), String(number));
      }
      assert.throws(() => object.version(99), { message: `The object <${SPEC_EX_FULL_ID}> has no version 99.` });
    });

    it('throws a TypeError for a version that is not a number', async () => {
      const object = await root.open(SPEC_EX_FULL_ID);
      assert.throws(() => object.version('2' as unknown as number), TypeError);
      assert.throws(() => object.version(undefined as unknown as number), TypeError);
    });

    it('gives when each version was created as a Date', async () => {
      const object = await root.open(SPEC_EX_FULL_ID);
      const created = object.versions.get(2)!.createdAt;
      assert.ok(created instanceof Date);
      assert.strictEqual(created.toISOString(), '2018-02-02T02:02:02.000Z');
    });

    it('gives the message and user each version recorded', async () => {
      const object = await root.open(SPEC_EX_FULL_ID);
      const version = object.versions.get(1)!;
      assert.strictEqual(version.message, 'Initial import');
      assert.deepStrictEqual(version.user, { name: 'Alice', address: 'mailto:alice@example.com' });
    });

    it('lists the files of each version by logical path', async () => {
      const object = await root.open(SPEC_EX_FULL_ID);
      const paths = (number: number) => [...object.versions.get(number)!.files.keys()].sort();
      assert.deepStrictEqual(paths(1), ['empty.txt', 'foo/bar.xml', 'image.tiff']);
      assert.deepStrictEqual(paths(2), ['empty.txt', 'empty2.txt', 'foo/bar.xml']);
      assert.deepStrictEqual(paths(3), ['empty2.txt', 'foo/bar.xml', 'image.tiff']);
    });

    it('gives each file its logical path and its digest in the algorithm of the object', async () => {
      const object = await root.open(SPEC_EX_FULL_ID);
      const file = object.head.files.get('foo/bar.xml')!;
      assert.strictEqual(file.path, 'foo/bar.xml');
      assert.strictEqual(
        file.digest,
        '4d27c86b026ff709b02b05d126cfef7ec3aed5f83f5e98df7d7592f7a44bd1dc7f29509cff06b884158baa36a2bbeda11ab8a64b56585a70f5ce1fa96e26eb53',
      );
      assert.strictEqual(
        file.digest,
        createHash(object.digestAlgorithm)
          .update(await file.bytes())
          .digest('hex'),
      );
    });

    it('gives the same files each time they are asked for', async () => {
      const object = await root.open(SPEC_EX_FULL_ID);
      assert.strictEqual(object.head.files, object.head.files);
      assert.strictEqual(object.head.files.get('foo/bar.xml'), object.versions.get(3)!.files.get('foo/bar.xml'));
    });

    it('gives a file of a version by its logical path, however the path is spelled', async () => {
      const object = await root.open(SPEC_EX_FULL_ID);
      const version = object.version(2);
      for (const spelling of ['foo/bar.xml', './foo/bar.xml', 'foo//bar.xml', 'foo/bar.xml/']) {
        assert.strictEqual(version.file(spelling), version.files.get('foo/bar.xml'), spelling);
      }
    });

    it('gives the file as it was in that version, not as it is in the head', async () => {
      const object = await root.open(SPEC_EX_FULL_ID);
      assert.match(object.version(1).file('foo/bar.xml').digest, /^7dcc352f96c5/);
      assert.match(object.head.file('foo/bar.xml').digest, /^4d27c86b026f/);
      assert.strictEqual(await object.version(2).file('empty.txt').text(), '');
    });

    it('throws FILE_NOT_FOUND, naming the version, the object and the path, for a logical path with no file', async () => {
      const object = await root.open(SPEC_EX_FULL_ID);
      for (const [missing, logicalPath] of [
        ['foo', 'foo'],
        ['foo/', 'foo'],
        ['v1/content/empty.txt', 'v1/content/empty.txt'],
      ] as const) {
        assert.throws(() => object.head.file(missing), ocflError('FILE_NOT_FOUND', { objectId: SPEC_EX_FULL_ID, logicalPath }), missing);
      }
      assert.throws(() => object.head.file('empty.txt'), {
        message: `Version 3 of the object <${SPEC_EX_FULL_ID}> has no file at logical path "empty.txt".`,
      });
    });

    it('throws INVALID_LOGICAL_PATH for a logical path that is empty or leaves the object', async () => {
      const object = await root.open(SPEC_EX_FULL_ID);
      for (const invalid of ['', '.']) {
        assert.throws(() => object.head.file(invalid), ocflError('INVALID_LOGICAL_PATH', { objectId: SPEC_EX_FULL_ID, logicalPath: undefined }), invalid);
      }
      for (const invalid of ['/foo/bar.xml', '../foo/bar.xml', 'foo/../../bar.xml']) {
        assert.throws(() => object.head.file(invalid), ocflError('INVALID_LOGICAL_PATH', { objectId: SPEC_EX_FULL_ID, logicalPath: invalid }), invalid);
      }
    });

    it('has no file for a logical path the version does not have', async () => {
      const object = await root.open(SPEC_EX_FULL_ID);
      assert.strictEqual(object.head.files.get('empty.txt'), undefined);
      assert.strictEqual(object.head.files.get('v1/content/empty.txt'), undefined);
    });
  });

  it('has no message or user for a version that recorded none', async () => {
    const root = await newRoot();
    const objectRoot = await writeVersions(root.path, 'anonymous', [{ 'a.txt': 'abc' }]);
    await rewriteInventory(objectRoot, (inventory) => {
      delete inventory.versions!.v1!.message;
      delete inventory.versions!.v1!.user;
    });
    const { head } = await root.open('anonymous');
    assert.ok(!('message' in head));
    assert.ok(!('user' in head));
  });

  it('has no address for a user recorded without one', async () => {
    const root = await newRoot();
    const objectRoot = await writeVersions(root.path, 'no-address', [{ 'a.txt': 'abc' }]);
    await rewriteInventory(objectRoot, (inventory) => {
      inventory.versions!.v1!.user = { name: 'Alice' };
    });
    assert.deepStrictEqual((await root.open('no-address')).head.user, { name: 'Alice' });
  });

  it('numbers versions whose names are zero-padded', async () => {
    const root = await newRoot();
    const objectRoot = await writeVersions(root.path, 'padded', [{ 'a.txt': 'abc' }]);
    await fs.promises.rename(path.join(objectRoot, 'v1'), path.join(objectRoot, 'v0001'));
    await rewriteInventory(objectRoot, (inventory) => {
      inventory.versions = { v0001: inventory.versions!.v1! };
      inventory.head = 'v0001';
      inventory.manifest = { [DIGESTS_OF_ABC.sha512]: ['v0001/content/a.txt'] };
    });
    const object = await root.open('padded');
    assert.deepStrictEqual([...object.versions.keys()], [1]);
    assert.strictEqual(await object.head.files.get('a.txt')!.text(), 'abc');
  });

  it('opens an object whose inventory uses sha256', async () => {
    const root = await newRoot();
    await writeForeignObject(path.join(root.path, 'sha256-object'), 'sha256-object', { 'a.txt': 'abc' }, { digestAlgorithm: 'sha256' });
    const object = await root.open('sha256-object');
    assert.strictEqual(object.digestAlgorithm, 'sha256');
    const file = object.head.files.get('a.txt')!;
    assert.strictEqual(file.digest, DIGESTS_OF_ABC.sha256);
    assert.strictEqual(await file.text(), 'abc');
  });

  describe('OCFL version', () => {
    it('reports 1.1 for an object written in a 1.1 storage root', async () => {
      const root = await newRoot();
      await writeVersions(root.path, 'object-1.1', [{ 'a.txt': 'abc' }]);
      assert.strictEqual((await root.open('object-1.1')).ocflVersion, '1.1');
    });

    it('opens a 1.0 object in a 1.1 storage root and reports 1.0', async () => {
      const rootPath = path.join(tempdir, 'root-1.1-object-1.0');
      await writeStorageRoot(rootPath, '1.0');
      await writeVersions(rootPath, 'http://example.org/object-1.0', [{ 'a.txt': 'abc' }]);
      await fs.promises.rm(path.join(rootPath, '0=ocfl_1.0'));
      await writeFiles(rootPath, { '0=ocfl_1.1': 'ocfl_1.1\n' });

      const root = await openStorageRoot(rootPath);
      const object = await root.open('http://example.org/object-1.0');
      assert.strictEqual(root.ocflVersion, '1.1');
      assert.strictEqual(object.ocflVersion, '1.0');
      assert.strictEqual(await object.head.files.get('a.txt')!.text(), 'abc');
    });

    it('throws INVALID_OBJECT with E081 for a 1.1 object in a 1.0 storage root', async () => {
      const rootPath = path.join(tempdir, 'root-1.0-object-1.1');
      await writeStorageRoot(rootPath, '1.1');
      await writeVersions(rootPath, 'object-1.1', [{ 'a.txt': 'abc' }]);
      await fs.promises.rm(path.join(rootPath, '0=ocfl_1.1'));
      await writeFiles(rootPath, { '0=ocfl_1.0': 'ocfl_1.0\n' });

      const root = await openStorageRoot(rootPath);
      await assert.rejects(root.open('object-1.1'), ocflError('INVALID_OBJECT', 'E081'));
    });
  });

  describe('an id with no object', () => {
    it('throws OBJECT_NOT_FOUND when nothing is at the place of the id', async () => {
      const root = await newRoot();
      await assert.rejects(root.open('missing'), ocflError('OBJECT_NOT_FOUND'));
      await assert.rejects((await newRoot({ extensionName: HASHED })).open('missing'), ocflError('OBJECT_NOT_FOUND'));
    });

    it('throws OBJECT_NOT_FOUND for an empty directory', async () => {
      const root = await newRoot();
      await fs.promises.mkdir(path.join(root.path, 'empty'));
      await assert.rejects(root.open('empty'), ocflError('OBJECT_NOT_FOUND'));
    });

    it('throws OBJECT_ROOT_CONFLICT for a directory of files that are not an object', async () => {
      const root = await newRoot();
      await writeFiles(path.join(root.path, 'stray'), { 'notes.txt': 'not an object' });
      await assert.rejects(root.open('stray'), ocflError('OBJECT_ROOT_CONFLICT'));
    });

    it('throws OBJECT_NOT_FOUND for a directory of files that a writer finishes deleting while it looks', async () => {
      const root = await newRoot();
      const objectRoot = path.join(root.path, 'going');
      await writeFiles(objectRoot, { 'inventory.json.sha512': 'left by a remove' });
      const real = fs.promises.opendir;
      let opened = 0;
      const spy = mock.method(fs.promises, 'opendir', async (...args: Parameters<typeof real>) => {
        if (String(args[0]) === objectRoot && ++opened === 2) {
          await fs.promises.rm(objectRoot, { recursive: true });
        }
        return real.apply(fs.promises, args);
      });
      try {
        await assert.rejects(root.open('going'), ocflError('OBJECT_NOT_FOUND'));
      } finally {
        spy.mock.restore();
      }
      assert.strictEqual(opened, 2);
    });

    it('throws OBJECT_NOT_FOUND for a directory of files whose object another writer holds the lock of', async () => {
      const root = await newRoot();
      await writeFiles(path.join(root.path, 'creating'), { 'notes.txt': 'not yet an object' });
      await lockObject(root, 'creating');
      await assert.rejects(root.open('creating'), ocflError('OBJECT_NOT_FOUND'));
    });

    it('throws INVALID_OBJECT with E063 for a directory with an object declaration but no inventory', async () => {
      const root = await newRoot();
      const objectRoot = await writeVersions(root.path, 'no-inventory', [{ 'a.txt': 'abc' }]);
      await fs.promises.rm(path.join(objectRoot, 'inventory.json'));
      await assert.rejects(root.open('no-inventory'), ocflError('INVALID_OBJECT', 'E063'));
    });

    it('passes on a file system error from looking for the object declaration', async () => {
      const root = await newRoot();
      const objectRoot = path.join(root.path, 'unreadable-declaration');
      await fs.promises.mkdir(objectRoot);
      await withFsFailure(
        'readFile',
        (file) => path.dirname(file) === objectRoot && path.basename(file).startsWith('0='),
        () => assert.rejects(root.open('unreadable-declaration'), (error: NodeJS.ErrnoException) => error.code === 'EACCES' && error.name === 'Error'),
        'EACCES',
      );
    });

    it('throws OBJECT_ROOT_CONFLICT when the place of the id is a file, or below one', async () => {
      const root = await newRoot({ extensionName: PATH_DIRECT });
      await writeFiles(root.path, { 'a-file': 'not an object', 'b/x/__object__': 'not an object' });
      await assert.rejects(root.open('b:x'), ocflError('OBJECT_ROOT_CONFLICT'));
      await assert.rejects(root.open('a-file:x'), ocflError('OBJECT_ROOT_CONFLICT'));
      await assert.rejects(root.open('a-file:x/below'), ocflError('OBJECT_ROOT_CONFLICT'));
    });

    it('throws OBJECT_NOT_FOUND for an id with a segment too long to be the name of a directory', async () => {
      const root = await newRoot({ extensionName: PATH_DIRECT });
      await assert.rejects(root.open(`urn:${'x'.repeat(300)}`), ocflError('OBJECT_NOT_FOUND'));
    });

    it('throws OBJECT_NOT_FOUND for an id whose path is too long for the file system', async () => {
      const root = await newRoot({ extensionName: PATH_DIRECT });
      await assert.rejects(root.open(`urn:${Array(20).fill('x'.repeat(250)).join('/')}`), ocflError('OBJECT_NOT_FOUND'));
    });
  });

  describe('a damaged object', () => {
    let root: StorageRoot;
    before(async () => {
      root = await newRoot();
    });

    /** A one-file object whose inventory, and matching sidecar, is rewritten by `corrupt` */
    const damaged = async (id: string, corrupt: Parameters<typeof rewriteInventory>[1]) => {
      const objectRoot = await writeVersions(root.path, id, [{ 'a.txt': 'abc' }]);
      await rewriteInventory(objectRoot, corrupt);
      return objectRoot;
    };
    const invalid = (ocflCode?: string) => (error: OcflError) =>
      ocflError('INVALID_OBJECT', ocflCode)(error) && (ocflCode !== undefined || error.ocflCode === undefined);

    const corruptions: [problem: string, ocflCode: string, corrupt: Parameters<typeof rewriteInventory>[1]][] = [
      [
        'a head that is not one of its versions',
        'E040',
        (inventory) => {
          inventory.head = 'v2';
        },
      ],
      [
        'an empty head',
        'E040',
        (inventory) => {
          inventory.head = '';
        },
      ],
      [
        'no head',
        'E036',
        (inventory) => {
          delete inventory.head;
        },
      ],
      [
        'an empty id',
        'E036',
        (inventory) => {
          inventory.id = '';
        },
      ],
      [
        'no id',
        'E036',
        (inventory) => {
          delete inventory.id;
        },
      ],
      [
        'no versions',
        'E040',
        (inventory) => {
          delete inventory.versions;
        },
      ],
      [
        'a state digest that is not in the manifest',
        'E050',
        (inventory) => {
          inventory.manifest = {};
        },
      ],
      [
        'a state digest the manifest lists with no content paths',
        'E050',
        (inventory) => {
          inventory.manifest = Object.fromEntries(Object.keys(inventory.manifest!).map((digest) => [digest, []]));
        },
      ],
      [
        'a state digest that is only an inherited property of the manifest',
        'E050',
        (inventory) => {
          inventory.versions!.v1!.state = { constructor: ['a.txt'] };
        },
      ],
      [
        'a fixity block that is not an object',
        'E111',
        (inventory) => {
          inventory.fixity = ['md5'] as never;
        },
      ],
      [
        'a fixity block whose algorithm does not map digests to content paths',
        'E057',
        (inventory) => {
          inventory.fixity = { md5: { abc: 5 } } as never;
        },
      ],
      [
        'a fixity block with no digests for an algorithm',
        'E057',
        (inventory) => {
          inventory.fixity = { md5: null } as never;
        },
      ],
      [
        'a head that is not a string',
        'E040',
        (inventory) => {
          inventory.head = ['v1'] as never;
        },
      ],
      [
        'a head that is not its latest version',
        'E040',
        (inventory) => {
          inventory.versions!.v2 = inventory.versions!.v1!;
        },
      ],
      [
        'a created time that is not a date',
        'E049',
        (inventory) => {
          inventory.versions!.v1!.created = 'yesterday';
        },
      ],
      [
        'a created time that is a number',
        'E049',
        (inventory) => {
          inventory.versions!.v1!.created = 12 as never;
        },
      ],
      ...(
        [
          ['E099', '../../outside'],
          ['E099', 'v1/content/../../../outside'],
          ['E099', 'v1/./content/a.txt'],
          ['E099', 'v1/content//a.txt'],
          ['E100', '/etc/passwd'],
          ['E100', 'v1/content/a.txt/'],
        ] as const
      ).map(([ocflCode, contentPath]): (typeof corruptions)[number] => [
        `the content path ${contentPath}`,
        ocflCode,
        (inventory) => {
          inventory.manifest = { [DIGESTS_OF_ABC.sha512]: [contentPath] };
        },
      ]),
      ...(
        [
          ['E052', '../../etc/cron.d/job'],
          ['E052', 'a/./b.txt'],
          ['E052', 'a//b.txt'],
          ['E052', ''],
          ['E053', '/etc/passwd'],
          ['E053', 'a.txt/'],
        ] as const
      ).map(([ocflCode, logicalPath]): (typeof corruptions)[number] => [
        `the logical path "${logicalPath}"`,
        ocflCode,
        (inventory) => {
          inventory.versions!.v1!.state = { [DIGESTS_OF_ABC.sha512]: [logicalPath] };
        },
      ]),
      ...(
        [
          ['E017', 'a/b'],
          ['E018', '.'],
          ['E018', '..'],
        ] as const
      ).map(([ocflCode, contentDirectory]): (typeof corruptions)[number] => [
        `the contentDirectory ${contentDirectory}`,
        ocflCode,
        (inventory) => {
          inventory.contentDirectory = contentDirectory;
        },
      ]),
      ...(
        [
          ['E009', 'versions that start at v2', ['v2', 'v3']],
          ['E010', 'a gap in its versions', ['v1', 'v2', 'v4']],
          ['E011', 'zero-padded versions and one that is not', ['v1', 'v02']],
          ['E011', 'zero-padded versions up to one that has outgrown the padding', ['v08', 'v09', 'v10']],
          ['E012', 'zero-padded versions of different widths', ['v01', 'v002']],
        ] as const
      ).map(([ocflCode, problem, names]): (typeof corruptions)[number] => [
        problem,
        ocflCode,
        (inventory) => {
          const v1 = inventory.versions!.v1!;
          inventory.versions = Object.fromEntries(names.map((name) => [name, v1]));
          inventory.head = names.at(-1)!;
        },
      ]),
      ...['../v1', 'v0', 'v1a', '1'].map((name): (typeof corruptions)[number] => [
        `the version name ${name}`,
        'E104',
        (inventory) => {
          inventory.versions = { [name]: inventory.versions!.v1! };
          inventory.head = name;
        },
      ]),
    ];

    for (const [index, [problem, ocflCode, corrupt]] of corruptions.entries()) {
      it(`throws INVALID_OBJECT with ${ocflCode}, at the inventory's path, for an inventory with ${problem}`, async () => {
        const objectRoot = await damaged(`corrupt-${index}`, corrupt);
        const error = await rejection(root.open(`corrupt-${index}`));
        assert.ok(invalid(ocflCode)(error), `${error.code} ${error.ocflCode}: ${error.message}`);
        assert.ok(error.message.includes(` At ${path.join(objectRoot, 'inventory.json')}`), error.message);
      });
    }

    it('throws INVALID_OBJECT with E052 for a logical path that only an earlier version has', async () => {
      const objectRoot = await writeVersions(root.path, 'earlier-version', [{ 'a.txt': 'abc' }, { 'b.txt': 'abc' }]);
      await rewriteInventory(objectRoot, (inventory) => {
        inventory.versions!.v1!.state = { [DIGESTS_OF_ABC.sha512]: ['../a.txt'] };
      });
      await assert.rejects(root.open('earlier-version'), invalid('E052'));
    });

    for (const [problem, logicalPaths] of [
      ['a logical path that is the directory of another', ['a', 'a/b/c.txt']],
      ['the same logical path twice', ['a.txt', 'a.txt']],
    ] as const) {
      it(`throws INVALID_OBJECT with E095 for a version with ${problem}`, async () => {
        const id = `conflict-${problem.replaceAll(' ', '-')}`;
        await damaged(id, (inventory) => {
          inventory.versions!.v1!.state = { [DIGESTS_OF_ABC.sha512]: [...logicalPaths] };
        });
        await assert.rejects(root.open(id), invalid('E095'));
      });
    }

    it('throws INVALID_OBJECT with E095 for the same logical path under two digests', async () => {
      const objectRoot = await writeVersions(root.path, 'two-digests', [{ 'a.txt': 'abc', 'b.txt': 'xyz' }]);
      await rewriteInventory(objectRoot, (inventory) => {
        const state = inventory.versions!.v1!.state;
        for (const paths of Object.values(state)) {
          paths[0] = 'same.txt';
        }
      });
      await assert.rejects(root.open('two-digests'), invalid('E095'));
    });

    it('throws INVALID_OBJECT with E095 for conflicting logical paths that only an earlier version has', async () => {
      const objectRoot = await writeVersions(root.path, 'earlier-conflict', [{ 'a.txt': 'abc' }, { 'b.txt': 'abc' }]);
      await rewriteInventory(objectRoot, (inventory) => {
        inventory.versions!.v1!.state = { [DIGESTS_OF_ABC.sha512]: ['a', 'a/b'] };
      });
      await assert.rejects(root.open('earlier-conflict'), invalid('E095'));
    });

    it('opens an object with logical paths that share a prefix but not a directory', async () => {
      await damaged('shared-prefix', (inventory) => {
        inventory.versions!.v1!.state = { [DIGESTS_OF_ABC.sha512]: ['a', 'ab/c', 'a.txt'] };
      });
      const object = await root.open('shared-prefix');
      assert.deepStrictEqual([...object.head.files.keys()].sort(), ['a', 'a.txt', 'ab/c']);
    });

    it('opens an object whose logical paths have dots in their names', async () => {
      await damaged('dotted-names', (inventory) => {
        inventory.versions!.v1!.state = { [DIGESTS_OF_ABC.sha512]: ['.hidden', 'a..b', 'c/...'] };
      });
      const object = await root.open('dotted-names');
      assert.deepStrictEqual([...object.head.files.keys()].sort(), ['.hidden', 'a..b', 'c/...']);
    });

    it('says in its message which rule is broken, where and how', async () => {
      await damaged('broken-rule', (inventory) => {
        inventory.head = 'v2';
      });
      await assert.rejects(root.open('broken-rule'), (error: OcflError) => {
        assert.ok(invalid('E040')(error));
        assert.match(
          error.message,
          /^E040: \[head\] MUST be the version directory name with the highest version number\. At .*inventory\.json, in the object <broken-rule> \(head "v2" isn't in versions\)$/,
        );
        return true;
      });
    });

    it('throws INVALID_OBJECT with E011 for an inventory with two versions of the same number', async () => {
      await damaged('same-number', (inventory) => {
        inventory.versions!.v01 = inventory.versions!.v1!;
      });
      await assert.rejects(root.open('same-number'), invalid('E011'));
    });

    for (const [ocflCode, problem, state] of [
      ['E048', 'no state', undefined],
      ['E050', 'a state that is a list', ['a.txt']],
      ['E050', 'a state whose logical paths are a string', { [DIGESTS_OF_ABC.sha512]: 'x/y' }],
    ] as const) {
      it(`throws INVALID_OBJECT with ${ocflCode} for an inventory with a version that has ${problem}`, async () => {
        const id = `state-${problem.replaceAll(' ', '-')}`;
        await damaged(id, (inventory) => {
          (inventory.versions!.v1 as { state?: unknown }).state = state;
        });
        await assert.rejects(root.open(id), invalid(ocflCode));
      });
    }

    it('throws INVALID_OBJECT with the SyntaxError as its cause for an inventory that is not JSON', async () => {
      const objectRoot = await writeVersions(root.path, 'not-json', [{ 'a.txt': 'abc' }]);
      await writeFiles(objectRoot, { 'inventory.json': '{ "id": ' });
      await assert.rejects(root.open('not-json'), (error: OcflError) => invalid('E033')(error) && error.cause instanceof SyntaxError);
    });

    for (const [name, content] of [
      ['null', 'null'],
      ['a list', '[]'],
      ['a string', '"inventory"'],
    ] as const) {
      it(`throws INVALID_OBJECT with E033 for an inventory that is ${name}`, async () => {
        const id = `shape-${name.replaceAll(' ', '-')}`;
        const objectRoot = await writeVersions(root.path, id, [{ 'a.txt': 'abc' }]);
        await writeInventory(objectRoot, content);
        await assert.rejects(
          root.open(id),
          (error: OcflError) => invalid('E033')(error) && / At \S+inventory\.json \(not a JSON object\)$/.test(error.message),
        );
      });
    }

    it('throws INVALID_OBJECT for an inventory that is an object with no manifest', async () => {
      const objectRoot = await writeVersions(root.path, 'shape-no-manifest', [{ 'a.txt': 'abc' }]);
      await writeInventory(objectRoot, JSON.stringify({ id: 'x', head: 'v1', digestAlgorithm: 'sha512', versions: {} }));
      await assert.rejects(root.open('shape-no-manifest'), ocflError('INVALID_OBJECT'));
    });

    /** A one-file object whose root inventory no longer matches its sidecar, or the inventory of its head version */
    const tampered = async (id: string) => {
      const objectRoot = await writeVersions(root.path, id, [{ 'a.txt': 'abc' }]);
      const file = path.join(objectRoot, 'inventory.json');
      await fs.promises.writeFile(file, (await fs.promises.readFile(file, 'utf8')).replace(`"${id}"`, `"${id}" `));
      return objectRoot;
    };

    it('throws INVALID_OBJECT with E058 for a changed inventory with no sidecar', async () => {
      const objectRoot = await tampered('no-sidecar');
      await fs.promises.rm(path.join(objectRoot, 'inventory.json.sha512'));
      await assert.rejects(root.open('no-sidecar'), invalid('E058'));
    });

    it('throws INVALID_OBJECT with E060 for a changed inventory whose sidecar records no digest', async () => {
      const objectRoot = await tampered('empty-sidecar');
      await writeFiles(objectRoot, { 'inventory.json.sha512': '' });
      await assert.rejects(root.open('empty-sidecar'), invalid('E060'));
    });

    it('throws INVALID_OBJECT with E060 for an inventory changed after its sidecar was written', async () => {
      await tampered('tampered');
      await assert.rejects(root.open('tampered'), invalid('E060'));
    });

    for (const digestAlgorithm of ['md5', 'SHA512', 'nope', 5]) {
      it(`throws INVALID_OBJECT with E025 for an inventory with the digest algorithm ${digestAlgorithm}`, async () => {
        const id = `algorithm-${digestAlgorithm}`;
        const objectRoot = await writeVersions(root.path, id, [{ 'a.txt': 'abc' }]);
        const file = path.join(objectRoot, 'inventory.json');
        const content = JSON.stringify({ ...JSON.parse(await fs.promises.readFile(file, 'utf8')), digestAlgorithm });
        await writeFiles(objectRoot, { 'inventory.json': content });
        await assert.rejects(root.open(id), invalid('E025'));
      });
    }

    it('throws INVALID_OBJECT with E003 for a directory with an inventory but no object declaration', async () => {
      const objectRoot = await writeVersions(root.path, 'undeclared', [{ 'a.txt': 'abc' }]);
      await fs.promises.rm(path.join(objectRoot, '0=ocfl_object_1.1'));
      await assert.rejects(root.open('undeclared'), invalid('E003'));
    });

    for (const [problem, contents] of [
      ['valid contents', 'ocfl_object_1.0\n'],
      ['the wrong contents', 'wrong\n'],
    ] as const) {
      it(`throws INVALID_OBJECT with E003 for an object with a second object declaration with ${problem}`, async () => {
        const id = `two-declarations-${problem.replaceAll(' ', '-')}`;
        const objectRoot = await writeVersions(root.path, id, [{ 'a.txt': 'abc' }]);
        await writeFiles(objectRoot, { '0=ocfl_object_1.0': contents });
        await assert.rejects(root.open(id), invalid('E003'));
      });
    }

    it('throws INVALID_OBJECT with E007 for an object declaration with the wrong contents', async () => {
      const objectRoot = await writeVersions(root.path, 'misdeclared', [{ 'a.txt': 'abc' }]);
      await writeFiles(objectRoot, { '0=ocfl_object_1.1': 'wrong\n' });
      await assert.rejects(root.open('misdeclared'), invalid('E007'));
    });

    /** A path-direct storage root holding the objects `ids`, and then at `outer` an object another tool wrote where the layout puts none */
    const holdingForeignOuter = async (...ids: string[]) => {
      const nesting = await newRoot({ extensionName: PATH_DIRECT });
      for (const id of [...ids, 'other:x']) {
        await writeVersions(nesting.path, id, [{ 'a.txt': 'abc' }]);
      }
      await fs.promises.cp(path.join(nesting.path, 'other', 'x', '__object__'), path.join(nesting.path, 'outer'), { recursive: true });
      return nesting;
    };

    it('throws INVALID_OBJECT with E082 for an object nested inside another object', async () => {
      const nesting = await holdingForeignOuter('outer:deep/inner');
      await assert.rejects(nesting.open('outer:deep/inner'), invalid('E082'));
    });

    it('throws OBJECT_NOT_FOUND for an id that would be nested inside another object but has no object', async () => {
      const nesting = await holdingForeignOuter();
      await assert.rejects(nesting.open('outer:inner'), ocflError('OBJECT_NOT_FOUND'));
    });

    it('passes on a file system error from reading the inventory', async () => {
      const objectRoot = await writeVersions(root.path, 'unreadable', [{ 'a.txt': 'abc' }]);
      await withFsFailure(
        'open',
        path.join(objectRoot, 'inventory.json'),
        () => assert.rejects(root.open('unreadable'), (error: NodeJS.ErrnoException) => error.code === 'EACCES' && error.name === 'Error'),
        'EACCES',
      );
    });
  });

  describe('an id that does not belong where it maps', () => {
    const notFound = ocflError('OBJECT_NOT_FOUND');

    for (const id of ['urn:../x', 'urn:a/../../x', 'urn:a/./b', 'extensions:foo']) {
      it(`throws OBJECT_NOT_FOUND for the path-direct id ${id}`, async () => {
        const root = await newRoot({ extensionName: PATH_DIRECT });
        await assert.rejects(root.open(id), notFound);
      });
    }

    it("throws OBJECT_NOT_FOUND whose cause is the layout's ID_INCOMPATIBLE_WITH_LAYOUT", async () => {
      const root = await newRoot({ extensionName: PATH_DIRECT });
      const error = await rejection(root.open('urn:a/../b'), 'OBJECT_NOT_FOUND');
      assert.match(error.message, /storage layout can't place this id/);
      assert.ok(ocflError('ID_INCOMPATIBLE_WITH_LAYOUT')(error.cause));
    });

    it('throws OBJECT_NOT_FOUND for an id the layout maps into the extensions directory', async () => {
      const root = await newRoot({ extensionName: PATH_DIRECT });
      await assert.rejects(root.open('extensions:ocfl-js-workspace/an-object'), notFound);
      await assert.rejects(root.open('Extensions:an-object'), notFound);
    });

    it('throws OBJECT_NOT_FOUND for an id a layout maps to the extensions directory in another case', async () => {
      const root = await newRoot(FLAT);
      const error = await rejection(root.open('EXTENSIONS'), 'OBJECT_NOT_FOUND');
      assert.ok(ocflError('ID_INCOMPATIBLE_WITH_LAYOUT')(error.cause));
      assert.match((error.cause as Error).message, /maps to "EXTENSIONS", which can't hold an object/);
    });

    it('gives has() false and unfinishedWrite() undefined for an id the layout maps outside the storage root or into extensions', async () => {
      const root = await newRoot({ extensionName: PATH_DIRECT });
      for (const id of ['urn:../x', 'urn:a/../../x', 'extensions:foo', 'extensions:ocfl-js-workspace/an-object', 'Extensions:an-object']) {
        assert.strictEqual(await root.has(id), false, id);
        assert.strictEqual(await root.unfinishedWrite(id), undefined, id);
      }
    });

    it('does not open an object outside the storage root', async () => {
      const parent = path.join(tempdir, 'parent-of-root');
      const root = await createStorageRoot(path.join(parent, 'storage'), { layout: FLAT });
      const outside = await createStorageRoot(path.join(parent, 'outside'), { layout: FLAT });
      await writeVersions(outside.path, 'x', [{ 'a.txt': 'abc' }]);
      await assert.rejects(root.open('../outside/x'), notFound);
    });

    it('throws OBJECT_ROOT_CONFLICT, with no ocflCode, when the directory of the id holds an object with another id', async () => {
      const root = await newRoot({ extensionName: PATH_DIRECT });
      await writeVersions(root.path, 'https://example.org/shared', [{ 'a.txt': 'abc' }]);
      const error = await rejection(root.open('https://example.org/shared/'), 'OBJECT_ROOT_CONFLICT');
      assert.strictEqual(error.ocflCode, undefined);
      assert.strictEqual((await root.open('https://example.org/shared')).id, 'https://example.org/shared');
    });
  });
});
