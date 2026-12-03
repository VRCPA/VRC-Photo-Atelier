<div align="center">

# <img src="./build/icon.png" width="64" height="64" alt="VRC Photo Atelier"> VRC Photo Atelier

[![GitHub release](https://img.shields.io/github/release/VRCPA/VRC-Photo-Atelier.svg)](https://github.com/VRCPA/VRC-Photo-Atelier/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/VRCPA/VRC-Photo-Atelier/total?color=6451f1)](https://github.com/VRCPA/VRC-Photo-Atelier/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/VRCPA/VRC-Photo-Atelier/ci.yml?branch=master&label=CI)](https://github.com/VRCPA/VRC-Photo-Atelier/actions/workflows/ci.yml)
[![License: GPL-3.0](https://img.shields.io/github/license/VRCPA/VRC-Photo-Atelier?color=blue)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS-lightgrey)](https://github.com/VRCPA/VRC-Photo-Atelier/releases/latest)
[![Discord](https://img.shields.io/badge/discord-join-7289DA?logo=discord&logoColor=white)](https://discord.gg/zJNsnX5q7Q)

| **English** | [日本語](./README.ja.md) | [简体中文](./README.zh-CN.md) |

VRC Photo Atelier (VRCPA) is an open-source desktop photo editing and creative workbench built for VRChat photographers. It performs linear-light color grading, AI mask retouching, and photo management locally, with deep integration for VRChat album metadata, LUT export (with Unity support), comic layout, and VirtualLens2-compatible real-time camera streaming. Full-workflow MCP integration is supported, subject to confirming the usage instructions.

This software is developed to make it easier for VRChat players to edit their own photos and streamline the workflow—achieving: software/in-game camera control -> automatic photo import -> quick editing -> exporting and sharing to social platforms.

<a href="https://glama.ai/mcp/servers/VRCPA/VRC-Photo-Atelier">
  <img width="380" height="200" src="https://glama.ai/mcp/servers/VRCPA/VRC-Photo-Atelier/badge" alt="VRC Photo Atelier MCP server" />
</a>



# Getting Started

You can download the latest installer [here](https://github.com/VRCPA/VRC-Photo-Atelier/releases/latest):

- **Windows**: Download and run `VRCPA-Setup-<version>.exe`
- **macOS**: Download `VRCPA-<version>-mac-arm64.dmg` (Apple Silicon) or `VRCPA-<version>-mac-x64.dmg` (Intel) depending on your chip

After the first launch, you can download optional local AI models on demand under `Settings -> Extra features` (subject/background segmentation, sky/landscape segmentation, detailed face parsing, etc.), and check for new versions under `Settings -> About`.



# Features

<div align="left">

- Local Photo Editing
  - Built on a WebGL linear-light rendering pipeline, providing temperature/tint, exposure, highlights/shadows, whites/blacks, texture/clarity/dehaze, vibrance, parametric & point tone curves, an 8-channel HSL Color Mixer, 3-way Color Grading, and one-click Auto Tone, along with local AI masking, local retouching, and further fine-grained color adjustments.
  - All editing parameters are saved in a `.vrcpa` sidecar file in the same directory as the original image. Original screenshots are never modified, allowing lossless revert, split-screen comparison, or cross-device migration at any time.
- Automatic VRChat Photo Library Organization
  - Automatically locates the default or custom VRChat screenshot folder, supports scheduled auto-sync and manual import, and uses a local index for fast browsing, filtering, and star-rating management of your in-game photos.
  - Locally parses VRChat's built-in XMP metadata as well as world name, World ID, photographer, players in the shot, and capture time written by **VRCX**.
  - Note: This feature requires enabling photo metadata in VRChat, or installing [VRCX](https://github.com/vrcx-team/VRCX) for more detailed data!
- Preset Management, `.cube` LUT Import & Unity / OBS Export
  - Import and manage `.json` presets and 1D/3D `.cube` LUTs with adjustable preset strength; `.vrcpa` files automatically embed any referenced LUT data.
  - Export your color grading with one click as a universal `.cube` LUT (ready for OBS and similar software), or as a **Unity 2D lookup texture (PNG)** for VRChat worlds (Built-in + Post Processing Stack v2 LDR). See the [LUT Import & Export Guide](./docs/lut.en.md) for details. This means you can dial in the exact colors you want in VRCPA and quickly apply them to your VRChat world!
- Live Cam Streaming & VirtualLens2 Remote Control (Windows only, optional)
  - Once enabled under `Settings -> Extra features -> VirtualLens2 Mode`, VRCPA receives the live in-game camera feed on the desktop via standard OSC / OSCQuery and Spout texture sharing, with real-time WebGL color grading preview.
  - Supports 6-axis camera rig control, World Lock, click-to-focus on the preview, 9 camera position bookmarks, composition guides (rule of thirds / golden ratio / golden spiral, etc.) / level indicator / focus peaking, plus a visual keyframe & Bézier speed-curve camera motion player.
  - After triggering the shutter, it automatically tracks and imports the captured photo into the Library while preserving the live grading, with an option to jump straight into editing after shooting.
  - See the [Live Cam Guide](./docs/livecam.md) and the companion Unity plugin [VRCPA_For_Unity](https://github.com/sukiromu52/VRCPA_For_Unity) for details.
- Memory Borders, Personal Card & Comic Panels
  - **Memory Borders**: Multiple built-in layout styles that automatically fill in VRChat world and timestamp info with one click, with support for batch export!
  - **Personal Card**: Built-in VRChat personal card maker with free banner and avatar cropping and high-resolution export.
  - **Comic Panels**: 4-panel and multi-panel comic templates with free panel splitting/merging/slanting, various speech bubbles and SFX lettering, vertical text layout, and one-click high-resolution PNG export.
- Flexible Export (X Multi-Image Split / Before-After Comparison / Editing Timelapse Video)
  - Supports single and batch custom export, with built-in quality presets optimized for X (Twitter) and seamless horizontal multi-image split cropping.
  - Generate before/after comparison images with one click (including direct copy to clipboard), or render the entire grading history into an editing timelapse video (MP4).
- Built-in MCP Server for AI Assistant Co-Creation
  - Enable the local MCP interface (HTTP / stdio) on demand under `Settings -> AI Access` to let external AI clients assist with color grading, mask creation, comic layout, or—after secondary confirmation—controlling Live Cam streaming; every tool can be toggled individually, and image previews strictly enforce privacy masking.

## Some Other Things

- Want to learn how to export your color grading for Unity worlds or OBS? Check out the [LUT Import & Export Guide](./docs/lut.en.md)

- Want to set up VirtualLens2 Live Cam streaming and camera motion control? Please install [VRCPA_For_Unity](https://github.com/sukiromu52/VRCPA_For_Unity)

- Want to build from source or contribute to development? Clone the repository and run with Node.js 22+:
  ```bash
  npm install
  npm run app      # Launch the desktop app
  npm run dist     # Build the Windows installer
  ```
  
- Have feedback, suggestions, or want to share presets and photos? Welcome to join our [Discord community](https://discord.gg/zJNsnX5q7Q)

- This project is open-sourced under the [GPL-3.0-or-later](./LICENSE) license. See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for third-party component and model license notices.

</div>

# Screenshots

<div align="center">

<h3>Library & Metadata Browsing</h3>

- Grouped by World

![readme_1](build/readme_1.png)

- Grouped by Friends

![readme_2](build/readme_2.jpg)

<h3>Photo Editing</h3>

![readme_3](build/readme_3.png)

<h4>Masking & Local Retouching</h4>

![readme_4](build/readme_4.png)


<h3>Live Cam (VirtualLens2 Mode)</h3>

![readme_5](build/readme_5.png)

<h3>More Features</h3>

<h4>Comic Panels</h4>

![readme_6](build/readme_6.png)

<h4>Memory Borders</h4>

![readme_7](build/readme_7.png)

<h4>Personal Card</h4>

![readme_9](build/readme_9.png)

<h3>Export & LUT</h3>

![readme_8](build/readme_8.jpg)






## Does VRC Photo Atelier violate VRChat's Terms of Service?

**In short: No.**

VRC Photo Atelier is a completely standalone external desktop photo editing and photography companion tool.

It does not modify, inject into, or tamper with the VRChat game client in any way—it is neither a mod nor a cheat tool. The library and metadata features only read and write local screenshot files on your computer; the optional Live Cam feature communicates exclusively via VRChat's officially supported **OSC / OSCQuery** protocol and standard **Spout** texture streaming, operating entirely within what VRChat's Terms of Service permit.

## Tested Environment

| Item | Version / Spec |
| --- | --- |
| OS | Windows 11 *(Live Cam streaming is not available on macOS because Spout is not supported)* |
| Memory | 16GB |
| Graphics | GeForce RTX 4080 SUPER |
| VRChat SDK - Avatars/Base | 3.10.6 |
| Modular Avatar | 1.19.0 |
| VirtualLens2 | v2.12.4 |

Operation is not guaranteed in other environments, but please let us know if you encounter any issues.

---

This repository was created by [sukiromu52](https://github.com/sukiromu52). VRC Photo Atelier isn't endorsed by VRChat and doesn't reflect the views or opinions of VRChat or anyone officially involved in producing or managing VRChat. VRChat and all associated properties are trademarks or registered trademarks of VRChat Inc. VRChat © VRChat Inc.
