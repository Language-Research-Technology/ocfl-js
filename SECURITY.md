# Security policy

## Reporting a vulnerability

Report vulnerabilities privately through GitHub: on the repository's **Security** tab, choose **Report a vulnerability** ([direct link](https://github.com/Language-Research-Technology/ocfl-js/security/advisories/new)). Only you, the maintainers and anyone they invite to the advisory can see it.

Don't open a public issue or pull request for a vulnerability, and don't discuss it publicly until a fix is released.

Include the version of `@ocfl/ocfl-fs` and Node.js you're using, what an attacker can do, and the steps or code to reproduce it.

## Supported versions

Fixes are released in the next 1.x version, under the `latest` dist-tag.

| Version       | Gets fixes |
| ------------- | ---------- |
| 1.x           | Yes        |
| 0.4 and older | No         |

To upgrade from 0.x, see [Upgrading from 0.x](https://language-research-technology.github.io/ocfl-js/guides/upgrading-from-0-x/).

## Scope

The library trusts the filesystem it runs on. Symbolic links inside a storage root aren't supported, and the library doesn't look for them: what happens if one is there isn't defined, and today a process that can write to the storage root can use one to make the library read, write or delete outside it. That isn't a vulnerability: keep write access to the storage root limited to trusted processes.
