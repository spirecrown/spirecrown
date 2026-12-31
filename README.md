# Spirecrown

A turn-based tactics game for the browser. Two players bring ten units each onto an isometric board; a unit moves, attacks, and turns to face, and hits from the side or back get past its block. Play the computer at Beginner, Easy, Normal, or Hard, a second player at the same screen, or a friend online through an invite link, with the default team or one you build. Spirecrown installs from the browser as an app on phones and computers, and plays against the computer, at one screen, and through the lessons with no connection. Every unit is open to every player. Still to come: sound, replays, a leaderboard, and tournaments.

The rules follow Tactics Arena Online (Digital Seed Entertainment, 2003), which shut down with Flash. The art, sound, text, and name are original.

## Status

The home page is built (`web/index.html`), the rules spec is written (`docs/rules.md`), the engine plays it (`crates/spirecrown-engine`, run in the browser and the server as WebAssembly through `engine/`, checked against `fixtures/`), a full game can be played on the board at `/play`, against the computer at one of four levels with a prepared team that changes from game to game, against a second player at the same screen, or against a friend online through an invite link or a stranger in the arenas at `/play?arenas`, where signed-in players can play rated games (Glicko-2, paired by rating), with six fixed phrases the two players can say to each other and either can mute, anyone can watch a game in play from its link or the arenas' Live games list, teams can be built at `/team`, kept on the device, shared by a code or a link, and played with, `/rules` explains the rules in plain words, with small boards drawn by the game, and opens in a dialog from How to play in either page's header, and `/units`, the unit guide, gives every unit's numbers, moves, attack, and specials, and opens a unit's entry in a dialog from the game's panel and the team builder's roster, and `/learn` lists ten short lessons, the last a first game against the computer, played on the board itself, which a first visit to the game offers once. The home page links the first two, with Play now starting a game against the computer on Beginner, and every page's footer links the privacy policy (`/privacy`) and the terms of service (`/terms`). Players can make an account with a passkey (no password or email) at `/account`, which every page's header links, sign in on any device, and delete it; a signed-in player's name shows in their online games. Signed-in players' teams and settings sync between devices. Signed-in players can report an opponent after an online game, or a player's name from their profile, and moderators review reports at `/mod` and can reset a name or a rating, mute phrases, or close an account, each written to a log and explained to the player. Units stand on the board as drawn figures (`docs/figures.md`). Units walk, attacks fly, and results float up on the board as each command plays out, at the speed chosen in Settings, while the log and the screen reader's words come at once. A Settings button in the header of the board and team pages sets the colors, the animation, whether units are figures or two-letter marks, how the board faces at one screen, the larger board on a phone, and a confirm step for moves, kept on the device. Finished games are kept in the browser and can be replayed, downloaded as a file in a documented format (`docs/record-format.md`), and shared as a link, at `/games`. Every finished online game is also kept at its own page, `/g/<id>`, with the same replay, and a signed-in player's account page lists their games. Every account has a public profile at `/@/<name>` with its rating, a chart of it by day, its record, the units it plays most, and its games. The leaderboard, at `/leaderboard`, lists the 100 highest-rated players who played a rated game that week. Signed-in players can turn on notifications in the browser for their turn and for their arena. Signed-in players can play daily games, with one day or three days a turn. Arena tournaments, at `/tournaments`, run every week, and players can create their own. The game also builds as a desktop app for Mac, Windows, and Linux (`crates/spirecrown-app`), which can be downloaded from the home page once the first release is published. Each merge to `main` deploys the site and the game server to spirecrown.com once the Cloudflare account is connected, and each pull request gets a preview (`server/README.md`, Deploying).

## Layout

This repo holds the whole working game and runs the site. The same pieces are being written again, one repo each, in the [spirecrown](https://github.com/spirecrown) org: `engine`, `protocol`, `server`, and `web`. Each replaces its folder here once it passes the same fixtures, and this repo is retired when the last one has.

| Folder | What | Replaced by |
|---|---|---|
| `crates/` | The rules, in Rust with no I/O: `spirecrown-engine`, and `spirecrown-wasm`, its WebAssembly binding | `spirecrown/engine` |
| `crates/spirecrown-app` | The desktop app: the site's pages in the system webview, through Tauri | |
| `engine/` | The rules for TypeScript: the WebAssembly build and the functions and types every other package uses | `spirecrown/engine` |
| `web/` | The website and the game: Vite, with the board drawn in SVG | `spirecrown/web` |
| `protocol/` | The messages between browser and server, and the dice they both check | `spirecrown/protocol` |
| `server/` | Online play: a Cloudflare Worker with one Durable Object per game and one for the lobby | `spirecrown/server` |
| `docs/` | The rules spec, the figures' brief, the game record format, and design notes | `spirecrown/engine`, which takes the spec and the fixtures |
| `brand/` | The logo and brand files | |

`engine/`, `crates/`, `web/`, `protocol/`, `server/`, `docs/`, and `brand/` exist so far. `fixtures/` holds the rules' test cases in JSON, for the engine here and for `spirecrown/engine`.

## Working on it

Node 24.2 or later and pnpm (`brew install pnpm`), and Rust through [rustup](https://rustup.rs): `rust-toolchain.toml` names the version and its parts, the WebAssembly target among them, and rustup fetches them the first time `cargo` runs here. The WebAssembly build also needs the wasm-bindgen CLI at the version `Cargo.lock` names; the build says so if it is missing or another version.

```sh
cargo install wasm-bindgen-cli --version 0.2.130 --locked
pnpm install
pnpm wasm         # builds the rules' WebAssembly into engine/wasm/ and the game picture's into server/wasm/; dev, test, typecheck, and build run it first
pnpm dev          # the site and the game server at http://localhost:5173: the board at /play, the team builder at /team, how to play at /rules, the unit guide at /units, the lessons at /learn, My games at /games
pnpm test         # every package's tests
pnpm typecheck && pnpm lint && pnpm format:check && pnpm build
pnpm --filter @spirecrown/web e2e         # the browser tests and axe-core, on the built site, in your installed Google Chrome
pnpm --filter @spirecrown/web lighthouse  # each page's load time, layout shift, blocking time, and bytes against its budget, and its accessibility and SEO scores, on the built site
pnpm --filter @spirecrown/web budgets     # the last Lighthouse run's measures beside the budgets, as a table; fails if a JavaScript budget has 100 KB of room
pnpm --filter @spirecrown/server summary  # the totals of the game counts, from Cloudflare or a saved pnpm dev output (server/README.md)
cargo test        # the rules' tests
cargo fmt --check && cargo clippy --all-targets -- -D warnings
```

When a change stores something new (a key in the browser's storage, another browser storage API, a Worker binding, or logs), add it to `web/privacy.html` in the same pull request. `web/tests/privacy.test.ts` fails until you do.

Every page has performance budgets, in `web/lighthouserc.json`: load time (LCP 2.5 s), layout shift (0.1), and blocking time (200 ms), the Core Web Vitals' good lines; and the bytes of each kind of file it loads, set at the measured size plus 10 percent, rounded up to 5 KiB, or at a lower target set for the page where it already meets that target. Lighthouse runs three times a page and asserts the median of each timing and the largest of each size. Its CPU is slowed to the same phone's on any machine. The budgets were set at Lighthouse's default, four times, on CI's runners, whose speeds vary by nearly half: a slow runner slowed four times is a slower phone, and failed timing budgets a faster one passed. So `web/scripts/phone-cpu.ts` first measures the machine with Lighthouse's own benchmark and slows it four times on CI's typical runner, a benchmark index of 2,918, and in proportion to its speed elsewhere; the log gives both. Each run is a first visit, except at an address that starts a game at once: Play now's is measured on a device already offered the lessons, so that its game starts, and `/play` measures the first visit, which offers them. `web/e2e/interaction-time.spec.ts` checks that every click answers within 200 ms on a phone's CPU, slowed as Lighthouse's is, on the median of three first visits, as Lighthouse asserts the median of three runs, in a Chrome with its GPU off, since CI's runners have none; the slowdown reaches the page's scripts, styles, and layout, not its drawing, which a phone does on its GPU. A change that needs more weight raises the budget in the same pull request, by the same rule, and says why in the CHANGELOG; one that makes a page lighter lowers it, since `budgets` fails when a page's JavaScript budget has 100 KB or more of room, enough for 100 KB more JavaScript to pass. A new page needs an address in the config's `url` list and its own budgets; `web/tests/budgets.test.ts` fails until it has them. Link pages by their clean address (`/play`, not `/play.html`): the `.html` address costs a redirect. The service worker downloads the files of every page that works offline on the first visit, lazily loaded code included, so those files together have a budget too, `OFFLINE_BUDGET` in `web/scripts/offline.ts`, set by the same rule; the build fails past it.

The lines every page's head shares, the footer, and the contact address are written once, in `web/src/head.html`, `web/src/footer.html`, and `web/src/contact.html`; `web/scripts/partials.ts` puts them into each page in `pnpm dev` and the build alike, where the page has a marker such as `<!-- footer -->`. A page without the head and footer markers fails the build.

The home page's picture of the board is drawn by `web/tests/showcase.test.ts` into `web/src/showcase.html`. When the board's look or the engine changes, that test fails; redraw it with `pnpm --filter @spirecrown/web exec vitest run tests/showcase.test.ts -u`, then redraw the share card with `pnpm --filter @spirecrown/web share-image`. When the mark or the board's look changes, `pnpm build && pnpm --filter @spirecrown/web install-images` redraws the install icons and the screenshots the web app manifest names.

After changing the Rust while `pnpm dev` runs, run `pnpm wasm` again and reload. After a deliberate change to the computer opponent, record its games again and check the computer teams' self-play record, as `crates/spirecrown-engine/tests/rules/opponent_games.rs` describes: `cargo test --release -p spirecrown-engine -- --ignored computer_teams` plays 4,800 games in a few minutes and prints the new numbers if they changed. In development, `/play?speed=30` runs the turn timer 30 times as fast, to try a timeout; games against the computer and at one screen have no time limit unless Standard or Long turns are chosen in the new-game dialog.

`pnpm dev` runs the game server's Worker (`server/`) inside Vite, in Cloudflare's `workerd` runtime, on the same port as the site, so online play works locally with nothing else running. To play yourself online:

1. Open http://localhost:5173/play, choose "A friend online" in the new-game dialog, and press Start.
2. Copy the invite link it shows and open it in a second browser, or in a private window of the same one, so that the two players keep separate seats. Choose a team and press Join.
3. Play from both windows. Turning the network off in one window's developer tools shows the reconnection lines; turning it back on resumes the game where the server is.

To meet yourself in the arenas, open http://localhost:5173/play?arenas in two browsers, or a browser and a private window of it, and press Quick game in both.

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
pnpm app:updater-key   # makes the updater's signing key, once (Releasing, below)
```

Local builds aren't signed and never check for updates. Only `release.yml` builds with `crates/spirecrown-app/tauri.release.json`, which turns on the check (the crate's `updater` feature), signs the updater's files, and bundles the notices; it makes the only signed builds. Such a build checks `https://spirecrown.com/download/latest.json` as it opens and asks before installing a newer version, and it installs only versions signed with the updater's key and newer than its own (`plugins.updater` in `tauri.conf.json`). `pnpm --filter @spirecrown/app test` tests the release scripts in `crates/spirecrown-app/scripts/`: `notices.ts` writes `THIRD-PARTY-NOTICES.txt`, the licenses of the open-source code the app is built from and where each package's source is, with `cargo about` (`about.toml`) and `pnpm licenses`, and `updater-key.ts` is `pnpm app:updater-key`.

In the app the pages come from `tauri://localhost` (`http://tauri.localhost` on Windows), and `web/src/site.ts` tells them apart from the site's by that address: in the app, online play and every shared link go to spirecrown.com, so an invite link opens in any browser. A link to another site opens in the default browser. The icons in `crates/spirecrown-app/icons/` are made from `brand/spirecrown-icon.svg` with `pnpm --filter @spirecrown/app tauri icon ../../brand/spirecrown-icon.svg`; only the five the bundle lists are kept.

### The phone apps

The same crate builds Spirecrown for iPhone, iPad, and Android, with Tauri's mobile targets. The phones' native side is `crates/spirecrown-phone`, a Tauri plugin in Kotlin (`android/`) and Swift (`ios/`): turn notifications, the screen kept on during a game, and the system's share sheet. Links to `https://spirecrown.com/play` and `/team`, with or without `.html`, open in the app once the site serves the app-link files (`server/README.md`), and an invite link can also be pasted into the new-game dialog. The Gradle project is `crates/spirecrown-app/gen/android/`, made by `tauri android init` and committed with its edits: the release signing from `keystore.properties`, Google's plugin once `google-services.json` exists, the Licensee license check, Firebase kept from making a token before the player's yes, and the icons. The Xcode project is `crates/spirecrown-app/gen/apple/`, made by `tauri ios init` and committed with its edits; its own `.gitignore` keeps out the builds, the Rust libraries, and Xcode's per-user state. Its entitlements name the push service (`aps-environment`, `development`; an App Store build takes `production` from its profile) and the associated domain `applinks:spirecrown.com`, which `crates/spirecrown-phone/build.rs` and `tauri-plugin-deep-link` also write at each build. Its icons come from `pnpm --filter @spirecrown/app tauri icon ../../brand/spirecrown-icon.svg --ios-color "#2A1452" -o icons/store`: copy `crates/spirecrown-app/icons/store/ios/*` into `gen/apple/Assets.xcassets/AppIcon.appiconset/`, so that the App Store icon has no transparent corners, then drop their alpha channel, which App Store Connect refuses even when every pixel is opaque: `magick mogrify -background "#2A1452" -alpha remove -alpha off -define png:color-type=2 gen/apple/Assets.xcassets/AppIcon.appiconset/*.png`. The `-o` keeps the command from replacing the Android icons.

The tools ([Tauri, prerequisites](https://v2.tauri.app/start/prerequisites/)):

- For iOS, on a Mac: Xcode, and `brew install xcodegen cocoapods`.
- For Android: the Android SDK with `platform-tools`, `platforms;android-37.0`, `build-tools;37.0.0`, the newest NDK, and the emulator; JDK 21; `ANDROID_HOME`, `NDK_HOME`, and `JAVA_HOME` set to them. The app and the plugin compile against and target API 37, Android 17, which Tauri 2.13's `tauri android init` template sets. Google Play has required API 36 or higher of new apps and updates since 31 August 2026 ([Play, target API level](https://developer.android.com/google/play/requirements/target-sdk)), so 37 meets it, and keeping the template's value lets a fresh `tauri android init` match the committed project.
- For fastlane: Ruby 3.2 or later; `bundle install` in `crates/spirecrown-app` installs the versions `Gemfile.lock` names.
- The Rust targets: `rustup target add aarch64-apple-ios aarch64-apple-ios-sim aarch64-linux-android armv7-linux-androideabi x86_64-linux-android`.

```sh
pnpm app:ios            # the app on an iPhone simulator, on the dev server
pnpm app:android        # the app on the running Android emulator, on the dev server
pnpm app:ios:e2e        # builds the simulator app against the local server, then runs e2e/shared.e2e.ts and e2e/mobile.e2e.ts through Appium
pnpm app:android:e2e    # the same on the running emulator
pnpm app:store-shots ios       # the stores' screenshots, from the end-to-end build, into crates/spirecrown-app/fastlane/
pnpm app:android-key    # makes the Android upload key, once (Releasing, below)
```

Turn notifications need the server's credentials (`server/README.md`, Notifications) and, on Android, Firebase's `gen/android/app/google-services.json`. Without them the app builds and plays, and the turn switch isn't shown. The stores' listings are in `crates/spirecrown-app/fastlane/metadata/`, and the answers for the stores' privacy, data safety, age-rating, and export forms in `fastlane/store-forms.md`. `pnpm --filter @spirecrown/app test` checks the texts against each store's limits.

## Releasing

A release is a tag, a draft, and a publish. The Release workflow (`.github/workflows/release.yml`) builds a tag into a draft GitHub release; a person tries the draft and publishes it; the Publish workflow (`publish.yml`) then copies its files to the `spirecrown-downloads` R2 bucket, which the site's Worker serves at `https://spirecrown.com/download/`, and switches `latest.json`, which installed copies check, and `downloads.json`, which the home page reads.

Once, before the first release (Brandon):

1. Create the `release` environment (Settings, Environments, New environment). Under "Deployment branches and tags", choose "Selected branches and tags" and add the tag rule `v*` and the branch rule `main`, so only a release tag's build and the Store workflow run on `main` can read its secrets; add yourself as a required reviewer if the plan offers it, so each release waits for your approval before it signs. Every signing secret below is an environment secret of `release`, not a repository secret: a dry run, which names no environment, never holds one.
2. Run `pnpm app:updater-key`. Commit the public key it writes into `crates/spirecrown-app/tauri.conf.json`.
3. Put `~/.tauri/spirecrown.key` and its password, from `~/.tauri/spirecrown.key.password`, into 1Password. Set the `release` environment's secrets `TAURI_SIGNING_PRIVATE_KEY` (the key file's text) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Then delete the password file.

Each release:

1. Move the Unreleased entries in `CHANGELOG.md` under `## 0.1.0 (2026-12-20)`. Set `version` in `crates/spirecrown-app/Cargo.toml` if it isn't already that version. Run `cargo check -p spirecrown-app` so that `Cargo.lock` follows, and ship the change to `main`.
2. Tag it: `git fetch origin && git tag v0.1.0 origin/main && git push origin v0.1.0`.
3. The Release workflow tests the app on macOS and Windows and builds it for macOS, Windows, and Linux. It then makes a draft release named "Spirecrown 0.1.0", which holds the downloads, their updater signatures, `latest.json`, and the notices. It stops at once if the version, the CHANGELOG section, or the updater's public key is missing, and before the build if the updater's private key is. It also stops at once if a dependency has a security advisory, which CI only warns of.
4. Download the DMG from the draft and play a game with it.
5. Publish the draft: `gh release edit v0.1.0 --draft=false`. The Publish workflow copies the files to `https://spirecrown.com/download/0.1.0/` and then switches `latest.json` and `downloads.json` to them. Installed copies offer the update the next time they open.
6. Check: `curl -sI https://spirecrown.com/download/macos` shows `location: /download/0.1.0/Spirecrown_0.1.0_universal.dmg`.

**Rolling back.** To roll back to an earlier version, run the Publish workflow by hand with its tag. Downloads go back to it at once. Copies already on the newer version stay there, because the updater never installs a lower version, so fix forward with a new patch version.

**The phone apps.** Once (Brandon), before the first phone release:

1. Apple: register the App ID `com.spirecrown.game` with Push Notifications and Associated Domains, and create the app in App Store Connect. Make an App Store Connect API key with the App Manager role, set the `release` environment's secrets `APPLE_API_ISSUER`, `APPLE_API_KEY`, and `APPLE_API_PRIVATE_KEY`, and the repository variable `APPLE_TEAM_ID`. Make an APNs key and give it to the Worker (`server/README.md`, Notifications).
2. Google Play: create the app `com.spirecrown.game` with Play App Signing. Run `pnpm app:android-key`; put the keystore and its password in 1Password and in the `release` environment's secrets `ANDROID_KEY_BASE64` (`base64 -i ~/.android/spirecrown-upload.jks`) and `ANDROID_KEY_PASSWORD`, then delete the password file. Upload the first bundle by hand from a release run's artifact, and set the `release` environment's secret `PLAY_SERVICE_ACCOUNT` to a service account's key with release rights. Put the upload certificate's and Play's app-signing certificate's SHA-256 fingerprints in the Worker's `ANDROID_CERT_SHA256`.
3. Firebase: create a project with the Android app `com.spirecrown.game`, commit `crates/spirecrown-app/gen/android/app/google-services.json`, and give the Worker a service account's key with only the Firebase Cloud Messaging role.

Each release, after the desktop steps:

1. The tag's Release run tests both phone apps and builds them. The iOS build goes to TestFlight for internal testers, and the Android bundle to Play's internal track. Each job prints whether it signed and uploaded, or kept an artifact.
2. Install from TestFlight and from the Play Store's internal test, and play a game on each.
3. In App Store Connect, add the build to the version and submit it for review. In the Play Console, promote the internal release to production (to the closed test first, while its 14 days run).
4. To change the listing or the screenshots, edit `crates/spirecrown-app/fastlane/metadata/`, ship it to `main`, and run the Store workflow.

**A raised protocol version.** A change that raises `PROTOCOL_VERSION` (`protocol/README.md`, Versions) makes every installed copy unable to play online until it updates. Release the app on the day that change deploys; the phone apps stay unable until store review passes.

**A dry run.** A dry run builds everything without a release: in Actions, open Release and choose "Run workflow" on a branch. The builds are kept as the run's artifacts. It never reads the `release` environment, so it signs with none of the release's keys: it makes no updater artifacts (`crates/spirecrown-app/tauri.dry-run.json`), the Mac build is signed ad hoc, the Windows installer and the Android bundle are unsigned, iOS makes only a simulator build, and nothing goes to the stores.

**Signing.** With no Apple or Azure secrets, the Mac build is signed ad hoc and the Windows installer is unsigned, and the build's log says so; the home page's download section warns about it. With the `release` environment's secrets `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_API_ISSUER`, `APPLE_API_KEY`, and `APPLE_API_PRIVATE_KEY`, the Mac build is signed with Developer ID and notarized. `APPLE_CERTIFICATE` is the exported .p12 as base64 on one line: `openssl base64 -A -in certificate.p12 | pbcopy`. With `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, and `AZURE_TENANT_ID` and the variables `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`, and `AZURE_SIGNING_PROFILE`, the Windows installer is signed with Artifact Signing. The Publish workflow needs the repository secret `CLOUDFLARE_API_TOKEN` and the repository variable `CLOUDFLARE_ACCOUNT_ID`, the same two the deploy uses (`server/README.md`, Going live); without them the release stays on GitHub only.

## License

All rights reserved. See [LICENSE](LICENSE).
