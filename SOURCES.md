# Sources and provenance

The [README source inventory](README.md#sources-and-attribution) lists the
upstream project, vendored code, bundled dependencies and external references
with their role and revision where available. This page records how the
distributed files map to those sources.

## Original project and adaptations

Codex-on-Crack-Plus is based on Ethan Rogers's [Codex on Crack 2.2.2+codex.20261002](https://github.com/ethanplusai/codex-on-crack/commit/9dee6ca9aaa73e0008123eff872871e88b94a12a).
The pinned tree supplies the Codex skills, orchestration, panel, documentation
and [Astra Flash Orchestrator 1.2.0 legacy package](https://github.com/ethanplusai/codex-on-crack/tree/9dee6ca9aaa73e0008123eff872871e88b94a12a/legacy/astra-flash-orchestrator).
The original copyright notice and MIT terms are in [LICENSE](LICENSE) and
the [legacy license](legacy/astra-flash-orchestrator/LICENSE).

This distribution adds Windows path and CLI support, explicit Sonnet model
selection, protected companion reviews, and panel approval binding to visual
evidence. The upstream project and release history are available at
[ethanplusai/codex-on-crack](https://github.com/ethanplusai/codex-on-crack).

## Vendored TOML parser

The core configuration helpers use JavaScript from the `dist/` directory of
[smol-toml 1.8.0](https://github.com/squirrelchat/smol-toml/tree/6d0f4774700c40ce8b5794934eb771870a9a93d3).
The files and the BSD-3-Clause notice from Squirrel Chat et al. are in the
[vendored directory](plugins/codex-on-crack/skills/crack/scripts/lib/vendor/smol-toml/).
The original text is in the [vendored LICENSE](plugins/codex-on-crack/skills/crack/scripts/lib/vendor/smol-toml/LICENSE).

## Portable panel build

The [panel build](panel/scripts/build.mjs) bundles the dependencies listed in
the [README dependency table](README.md#bundled-panel-dependencies). It also
copies the OpenAI MCP Extensions stylesheet into the embedded App. The
[lockfile](panel/package-lock.json) records the exact npm versions, archive
locations, integrity hashes and complete development dependency tree.

The [panel third-party notices](panel/THIRD_PARTY_NOTICES.md) preserve full
copyright and license notices and link each package to its original source
revision and published npm metadata. They are also bundled with the installed
panel.

- `@cfworker/json-schema@4.1.1` omits its license file from the npm archive.
  Its [license at the npm release's recorded source commit](https://github.com/cfworker/cfworker/blob/5409fdc2bd144f68e8b28c61c71fcb16600000a6/LICENSE.md)
  supplies the MIT text and Jeremy Danyow's notice.
- The [MCP Apps 1.7.5 license](https://github.com/modelcontextprotocol/ext-apps/blob/92f46a574568a3ddac7600343b7d3c4c4ed7b588/LICENSE)
  documents the transition to Apache-2.0 and the continued MIT licensing
  of other contributions. The full license file records both. The panel
  bundle uses code from that release.
- The `@openai/mcp-extensions@0.2.1` npm license matches the
  [TypeScript LICENSE at the release source revision](https://github.com/openai/mcp-extensions/blob/36f8b38df179144b44d157133bbc5f7c6e353ace/typescript/LICENSE).
- The OpenAI extension also bundles MCP protocol schemas from
  [`@modelcontextprotocol/core@2.4.0`](https://github.com/modelcontextprotocol/typescript-sdk/tree/951fe5603a7ec0b2dcb6a0b95d92cd86f93ad9e5/packages/core).
  npm declares Apache-2.0. The shipped
  [LICENSE](https://github.com/modelcontextprotocol/typescript-sdk/blob/951fe5603a7ec0b2dcb6a0b95d92cd86f93ad9e5/LICENSE)
  also preserves MIT terms for earlier contributions that have not been
  relicensed. Both license texts are included in the panel notices.

## Integration and design references

The [README reference list](README.md#integration-and-design-references)
credits the vendor interfaces and the design methods behind the distribution.
The Codex, Claude Code, Antigravity, Docker, model-provider and OpenCode
documentation describes the host tools used by the workflows. The Codex
Router, Superpowers, GSD Core, Compound Engineering and oh-my-codex references
describe interoperability or prior art. The legacy package has its own
[source notes](legacy/astra-flash-orchestrator/SOURCES.md).

The Windows fixture probe and junction controls use the documented link types
in the [Node.js 24 filesystem API](https://nodejs.org/download/release/v24.22.0/docs/api/fs.html#fssymlinksynctarget-path-type)
and the permission model in [Windows CreateSymbolicLinkW](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-createsymboliclinkw).
These sources were checked on 2026-12-08.

When updating a dependency, verify the published license and any notices at
the new version, review the actual panel build inputs, and update the
README and panel notices together. Check the [contributor guide](CONTRIBUTING.md)
for build and packaging checks.

## CoC+ artwork

The project owner supplied and approved the replacement banner as “Neon Codex on Crack Plus banner.png” on 2026-12-08. The panel and README use the same original banner across themes. The three icon PNGs were supplied as Gemini artwork and remain byte-identical to the approved v1.2 inputs. The v1.2 ICO combines the two hexagon sources at the approved sizes. The owner selected the darker teal version for the light browser theme. That PNG was rendered from the approved minimal icon using the preview's brightness and saturation settings.

- [banner_coc_plus.png](panel/assets/brand/banner_coc_plus.png) · SHA-256 `b931c8d7944977022ece7a8bf15ea208bb77717b2af90b8e16e1c6e9aeaeecf3`
- [icon_hexagon_minimal_coc_plus.png](panel/assets/brand/icon_hexagon_minimal_coc_plus.png) · SHA-256 `45ea4e99e1204da5a471199a449175209f30a93d50992ce50d5aa36074becf60`
- [icon_hexagon_minimal_coc_plus_light.png](panel/assets/brand/icon_hexagon_minimal_coc_plus_light.png) · SHA-256 `36fb9bd8843e4c69cc6e466628a356185c52909ad19c587a6165326c73b99889`
- [icon_hexagon_coc_plus.png](panel/assets/brand/icon_hexagon_coc_plus.png) · SHA-256 `c8e5787055c3ae831c544f4c839506bb62b0cf840eee2f8787c7adb15ecd2ca7`
- [icon_squircle_coc_plus.png](panel/assets/brand/icon_squircle_coc_plus.png) · SHA-256 `d308c1f3bcdb30291ee4a7a29c204d88f0f23510a1e372350f6d7a98c66355b4`
- [CoC_Plus_v1.2.ico](panel/assets/brand/CoC_Plus_v1.2.ico) · SHA-256 `e8f3ccd6f366a7c390437c04c84f5adc24ea596caab086fe059ba4667d030ec2`
