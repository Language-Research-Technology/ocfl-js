import { OCFL_CONSTANTS } from '../constants.ts';
import { hasOverlongSegment, MAX_NAME_BYTES } from '../file-system.ts';
import { BuiltInLayout, type OcflExtensionConfig } from './built-in-layout.ts';

/** Object roots at the path spelled by their id, which must be a URI, mapped as the draft OCFL extension `NNNN-uri-direct-storage-layout` does. */
export interface PathDirectLayoutConfig {
  /** Name of the layout's OCFL extension. */
  extensionName: '000N-path-direct-storage-layout';
  /**
   * Appended, as written, to the path mapped from the id: `/` and a name adds a directory, a name alone extends the last one.
   * The name uses only `A–Z a–z 0–9 . _ -` and doesn't end with `.`, nor start with `.` after `/`. Defaults to `/__object__`.
   */
  suffix?: string;
}

const DEFAULT_CONFIG: Required<Omit<PathDirectLayoutConfig, 'extensionName'>> = {
  suffix: '/__object__',
};

const NAME = '000N-path-direct-storage-layout';

const DOCUMENTATION = `# ${NAME}

A local storage layout extension used by the ocfl-js library (@ocfl/ocfl-fs). It is not a registered OCFL extension.
It maps identifiers as the draft OCFL community extension \`NNNN-uri-direct-storage-layout\` does,
and takes that extension's registered name once it has one.

Every identifier is a URI, and the parts of each are mapped directly to a multi-level path under the storage root,
so the storage hierarchy reads like the identifiers.

## Parameters

Set in \`extensions/${NAME}/config.json\`. A parameter left out takes its default.

| Parameter | Type | Default | Meaning |
| --- | --- | --- | --- |
| \`suffix\` | string | \`${DEFAULT_CONFIG.suffix}\` | Appended, as written, to the path mapped from the identifier to give the object root path. With a leading \`/\` it adds a directory (\`/__object__\`: \`a/b/__object__\`); without one it extends the last directory name (\`.object\`: \`a/b.object\`). It marks the object root, so one identifier can be the start of another without one object being inside another. |

\`suffix\` is either \`/\` followed by a name, or a name alone. The name is not empty, uses only \`A\`–\`Z\`, \`a\`–\`z\`, \`0\`–\`9\`, \`.\`, \`_\` and \`-\`,
doesn't end with \`.\`, and after a leading \`/\` doesn't start with \`.\`.

## Mapping

Only these steps apply: the identifier isn't percent-encoded or decoded, converted with IDNA, or stripped of dot segments.
A segment is a part of a path between \`/\` characters; a leading \`/\` doesn't start an empty segment.

1. Split the identifier into its scheme, authority (the host) and path with the regular expression in RFC 3986 Appendix B.
2. Lower-case the scheme. Lower-casing changes only the ASCII letters \`A\`–\`Z\`. \`file\` is an ordinary scheme.
3. If the scheme is \`http\`, \`https\`, \`ws\`, \`wss\` or \`ftp\`, lower-case the host, including the hex digits of any percent escape. Every other host keeps its case.
4. If the scheme is \`arcp\` and the host starts with \`name,\`, \`uuid,\` or \`ni,\` (matched ASCII case-insensitively), replace the \`,\` ending the prefix with \`_\`,
   and for \`ni,\` replace the first \`;\` with \`/\`. Every other \`,\` and \`;\` is kept.
5. Start the path with the scheme, \`_\` and the host, or with the scheme alone if there is no host or it is empty.
6. Remove the leading \`/\` and one trailing \`/\` from the identifier's path. If anything is left, append \`/\` and the rest, as written.
7. Append \`suffix\`, as written.

## Errors

An identifier is refused, and the object isn't stored, if:

1. it doesn't start with a scheme and \`:\`, so it isn't a URI;
2. it isn't valid Unicode (for example, it contains a lone surrogate);
3. it has a character RFC 3986 doesn't allow: space, \`"\`, \`<\`, \`>\`, \`\\\`, \`^\`, \`\` \` \`\`, \`{\`, \`|\`, \`}\`, \`[\`, \`]\` or an ASCII control character (U+0000–U+001F or U+007F); non-ASCII characters are allowed;
4. it has a \`%\` not followed by two hexadecimal digits;
5. it has a percent escape with lower-case hexadecimal digits, or one that encodes an unreserved character (\`%41\`, \`%2E\`);
6. it has a query or a fragment, even an empty one;
7. its authority has userinfo, a port (even an empty one) or an IP-literal host;
8. its path has an empty segment, other than the one a single trailing \`/\` leaves;
9. a segment of its object root path is \`.\` or \`..\`, including one made from an \`arcp\` \`ni,\` host;
10. its scheme is \`arcp\` and its host is \`name,\` or \`uuid,\` with nothing after it, or starts with \`ni,\` without a non-empty hash algorithm, \`;\` and non-empty hash value;
11. it has no host, or an empty one, and nothing is left of its path after step 6 (\`urn:\`, \`arcp://\`, \`file:///\`);
12. the first segment of its object root path is \`extensions\` or starts with \`ocfl_\`, compared ASCII case-insensitively;
13. it isn't in Unicode Normalization Form C;
14. a segment of its object root path is longer than ${MAX_NAME_BYTES} bytes in UTF-8;
15. the path of a directory above its object root ends with \`suffix\`, compared ASCII case-insensitively (\`https://example.org/a/__object__/b\`): that directory could be another identifier's object root.

## Examples

With the default parameters:

| Identifier | Object root |
| --- | --- |
| \`arcp://name,corpus-a/item-1\` | \`arcp_name_corpus-a/item-1/__object__\` |
| \`arcp://ni,sha-256;f4OxZX/\` | \`arcp_ni_sha-256/f4OxZX/__object__\` |
| \`HTTPS://Example.COM/a/B.c\` | \`https_example.com/a/B.c/__object__\` |
| \`file:///data/a/b\` | \`file/data/a/b/__object__\` |
| \`urn:isbn:9780141036144\` | \`urn/isbn:9780141036144/__object__\` |
`;

const APPENDIX_B = /^(?:([^:/?#]+):)?(?:\/\/([^/?#]*))?([^?#]*)(\?[^#]*)?(#.*)?$/su;
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: RFC 3986 disallows control characters, so the pattern must name them
const DISALLOWED = /[ "<>\\^`{|}[\]\u0000-\u001f\u007f]/u;
const PERCENT = /%(.?.?)/gsu;
const UNRESERVED = /^[A-Za-z0-9._~-]$/;
const { EXTENSIONS_DIR, STORAGE_ROOT_DECLARATION_PREFIX } = OCFL_CONSTANTS;
const DNS_SCHEMES = new Set(['http', 'https', 'ws', 'wss', 'ftp']);

const asciiLower = (s: string) => s.replace(/[A-Z]+/g, (c) => c.toLowerCase());

export class PathDirectStorageLayout extends BuiltInLayout<typeof DEFAULT_CONFIG> {
  readonly name: typeof NAME = NAME;
  readonly description = 'OCFL object identifiers are used directly as the path.';
  override readonly documentation: string = DOCUMENTATION;
  /** The suffix lower-cased and followed by `/`: where a directory above the object root would end with the suffix */
  readonly #suffixAbove: string;

  constructor(config?: OcflExtensionConfig) {
    super(config, DEFAULT_CONFIG);
    const { suffix } = this.parameters;
    const name = /^\/?([A-Za-z0-9._-]+)$/.exec(suffix)?.[1];
    if (name === undefined || name.endsWith('.') || (suffix.startsWith('/') && name.startsWith('.'))) {
      throw new TypeError(
        `The suffix '${suffix}' must be / and a name, or a name alone, using only A-Z a-z 0-9 . _ -, not ending with . nor starting with . after /.`,
      );
    }
    this.#suffixAbove = `${asciiLower(suffix)}/`;
  }

  map(id: string): string {
    const refuse = (reason: string) => this.incompatibleId(id, reason);
    if (!SCHEME.test(id)) {
      throw refuse('it is not a URI: it does not start with a scheme and :');
    }
    if (!id.isWellFormed()) {
      throw refuse('it is not valid Unicode: it has a lone surrogate');
    }
    const disallowed = DISALLOWED.exec(id)?.[0];
    if (disallowed !== undefined) {
      throw refuse(`it has the character ${JSON.stringify(disallowed)}, which a URI does not allow`);
    }
    for (const [percentEscape, hex = ''] of id.matchAll(PERCENT)) {
      if (!/^[0-9A-Fa-f]{2}$/.test(hex)) {
        throw refuse(`it has a % not followed by two hexadecimal digits`);
      }
      if (/[a-f]/.test(hex) || UNRESERVED.test(String.fromCharCode(Number.parseInt(hex, 16)))) {
        throw refuse(`the percent escape ${percentEscape} has lower-case hexadecimal digits or encodes an unreserved character`);
      }
    }
    if (/[?#]/.test(id)) {
      throw refuse('it has a query or a fragment');
    }
    if (id !== id.normalize('NFC')) {
      throw refuse('it is not in Unicode Normalization Form C');
    }
    // Every group is optional, so the pattern matches any string
    const [, rawScheme = '', rawHost, rawPath = ''] = APPENDIX_B.exec(id) as RegExpExecArray;
    const scheme = asciiLower(rawScheme);
    let host = rawHost ?? '';
    if (/[@:]/.test(host)) {
      throw refuse('its authority has userinfo or a port');
    }
    if (DNS_SCHEMES.has(scheme)) {
      host = asciiLower(host);
    }
    if (scheme === 'arcp') {
      host = arcpHost(host, refuse);
    }
    const pathSegments = rawPath.replace(/^\//, '').split('/');
    // Only the last segment may be empty: that is a trailing /, or no path at all
    if (pathSegments.slice(0, -1).includes('')) {
      throw refuse('its path has an empty segment');
    }
    const path = pathSegments.join('/').replace(/\/$/, '');
    if (host === '' && path === '') {
      throw refuse('it has neither a host nor a path');
    }
    const head = host === '' ? scheme : `${scheme}_${host}`;
    const { suffix } = this.parameters;
    const objectRoot = `${path === '' ? head : `${head}/${path}`}${suffix}`;
    const rootSegments = objectRoot.split('/');
    if (rootSegments.some((segment) => segment === '.' || segment === '..')) {
      throw refuse('its object root path has a . or .. segment');
    }
    const [first = ''] = rootSegments;
    const foldedFirst = asciiLower(first);
    if (foldedFirst === EXTENSIONS_DIR || foldedFirst.startsWith(STORAGE_ROOT_DECLARATION_PREFIX)) {
      throw refuse(`its object root path starts with '${first}', a name OCFL reserves in the storage root`);
    }
    if (hasOverlongSegment(objectRoot)) {
      throw refuse(`its object root path has a segment longer than ${MAX_NAME_BYTES} bytes in UTF-8`);
    }
    if (asciiLower(objectRoot).includes(this.#suffixAbove)) {
      throw refuse(`a directory above its object root ends with '${suffix}', so it could be another object's root`);
    }
    return objectRoot;
  }
}

/**
 * An arcp host with its `name,`, `uuid,` or `ni,` prefix rewritten as a path
 * @throws what `refuse` gives if the prefix has no value, or `ni,` lacks an algorithm or a hash value
 */
function arcpHost(host: string, refuse: (reason: string) => Error): string {
  const prefix = /^(name|uuid|ni),/i.exec(host)?.[1];
  if (prefix === undefined) {
    return host;
  }
  const value = host.slice(prefix.length + 1);
  if (asciiLower(prefix) !== 'ni') {
    if (value === '') {
      throw refuse(`its arcp host has nothing after '${prefix},'`);
    }
    return `${prefix}_${value}`;
  }
  const semicolon = value.indexOf(';');
  if (semicolon < 1 || semicolon === value.length - 1) {
    throw refuse(`its arcp host has no hash algorithm, ; and hash value after '${prefix},'`);
  }
  return `${prefix}_${value.slice(0, semicolon)}/${value.slice(semicolon + 1)}`;
}
