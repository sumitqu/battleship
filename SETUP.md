# Naval Duel — setup guide

Same pattern as your other Firebase games (name → room code → live sync), with one important difference: **your ship positions are never readable by your opponent**, enforced by Firebase's own security rules — not just hidden in the UI.

## 1. Create a Firebase project (skip if reusing an existing one)
1. https://console.firebase.google.com → **Add project**.
2. Add a **Web app** (`</>` icon) → copy the `firebaseConfig` object it gives you.
3. Paste those values into `firebase-config.js`, replacing the `PASTE_YOUR_...` placeholders.

## 2. Enable Realtime Database + Anonymous Auth
1. **Build → Realtime Database → Create Database** → any region → start in locked mode.
2. **Build → Authentication → Sign-in method → Anonymous → Enable**.

## 3. Set the database rules

Go to **Realtime Database → Rules**, paste this in, click **Publish**:

```json
{
  "rules": {
    "roomIndex": {
      ".indexOn": "lastActivityAt",
      "$code": {
        ".read": "auth != null",
        ".write": "auth != null"
      }
    },
    "rooms": {
      "$code": {
        "public": {
          ".read": "auth != null",
          ".write": "auth != null"
        },
        "private": {
          "$uid": {
            ".read": "auth.uid === $uid",
            ".write": "auth.uid === $uid"
          }
        }
      }
    }
  }
}
```

**Why this matters:** the `private/$uid` rule means *only the signed-in user who owns that data* can ever read it — not even a modified/hacked client for the other player can fetch it, because Firebase itself refuses the request before your ship data ever leaves the server. This is different from the tic-tac-toe game, where all game state was fine to be fully public (nothing to hide there). Here, ship layout is genuinely secret. When you fire a shot, your client can't see if it hit anything — it just proposes a shot, and the *other* player's own client checks it against their own private board and reports back hit or miss.

## 4. Push to GitHub Pages

Same as before — commit `index.html`, `style.css`, `script.js`, `firebase-config.js` (with your real values), enable Pages, done.

## 5. Test it

1. Open the link in two tabs.
2. Tab 1: name → Create Match → note the code.
3. Tab 2: name → Join Match → enter the code.
4. Both place your 5 ships (click a ship in the tray to select it, click the board to place it, **Rotate** to change orientation, or just hit **Randomize** for a quick layout).
5. Once both players hit **Ready**, the battle starts. Take turns firing at the **Enemy Waters** grid — hits and misses show immediately, and a ship is announced sunk once every one of its cells is hit.
6. First to sink all 5 of the opponent's ships (17 total cells) wins.

## Known limitations (same honest tradeoffs as your other Firebase games)

- **No lag compensation needed here** — it's fully turn-based, so normal internet delay is a non-issue.
- **Trust boundary:** since there's no real server refereeing hit/miss results, a determined player *could* edit their own client to always report "miss." This can't be fully prevented without a real backend (like the FPS game's server) — for a casual game between friends, this is an acceptable tradeoff, same as the honor-system elements in your other games.
- Turn order always alternates after every shot (classic "hit gets another turn" variant isn't implemented, but could be added easily if you want it).
