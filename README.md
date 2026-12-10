# Spirecrown

A turn-based tactics game for the browser. Two players bring ten units each onto an isometric board; a unit moves, attacks, and turns to face, and hits from the side or back get past its block. Play the computer, or log on and get matched with someone near your rating, climb the leaderboard, enter tournaments, and earn units from daily drops.

The rules follow Tactics Arena Online (Digital Seed Entertainment, 2003), which shut down with Flash. The art, sound, text, and name are original.

## Status

The coming-soon page is built (`web/`), the rules spec is written (`docs/rules.md`), the engine plays it (`crates/spirecrown-engine`, run in the browser and the server as WebAssembly through `engine/`, checked against `fixtures/`), a full game can be played on the board at `/play.html`, against the computer at one of three levels, against a second player at the same screen, or against a friend online through an invite link, and teams can be built at `/team.html`, kept on the device, shared by a code or a link, and played with. The game also builds as a desktop app for Mac, Windows, and Linux (`crates/spirecrown-app`), not yet offered for download. Neither page is linked from the home page yet, and the game server isn't deployed.

## Layout

This repo holds the whole working game and runs the site. The same pieces are being written again, one repo each, in the [spirecrown](https://github.com/spirecrown) org: `engine`, `protocol`, `server`, and `web`. Each replaces its folder here once it passes the same fixtures, and this repo is retired when the last one has.

| Folder | What | Replaced by |
|---|---|---|
| `crates/` | The rules, in Rust with no I/O: `spirecrown-engine`, and `spirecrown-wasm`, its WebAssembly binding | `spirecrown/engine` |
| `crates/spirecrown-app` | The desktop app: the site's pages in the system webview, through Tauri | |
| `engine/` | The rules for TypeScript: the WebAssembly build and the functions and types every other package uses | `spirecrown/engine` |
| `web/` | The website and the game: Vite, with the board drawn in SVG | `spirecrown/web` |
| `protocol/` | The messages between browser and server, and the dice they both check | `spirecrown/protocol` |
| `server/` | Online play: a Cloudflare Worker with one Durable Object per game | `spirecrown/server` |
| `docs/` | The rules spec and design notes | `spirecrown/engine`, which takes the spec and the fixtures |
| `brand/` | The logo and brand files | |

`engine/`, `crates/`, `web/`, `protocol/`, `server/`, `docs/`, and `brand/` exist so far. `fixtures/` holds the rules' test cases in JSON, for the engine here and for `spirecrown/engine`.

## Working on it

Node 24 or later and pnpm (`brew install pnpm`), and Rust through [rustup](https://rustup.rs): `rust-toolchain.toml` names the version and its parts, the WebAssembly target among them, and rustup fetches them the first time `cargo` runs here. The WebAssembly build also needs the wasm-bindgen CLI at the version `Cargo.lock` names; the build says so if it is missing or another version.

```sh
cargo install wasm-bindgen-cli --version 0.2.130 --locked
pnpm install
pnpm wasm         # builds the rules' WebAssembly into engine/wasm/; dev, test, typecheck, and build run it first
pnpm dev          # the site and the game server at http://localhost:5173: the board at /play.html, the team builder at /team.html
pnpm test         # every package's tests
pnpm typecheck && pnpm lint && pnpm format:check && pnpm build
cargo test        # the rules' tests
cargo fmt --check && cargo clippy --all-targets -- -D warnings
```

After changing the Rust while `pnpm dev` runs, run `pnpm wasm` again and reload. In development, `/play.html?speed=30` runs the turn timer 30 times as fast, to try a timeout.

`pnpm dev` runs the game server's Worker (`server/`) inside Vite, in Cloudflare's `workerd` runtime, on the same port as the site, so online play works locally with nothing else running. To play yourself online:

1. Open http://localhost:5173/play.html, choose "A friend online" in the new-game dialog, and press Start.
2. Copy the invite link it shows and open it in a second browser, or in a private window of the same one, so that the two players keep separate seats. Choose a team and press Join.
3. Play from both windows. Turning the network off in one window's developer tools shows the reconnection lines; turning it back on resumes the game where the server is.

The dev server takes port 5173, or the next free one if another worktree's dev server holds it; the Worker lets pages on its own origin open rooms, whatever the port. To try a turn running out, copy `server/.dev.vars.example` to `server/.dev.vars`, which runs the server's turn timer 30 times as fast, and restart `pnpm dev`. Rooms made in development are kept in `web/.wrangler/state/` until they expire.

`pnpm build` writes the site to `web/dist/` and the Worker to `server/dist/`; `pnpm --filter @spirecrown/web preview` runs the built pair. The Worker serves the site's files and the online-play API from one place; `server/README.md` says what it does and how to run it on its own.

### The desktop app

The app (`crates/spirecrown-app`) is the site's pages, built into a Tauri binary and shown in the system's own web view: WebKit on macOS and Linux, WebView2 on Windows. It builds the site first and embeds `web/dist`. The tests of the built pages run with `cargo test -p spirecrown-app --features custom-protocol`, the feature a real build turns on, once `pnpm build` has run; without it they are skipped, and no other cargo command needs a built site. On Linux it needs WebKitGTK and Tauri's other prerequisites:

```sh
sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential file libxdo-dev libssl-dev librsvg2-dev patchelf xdg-utils
```

```sh
pnpm app:dev      # the app's window on the dev server, which needs port 5173 free; online play uses the local Worker
pnpm app:build    # an unsigned build: the app and its installers in target/release/bundle/
pnpm app:e2e      # builds the app with its WebDriver server, then runs e2e/ on the real app against a local server
```

In the app the pages come from `tauri://localhost` (`http://tauri.localhost` on Windows), and `web/src/site.ts` tells them apart from the site's by that address: in the app, online play and every shared link go to spirecrown.com, so an invite link opens in any browser. A link to another site opens in the default browser. The icons in `crates/spirecrown-app/icons/` are made from `brand/spirecrown-icon.svg` with `pnpm --filter @spirecrown/app tauri icon ../../brand/spirecrown-icon.svg`; only the five the bundle lists are kept.

## License

All rights reserved. See [LICENSE](LICENSE).
