# The stores' forms, drafted

These are the answers to give in App Store Connect and the Play Console, each with its reason. They wait for the owner's sign-off before they are entered.

## App Privacy (Apple)

- **Data collected:** Identifiers, Device ID. When a player turns on "Notify me on my turn", the app sends the room its notification token, which Apple counts as a device identifier.
- **Purpose:** App Functionality. The token is used only to tell that player it's their turn.
- **Linked to the user:** No. The app has no sign-in: accounts are made on the website, and the token is kept only with a seat in one game.
- **Used for tracking:** No.
- **Diagnostics:** none, unless the crash-report row has merged; then add Crash Data for App Functionality, not linked and not tracking.

## Data safety (Play)

- **Collected:** Device or other IDs, for app functionality only: the notification token, sent only after the player turns notifications on.
- **Shared:** No. Firebase Cloud Messaging is a service provider that delivers the notification, which Play doesn't count as sharing.
- **Encrypted in transit:** Yes, over HTTPS.
- **Deletion:** automatic, with the game's record an hour after the game ends. The app has no sign-in, so it has no deletion request path. When it gains one, both forms add the account's name and user ID, linked to the user, and the account page's Delete is the deletion path that Apple's guideline 5.1.1(v) requires.

## Age ratings

- Infrequent, mild fantasy violence: units attack each other on a board, with no blood or gore.
- User-generated content: player names only. A player who makes an account on the website plays online under a name they chose, which the app shows to their opponent and to spectators. Names are checked against lists of offensive and reserved words when they are chosen. Otherwise players exchange only moves, team codes, and the game's own quick phrases. Apple's guideline 1.2 asks an app with user-generated content for a way to report offensive content and to block abusive users, which the game doesn't have yet.
- No unrestricted web access: outside links open in the system browser.
- No purchases and no ads.
- The rating is whatever each questionnaire gives for these answers.

## Export compliance

Exempt. The app uses only the system's standard HTTPS, so `ITSAppUsesNonExemptEncryption` is false in `Info.ios.plist`, and no documentation is needed.

## App Review's notes

Choose The computer to play with no connection. To try online play, choose A friend online, and open the invite link on a second device or in Safari.
