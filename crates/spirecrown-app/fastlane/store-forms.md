# The stores' forms, drafted

These are the answers to give in App Store Connect and the Play Console, each with its reason. They wait for the owner's sign-off before they are entered.

## App Privacy (Apple)

- **Data collected:** Identifiers, Device ID. When a player turns on "Notify me on my turn", the app sends the room its notification token, which Apple counts as a device identifier.
- **Purpose:** App Functionality. The token is used only to tell that player it's their turn.
- **Linked to the user:** No. There are no accounts, and the token is kept only with a seat in one game.
- **Used for tracking:** No.
- **Diagnostics:** none, unless the crash-report row has merged; then add Crash Data for App Functionality, not linked and not tracking.

## Data safety (Play)

- **Collected:** Device or other IDs, for app functionality only: the notification token, sent only after the player turns notifications on.
- **Shared:** No. Firebase Cloud Messaging is a service provider that delivers the notification, which Play doesn't count as sharing.
- **Encrypted in transit:** Yes, over HTTPS.
- **Deletion:** automatic, with the game's record an hour after the game ends. There is no account, so there is no deletion request path.

## Age ratings

- Infrequent, mild fantasy violence: units attack each other on a board, with no blood or gore.
- No user-generated content: players exchange only moves and team codes, no text.
- No unrestricted web access: outside links open in the system browser.
- No purchases and no ads.
- The rating is whatever each questionnaire gives for these answers.

## Export compliance

Exempt. The app uses only the system's standard HTTPS, so `ITSAppUsesNonExemptEncryption` is false in `Info.ios.plist`, and no documentation is needed.

## App Review's notes

Choose The computer to play with no connection. To try online play, choose A friend online, and open the invite link on a second device or in Safari.
