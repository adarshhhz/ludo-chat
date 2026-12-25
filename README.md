# Ludo & Chat

Play Ludo online with 2 to 4 players and chat beside the board.

## How to play
1. Enter your name and create a room.
2. Send the invite link or the 6-letter code to friends.
3. Add computer players if you like, then start.

Roll a 6 to leave the yard. Stars and start squares are safe. A 6, a capture or reaching home gives another roll. Three 6s in a row loses the turn.

## How it works
Plain HTML, CSS and JavaScript. No server or database: players connect directly with [PeerJS](https://peerjs.com) (WebRTC), using its free public service to find each other.

- The host's page runs the game, so the host must keep it open. Refreshing the host page ends the room.
- If a guest disconnects, the computer plays for them until they rejoin from the same tab.
- Some strict networks block direct connections. Try another network if joining fails.

## Run locally
`npx serve .`

## Deploy
Import this repository on Vercel. No build command or environment variables are needed.

## Test
`node test.js`
