const socket = io();

const state = {
  me: null,
  room: null,
  board: null,
  buildMode: false,
  nextBuildNumber: 1,
  timerTick: null,
};

const els = {
  lobbyPanel: document.getElementById("lobbyPanel"),
  gamePanel: document.getElementById("gamePanel"),
  nameInput: document.getElementById("nameInput"),
  codeInput: document.getElementById("codeInput"),
  createBtn: document.getElementById("createBtn"),
  joinBtn: document.getElementById("joinBtn"),
  machineBtn: document.getElementById("machineBtn"),
  lobbyMsg: document.getElementById("lobbyMsg"),
  gameMsg: document.getElementById("gameMsg"),
  winnerMsg: document.getElementById("winnerMsg"),
  roomCode: document.getElementById("roomCode"),
  hostName: document.getElementById("hostName"),
  playerCount: document.getElementById("playerCount"),
  lastCall: document.getElementById("lastCall"),
  phaseLabel: document.getElementById("phaseLabel"),
  phaseTimer: document.getElementById("phaseTimer"),
  copyCodeBtn: document.getElementById("copyCodeBtn"),
  shareBtn: document.getElementById("shareBtn"),
  startBtn: document.getElementById("startBtn"),
  resetBtn: document.getElementById("resetBtn"),
  makeCardBtn: document.getElementById("makeCardBtn"),
  shuffleCardBtn: document.getElementById("shuffleCardBtn"),
  doneBtn: document.getElementById("doneBtn"),
  buildHint: document.getElementById("buildHint"),
  turnStrip: document.getElementById("turnStrip"),
  board: document.getElementById("board"),
  players: document.getElementById("players"),
  called: document.getElementById("called"),
  chatList: document.getElementById("chatList"),
  chatInput: document.getElementById("chatInput"),
  chatSendBtn: document.getElementById("chatSendBtn"),
  quickMessages: document.getElementById("quickMessages"),
  revealSection: document.getElementById("revealSection"),
  revealedBoards: document.getElementById("revealedBoards"),
};

function myId() {
  return socket.id;
}

function setLobbyMsg(msg) {
  els.lobbyMsg.textContent = msg || "";
}

function setGameMsg(msg) {
  els.gameMsg.textContent = msg || "";
}

function setWinnerMsg(msg) {
  els.winnerMsg.textContent = msg || "";
}

function emptyBoard() {
  return Array.from({ length: 5 }, () => Array(5).fill(null));
}

function countPlaced() {
  if (!state.board) return 0;
  let c = 0;
  for (let r = 0; r < 5; r += 1) for (let col = 0; col < 5; col += 1) if (typeof state.board[r][col] === "number") c += 1;
  return c;
}

function validateBoard(board) {
  if (!Array.isArray(board) || board.length !== 5) return false;
  const seen = new Set();
  for (let r = 0; r < 5; r += 1) {
    if (!Array.isArray(board[r]) || board[r].length !== 5) return false;
    for (let c = 0; c < 5; c += 1) {
      const v = board[r][c];
      if (typeof v !== "number" || v < 1 || v > 25 || seen.has(v)) return false;
      seen.add(v);
    }
  }
  return seen.size === 25;
}

function formatSeconds(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  return `${sec}s`;
}

function renderTimerMeta() {
  if (!state.room) return;

  const phase = state.room.phase;
  els.phaseLabel.textContent = phase;

  if (phase === "setup" && state.room.setupEndsAt) {
    els.phaseTimer.textContent = formatSeconds(state.room.setupEndsAt - Date.now());
  } else if (phase === "playing" && state.room.turnEndsAt) {
    els.phaseTimer.textContent = formatSeconds(state.room.turnEndsAt - Date.now());
  } else {
    els.phaseTimer.textContent = "-";
  }
}

function renderBoard() {
  if (!state.board || !state.room) return;

  const calledSet = new Set(state.room.calledNumbers);
  const inSetup = state.room.phase === "lobby" || state.room.phase === "setup";
  const me = state.room.players.find((p) => p.id === myId());
  const meReady = !!me?.ready;
  const canBuild = state.buildMode && inSetup && !meReady;
  const isMyTurn = state.room.currentTurnId === myId();

  els.board.innerHTML = "";

  for (let r = 0; r < 5; r += 1) {
    for (let c = 0; c < 5; c += 1) {
      const value = state.board[r][c];
      const isMarked = typeof value === "number" && calledSet.has(value);
      const canCall = !canBuild && state.room.phase === "playing" && isMyTurn && typeof value === "number" && !calledSet.has(value);
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = `cell ${isMarked ? "marked" : ""} ${canBuild ? "editable" : ""} ${canCall ? "callable" : ""}`;
      cell.textContent = value ?? "";
      cell.disabled = canBuild ? value !== null : !canCall;

      if (canBuild) {
        cell.addEventListener("click", () => {
          if (state.board[r][c] !== null) return;
          state.board[r][c] = state.nextBuildNumber;
          state.nextBuildNumber += 1;
          renderBoard();
          updateBuildHint();

          if (state.nextBuildNumber === 26 && validateBoard(state.board)) {
            socket.emit("save-board", { board: state.board }, (res) => {
              if (!res.ok) return setGameMsg(res.error || "Could not save card.");
              state.buildMode = false;
              setGameMsg("Custom card saved.");
              renderAll();
            });
          }
        });
      } else if (canCall) {
        cell.addEventListener("click", () => {
          socket.emit("call-number", { number: value }, (res) => {
            if (!res.ok) return setGameMsg(res.error || "Unable to call number.");
            setGameMsg(`Called: ${res.label}`);
          });
        });
      }

      els.board.appendChild(cell);
    }
  }
}

function updateBuildHint() {
  if (!state.room) return;
  if (state.room.phase === "playing" || state.room.phase === "ended") {
    els.buildHint.textContent = "";
    return;
  }
  if (state.buildMode) {
    const placed = countPlaced();
    els.buildHint.textContent = placed < 25 ? `Tap a box to place ${state.nextBuildNumber}` : "Saving card...";
    return;
  }
  const me = state.room.players.find((p) => p.id === myId());
  if (state.room.phase === "setup" && me?.ready) {
    els.buildHint.textContent = "Card finalized. Waiting for others or timer.";
    return;
  }
  if (state.room.phase === "setup") {
    els.buildHint.textContent = "Setup time running. Finalize your card.";
    return;
  }
  els.buildHint.textContent = "";
}

function renderTurnStrip() {
  if (!state.room) return;
  const players = state.room.players.filter((p) => p.connected);
  els.turnStrip.innerHTML = "";

  players.forEach((p) => {
    const avatar = document.createElement("div");
    avatar.className = `avatar ${state.room.currentTurnId === p.id ? "active" : ""}`;
    avatar.title = `${p.name}${state.room.currentTurnId === p.id ? " (Turn)" : ""}`;
    avatar.style.borderColor = p.avatar?.color || "#49f6ff";
    avatar.innerHTML = `<span>${p.avatar?.initials || "P"}</span><small>${p.name}</small>`;
    els.turnStrip.appendChild(avatar);
  });
}

function renderPlayers() {
  if (!state.room) return;

  els.players.innerHTML = "";
  state.room.players.forEach((p) => {
    const card = document.createElement("div");
    card.className = "player";
    const isHost = p.id === state.room.hostId;
    const isTurn = p.id === state.room.currentTurnId;
    card.innerHTML = `${p.name}${isHost ? " (Host)" : ""}${isTurn ? " (Turn)" : ""} | Lines: ${p.lines} | ${p.connected ? "Online" : "Offline"}${p.ready ? " | Ready" : ""}`;
    els.players.appendChild(card);
  });
}

function renderCalled() {
  if (!state.room) return;
  els.called.innerHTML = "";
  state.room.calledLabels.forEach((label) => {
    const node = document.createElement("span");
    node.textContent = label;
    els.called.appendChild(node);
  });
}

function renderChat() {
  if (!state.room || !els.chatList) return;
  const messages = state.room.chatHistory || [];
  els.chatList.innerHTML = "";

  messages.forEach((m) => {
    const row = document.createElement("div");
    const mine = m.senderId === myId();
    row.className = `chat-msg ${mine ? "mine" : ""}`;
    row.innerHTML = `<strong>${m.senderName}</strong><span>${m.text}</span>`;
    els.chatList.appendChild(row);
  });

  els.chatList.scrollTop = els.chatList.scrollHeight;
}

function renderControls() {
  if (!state.room) return;

  const isHost = state.room.hostId === myId();
  const canSetup = state.room.phase === "lobby" || state.room.phase === "setup";
  const me = state.room.players.find((p) => p.id === myId());
  const meReady = !!me?.ready;

  els.startBtn.disabled = !isHost || state.room.phase !== "lobby";
  els.resetBtn.disabled = !isHost || state.room.phase !== "ended";
  els.makeCardBtn.disabled = !canSetup || meReady;
  els.shuffleCardBtn.disabled = !canSetup || meReady;
  els.doneBtn.disabled = state.room.phase !== "setup" || meReady;
}

function renderRoomMeta() {
  if (!state.room) return;

  const host = state.room.players.find((p) => p.id === state.room.hostId);
  const connectedCount = state.room.players.filter((p) => p.connected).length;
  els.roomCode.textContent = state.room.code;
  els.hostName.textContent = host ? host.name : "-";
  els.playerCount.textContent = `${connectedCount}/${state.room.players.length}`;
  els.lastCall.textContent = state.room.lastCall || "-";
}

function renderRevealedBoards() {
  if (!state.room || state.room.phase !== "ended" || !state.room.revealedBoards) {
    els.revealSection.classList.add("hidden");
    els.revealedBoards.innerHTML = "";
    return;
  }

  els.revealSection.classList.remove("hidden");
  els.revealedBoards.innerHTML = "";
  const calledSet = new Set(state.room.calledNumbers);

  state.room.revealedBoards.forEach((player) => {
    const wrap = document.createElement("div");
    wrap.className = "reveal-card";

    const title = document.createElement("h4");
    title.textContent = player.name;
    wrap.appendChild(title);

    const grid = document.createElement("div");
    grid.className = "mini-board";

    player.board.forEach((row) => {
      row.forEach((v) => {
        const cell = document.createElement("div");
        cell.className = `mini-cell ${calledSet.has(v) ? "marked" : ""}`;
        cell.textContent = String(v);
        grid.appendChild(cell);
      });
    });

    wrap.appendChild(grid);
    els.revealedBoards.appendChild(wrap);
  });
}

function renderAll() {
  renderRoomMeta();
  renderControls();
  renderTimerMeta();
  renderTurnStrip();
  renderBoard();
  renderPlayers();
  renderCalled();
  renderChat();
  renderRevealedBoards();
  updateBuildHint();

  if (state.room && state.room.winner) {
    const w = state.room.winner;
    if (w?.winners?.length > 1) {
      setWinnerMsg(`Tie winners: ${w.winners.map((x) => x.name).join(", ")}`);
    } else if (w?.winners?.length === 1) {
      setWinnerMsg(`Winner: ${w.winners[0].name} with ${w.winners[0].lines} line(s)!`);
    } else {
      setWinnerMsg("Winner declared.");
    }
  } else {
    setWinnerMsg("");
  }
}

function enterGame() {
  els.lobbyPanel.classList.add("hidden");
  els.gamePanel.classList.remove("hidden");
}

function onJoinSuccess(res, msg) {
  state.room = res.room;
  state.board = res.board;
  state.me = myId();
  state.buildMode = false;
  state.nextBuildNumber = 1;
  enterGame();
  setLobbyMsg("");
  setGameMsg(msg);
  renderAll();
}

function createRoom() {
  const name = els.nameInput.value.trim();
  if (!name) return setLobbyMsg("Enter your name.");

  socket.emit("create-room", { name }, (res) => {
    if (!res.ok) return setLobbyMsg(res.error || "Could not create room.");
    onJoinSuccess(res, "Room created. Invite players and start.");
  });
}

function joinRoom() {
  const name = els.nameInput.value.trim();
  const code = els.codeInput.value.trim().toUpperCase();
  if (!name) return setLobbyMsg("Enter your name.");
  if (!code) return setLobbyMsg("Enter room code.");

  socket.emit("join-room", { code, name }, (res) => {
    if (!res.ok) return setLobbyMsg(res.error || "Could not join room.");
    onJoinSuccess(res, "Joined room. Wait for setup to begin.");
  });
}

els.createBtn.addEventListener("click", createRoom);
els.joinBtn.addEventListener("click", joinRoom);
els.machineBtn.addEventListener("click", () => {
  const name = els.nameInput.value.trim();
  if (!name) return setLobbyMsg("Enter your name.");

  socket.emit("create-vs-machine", { name }, (res) => {
    if (!res.ok) return setLobbyMsg(res.error || "Could not create machine match.");
    onJoinSuccess(res, "Machine room created.");
  });
});

els.startBtn.addEventListener("click", () => {
  socket.emit("start-game", {}, (res) => {
    if (!res.ok) return setGameMsg(res.error || "Unable to start.");
    state.buildMode = false;
    setGameMsg("Setup phase started (60s).");
    renderAll();
  });
});

els.resetBtn.addEventListener("click", () => {
  socket.emit("reset-game", {}, (res) => {
    if (!res.ok) return setGameMsg(res.error || "Unable to reset game.");
    state.buildMode = false;
    state.nextBuildNumber = 1;
    setWinnerMsg("");
    setGameMsg("New round is ready.");
  });
});

els.makeCardBtn.addEventListener("click", () => {
  if (!state.room || (state.room.phase !== "lobby" && state.room.phase !== "setup")) return;
  state.buildMode = true;
  state.nextBuildNumber = 1;
  state.board = emptyBoard();
  setGameMsg("Build mode started. Tap boxes to place 1 to 25.");
  renderAll();
});

els.shuffleCardBtn.addEventListener("click", () => {
  if (!state.room || (state.room.phase !== "lobby" && state.room.phase !== "setup")) return;
  socket.emit("shuffle-board", {}, (res) => {
    if (!res.ok) return setGameMsg(res.error || "Could not shuffle card.");
    state.buildMode = false;
    state.nextBuildNumber = 1;
    state.board = res.board;
    setGameMsg("New random card generated.");
    renderAll();
  });
});

els.doneBtn.addEventListener("click", () => {
  if (!state.room || state.room.phase !== "setup") return;
  socket.emit("setup-done", {}, (res) => {
    if (!res.ok) return setGameMsg(res.error || "Could not finalize card.");
    state.buildMode = false;
    setGameMsg("Card finalized.");
    renderAll();
  });
});

els.copyCodeBtn.addEventListener("click", async () => {
  if (!state.room?.code) return;
  try {
    await navigator.clipboard.writeText(state.room.code);
    setGameMsg("Room code copied.");
  } catch {
    setGameMsg(`Copy failed. Room code: ${state.room.code}`);
  }
});

els.shareBtn.addEventListener("click", async () => {
  if (!state.room?.code) return;
  const shareText = `Join my Geeks for Bings room: ${state.room.code}`;

  if (navigator.share) {
    try {
      await navigator.share({ title: "Geeks for Bings", text: shareText });
      setGameMsg("Share dialog opened.");
      return;
    } catch {
      // ignore and fallback to clipboard
    }
  }

  try {
    await navigator.clipboard.writeText(shareText);
    setGameMsg("Share text copied to clipboard.");
  } catch {
    setGameMsg(shareText);
  }
});

function sendChat(text) {
  if (!state.room) return;
  socket.emit("chat-message", { text }, (res) => {
    if (!res?.ok) setGameMsg(res?.error || "Message failed.");
  });
}

els.chatSendBtn?.addEventListener("click", () => {
  const text = els.chatInput.value.trim();
  if (!text) return;
  els.chatInput.value = "";
  sendChat(text);
});

els.chatInput?.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const text = els.chatInput.value.trim();
  if (!text) return;
  els.chatInput.value = "";
  sendChat(text);
});

els.quickMessages?.addEventListener("click", (e) => {
  const target = e.target.closest("[data-text]");
  if (!target) return;
  sendChat(target.getAttribute("data-text"));
});

socket.on("room-update", (room) => {
  const prevPhase = state.room?.phase;
  const prevTurn = state.room?.currentTurnId;
  state.room = room;

  if (room.phase === "setup" && prevPhase !== "setup") {
    state.buildMode = false;
    setGameMsg("Board setup phase live: 60 seconds.");
  }

  if (room.phase === "playing" && prevPhase !== "playing") {
    state.buildMode = false;
    setGameMsg("Game started. 15 seconds per turn.");
  }

  if (room.phase === "playing" && prevTurn !== room.currentTurnId) {
    const turnPlayer = room.players.find((p) => p.id === room.currentTurnId);
    if (turnPlayer) {
      setGameMsg(room.currentTurnId === myId() ? "Your turn. Tap a number on your card." : `${turnPlayer.name}'s turn.`);
    }
  }

  renderAll();
});

socket.on("number-drawn", ({ label, by }) => {
  setGameMsg(`Number called: ${label}${by ? ` by ${by}` : ""}`);
  renderBoard();
});

socket.on("bingo-winner", (winner) => {
  if (winner?.winners?.length > 1) {
    setWinnerMsg(`Tie winners: ${winner.winners.map((x) => x.name).join(", ")}`);
  } else if (winner?.winners?.length === 1) {
    setWinnerMsg(`Winner: ${winner.winners[0].name} with ${winner.winners[0].lines} line(s)!`);
  } else {
    setWinnerMsg("Winner declared.");
  }
});

socket.on("board-update", ({ board }) => {
  state.board = board;
  state.buildMode = false;
  state.nextBuildNumber = 1;
  renderAll();
});

if (!state.timerTick) {
  state.timerTick = setInterval(() => {
    if (!state.room) return;
    if (state.room.phase === "setup" || state.room.phase === "playing") renderTimerMeta();
  }, 250);
}
