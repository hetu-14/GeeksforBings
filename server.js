const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 6;
const BOT_ID = "BOT_MACHINE";
const SETUP_MS = 60_000;
const TURN_MS = 15_000;

const rooms = new Map();

app.use(express.static(path.join(__dirname, "public")));

function randomRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i += 1) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function generateUniqueRoomCode() {
  let code = randomRoomCode();
  while (rooms.has(code)) code = randomRoomCode();
  return code;
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function range(from, to) {
  const nums = [];
  for (let i = from; i <= to; i += 1) nums.push(i);
  return nums;
}

function generateBoard() {
  const nums = shuffle(range(1, 25));
  const grid = [];
  for (let r = 0; r < 5; r += 1) grid.push(nums.slice(r * 5, r * 5 + 5));
  return grid;
}

function getCallLabel(num) {
  return String(num);
}

function makeAvatar(name, id) {
  const safe = String(name || "Player").trim() || "Player";
  const initials = safe.split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() || "").join("") || "P";
  const palette = ["#4cc9f0", "#80ed99", "#ffd166", "#ff8fab", "#c77dff", "#f8961e"];
  const hash = [...String(id || safe)].reduce((a, c) => a + c.charCodeAt(0), 0);
  return { initials, color: palette[hash % palette.length] };
}

function countCompletedLines(board, markedNumbers) {
  let lines = 0;
  const isMarked = (cell) => markedNumbers.has(cell);

  for (let r = 0; r < 5; r += 1) if (board[r].every(isMarked)) lines += 1;

  for (let c = 0; c < 5; c += 1) {
    let ok = true;
    for (let r = 0; r < 5; r += 1) {
      if (!isMarked(board[r][c])) {
        ok = false;
        break;
      }
    }
    if (ok) lines += 1;
  }

  let diag1 = true;
  let diag2 = true;
  for (let i = 0; i < 5; i += 1) {
    if (!isMarked(board[i][i])) diag1 = false;
    if (!isMarked(board[i][4 - i])) diag2 = false;
  }

  if (diag1) lines += 1;
  if (diag2) lines += 1;

  return lines;
}

function isValidCustomBoard(board) {
  if (!Array.isArray(board) || board.length !== 5) return false;
  const seen = new Set();
  for (let r = 0; r < 5; r += 1) {
    if (!Array.isArray(board[r]) || board[r].length !== 5) return false;
    for (let c = 0; c < 5; c += 1) {
      const v = board[r][c];
      if (!Number.isInteger(v) || v < 1 || v > 25 || seen.has(v)) return false;
      seen.add(v);
    }
  }
  return seen.size === 25;
}

function clearTimers(room) {
  if (room.setupTimer) clearTimeout(room.setupTimer);
  if (room.turnTimer) clearTimeout(room.turnTimer);
  if (room.botTimer) clearTimeout(room.botTimer);
  room.setupTimer = null;
  room.turnTimer = null;
  room.botTimer = null;
}

function activeTurnPlayers(room) {
  return [...room.players.values()].filter((p) => p.connected);
}

function serializeRoom(room) {
  const reveal = room.phase === "ended";
  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    winner: room.winner,
    calledNumbers: [...room.calledNumbers],
    calledLabels: room.calledHistory.map(getCallLabel),
    lastCall: room.calledHistory.length ? getCallLabel(room.calledHistory[room.calledHistory.length - 1]) : null,
    players: [...room.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      lines: p.lines,
      hasBingo: p.hasBingo,
      connected: p.connected,
      isBot: !!p.isBot,
      avatar: p.avatar,
      ready: !!p.ready,
    })),
    isVsMachine: !!room.isVsMachine,
    chatHistory: room.chatHistory,
    setupEndsAt: room.setupEndsAt,
    turnEndsAt: room.turnEndsAt,
    currentTurnId: room.currentTurnId,
    turnSeconds: TURN_MS / 1000,
    setupSeconds: SETUP_MS / 1000,
    revealedBoards: reveal
      ? [...room.players.values()].map((p) => ({ id: p.id, name: p.name, board: p.board, isBot: !!p.isBot, avatar: p.avatar }))
      : null,
  };
}

function emitRoom(code, room) {
  io.to(code).emit("room-update", serializeRoom(room));
}

function endGame(code, room, winner) {
  room.winner = winner;
  room.phase = "ended";
  room.currentTurnId = null;
  room.turnEndsAt = null;
  clearTimers(room);
  io.to(code).emit("bingo-winner", room.winner);
  emitRoom(code, room);
}

function refreshLinesAndAutoWinner(code, room) {
  if (room.winner) return;
  const winners = [];

  room.players.forEach((player) => {
    player.lines = countCompletedLines(player.board, room.calledNumbers);
    if (player.lines >= 5) {
      player.hasBingo = true;
      winners.push({ id: player.id, name: player.name, lines: player.lines });
    }
  });

  if (winners.length) {
    endGame(code, room, {
      isTie: winners.length > 1,
      winners,
      lines: Math.max(...winners.map((w) => w.lines)),
    });
  }
}

function makeBotMoveIfNeeded(code, room) {
  if (room.phase !== "playing" || room.currentTurnId !== BOT_ID || room.winner) return;
  if (room.botTimer) clearTimeout(room.botTimer);

  room.botTimer = setTimeout(() => {
    const bot = room.players.get(BOT_ID);
    if (!bot || !bot.connected || room.currentTurnId !== BOT_ID || room.phase !== "playing") return;

    const available = bot.board.flat().filter((n) => !room.calledNumbers.has(n));
    if (!available.length) {
      advanceTurn(code, room);
      return;
    }

    const n = available[Math.floor(Math.random() * available.length)];
    room.calledNumbers.add(n);
    room.calledHistory.push(n);
    io.to(code).emit("number-drawn", { number: n, label: getCallLabel(n), by: bot.name });
    refreshLinesAndAutoWinner(code, room);
    if (room.phase === "playing") {
      emitRoom(code, room);
      advanceTurn(code, room);
    }
  }, 1200);
}

function advanceTurn(code, room) {
  if (room.phase !== "playing" || room.winner) return;
  const order = activeTurnPlayers(room).map((p) => p.id);
  if (!order.length) return;

  if (!room.currentTurnId || !order.includes(room.currentTurnId)) {
    room.currentTurnId = order[0];
  } else {
    const idx = order.indexOf(room.currentTurnId);
    room.currentTurnId = order[(idx + 1) % order.length];
  }

  room.turnEndsAt = Date.now() + TURN_MS;
  room.turnTick += 1;
  const tick = room.turnTick;

  if (room.turnTimer) clearTimeout(room.turnTimer);
  room.turnTimer = setTimeout(() => {
    if (!rooms.has(code)) return;
    const latest = rooms.get(code);
    if (!latest || latest.phase !== "playing" || latest.winner) return;
    if (latest.turnTick !== tick) return;
    advanceTurn(code, latest);
    emitRoom(code, latest);
  }, TURN_MS);

  emitRoom(code, room);
  makeBotMoveIfNeeded(code, room);
}

function startPlayPhase(code, room) {
  if (room.phase !== "setup") return;
  room.phase = "playing";
  room.setupEndsAt = null;
  room.currentTurnId = null;
  room.turnTick += 1;
  advanceTurn(code, room);
}

function allConnectedPlayersReady(room) {
  return [...room.players.values()]
    .filter((p) => p.connected)
    .every((p) => p.ready);
}

function finalizeUnreadyPlayers(room) {
  room.players.forEach((p) => {
    if (!p.connected || p.ready) return;
    if (!isValidCustomBoard(p.board)) {
      p.board = generateBoard();
      if (!p.isBot) io.to(p.id).emit("board-update", { board: p.board });
    }
    p.ready = true;
  });
}

function startSetupPhase(code, room) {
  room.players.forEach((p) => {
    if (!p.connected) return;
    p.ready = !!p.isBot;
  });
  room.phase = "setup";
  room.setupEndsAt = Date.now() + SETUP_MS;
  emitRoom(code, room);

  if (room.setupTimer) clearTimeout(room.setupTimer);
  room.setupTimer = setTimeout(() => {
    if (!rooms.has(code)) return;
    const latest = rooms.get(code);
    if (!latest || latest.phase !== "setup") return;
    finalizeUnreadyPlayers(latest);
    emitRoom(code, latest);
    startPlayPhase(code, latest);
  }, SETUP_MS);
}

io.on("connection", (socket) => {
  socket.on("create-room", ({ name }, cb) => {
    const safeName = String(name || "Player").trim().slice(0, 24) || "Player";
    const code = generateUniqueRoomCode();

    const room = {
      code,
      hostId: socket.id,
      phase: "lobby",
      winner: null,
      isVsMachine: false,
      calledNumbers: new Set(),
      calledHistory: [],
      chatHistory: [],
      players: new Map(),
      setupTimer: null,
      turnTimer: null,
      botTimer: null,
      setupEndsAt: null,
      turnEndsAt: null,
      currentTurnId: null,
      turnTick: 0,
    };

    room.players.set(socket.id, {
      id: socket.id,
      name: safeName,
      board: generateBoard(),
      lines: 0,
      hasBingo: false,
      connected: true,
      isBot: false,
      avatar: makeAvatar(safeName, socket.id),
      ready: false,
    });

    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;

    cb({ ok: true, room: serializeRoom(room), board: room.players.get(socket.id).board });
  });

  socket.on("create-vs-machine", ({ name }, cb) => {
    const safeName = String(name || "Player").trim().slice(0, 24) || "Player";
    const code = generateUniqueRoomCode();

    const room = {
      code,
      hostId: socket.id,
      phase: "lobby",
      winner: null,
      isVsMachine: true,
      calledNumbers: new Set(),
      calledHistory: [],
      chatHistory: [],
      players: new Map(),
      setupTimer: null,
      turnTimer: null,
      botTimer: null,
      setupEndsAt: null,
      turnEndsAt: null,
      currentTurnId: null,
      turnTick: 0,
    };

    room.players.set(socket.id, {
      id: socket.id,
      name: safeName,
      board: generateBoard(),
      lines: 0,
      hasBingo: false,
      connected: true,
      isBot: false,
      avatar: makeAvatar(safeName, socket.id),
      ready: false,
    });

    room.players.set(BOT_ID, {
      id: BOT_ID,
      name: "Machine",
      board: generateBoard(),
      lines: 0,
      hasBingo: false,
      connected: true,
      isBot: true,
      avatar: makeAvatar("Machine", BOT_ID),
      ready: true,
    });

    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;

    cb({ ok: true, room: serializeRoom(room), board: room.players.get(socket.id).board });
  });

  socket.on("join-room", ({ code, name }, cb) => {
    const safeCode = String(code || "").toUpperCase().trim();
    const safeName = String(name || "Player").trim().slice(0, 24) || "Player";
    const room = rooms.get(safeCode);

    if (!room) return cb({ ok: false, error: "Room not found." });
    if (room.isVsMachine) return cb({ ok: false, error: "This room is machine-only." });
    if (room.phase !== "lobby") return cb({ ok: false, error: "Game already started." });
    if (room.players.size >= MAX_PLAYERS) return cb({ ok: false, error: "Room is full (max 6 players)." });

    room.players.set(socket.id, {
      id: socket.id,
      name: safeName,
      board: generateBoard(),
      lines: 0,
      hasBingo: false,
      connected: true,
      isBot: false,
      avatar: makeAvatar(safeName, socket.id),
      ready: false,
    });

    socket.join(safeCode);
    socket.data.roomCode = safeCode;
    emitRoom(safeCode, room);
    cb({ ok: true, room: serializeRoom(room), board: room.players.get(socket.id).board });
  });

  socket.on("start-game", (_, cb) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room) return cb({ ok: false, error: "Room not found." });
    if (room.hostId !== socket.id) return cb({ ok: false, error: "Only host can start." });
    if (room.phase !== "lobby") return cb({ ok: false, error: "Game already started." });

    const activePlayers = [...room.players.values()].filter((p) => p.connected).length;
    if (!room.isVsMachine && activePlayers < MIN_PLAYERS) return cb({ ok: false, error: "Need at least 2 players." });

    startSetupPhase(code, room);
    cb({ ok: true });
  });

  socket.on("setup-done", (_, cb) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room) return cb?.({ ok: false, error: "Room not found." });
    if (room.phase !== "setup") return cb?.({ ok: false, error: "Setup phase is not active." });
    const player = room.players.get(socket.id);
    if (!player || player.isBot || !player.connected) return cb?.({ ok: false, error: "Invalid player." });

    if (!isValidCustomBoard(player.board)) return cb?.({ ok: false, error: "Finalize failed: card must contain unique 1-25." });
    player.ready = true;
    emitRoom(code, room);

    if (allConnectedPlayersReady(room)) {
      startPlayPhase(code, room);
    }
    cb?.({ ok: true });
  });

  socket.on("call-number", ({ number }, cb) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    const player = room?.players.get(socket.id);

    if (!room) return cb({ ok: false, error: "Room not found." });
    if (!player || !player.connected || player.isBot) return cb({ ok: false, error: "Invalid player." });
    if (room.phase !== "playing") return cb({ ok: false, error: "Game is not in play phase." });
    if (room.winner) return cb({ ok: false, error: "Game already has a winner." });
    if (room.currentTurnId !== socket.id) return cb({ ok: false, error: "Not your turn." });

    const n = Number(number);
    if (!Number.isInteger(n) || n < 1 || n > 25) return cb({ ok: false, error: "Pick a number from 1 to 25." });
    if (room.calledNumbers.has(n)) return cb({ ok: false, error: "Number already called." });

    room.calledNumbers.add(n);
    room.calledHistory.push(n);
    io.to(code).emit("number-drawn", { number: n, label: getCallLabel(n), by: player.name });

    refreshLinesAndAutoWinner(code, room);
    if (room.phase === "playing") {
      advanceTurn(code, room);
    }

    cb({ ok: true, number: n, label: getCallLabel(n) });
  });

  socket.on("recount-lines", (_, cb) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room) return cb?.({ ok: false, error: "Room not found." });
    const player = room.players.get(socket.id);
    if (!player) return cb?.({ ok: false, error: "Player not found." });

    player.lines = countCompletedLines(player.board, room.calledNumbers);
    emitRoom(code, room);
    cb?.({ ok: true, lines: player.lines });
  });

  socket.on("shuffle-board", (_, cb) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room) return cb?.({ ok: false, error: "Room not found." });
    if (room.phase !== "lobby" && room.phase !== "setup") return cb?.({ ok: false, error: "Board setup time is over." });
    const player = room.players.get(socket.id);
    if (!player) return cb?.({ ok: false, error: "Player not found." });
    if (player.isBot) return cb?.({ ok: false, error: "Invalid player." });

    player.board = generateBoard();
    player.lines = 0;
    player.hasBingo = false;
    player.ready = false;
    io.to(socket.id).emit("board-update", { board: player.board });
    emitRoom(code, room);
    cb?.({ ok: true, board: player.board });
  });

  socket.on("save-board", ({ board }, cb) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room) return cb?.({ ok: false, error: "Room not found." });
    if (room.phase !== "lobby" && room.phase !== "setup") return cb?.({ ok: false, error: "Board setup time is over." });
    const player = room.players.get(socket.id);
    if (!player) return cb?.({ ok: false, error: "Player not found." });
    if (player.isBot) return cb?.({ ok: false, error: "Invalid player." });
    if (!isValidCustomBoard(board)) return cb?.({ ok: false, error: "Invalid board format." });

    player.board = board.map((row) => [...row]);
    player.lines = 0;
    player.hasBingo = false;
    player.ready = false;
    io.to(socket.id).emit("board-update", { board: player.board });
    emitRoom(code, room);
    cb?.({ ok: true });
  });

  socket.on("reset-game", (_, cb) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room) return cb?.({ ok: false, error: "Room not found." });
    if (room.hostId !== socket.id) return cb?.({ ok: false, error: "Only host can reset." });
    if (room.phase !== "ended") return cb?.({ ok: false, error: "Round is not finished yet." });

    clearTimers(room);
    room.phase = "lobby";
    room.winner = null;
    room.calledNumbers = new Set();
    room.calledHistory = [];
    room.setupEndsAt = null;
    room.turnEndsAt = null;
    room.currentTurnId = null;
    room.turnTick += 1;

    room.players.forEach((player) => {
      player.board = generateBoard();
      player.lines = 0;
      player.hasBingo = false;
      player.ready = !!player.isBot;
      if (!player.isBot) io.to(player.id).emit("board-update", { board: player.board });
    });

    emitRoom(code, room);
    cb?.({ ok: true });
  });

  socket.on("chat-message", ({ text }, cb) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room) return cb?.({ ok: false, error: "Room not found." });
    const player = room.players.get(socket.id);
    if (!player || !player.connected) return cb?.({ ok: false, error: "Player not found." });

    const safeText = String(text || "").trim().slice(0, 120);
    if (!safeText) return cb?.({ ok: false, error: "Empty message." });

    const msg = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      senderId: player.id,
      senderName: player.name,
      text: safeText,
      ts: Date.now(),
    };

    room.chatHistory.push(msg);
    if (room.chatHistory.length > 100) room.chatHistory.shift();
    io.to(code).emit("new-chat-message", msg);
    emitRoom(code, room);
    cb?.({ ok: true });
  });

  socket.on("disconnect", () => {
    const code = socket.data.roomCode;
    if (!code) return;

    const room = rooms.get(code);
    if (!room) return;

    const player = room.players.get(socket.id);
    if (player) player.connected = false;

    if (room.hostId === socket.id) {
      const nextHost = [...room.players.values()].find((p) => p.connected && !p.isBot && p.id !== socket.id);
      if (nextHost) room.hostId = nextHost.id;
    }

    const activeHumans = [...room.players.values()].some((p) => p.connected && !p.isBot);
    if (!activeHumans) {
      clearTimers(room);
      rooms.delete(code);
      return;
    }

    if (room.phase === "playing" && room.currentTurnId === socket.id) {
      advanceTurn(code, room);
    } else {
      emitRoom(code, room);
    }
  });
});

server.listen(PORT, () => {
  console.log(`Geeks for Bings running on http://localhost:${PORT}`);
});
