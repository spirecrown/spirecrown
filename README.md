# Spirecrown

A turn-based tactics game for the browser. Two players bring ten units each onto an isometric board; a unit moves, attacks, and turns to face, and hits from the side or back get past its block. Play the computer, or log on and get matched with someone near your rating, climb the leaderboard, enter tournaments, and earn units from daily drops.

The rules follow Tactics Arena Online (Digital Seed Entertainment, 2003), which shut down with Flash. The art, sound, text, and name are original.

## Status

The coming-soon page is built (`web/`). The rules spec comes next (`docs/rules.md`), then the engine.

## Layout

| Folder | What |
|---|---|
| `engine/` | The rules: pure TypeScript, no I/O, used by everything else |
| `web/` | The website and, later, the game: Vite now, Phaser 3 for the board |
| `server/` | Accounts, matchmaking, ratings, and tournaments: Node, WebSockets, Postgres |
| `docs/` | The rules spec and design notes |
| `brand/` | The logo and brand files |

`web/`, `docs/`, and `brand/` exist so far.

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
