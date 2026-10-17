# Privacy

mcp-pin collects no personal data. It has no accounts, no telemetry, no analytics and no tracking cookies.

## The command-line tool, the proxy and the plugin

- **What stays on your machine.** Pins, approvals, the lockfile and logs are written under `~/.mcp-pin` (or `MCP_PIN_HOME`), or in your project when you run `mcp-pin lock`. Nothing from them is uploaded.
- **`mcp-pin share`** reads that log and those pins and writes a card (PNG and SVG) and a Markdown snippet into a folder you choose (`./mcp-pin-share` by default). It makes no network request. The card names the server and the changed tools with their change labels unless you pass `--redact` (no server name or id) or `--redact-tools` (no server, tool or field names). Posting it is up to you.
- **`mcp-pin digest`** reads the same files, and `./mcp-pin.lock` if there is one, and writes nothing.
- **`mcp-pin badge`** prints Markdown and, with `--local` or `--ci --write`, writes one file into your project. The badge image URLs reveal this much: `https://mcp-pin.gautamkhosla.com/badge/pinned.svg` is the same fixed file for every project and carries nothing about yours; when a README is read, GitHub's image proxy or the reader's browser requests it from the site below. A `--local` badge is loaded from your own repository. The `--ci` badge is GitHub's status image for your own workflow, at a URL that contains your repository name.
- **The Claude Code plugin.** Its SessionStart check reads `~/.claude.json` and `.mcp.json` to list servers that run without mcp-pin. It makes no network request and only prints the server names in your session.
- **Network requests mcp-pin makes, and only these:**
  - `mcp-pin lookup` and `mcp-pin digest` fetch the public log summary from `https://mcp-pin.gautamkhosla.com/api/servers.json`. The request is a plain GET with a user agent that names the command and its version; it carries no identifier and no information about your servers, and the matching happens on your machine. `mcp-pin digest --offline` skips it. `lookup` reads your local pins, which creates `~/.mcp-pin` (private folder) if it does not exist yet.
  - The GitHub Action (`action/`) reads and writes one pull request comment through the GitHub API, with the workflow token.
  - Package pinning (`lock`) asks the npm registry (`registry.npmjs.org`, or the registry you configured) or PyPI (`pypi.org`) for the version and digest of the package you pinned.
  - MCP servers you run through the proxy talk to whatever they talk to. mcp-pin passes their traffic through and does not send it anywhere else.
- `npx` downloads mcp-pin itself from npm. npm's own privacy policy covers that.

## The website

mcp-pin.gautamkhosla.com is a static site on Cloudflare Pages. It sets no cookies, loads nothing from third parties and runs no analytics. Its Content Security Policy also blocks Cloudflare's optional analytics beacon. Cloudflare, as the host, processes request data such as IP addresses to serve and protect the site, under [Cloudflare's privacy policy](https://www.cloudflare.com/privacypolicy/).

The public log on the site lists public MCP servers and their published tool definitions. It contains nothing about the people who use mcp-pin. Drift of the week and its cards are built from that log alone. A request for the static badge (`/badge/pinned.svg`) is served like any other file on the site: nothing counts it.

## Contact

Questions: open an issue at https://github.com/GautamTalksDev/mcp-pin/issues. For anything private, use GitHub's private reporting described in [SECURITY.md](SECURITY.md).

Last updated: 12 October 2026.
