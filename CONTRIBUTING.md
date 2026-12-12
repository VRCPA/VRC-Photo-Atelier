| **English** | [日本語](./CONTRIBUTING.ja.md) | [简体中文](./CONTRIBUTING.zh-CN.md) |

# Contributing to VRC Photo Atelier

Thank you for your interest in **VRC Photo Atelier (VRCPA)**! Whether you are reporting bugs, sharing suggestions, improving translations, updating documentation, or submitting code fixes and new features, your contributions are warmly welcome.

Before getting started, please take two minutes to read through the guidelines below to save yourself time.

---

## Ways to Contribute

- **Bug Reports & Suggestions**: Open an issue on [GitHub Issues](https://github.com/VRCPA/VRC-Photo-Atelier/issues) or join our [Discord community](https://discord.gg/zJNsnX5q7Q). Please search existing discussions before posting.
  - For **bug reports**, please include: your OS and version (Windows / macOS and chip architecture), VRCPA version, steps to reproduce, expected vs. actual behavior, and any relevant screenshots or error messages.
  - For **larger changes or new features**: please open an issue or discuss your plan on Discord first to align on direction before writing code.
- **Translations & Localization**: All app translations (UI copy, Electron native dialogs, and built-in guide content) live in unified JSON bundles under [locales/](./locales/) (`en.json`, `ja.json`, `zh.json`, `zh-Hant.json`), registered in [locales/meta.json](./locales/meta.json); documentation lives in `docs/`. Native-speaker polish, missing-key fixes, and new languages are always appreciated.
- **Code Fixes, Features & Tests**: Fix bugs, improve performance, or add unit and desktop tests.

---

## Hard Rules (Must Follow)

1. **Strict Compliance with VRChat Terms of Service (ToS)**
   - Code that modifies, injects into, hooks, or tampers with the VRChat client is strictly prohibited, as is any feature that bypasses official restrictions.
   - Interaction with VRChat is strictly limited to the officially supported **OSC / OSCQuery** protocol, standard **Spout** texture sharing, and reading/writing local screenshot files.
2. **Local-First & Non-Destructive Editing**
   - Users' original screenshot files must **never be modified or overwritten**; all editing parameters must be stored in `.vrcpa` sidecar files alongside the originals while maintaining backward compatibility with older `.vrcpa` files.
   - Never upload photos or private data to external servers without explicit user consent; any new or modified MCP / AI tools must preserve individual tool toggles, Privacy Cover, and secondary confirmation for sensitive actions (such as Live Cam control).
3. **Open-Source Licensing & Third-Party Asset Compliance**
   - This project's source code is licensed under [GPL-3.0-or-later](./LICENSE).
   - **Do not commit AI model weights, WASM runtime binaries, or images/fonts without clear licensing directly to the repository.**
   - If you introduce new third-party dependencies, models, or assets, ensure license compatibility and update [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) and `licenses/` accordingly.

---

## Local Development Setup

### Requirements

- **Node.js 22+**
- **Windows 10 / 11** recommended (Live Cam / Spout / VirtualLens2 debugging is Windows-only)

### Common Commands

```bash
git clone https://github.com/VRCPA/VRC-Photo-Atelier.git
cd VRC-Photo-Atelier

npm install              # Install dependencies
npm run fetch-assets     # Download base AI models and copy WASM runtimes (not committed to Git)
npm run app              # Build and launch the Electron desktop app
```

Other helpful development commands:

| Command | Description |
| --- | --- |
| `npm run dev` | Start only the frontend Vite dev server (`http://localhost:5173`) for quick UI work; workspace, saving, and export require the desktop app |
| `npm run sandbox` | Launch the desktop app with an isolated config directory (`tmp/env/`) without touching your everyday settings |
| `npm run sandbox:fresh` | Reset the sandbox and launch, ideal for testing first-run onboarding and optional model downloads |
| `npm test` | Run pure Node unit tests |
| `npm run test:desktop` | Run Electron desktop integration and rendering tests |
| `npm run dist` | Build the Windows installer (output to `release/`) |

### Directory Overview

```text
electron/          Electron main process, IPC, library indexer, MCP server, LiveCam (OSC/Spout)
src/engine/        WebGL linear-light rendering pipeline, shaders, geometry transforms, image decoding
src/ai/            Local AI segmentation models, ONNX Worker, optional model management
src/components/    UI components, modals, and feature panels
locales/           Unified JSON localization bundles (ui, electron dialogs, built-in guide) and meta.json
src/i18n/          Frontend i18n loader and formatting helpers
src/guide/         Built-in manual structure, anchors, and interactive tour definitions (copy lives in locales/)
src/settings/      Application settings management
scripts/           Asset manifest fetching, automated tests, and build helper scripts
docs/              Feature guides and development documentation
```

---

## Pre-PR Checklist

Please branch off `master` for each feature or fix, and run the same checks as CI before opening a Pull Request:

```bash
node scripts/check-release-version.mjs
npx tsc -b
node scripts/gen-test-luts.mjs
npm test
npx vite build
```

If your changes affect desktop interactions, WebGL rendering, Live Cam, masking, Personal Card, or Comic Panels, please also run the relevant desktop tests (e.g. `npm run test:desktop` or a single suite via `node scripts/run-tests.mjs --desktop <test-name>`).

Please also make sure:
- **Keep each PR focused**: avoid mixing unrelated formatting changes or broad refactors into feature/fix PRs.
- **Keep translations in sync**: when adding or changing UI, Electron dialog, or built-in guide copy, update all locale JSON files under `locales/` (`en.json`, `ja.json`, `zh.json`, `zh-Hant.json`) together (note any languages you are unsure about in the PR).
  - **Adding a new language**:
    1. Copy `locales/en.json` to `locales/<locale>.json` and translate the `ui`, `electron`, and `guide` sections.
    2. Register the locale metadata (`code`, `native`, `english`, `tag`, `shadowbanLanguage`) in `locales/meta.json` — Electron native dialogs (`electron/l10n.cjs`) and AI shadowban prompts (`electron/shadowban.cjs`) pick it up automatically.
    3. Register the new JSON import and add its code to the `Locale` union type in `src/i18n/bundles.ts` (which feeds `src/i18n/index.ts`, `src/settings/settings.ts`, and `src/guide/catalog.ts`).
    4. Update non-translatable platform/UI config if needed: Electron packaging locales (`build.electronLanguages` in `package.json`), language-specific font stacks (`src/styles/theme.css` and `src/styles/screens.css`), and optional copy-length/month assertions (`scripts/test-guide-catalog.cjs` and `scripts/test-i18n.cjs`). (Guide structure/behavior remains in `src/guide/content/*.ts` and does not need edits for a new language.)
- **Describe your changes clearly**: explain what changed, why, and how you verified it; attach screenshots or recordings for UI changes.
- **AI-assisted coding**: using AI tools to assist with coding is allowed, but please make sure you have personally reviewed and tested your changes locally before submitting. Do not submit unverified bulk-generated code.

---

## License & Contributor Attribution

- By submitting a Pull Request to this repository, you agree that your contributions will be licensed under [GPL-3.0-or-later](./LICENSE).
- Once your PR is merged into `master`, your GitHub account will be automatically synced during release builds via [scripts/sync-contributors.mjs](./scripts/sync-contributors.mjs) and displayed in the Contributors list under `Settings -> About`.

---

## Additional Notice

Participating in the development of this project requires your agreement to the following:

- To make it easier for VRChat players who have not used GitHub to download this software, you allow [sukiromu52](https://github.com/sukiromu52) to publish the latest version of this software on their personal BOOTH shop page. It will be published for free, and the release may include code you modified.
