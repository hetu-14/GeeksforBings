# Geeks for Bings

A real-time online 5x5 Bingo game (numbers 1-25) with room-code multiplayer, machine mode, timed setup and turn phases, and live synchronization using Socket.IO.

## Features

- Multiplayer rooms with shareable room code
- 2-6 players in normal mode
- Solo mode: play with machine
- 5x5 card using numbers 1-25
- Card setup options:
  - Make My Card (tap-fill 1 to 25)
  - Random Shuffle
- Setup phase:
  - 60-second timer
  - Done button to finalize card
  - If all players finalize early, game starts immediately
  - If time ends, unfinished players are auto-shuffled and finalized
- Play phase:
  - 15-second turn timer
  - Current turn shown via player avatars
  - Active player calls next number by tapping a number on their own card
  - Called number is globally marked for everyone
- Winner detection:
  - Automatic winner when a player reaches 5 completed lines
- End-game reveal:
  - All players can see everyone’s final cards
- UI:
  - Brutalist design with strong motion and high-contrast blocks

## Tech Stack

- Node.js
- Express
- Socket.IO
- Tailwind CDN + custom CSS

## Run Locally

```bash
cd geeks-for-bings
npm install
npm start
```

Default port: `3000`

Set custom port:

```powershell
$env:PORT=4582; npm.cmd start
```

## Project Structure

- `server.js` - Game server, room lifecycle, timers, turn management, validation
- `public/index.html` - UI markup
- `public/app.js` - Client-side socket logic and rendering
- `public/styles.css` - Brutalist theme and animations

## Scripts

- `npm start` - Start server
- `npm run dev` - Start server (same as start)

## Deployment Note

This app uses persistent Socket.IO connections. For reliable multi-device real-time gameplay, deploy on platforms supporting long-lived Node processes (for example: Render, Railway, Fly.io).

## License

ISC