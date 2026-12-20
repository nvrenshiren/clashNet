<img src="src-tauri/icons/128x128.png" alt="" width="72" height="72">

# Flux · 逐科流光

[简体中文](README.md) · [Latest release](https://github.com/nvrenshiren/clashNet/releases/latest) · [Builds](https://github.com/nvrenshiren/clashNet/actions)

Flux (逐科流光) is a desktop proxy client by whzhuke for Windows, macOS and Linux. Import a profile, switch the system proxy and inspect active connections and live traffic in one window.

The repository retains the name `clashNet`. Rust and Tauri 2 manage profiles and background processes, Mihomo handles traffic and React renders the interface.

[Choose a package for your platform](#installation) · [Third-party notices](docs/third-party.md)

![Flux network overview with live traffic and active connections (sample data)](docs/preview-light.png)

| Dark appearance | Subscription profiles |
| --- | --- |
| ![Dark mode](docs/preview-dark.png) | ![Profiles](docs/preview-profiles.png) |

## Features

- Rule, global and direct proxy modes, system proxy controls and TUN configuration.
- Subscription conversion, rule sets, configuration overrides and optional sing-box, Xray and V2Ray sessions.
- Live local traffic metrics, connection inspection, node tests, tray residency and backups.
- Light and dark themes, configurable layout and signed updates via GitHub Releases.

## Installation

Choose the package for your operating system and architecture on the [release page](https://github.com/nvrenshiren/clashNet/releases/latest).

| Platform | Packages |
| --- | --- |
| Windows x64 | NSIS setup (WebView2 required) |
| macOS Apple Silicon (ARM64) | DMG |
| Linux x64 | DEB or AppImage |

Starting with 0.4.4 the app is called Flux (逐科流光). Quit the previous version from the tray before upgrading. Flux keeps the existing data directory and supports older backups and subscription links. Check shortcuts and login items after upgrading because the executable name has changed.

The default mixed HTTP/SOCKS5 port is 17890 on localhost. System proxy and TUN require explicit activation. Closing the window keeps the client running in the tray by default.

On Windows from 0.4.5 onward, launch Flux normally and turn on TUN in the overview. Approve the Windows UAC prompt to run the bundled Mihomo core for that session. The desktop window keeps its normal privileges. Canceling leaves existing connections intact. Switching TUN on or off briefly interrupts connections. Turning it off restores the previously selected core. No persistent privileged service is installed.

## Development

Install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/), Rust stable, Node.js 26, pnpm 11.25.0 and curl.

```sh
pnpm install --frozen-lockfile
pnpm desktop
```

`pnpm dev` starts the demonstration UI. `pnpm release` builds a versioned binary locally. GitHub Actions builds the supported platforms and publishes signed release assets and a single update manifest when a new stable version reaches main.

The [Chinese README](README.md) contains detailed usage instructions. See the [contribution and release guide](CONTRIBUTING.md), [verification record](docs/verification.md) and [third-party notices](docs/third-party.md) for current support and release prerequisites. The client is licensed under the [MIT License](LICENSE). See the [code signing policy](docs/code-signing.md) and [privacy policy](docs/privacy.md).
