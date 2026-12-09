# Spirecrown

A turn-based tactics game for the browser. Two players bring ten units each onto an isometric board; a unit moves, attacks, and turns to face, and hits from the side or back get past its block. Play the computer, or log on and get matched with someone near your rating, climb the leaderboard, enter tournaments, and earn units from daily drops.

The rules follow Tactics Arena Online (Digital Seed Entertainment, 2003), which shut down with Flash. The art, sound, text, and name are original.

## Status

The coming-soon page is built (`web/`), the rules spec is written (`docs/rules.md`), and the engine plays it (`engine/`, checked against `fixtures/`). The playable board comes next.

## Layout

This repo holds the whole working game and runs the site. The same pieces are being written again, one repo each, in the [spirecrown](https://github.com/spirecrown) org: `engine`, `protocol`, `server`, and `web`. Each replaces its folder here once it passes the same fixtures, and this repo is retired when the last one has.

| Folder | What | Replaced by |
|---|---|---|
| `engine/` | The rules: pure TypeScript, no I/O, used by everything else | `spirecrown/engine` |
| `web/` | The website and, later, the game: Vite now, Phaser 3 for the board | `spirecrown/web` |
| `server/` | Accounts, matchmaking, ratings, and tournaments: Node, WebSockets, Postgres | `spirecrown/server`, with its messages in `spirecrown/protocol` |
| `docs/` | The rules spec and design notes | `spirecrown/engine`, which takes the spec and the fixtures |
| `brand/` | The logo and brand files | |

`engine/`, `web/`, `docs/`, and `brand/` exist so far. `fixtures/` holds the rules' test cases in JSON, for this engine and for `spirecrown/engine`.

## Working on it

Node 24 or later and pnpm (`brew install pnpm`).

```sh
pnpm install
pnpm dev          # the site at http://localhost:5173
pnpm test         # every package's tests
pnpm typecheck && pnpm lint && pnpm format:check && pnpm build
```

`pnpm build` writes the site to `web/dist/`, which Cloudflare Pages publishes.

## License

All rights reserved. See [LICENSE](LICENSE).
