# Ludo & Chat

Online Ludo for 2 to 4 players with live chat, a 3D board and 3D dice.

## How to play
Create a room, share the invite link or 6-letter code, add computer players if you like, and start.
Roll a 6 to leave the yard. Stars and start squares are safe. A 6, a capture or reaching home gives another roll. Three 6s in a row loses the turn.

## Architecture
No build step, server or database.

| File | Role |
|---|---|
| `game.js` | Rules only. No DOM, no network |
| `net.js` | Rooms and sync over [PeerJS](https://peerjs.com). The host's browser is the referee |
| `app.js` | Screens, chat, settings. Sends requests, renders state |
| `view3d.js` | Three.js board and dice. Displays state, never decides it |
| `fx.js` | Settings, generated sound, vibration, confetti |
| `vendor/three.bundle.js` | Only the parts of Three.js 0.188 that are used (MIT) |

**Dice:** the host draws the number with `crypto.getRandomValues`, applies it through `game.js` and broadcasts it. Each client then animates a die that lands on that face.

**Board:** the same 15x15 coordinates drive the 3D scene and the flat fallback (used when graphics are Off or WebGL is missing). Invisible buttons over the 3D tokens handle input.

**Reconnection:** guests retry automatically and take back their seat. A host who refreshes the same tab restores the room. A seat can only be controlled by one tab.

## Limits
- The host must keep their tab open. Closing it ends the room.
- Because the host's browser is the referee, a host who edits their own page could cheat. A server would be needed to prevent that.
- Statistics and recent games are stored per device.

## Run and test
`npx serve .` to run, `node test.js` for the rule tests.

## Deploy
Import the repository on Vercel. No build command or environment variables.
