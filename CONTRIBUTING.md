# Contributing to scrmux

Thank you for your interest in contributing to **scrmux**! Whether you are adding a new streaming protocol driver, extending MCP capabilities, or improving the web client, please review the licensing terms and architectural guidelines below before submitting a pull request.

## Contributor License Agreement (CLA)

By submitting a pull request to this repository, you agree to license your contribution under the project's AGPLv3 license, AND grant huonwe (the owner and maintainer of https://github.com/huonwe/scrmux) a perpetual, worldwide, non-exclusive, royalty-free right to use, modify, and relicense your contribution under alternative commercial licenses.

Open-Source Guarantee: Any functionality implemented through community contributions will always remain open-source under AGPLv3 and will not be commercialized as a proprietary, paid-only feature.

## Repository Architecture

```text
scrmux/
├── nexus/        # Session lifecycle, connection routing, device registry & MCP core
├── sdriver/      # Streaming protocol drivers & device discovery implementations
├── webservice/   # HTTP/WebSocket endpoints & MCP server
└── public/       # Modularized frontend assets (ES modules)
```

### `./nexus` — Session & Connection Orchestration
* **View Sessions**: Every active stream is backed by a unique `view session` managed in `./nexus`. A single `remote` device can be associated with multiple concurrent `view session`s.
* **Connection Bridging**: Handles signaling, media, and control routing from the frontend client to `nexus`, and from `nexus` to the target `remote`.
* **Configuration & Exports**:
  * `./nexus/config.go` defines common configuration parameters shared across all sessions.
  * `./nexus/session_export.go` exported methods for MCP.
* **MCP Core**: `./nexus/mcp.go` provides the underlying session and device control primitives required by the MCP integration.

### `./sdriver` — Streaming Protocol Drivers
* **Unified Interface**: Every streaming protocol implementation lives under `./sdriver` and must implement the core driver interface defined in `./sdriver/interface.go`.
* **Device Discovery**: Automatic discovery for target devices/endpoints belongs inside the corresponding driver package. Refer to `./sdriver/rockchip-hdmirx/device.go` for a minimal reference implementation.
* **Driver Configuration (`config.go`)**:
  * Each driver must define its own `config.go`.
  * The frontend dynamically renders and returns user settings **verbatim** using the exact struct/JSON field names defined in the driver's `config.go`—avoid breaking renames without updating corresponding frontend expectations.
  * Common session parameters defined in `./nexus/config.go` are automatically passed through to the driver alongside driver-specific settings.

### `./webservice` — Web APIs & MCP Server
* `./webservice` defines all HTTP and WebSocket API routes exposed to the frontend and external clients.
* `./webservice/mcp` implements the Model Context Protocol (MCP) server layer on top of `./nexus/mcp.go`.

### `./public` — Frontend Assets
* Contains all static web client assets (HTML, CSS, JavaScript).
* Frontend features must be organized as standalone **ES modules** (`.js`), grouped cleanly by responsibility (e.g., connection management, keyboard/mouse input handling, state management, UI controls).

## Development Guidelines

### Adding a New Streaming Driver
1. Create a new package under `./sdriver/<protocol>/`.
2. Implement the driver interface defined in `./sdriver/interface.go`, normalizing input events (such as unified key codes and modifier masks) to the target protocol's format.
3. Implement device discovery in the driver package (see `./sdriver/rockchip-hdmirx/device.go` as a baseline).
4. Add `<protocol>/config.go` with clear field tags so user configurations round-trip cleanly from the frontend and merge properly with common `nexus` configs.
5. Add the new device/driver branch in `setupRemote()` method in `./nexus/nexus.go` (and update `handleListDevices()` method in `./webservice/apiDevices.go` to show at frontend).

### Frontend Changes
* Place new functionality in dedicated ES modules under `./public/static/builtin` and `./public/static/connection-default-plugins.js`. You might also consider contribute to [community plugin store](https://github.com/huonwe/scrmux-plugins).
* Plugin management and plugin store logic are located at `./public/sdk`
* Keep binary control packet formats (e.g., keyboard, pointer, and touch messages) strictly aligned with the backend decoders in `./nexus/events.go`.

## Pull Request Process

1. **Fork & Branch**: Create a feature or fix branch from the latest `main` branch.
2. **Keep Changes Focused**: Submit separate PRs for unrelated features or bug fixes.
3. **Verify Compatibility**: Ensure existing drivers, session lifecycle cleanup (e.g., releasing held keys/connections on disconnect), and configuration round-trips continue to work as expected.
4. **Open a Pull Request**: Clearly describe the problem solved, the architectural changes made, and how the changes were tested. Submitting the PR confirms your acceptance of the [Contributor License Agreement](#contributor-license-agreement-cla) above.
