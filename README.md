# Spirecrown

A turn-based tactics game for the browser. Two players bring ten units each onto an isometric board; a unit moves, attacks, and turns to face, and hits from the side or back get past its block. Play the computer, or log on and get matched with someone near your rating, climb the leaderboard, enter tournaments, and earn units from daily drops.

The rules follow Tactics Arena Online (Digital Seed Entertainment, 2003), which shut down with Flash. The art, sound, text, and name are original.

## Status

The coming-soon page is built (`web/`), the rules spec is written (`docs/rules.md`), the engine plays it (`crates/spirecrown-engine`, run in the browser and the server as WebAssembly through `engine/`, checked against `fixtures/`), a full game can be played on the board at `/play.html`, against the computer at one of three levels or against a second player at the same screen, and teams can be built at `/team.html`, kept on the device, shared by a code or a link, and played with. Neither page is linked from the home page yet. Online play comes next.

## Layout

This repo holds the whole working game and runs the site. The same pieces are being written again, one repo each, in the [spirecrown](https://github.com/spirecrown) org: `engine`, `protocol`, `server`, and `web`. Each replaces its folder here once it passes the same fixtures, and this repo is retired when the last one has.

| Folder | What | Replaced by |
|---|---|---|
| `crates/` | The rules, in Rust with no I/O: `spirecrown-engine`, and `spirecrown-wasm`, its WebAssembly binding | `spirecrown/engine` |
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
pnpm dev          # the site at http://localhost:5173, the board at /play.html, the team builder at /team.html
pnpm --filter @spirecrown/server dev   # the site and the game server at http://localhost:8787
pnpm test         # every package's tests
pnpm typecheck && pnpm lint && pnpm format:check && pnpm build
cargo test        # the rules' tests
cargo fmt --check && cargo clippy --all-targets -- -D warnings
```

After changing the Rust while `pnpm dev` runs, run `pnpm wasm` again and reload. In development, `/play.html?speed=30` runs the turn timer 30 times as fast, to try a timeout.

`pnpm build` writes the site to `web/dist/`. The game server's Worker (`server/`) serves those files and the online-play API from one place; `server/README.md` says how to run it locally.

## License

All rights reserved. See [LICENSE](LICENSE).
