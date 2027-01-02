# AGENTS.md · server-status

Guide for coding agents. What it is, how it is installed and how it is configured for people is in `README.md`.

## What it is

Discord bot (TypeScript ESM, Node 22+) that publishes the status of a Linux machine in **a single message that is edited** on every cycle: metrics (CPU, GPU, RAM, volumes), temperatures, systemd units, websites over HTTP and fail2ban. It also checks thresholds and raises alerts with a cooldown, and exposes slash commands.

Everything that is monitored comes from `inventory.yaml` (template: `inventory.yaml.example`). There are no hosts, services or channels in the code.

## Architecture

Hexagonal. Layers: `src/domain/` → `src/application/` → `src/infrastructure/`, and the composition root in `src/index.ts`.

- `src/domain/entities/`: `status-snapshot`, `system-metrics`, `temperature-reading`, `service-status`, `website-status`, `fail2ban-status`, `alert`, `inventory`, `status-view`.
- `src/domain/ports/`: ports (`metrics`, `temperatures`, `services`, `websites`, `fail2ban`, `bot-status`, `state-store`, `status-renderer`, `status-publisher`, `alerts`, `logger`).
- `src/domain/services/`: pure logic (`thresholds.ts`, `temperatures.ts`, `format.ts`, `status-panel.ts`: the structured panel model both layouts render from).
- `src/application/`:
  - `collect-status.ts`: joins the collection ports into a `StatusSnapshot`.
  - `publish-status.ts`: `StatusLoop`. A cycle collects, renders, edits the message and persists its id. Cycles do not overlap, and failures are logged without stopping the loop.
  - `check-alerts.ts`: `AlertChecker`, which evaluates thresholds with a cooldown.
- `src/infrastructure/`: adapters that touch the system or the network.
  - `metrics/`: `systeminformation`, `/sys/class/drm` (GPU), `/sys/class/hwmon` and `smartctl` (temperatures).
  - `systemd/service-status.ts`, `http/website-probe.ts`, `fail2ban/client.ts`.
  - `discord/`: `client.ts` (client, presence, connection, interactions), `publisher.ts`, `status-view.ts` (render in Components V2), `commands/`.
  - `image/`: the `image` layout. `panel-tree.ts` builds the satori element tree (pure), `status-image.ts` renders it to PNG, `resvg-wasm.ts` loads the wasm once.
  - `persistence/state-store.ts`, `config/` (`env.ts`, `inventory.ts`, `validation.ts`, `version.ts`), `logging/logger.ts`, `exec.ts`.
- `src/index.ts`: `main()` wires adapters to ports. It loads the configuration and the inventory; if they fail, `ConfigError` aborts with exit code 1. It only starts when run as a program, never when imported from tests.

Flow: `StatusLoop` → `collectStatus` (ports) → `renderer` → `publisher` (edits the message) → `AlertChecker`. The commands in `commands/` read the same `context` (scheduler, store, collect, render, unban).

## Commands

| Command | What it does |
| --- | --- |
| `pnpm install` | Installs dependencies (pnpm 11, pinned in `packageManager`). |
| `pnpm dev` | `tsx watch src/index.ts`. |
| `pnpm build` | Single bundle with esbuild in `dist/index.js`. It does not need `node_modules` at the destination. |
| `pnpm start` | `node dist/index.js`. |
| `pnpm typecheck` | `tsc --noEmit`. |
| `pnpm lint` | `eslint .` (`eslint.config.js`). |
| `pnpm test` / `test:watch` / `test:coverage` | Vitest. |
| `make check` | typecheck, test and lint. |
| `make deploy` | Requires a clean tree. Then it builds, syncs `dist/`, copies `package.json` and `inventory.yaml` to the destination, and restarts the unit. **Uses `sudo`. Do not run it without an explicit order.** |
| `make install` | Renders the `deploy/` templates (`@DEPLOY_USER@`, `@DEPLOY_HOME@`, `@DEST@`...) and installs the unit, tmpfiles and logrotate, and enables the unit. **Once only, with `sudo`.** |
| `pnpm restart`, `pnpm status`, `pnpm logs` | Shortcuts to the unit's `systemctl`/`journalctl`. `restart` uses `sudo`. |

## How to test a change

- Tests in `tests/*.test.ts`, with Vitest 5. There is a snapshot in `tests/__snapshots__/status-view.test.ts.snap`: if the render changes, the snapshot changes. Review it before updating it.
- Use cases are tested with doubles of the ports (`alert-manager`, `collect-status`, `scheduler`, `commands`, `discord-adapter`...). No test may touch the real system, Discord or the network.
- A single file, derived from the `test` script: `pnpm vitest run tests/collect-status.test.ts`.
- Before accepting a change: `make check` (typecheck, test and lint).
- Every new behaviour or fixed bug comes with its test in the same change.

## Conventions

- Package manager: **pnpm** (`pnpm-lock.yaml`, `pnpm-workspace.yaml`).
- Imports with the `.ts` extension (`allowImportingTsExtensions` in `tsconfig.json`, `noEmit`). Note: in other repos of the group it is `.js`; here it is `.ts`.
- Code and names in English. No comments or docstrings in the code; tests and names carry the explanation.
- **Version:** every commit is a version and carries its own number in `package.json`. Something new, or a piece removed, raises the second number; anything else raises the third. The commit message does not mention the version. The first number only changes on request. `.versioning.json` declares the package and the maintainer's tool writes the number before each commit: never edit it by hand. `src/infrastructure/config/version.ts` reads it from there; check that file if a change touches it.
- Configuration: `.env` (not versioned) based on `.env.example`; `inventory.yaml` (not versioned) based on `inventory.yaml.example`. Both abort startup if they are invalid.

## Decisions and pitfalls

- **Two layouts.** `STATUS_LAYOUT=text|image`. Both render from `status-panel.ts`; the text snapshot must not change when touching the image. In `image` mode the PNG goes in a `MediaGallery` inside the same container, and the edit sends `attachments: []` plus the new file so the old image is replaced, not accumulated. A failed image render falls back to text for that cycle.
- **resvg as WebAssembly.** `@resvg/resvg-wasm`, not `@resvg/resvg-js`: a native binary would not fit the bundle without `node_modules`. `pnpm build` copies `index_bg.wasm` next to `dist/index.js`. The banner renames `createRequire` because the bundle already declares it.
- **Image branding is configuration.** Title, logo, fonts and theme live in `display.image` of the inventory; the code ships a neutral theme. satori needs TTF/OTF fonts (no woff2).

- **Edit, not resend.** A single message per channel that is edited on every cycle, so reactions and threads are not lost. If `STATUS_CHANNEL_IDS` changes or `/server-status channel` is used, the id is persisted in the state (`store.getStatusChannelId()`) and takes precedence over `.env`.
- **Presence.** Discord's custom status expires after some hours, so `refreshPresence` is called on every cycle and on (re)connection (`attachPresence`).
- **Failed login = exit with code 1.** `connect()` destroys the client and exits so that systemd restarts the service. Do not turn this into a silent retry.
- **fail2ban and sudo.** Queries go through `sudo -n` (`fail2ban/client.ts`). Sudoers rules with wildcards in arguments do not work on Ubuntu 26.04, so the unban goes through a helper that receives the jail and the IP on stdin. Changing this requires touching the system configuration as well, not only the code.
- If `REQUIRED_ROLES` is empty, the bot checks the caller's Discord Administrator permission for `/server-status unban` and leaves `/server-status status` open.
- **One slash command.** Everything hangs from `/server-status`. Discord applies default permissions to the whole command, never to a subcommand, so `update`, `channel` and `bot` check the Administrator permission in the code (`ensureAdministrator`).
- **User units.** `user_units` are queried with `systemctl --user`, which needs `XDG_RUNTIME_DIR`. A system service does not receive it, so `service-status.ts` falls back to `/run/user/<uid>`. That directory only exists without a login if the account has lingering enabled.
- **systemd unit.** With `NoNewPrivileges` `sudo` would not work, which is why the unit does not enable it. Any hardening of the unit must first check the fail2ban command.
- **`make deploy` copies `inventory.yaml`** from the working directory. That file is local (ignored by git): without it, the deployment has no real inventory. Do not version it.
- **The bundle does not include `node_modules`.** It is generated with esbuild with a banner that defines `require` for CJS dependencies. If you add a dependency that needs `require` at runtime, verify the bundle with `pnpm build && pnpm start`.

## Maintenance

- This file and the `README.md` are updated in the same change that makes them outdated.
- Only publishable content goes here: no local paths, machine ports, IPs, secret profiles or personal data.
