# The path-direct storage layout maps ids as the URI direct extension does

## Context

`000N-path-direct-storage-layout` is the library's own storage layout. It maps an object id to an object root spelled by the id, so a storage root can be browsed by id. Every LDaCA consumer configures it, and production storage roots declare it in `ocfl_layout.json`.

Its name imitates a registered OCFL extension: `000N` stands where a registered extension has its number. It isn't registered, so OCFL validators warn about it. The draft OCFL community extension `NNNN-uri-direct-storage-layout` specifies the same kind of mapping for ids that are URIs, and is to be proposed upstream with this library as a working implementation.

The object root it gives each id is state on disk for every OCFL object in those storage roots. The library finds an object only by mapping its id again, so a mapping that gave an existing id a different object root would lose that object. A scan of LDaCA's storage roots found that every production and dev object's root is where the extension's mapping puts it, with no id the extension refuses and no two ids sharing an object root.

## Decision

- **The mapping is the extension's.** The layout follows the procedure and error rules of `NNNN-uri-direct-storage-layout`, and only those. It splits the id with the regular expression of RFC 3986 Appendix B rather than a URL parser, so nothing else normalises it: no IDNA, no percent-encoding or decoding, no dot-segment removal. An id that is not a URI, or that breaks an error rule, is refused with `ID_INCOMPATIBLE_WITH_LAYOUT`.
- **Its only parameter is the extension's `suffix`.** A `config.json` with any other parameter is refused (ADR 0007).
- **The name stays `000N-path-direct-storage-layout`** until the extension is registered, so existing storage roots open unchanged. Once it has a number, the layout takes the registered name.
- **No storage layout nests object roots.** Path-direct ends every object root with `suffix` and refuses an id when a directory above its object root ends with `suffix`. `0002-flat-direct-storage-layout` maps every id to one segment, and the hashed storage layouts map every id to the same depth.
- **Object root conflicts are detected.** The extension makes the check optional; the library refuses an object root holding an object with another id with `OBJECT_ROOT_CONFLICT`.
- **The layout tests pin the extension's examples**, an id for each error rule, and ids that come close to a rule without breaking it.

## Consequences

- Validators warn about the name until the layout is renamed.
- Ids that are not URIs, such as `collection/item`, can't be stored with this layout. Nor can URIs with a query, a fragment, userinfo, a port, a lower-case percent escape or another form the extension refuses.
- The mapping doesn't depend on Node's URL parser, so a Node release can't change it.
- Ids that share an object root can't both be stored: `https://example.org/a` and `https://example.org/a/`; ids with no host whose paths differ only by a leading `/`, such as `urn:a` and `urn:/a`, or `file:///data/x`, `file:/data/x` and `file:data/x`; `arcp://name,x` and `arcp://name_x`; and, on a case-insensitive file system, ids that differ only in case. Once one is created, `open` and `purge` refuse the other with `OBJECT_ROOT_CONFLICT`, `has` gives `true` because it doesn't read the inventory, and `create` refuses it with `OBJECT_EXISTS`.
- Because no object root is inside another, an object's workspace directory is never inside another's (ADR 0003).
- Changing the mapping away from the extension's contradicts this decision and needs a new ADR first.
