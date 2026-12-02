import assert from 'node:assert';
import { describe, it } from 'node:test';
import { createLayout } from '../src/layouts/index.ts';

const NAME = '000N-path-direct-storage-layout';
const incompatible = { name: 'OcflError', code: 'ID_INCOMPATIBLE_WITH_LAYOUT' };
const configured = (params: Record<string, unknown> = {}) => createLayout({ extensionName: NAME, ...params });

describe('the 000N path direct layout', () => {
  it('maps the ids of the extension spec example 1', () => {
    const layout = configured();
    const cases: [string, string][] = [
      ['arcp://name,corpus-a', 'arcp_name_corpus-a/__object__'],
      ['arcp://name,corpus-a/item-1', 'arcp_name_corpus-a/item-1/__object__'],
      ['arcp://name,doi10.25910%2Fjkwy-wk76/InteractiveDiscourse/6375', 'arcp_name_doi10.25910%2Fjkwy-wk76/InteractiveDiscourse/6375/__object__'],
      ['arcp://name,smith,jones/letters', 'arcp_name_smith,jones/letters/__object__'],
      ['arcp://name,corpus;v2/item', 'arcp_name_corpus;v2/item/__object__'],
      ['arcp://ni,sha-256;f4OxZX_x_FO5LcGBSKHWXfwtSx-j1ncoSt3SABJtkGk/', 'arcp_ni_sha-256/f4OxZX_x_FO5LcGBSKHWXfwtSx-j1ncoSt3SABJtkGk/__object__'],
      ['ARCP://name,AuTS/Item', 'arcp_name_AuTS/Item/__object__'],
      ['HTTPS://Example.COM/a/B.c', 'https_example.com/a/B.c/__object__'],
      ['https://doi.org/10.3897/rio.8.e93937', 'https_doi.org/10.3897/rio.8.e93937/__object__'],
      ['https://bücher.example/a', 'https_bücher.example/a/__object__'],
      ['file:///data/a/b', 'file/data/a/b/__object__'],
      ['file://temp/a/b', 'file_temp/a/b/__object__'],
      ['urn:isbn:9780141036144', 'urn/isbn:9780141036144/__object__'],
    ];
    for (const [id, objectRoot] of cases) {
      assert.strictEqual(layout.map(id), objectRoot, id);
    }
  });

  it('maps the ids of the extension spec example 2, appending the suffix as written', () => {
    const layout = configured({ suffix: '.object' });
    const cases: [string, string][] = [
      ['https://example.org/a', 'https_example.org/a.object'],
      ['https://example.org/a/b', 'https_example.org/a/b.object'],
      ['https://example.org/a/b/c', 'https_example.org/a/b/c.object'],
    ];
    for (const [id, objectRoot] of cases) {
      assert.strictEqual(layout.map(id), objectRoot, id);
    }
    assert.throws(() => layout.map('https://example.org/a/b.object/c'), incompatible);
  });

  it('refuses an id when a directory above its object root ends with the suffix, ignoring ASCII case', () => {
    const cases: [Record<string, unknown>, string][] = [
      [{}, 'https://example.org/a/__object__/b'],
      [{}, 'https://example.org/a/__OBJECT__'],
      [{ suffix: '.object' }, 'https://example.org/a.OBJECT/b'],
    ];
    for (const [params, id] of cases) {
      assert.throws(() => configured(params).map(id), incompatible, `${JSON.stringify(params)} ${id}`);
    }
  });

  it('maps an id whose directories hold the suffix only as part of a name', () => {
    assert.strictEqual(configured().map('https://example.org/x__object__/b'), 'https_example.org/x__object__/b/__object__');
    assert.strictEqual(configured().map('arcp://name,__object__/b'), 'arcp_name___object__/b/__object__');
    assert.strictEqual(configured({ suffix: '.object' }).map('https://example.org/a/b.object'), 'https_example.org/a/b.object.object');
  });

  it('takes a suffix of / and a name, or a name alone, from A–Z a–z 0–9 . _ -', () => {
    for (const suffix of ['/__object__', '.object', '/x', 'x', '_obj-1', '/a.b', '-']) {
      assert.doesNotThrow(() => configured({ suffix }), suffix);
    }
  });

  it('refuses a suffix outside the extension spec constraints', () => {
    for (const suffix of ['', '/', '//x', '/x/y', 'x/', '/.object', 'obj.', '/obj.', '.', '/a b', 'é', '/x\\y', '%41']) {
      assert.throws(() => configured({ suffix }), TypeError, JSON.stringify(suffix));
    }
  });

  it('refuses the ids of the extension spec example 3', () => {
    const layout = configured();
    for (const id of [
      'a/b/c',
      'C:\\data\\x',
      'https://example.org/a%2',
      'https://example.org/a%2fb',
      'https://example.org/a?v=1',
      'https://example.org:8080/a',
      'https://example.org/a//b',
      'https://example.org/a/../b',
      'arcp://name,/a',
      'urn:',
      'ocfl://layout.json',
      'https://example.org/cafe\u0301',
      `arcp://name,${'a'.repeat(251)}`,
      'https://example.org/a/__object__/b',
    ]) {
      assert.throws(() => layout.map(id), incompatible, JSON.stringify(id));
    }
  });

  const refusals: [rule: string, ids: string[]][] = [
    ['is not a URI', ['', ':x', '1a:b', '-a:b', '//example.org/a', '/a/b', 'a']],
    ['is not valid Unicode', ['https://example.org/a\uD800', 'https://example.org/a\uDC00', 'urn:\uDE00x', 'https://ex\uD83D.org/a']],
    [
      'has a character RFC 3986 does not allow',
      ['https://example.org/a b', 'https://example.org/a"b', 'https://example.org/<a>', 'https://example.org/a^b', 'https://example.org/a`b'],
    ],
    [
      'has more disallowed characters',
      ['https://example.org/{a}', 'https://example.org/a|b', 'https://example.org/a\u0000', 'https://example.org/a\u001f', 'https://example.org/a\u007f'],
    ],
    ['has [ or ] outside the host', ['https://example.org/a[1]', 'urn:a]']],
    ['has a malformed %', ['https://example.org/%', 'https://example.org/%G1', 'https://ex%2.org/a']],
    [
      'has a lower-case or unreserved percent escape',
      [
        'https://example.org/%2e',
        'https://example.org/%41',
        'https://example.org/%2E',
        'https://example.org/%7E',
        'https://example.org/%5F',
        'arcp://name,a%2db',
      ],
    ],
    ['has a query or fragment, even an empty one', ['https://example.org/a?', 'https://example.org/a#', 'https://example.org/a#x', 'urn:a?b']],
    ['has userinfo, a port or an IP-literal host', ['https://u@example.org/a', 'https://example.org:/a', 'https://[::1]/a', 'https://@/a']],
    ['has an inner empty segment', ['https://example.org//a', 'https://example.org/a//', 'https://example.org//', 'file:////a', 'urn:a//b', 'urn://h//']],
    [
      'has a . or .. segment',
      ['https://example.org/./a', 'https://example.org/a/..', 'urn:..', 'urn:.', 'file:///a/./b', 'arcp://ni,sha-256;..', 'arcp://ni,sha-256;.'],
    ],
    [
      'has an empty arcp prefix value',
      ['arcp://uuid,/a', 'arcp://NAME,/a', 'arcp://ni,', 'arcp://ni,sha-256', 'arcp://ni,sha-256;', 'arcp://ni,;abc', 'arcp://Ni,;abc'],
    ],
    ['has no host and no path', ['urn:', 'arcp://', 'file:///', 'file://', 'urn:/', 'x:/']],
    ['starts with a reserved storage root name', ['extensions:a', 'EXTENSIONS:a', 'ocfl://x', 'OCFL://x', 'ocfl://_x']],
    ['is not in NFC', ['https://example.org/A\u030a', 'arcp://name,e\u0301']],
    [
      'has an object root segment over 255 bytes',
      [`https://example.org/${'x'.repeat(256)}`, `https://example.org/${'é'.repeat(128)}`, `https://${'x'.repeat(250)}.org/a`],
    ],
  ];
  for (const [rule, ids] of refusals) {
    it(`refuses an id that ${rule}`, () => {
      const layout = configured();
      for (const id of ids) {
        assert.throws(() => layout.map(id), incompatible, JSON.stringify(id));
      }
    });
  }

  it('maps ids that only come close to an error rule', () => {
    const layout = configured();
    const cases: [string, string][] = [
      ['https://example.org/%2F', 'https_example.org/%2F/__object__'],
      ['https://example.org/%C3%A9', 'https_example.org/%C3%A9/__object__'],
      ['https://Ex%C3%A9.org/a', 'https_ex%c3%a9.org/a/__object__'],
      ['https://example.org/a/', 'https_example.org/a/__object__'],
      ['https://example.org/...', 'https_example.org/.../__object__'],
      ['https://example.org/.a', 'https_example.org/.a/__object__'],
      ['file:/data/x', 'file/data/x/__object__'],
      ['file:data/x', 'file/data/x/__object__'],
      ['urn:a', 'urn/a/__object__'],
      ['arcp://foo,bar;baz/a', 'arcp_foo,bar;baz/a/__object__'],
      ['arcp://ni,sha-256;a;b', 'arcp_ni_sha-256/a;b/__object__'],
      ['arcp://NI,Sha-256;Ab', 'arcp_NI_Sha-256/Ab/__object__'],
      ['arcp://uuid,a,b', 'arcp_uuid_a,b/__object__'],
      ['https://name,x/a', 'https_name,x/a/__object__'],
      ['ocflx:a', 'ocflx/a/__object__'],
      ['ocfl:_x', 'ocfl/_x/__object__'],
      ['arcp://ni,..;x/a', 'arcp_ni_../x/a/__object__'],
      ['extension:a', 'extension/a/__object__'],
      ['https://example.org/caf\u00e9', 'https_example.org/caf\u00e9/__object__'],
      ['urn:a:b@c', 'urn/a:b@c/__object__'],
      ['https://example.org/a:b', 'https_example.org/a:b/__object__'],
      ['urn:x\u{1F600}', 'urn/x\u{1F600}/__object__'],
      [`https://example.org/${'x'.repeat(255)}`, `https_example.org/${'x'.repeat(255)}/__object__`],
      ['arcp://name,ocfl_x', 'arcp_name_ocfl_x/__object__'],
    ];
    for (const [id, objectRoot] of cases) {
      assert.strictEqual(layout.map(id), objectRoot, JSON.stringify(id));
    }
  });
});
