/* ---------- Firebase refs ---------- */
const auth = firebase.auth();
const db = firebase.database();

/* ---------- Sound (synthesized, no audio files needed) ---------- */
let soundOn = true;
let audioCtx = null;
function getAudioCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

function playTone(freq, duration, type, gainValue, delay = 0) {
  if (!soundOn) return;
  try {
    const ctx = getAudioCtx();
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(gainValue, start);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    osc.stop(start + duration);
  } catch { /* audio needs a user gesture first — ignore until then */ }
}

function playNoiseBurst(duration, gainValue, filterFreq) {
  if (!soundOn) return;
  try {
    const ctx = getAudioCtx();
    const bufferSize = ctx.sampleRate * duration;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = filterFreq;
    const gain = ctx.createGain();
    gain.gain.value = gainValue;
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start();
  } catch { /* ignore */ }
}

function sfxClick() { playTone(520, 0.05, 'square', 0.05); }
function sfxPlaceShip() { playTone(300, 0.08, 'sine', 0.08); }
function sfxError() { playTone(140, 0.15, 'sawtooth', 0.06); }
function sfxFire() { playTone(700, 0.12, 'triangle', 0.08); playNoiseBurst(0.15, 0.05, 1200); }
function sfxMiss() { playNoiseBurst(0.35, 0.08, 500); }
function sfxHit() { playNoiseBurst(0.3, 0.15, 900); playTone(160, 0.25, 'sawtooth', 0.12); }
function sfxTakingHit() { playNoiseBurst(0.3, 0.15, 700); playTone(110, 0.3, 'sawtooth', 0.14); }
function sfxSunk() {
  playNoiseBurst(0.5, 0.2, 700);
  playTone(200, 0.4, 'sawtooth', 0.14, 0);
  playTone(100, 0.5, 'sawtooth', 0.14, 0.15);
}
function sfxWin() {
  [523, 659, 784, 1047].forEach((f, i) => playTone(f, 0.3, 'triangle', 0.1, i * 0.12));
}
function sfxLose() {
  [400, 340, 260, 180].forEach((f, i) => playTone(f, 0.35, 'sawtooth', 0.1, i * 0.15));
}

/* ---------- Constants ---------- */
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const STALE_ROOM_MS = 60 * 60 * 1000;
const BOARD_SIZE = 10;
const SHIPS = [
  { id: 'carrier', name: 'Carrier', size: 5 },
  { id: 'battleship', name: 'Battleship', size: 4 },
  { id: 'cruiser', name: 'Cruiser', size: 3 },
  { id: 'submarine', name: 'Submarine', size: 3 },
  { id: 'destroyer', name: 'Destroyer', size: 2 }
];
const TOTAL_SHIP_CELLS = SHIPS.reduce((sum, s) => sum + s.size, 0); // 17

/* ---------- DOM ---------- */
const screens = {
  name: document.getElementById('screenName'),
  lobby: document.getElementById('screenLobby'),
  waiting: document.getElementById('screenWaiting'),
  placement: document.getElementById('screenPlacement'),
  battle: document.getElementById('screenBattle')
};

const nameInput = document.getElementById('nameInput');
const nameContinueBtn = document.getElementById('nameContinueBtn');
const nameError = document.getElementById('nameError');

const createRoomBtn = document.getElementById('createRoomBtn');
const joinCodeInput = document.getElementById('joinCodeInput');
const joinRoomBtn = document.getElementById('joinRoomBtn');
const lobbyError = document.getElementById('lobbyError');

const roomCodeDisplay = document.getElementById('roomCodeDisplay');
const cancelWaitingBtn = document.getElementById('cancelWaitingBtn');

const placementRoomCode = document.getElementById('placementRoomCode');
const placementStatus = document.getElementById('placementStatus');
const shipTray = document.getElementById('shipTray');
const rotateBtn = document.getElementById('rotateBtn');
const randomizeBtn = document.getElementById('randomizeBtn');
const clearBtn = document.getElementById('clearBtn');
const placementBoard = document.getElementById('placementBoard');
const readyBtn = document.getElementById('readyBtn');
const waitingForOpponentReady = document.getElementById('waitingForOpponentReady');

const battleRoomCode = document.getElementById('battleRoomCode');
const chipX = document.getElementById('chipX');
const chipO = document.getElementById('chipO');
const nameXEl = document.getElementById('nameX');
const nameOEl = document.getElementById('nameO');
const statusText = document.getElementById('statusText');
const enemyBoard = document.getElementById('enemyBoard');
const ownBoard = document.getElementById('ownBoard');
const enemyFleetStatus = document.getElementById('enemyFleetStatus');
const ownFleetStatus = document.getElementById('ownFleetStatus');
const leaveMatchBtn = document.getElementById('leaveMatchBtn');

const winOverlay = document.getElementById('winOverlay');
const winText = document.getElementById('winText');
const rematchBtn = document.getElementById('rematchBtn');
const backToLobbyBtn = document.getElementById('backToLobbyBtn');

const toastEl = document.getElementById('toast');
const soundToggleBtn = document.getElementById('soundToggleBtn');

soundToggleBtn.addEventListener('click', () => {
  soundOn = !soundOn;
  soundToggleBtn.setAttribute('aria-pressed', String(soundOn));
  soundToggleBtn.textContent = soundOn ? '🔊 Sound' : '🔈 Sound';
  if (soundOn) sfxClick();
});

/* ---------- State ---------- */
let playerName = '';
let roomCode = null;
let mySymbol = null;
let roomRef = null;
let roomListener = null;
let lastPublic = null;

let placedShips = {};      // shipId -> [{row,col}, ...]
let orientation = 'H';
let selectedShipId = SHIPS[0].id;
let myShips = null;        // flattened [{row,col,shipId}] once Ready is pressed
let readySent = false;

/* ---------- Screen helpers ---------- */
function showScreen(name) {
  Object.values(screens).forEach(el => el.classList.remove('visible'));
  screens[name].classList.add('visible');
}

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add('visible');
  setTimeout(() => toastEl.classList.remove('visible'), 2600);
}

function cellKey(row, col) { return `${row}_${col}`; }

/* ---------- Auth ---------- */
auth.signInAnonymously().catch(err => {
  console.error(err);
  showToast('Could not connect. Check your internet connection.');
});

auth.onAuthStateChanged(user => {
  if (user) cleanupStaleRooms();
});

/* ---------- Stale room cleanup (best effort) ---------- */
async function cleanupStaleRooms() {
  try {
    const cutoff = Date.now() - STALE_ROOM_MS;
    const snap = await db.ref('roomIndex').orderByChild('lastActivityAt').endAt(cutoff).get();
    if (!snap.exists()) return;
    const deletions = [];
    snap.forEach(child => {
      deletions.push(db.ref('roomIndex/' + child.key).remove());
      deletions.push(db.ref('rooms/' + child.key + '/public').remove());
      // Note: rooms/{code}/private/{uid} entries can only be deleted by their
      // owning uid (that's what keeps ship placements hidden from opponents),
      // so orphaned private data may briefly linger — harmless, never readable
      // by anyone else, and gets overwritten next time that uid plays again.
    });
    await Promise.all(deletions);
  } catch (err) {
    console.warn('Stale room cleanup skipped:', err.message);
  }
}

function touchActivity(code) {
  db.ref('roomIndex/' + code + '/lastActivityAt').set(Date.now()).catch(() => {});
}

/* ---------- Name screen ---------- */
nameContinueBtn.addEventListener('click', () => {
  sfxClick();
  const val = nameInput.value.trim();
  if (!val) { nameError.textContent = 'Please enter a name.'; return; }
  playerName = val.slice(0, 16);
  nameError.textContent = '';
  showScreen('lobby');
});
nameInput.addEventListener('keydown', e => { if (e.key === 'Enter') nameContinueBtn.click(); });

/* ---------- Lobby: create ---------- */
function generateRoomCode() {
  let code = '';
  for (let i = 0; i < 5; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return code;
}

createRoomBtn.addEventListener('click', async () => {
  sfxClick();
  lobbyError.textContent = '';
  createRoomBtn.disabled = true;
  try {
    let code = generateRoomCode();
    for (let attempt = 0; attempt < 5; attempt++) {
      const snap = await db.ref('roomIndex/' + code).get();
      if (!snap.exists()) break;
      code = generateRoomCode();
    }

    const now = Date.now();
    const uid = auth.currentUser.uid;

    await db.ref('roomIndex/' + code).set({ lastActivityAt: now });
    await db.ref('rooms/' + code + '/public').set({
      status: 'waiting',
      players: { X: { name: playerName, uid, ready: false } },
      currentTurn: null,
      pendingShot: null,
      shotsFiredBy: { X: {}, O: {} },
      shipsRemaining: { X: TOTAL_SHIP_CELLS, O: TOTAL_SHIP_CELLS },
      winner: null,
      createdAt: now,
      lastActivityAt: now
    });

    roomCode = code;
    mySymbol = 'X';
    roomCodeDisplay.textContent = code;

    db.ref(`rooms/${code}/public/players/X`).onDisconnect().remove();
    db.ref(`rooms/${code}/private/${uid}`).onDisconnect().remove();

    showScreen('waiting');
    attachRoomListener();
  } catch (err) {
    console.error(err);
    lobbyError.textContent = 'Could not create match. Try again.';
  } finally {
    createRoomBtn.disabled = false;
  }
});

cancelWaitingBtn.addEventListener('click', async () => {
  if (roomRef) {
    await db.ref(`rooms/${roomCode}/public/players/X`).remove().catch(() => {});
    detachRoomListener();
  }
  roomCode = null; mySymbol = null;
  showScreen('lobby');
});

/* ---------- Lobby: join ---------- */
joinCodeInput.addEventListener('input', () => {
  joinCodeInput.value = joinCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
});

joinRoomBtn.addEventListener('click', async () => {
  sfxClick();
  lobbyError.textContent = '';
  const code = joinCodeInput.value.trim().toUpperCase();
  if (code.length < 4) { lobbyError.textContent = 'Enter the 5-character match code.'; return; }

  joinRoomBtn.disabled = true;
  const uid = auth.currentUser.uid;
  const ref = db.ref('rooms/' + code + '/public');

  try {
    const result = await ref.transaction(room => {
      if (room === null) return room;
      if (room.players && room.players.O) return; // full -> abort
      room.players = room.players || {};
      room.players.O = { name: playerName, uid, ready: false };
      room.status = 'placing';
      room.lastActivityAt = Date.now();
      return room;
    });

    if (!result.committed || !result.snapshot.exists()) {
      lobbyError.textContent = 'Match not found or already full.';
      return;
    }

    roomCode = code;
    mySymbol = 'O';
    db.ref(`rooms/${code}/public/players/O`).onDisconnect().remove();
    db.ref(`rooms/${code}/private/${uid}`).onDisconnect().remove();

    touchActivity(code);
    attachRoomListener();
  } catch (err) {
    console.error(err);
    lobbyError.textContent = 'Could not join match. Try again.';
  } finally {
    joinRoomBtn.disabled = false;
  }
});

/* ---------- Room listener ---------- */
function attachRoomListener() {
  roomRef = db.ref('rooms/' + roomCode + '/public');
  roomListener = roomRef.on('value', snap => {
    const pub = snap.val();
    if (!pub) { showToast('Match closed.'); returnToLobby(); return; }
    lastPublic = pub;
    render(pub);
  });
}

function detachRoomListener() {
  if (roomRef && roomListener) roomRef.off('value', roomListener);
  roomRef = null; roomListener = null;
}

function returnToLobby() {
  detachRoomListener();
  winOverlay.classList.remove('visible', 'win-state', 'lose-state');
  roomCode = null; mySymbol = null;
  placedShips = {}; myShips = null; readySent = false;
  selectedShipId = SHIPS[0].id;
  prevShotsFiredBy = null;
  joinCodeInput.value = '';
  showScreen('lobby');
}

/* ---------- Render dispatcher ---------- */
let lastStatus = null;
function render(pub) {
  const opponentSymbol = mySymbol === 'X' ? 'O' : 'X';
  const nameX = pub.players && pub.players.X ? pub.players.X.name : 'Player 1';
  const nameO = pub.players && pub.players.O ? pub.players.O.name : 'Waiting...';

  if (pub.status === 'waiting') {
    showScreen('waiting');
    roomCodeDisplay.textContent = roomCode;
    lastStatus = pub.status;
    return;
  }

  if (lastStatus === 'waiting' && pub.status === 'placing') {
    showToast('Opponent joined! Place your fleet.');
  }
  lastStatus = pub.status;

  if (pub.status === 'placing') {
    showScreen('placement');
    placementRoomCode.textContent = roomCode;
    const opponentReady = pub.players && pub.players[opponentSymbol] && pub.players[opponentSymbol].ready;
    const meReady = pub.players && pub.players[mySymbol] && pub.players[mySymbol].ready;
    waitingForOpponentReady.classList.toggle('hidden', !meReady);
    placementStatus.textContent = opponentReady
      ? 'Opponent is ready — finish your fleet!'
      : 'Place your fleet';
    return;
  }

  if (pub.status === 'battle' || pub.status === 'finished') {
    showScreen('battle');
    battleRoomCode.textContent = roomCode;
    nameXEl.textContent = nameX + (mySymbol === 'X' ? ' (you)' : '');
    nameOEl.textContent = nameO + (mySymbol === 'O' ? ' (you)' : '');
    chipX.classList.toggle('active', pub.currentTurn === 'X' && pub.status === 'battle');
    chipO.classList.toggle('active', pub.currentTurn === 'O' && pub.status === 'battle');

    if (pub.status === 'battle') {
      if (pub.pendingShot && pub.pendingShot.by === mySymbol) {
        statusText.textContent = 'Shot fired — awaiting result...';
      } else if (pub.currentTurn === mySymbol) {
        statusText.textContent = 'Your turn — fire!';
      } else {
        const oppName = opponentSymbol === 'X' ? nameX : nameO;
        statusText.textContent = `${oppName}'s turn`;
      }
    }

    renderEnemyBoard(pub, opponentSymbol);
    renderOwnBoard(pub, opponentSymbol);
    renderFleetStatus(pub, opponentSymbol);
    playSoundsForNewShots(pub, opponentSymbol);

    // If someone just fired at me, and I'm the defender, resolve it.
    if (pub.status === 'battle' && pub.pendingShot && pub.pendingShot.by === opponentSymbol) {
      resolveShot(pub.pendingShot);
    }

    if (pub.status === 'finished') {
      const winnerName = pub.winner === 'X' ? nameX : nameO;
      const iWon = pub.winner === mySymbol;
      winText.textContent = iWon ? 'Victory! Enemy fleet destroyed.' : `${winnerName} wins — your fleet was destroyed.`;
      if (!winOverlay.classList.contains('visible')) {
        winOverlay.classList.add('visible');
        winOverlay.classList.toggle('win-state', iWon);
        winOverlay.classList.toggle('lose-state', !iWon);
        if (iWon) { sfxWin(); spawnConfetti(); } else { sfxLose(); }
      }
    } else {
      winOverlay.classList.remove('visible', 'win-state', 'lose-state');
    }
  }
}

/* ---------- Sound feedback for newly-resolved shots ---------- */
let prevShotsFiredBy = null;
function playSoundsForNewShots(pub, opponentSymbol) {
  const shots = pub.shotsFiredBy || { X: {}, O: {} };
  if (prevShotsFiredBy) {
    const myPrev = prevShotsFiredBy[mySymbol] || {};
    const myNow = shots[mySymbol] || {};
    Object.keys(myNow).forEach(key => {
      if (!(key in myPrev)) {
        if (myNow[key].sunk) sfxSunk();
        else if (myNow[key].result === 'hit') sfxHit();
        else sfxMiss();
      }
    });
    const theirPrev = prevShotsFiredBy[opponentSymbol] || {};
    const theirNow = shots[opponentSymbol] || {};
    Object.keys(theirNow).forEach(key => {
      if (!(key in theirPrev)) {
        if (theirNow[key].sunk) sfxSunk();
        else if (theirNow[key].result === 'hit') sfxTakingHit();
        // misses against me are silent on my end to avoid double-triggering with sfxMiss above when it's the same event mirrored
      }
    });
  }
  prevShotsFiredBy = shots;
}

/* ---------- Win confetti (DOM-based, no library needed) ---------- */
function spawnConfetti() {
  const colors = ['#2ee6a6', '#ffb84d', '#ff5c5c', '#eaf2fb'];
  for (let i = 0; i < 60; i++) {
    const piece = document.createElement('div');
    piece.className = 'confetti-piece';
    piece.style.left = Math.random() * 100 + 'vw';
    piece.style.background = colors[Math.floor(Math.random() * colors.length)];
    piece.style.animationDelay = (Math.random() * 0.4) + 's';
    piece.style.animationDuration = (2 + Math.random() * 1.5) + 's';
    piece.style.transform = `rotate(${Math.random() * 360}deg)`;
    document.body.appendChild(piece);
    setTimeout(() => piece.remove(), 4000);
  }
}

/* ============================================================ */
/* PLACEMENT PHASE                                                */
/* ============================================================ */
function renderShipTray() {
  shipTray.innerHTML = '';
  SHIPS.forEach(ship => {
    const chip = document.createElement('div');
    chip.className = 'ship-chip';
    if (placedShips[ship.id]) chip.classList.add('placed');
    if (ship.id === selectedShipId) chip.classList.add('selected');
    chip.textContent = `${ship.name} (${ship.size})`;
    chip.addEventListener('click', () => {
      if (readySent) return;
      sfxClick();
      if (placedShips[ship.id]) {
        delete placedShips[ship.id];
      }
      selectedShipId = ship.id;
      renderShipTray();
      renderPlacementBoard();
    });
    shipTray.appendChild(chip);
  });
}

function getShipCells(shipId, row, col, orient) {
  const ship = SHIPS.find(s => s.id === shipId);
  const cells = [];
  for (let i = 0; i < ship.size; i++) {
    const r = orient === 'V' ? row + i : row;
    const c = orient === 'H' ? col + i : col;
    if (r < 0 || r >= BOARD_SIZE || c < 0 || c >= BOARD_SIZE) return null; // out of bounds
    cells.push({ row: r, col: c });
  }
  return cells;
}

function cellsOverlapExisting(cells, excludeShipId) {
  const occupied = new Set();
  Object.entries(placedShips).forEach(([id, shipCells]) => {
    if (id === excludeShipId) return;
    shipCells.forEach(c => occupied.add(cellKey(c.row, c.col)));
  });
  return cells.some(c => occupied.has(cellKey(c.row, c.col)));
}

function renderPlacementBoard() {
  placementBoard.innerHTML = '';
  const occupied = new Set();
  Object.values(placedShips).forEach(cells => cells.forEach(c => occupied.add(cellKey(c.row, c.col))));

  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let col = 0; col < BOARD_SIZE; col++) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      if (occupied.has(cellKey(row, col))) cell.classList.add('ship');

      if (!readySent) {
        cell.addEventListener('mouseenter', () => {
          if (!selectedShipId) return;
          const cells = getShipCells(selectedShipId, row, col, orientation);
          const valid = cells && !cellsOverlapExisting(cells, null);
          highlightPreview(cells, valid);
        });
        cell.addEventListener('mouseleave', clearPreview);
        cell.addEventListener('click', () => {
          if (!selectedShipId) return;
          const cells = getShipCells(selectedShipId, row, col, orientation);
          if (!cells) { sfxError(); showToast('That ship would go off the board.'); return; }
          if (cellsOverlapExisting(cells, selectedShipId)) { sfxError(); showToast('Ships can\'t overlap.'); return; }
          sfxPlaceShip();
          placedShips[selectedShipId] = cells;
          const next = SHIPS.find(s => !placedShips[s.id]);
          selectedShipId = next ? next.id : null;
          renderShipTray();
          renderPlacementBoard();
          updateReadyButton();
        });
      }

      placementBoard.appendChild(cell);
    }
  }
}

function highlightPreview(cells, valid) {
  clearPreview();
  if (!cells) return;
  cells.forEach(c => {
    const idx = c.row * BOARD_SIZE + c.col;
    const el = placementBoard.children[idx];
    if (el) el.classList.add(valid ? 'ship-hover' : 'invalid-hover');
  });
}
function clearPreview() {
  [...placementBoard.children].forEach(el => el.classList.remove('ship-hover', 'invalid-hover'));
}

rotateBtn.addEventListener('click', () => {
  sfxClick();
  orientation = orientation === 'H' ? 'V' : 'H';
});

randomizeBtn.addEventListener('click', () => {
  if (readySent) return;
  sfxClick();
  placedShips = {};
  for (const ship of SHIPS) {
    let placed = false;
    for (let attempt = 0; attempt < 300 && !placed; attempt++) {
      const orient = Math.random() < 0.5 ? 'H' : 'V';
      const row = Math.floor(Math.random() * BOARD_SIZE);
      const col = Math.floor(Math.random() * BOARD_SIZE);
      const cells = getShipCells(ship.id, row, col, orient);
      if (cells && !cellsOverlapExisting(cells, ship.id)) {
        placedShips[ship.id] = cells;
        placed = true;
      }
    }
  }
  selectedShipId = null;
  renderShipTray();
  renderPlacementBoard();
  updateReadyButton();
});

clearBtn.addEventListener('click', () => {
  if (readySent) return;
  sfxClick();
  placedShips = {};
  selectedShipId = SHIPS[0].id;
  renderShipTray();
  renderPlacementBoard();
  updateReadyButton();
});

function updateReadyButton() {
  const allPlaced = SHIPS.every(s => placedShips[s.id]);
  readyBtn.disabled = !allPlaced;
}

readyBtn.addEventListener('click', async () => {
  const allPlaced = SHIPS.every(s => placedShips[s.id]);
  if (!allPlaced || !roomCode) return;
  sfxClick();

  const flattened = [];
  Object.entries(placedShips).forEach(([shipId, cells]) => {
    cells.forEach(c => flattened.push({ row: c.row, col: c.col, shipId }));
  });
  myShips = flattened;

  const uid = auth.currentUser.uid;
  try {
    await db.ref(`rooms/${roomCode}/private/${uid}/ships`).set(flattened);

    readySent = true;
    readyBtn.disabled = true;

    await db.ref(`rooms/${roomCode}/public`).transaction(pub => {
      if (!pub) return pub;
      pub.players[mySymbol].ready = true;
      const opponentSymbol = mySymbol === 'X' ? 'O' : 'X';
      if (pub.players[opponentSymbol] && pub.players[opponentSymbol].ready) {
        pub.status = 'battle';
        pub.currentTurn = 'X';
      }
      pub.lastActivityAt = Date.now();
      return pub;
    });
    touchActivity(roomCode);
  } catch (err) {
    console.error(err);
    showToast('Could not lock in fleet. Try again.');
    readySent = false;
    readyBtn.disabled = false;
  }
});

/* ============================================================ */
/* BATTLE PHASE                                                   */
/* ============================================================ */
function renderEnemyBoard(pub, opponentSymbol) {
  enemyBoard.innerHTML = '';
  const myShots = (pub.shotsFiredBy && pub.shotsFiredBy[mySymbol]) || {};
  const canFire = pub.status === 'battle' && pub.currentTurn === mySymbol && !pub.pendingShot;

  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let col = 0; col < BOARD_SIZE; col++) {
      const key = cellKey(row, col);
      const cell = document.createElement('div');
      cell.className = 'cell';
      const shot = myShots[key];
      if (shot) {
        cell.classList.add(shot.sunk ? 'sunk' : shot.result);
        cell.textContent = shot.result === 'hit' ? '✕' : '·';
        cell.classList.add('not-clickable');
      } else if (canFire) {
        cell.addEventListener('click', () => attemptShot(row, col));
      } else {
        cell.classList.add('not-clickable');
      }
      enemyBoard.appendChild(cell);
    }
  }
}

function renderOwnBoard(pub, opponentSymbol) {
  ownBoard.innerHTML = '';
  const incoming = (pub.shotsFiredBy && pub.shotsFiredBy[opponentSymbol]) || {};
  const shipCells = new Set((myShips || []).map(s => cellKey(s.row, s.col)));

  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let col = 0; col < BOARD_SIZE; col++) {
      const key = cellKey(row, col);
      const cell = document.createElement('div');
      cell.className = 'cell not-clickable';
      if (shipCells.has(key)) cell.classList.add('ship');
      const shot = incoming[key];
      if (shot) {
        cell.classList.add(shot.sunk ? 'sunk' : shot.result);
        cell.textContent = shot.result === 'hit' ? '✕' : '·';
      }
      ownBoard.appendChild(cell);
    }
  }
}

function renderFleetStatus(pub, opponentSymbol) {
  const mySunk = countSunkShips((pub.shotsFiredBy && pub.shotsFiredBy[mySymbol]) || {});
  const theirSunk = countSunkShips((pub.shotsFiredBy && pub.shotsFiredBy[opponentSymbol]) || {});
  enemyFleetStatus.textContent = `${mySunk}/${SHIPS.length} enemy ships sunk`;
  ownFleetStatus.textContent = `${theirSunk}/${SHIPS.length} of your ships sunk`;
}

function countSunkShips(shotsMap) {
  const sunkIds = new Set();
  Object.values(shotsMap).forEach(s => { if (s.sunk && s.shipId) sunkIds.add(s.shipId); });
  return sunkIds.size;
}

function attemptShot(row, col) {
  if (!roomRef) return;
  sfxFire();
  const key = cellKey(row, col);

  roomRef.transaction(pub => {
    if (!pub) return pub;
    if (pub.status !== 'battle') return;
    if (pub.currentTurn !== mySymbol) return;
    if (pub.pendingShot) return;
    pub.shotsFiredBy = pub.shotsFiredBy || { X: {}, O: {} };
    if (pub.shotsFiredBy[mySymbol] && pub.shotsFiredBy[mySymbol][key]) return; // already fired here
    pub.pendingShot = { by: mySymbol, row, col };
    pub.lastActivityAt = Date.now();
    return pub;
  }).then(result => {
    if (result.committed) touchActivity(roomCode);
  }).catch(err => console.error(err));
}

// Only the defender (whoever pendingShot targets) runs this, using their own
// locally-known ship layout — the attacker's client never sees it.
let resolvingShot = false;
function resolveShot(pendingShot) {
  if (resolvingShot || !myShips) return;
  resolvingShot = true;

  const { by: attackerSymbol, row, col } = pendingShot;
  const key = cellKey(row, col);
  const hitShip = myShips.find(s => s.row === row && s.col === col);

  roomRef.transaction(pub => {
    if (!pub) return pub;
    if (!pub.pendingShot || pub.pendingShot.row !== row || pub.pendingShot.col !== col || pub.pendingShot.by !== attackerSymbol) {
      return; // already resolved by a previous run — abort
    }

    pub.shotsFiredBy = pub.shotsFiredBy || { X: {}, O: {} };
    pub.shotsFiredBy[attackerSymbol] = pub.shotsFiredBy[attackerSymbol] || {};

    let sunk = false;
    if (hitShip) {
      const shipCells = myShips.filter(s => s.shipId === hitShip.shipId);
      const alreadyHitKeys = new Set(Object.keys(pub.shotsFiredBy[attackerSymbol]));
      sunk = shipCells.every(c => c.row === row && c.col === col ? true : alreadyHitKeys.has(cellKey(c.row, c.col)));
    }

    pub.shotsFiredBy[attackerSymbol][key] = {
      result: hitShip ? 'hit' : 'miss',
      shipId: hitShip ? hitShip.shipId : null,
      sunk
    };

    pub.shipsRemaining = pub.shipsRemaining || { X: TOTAL_SHIP_CELLS, O: TOTAL_SHIP_CELLS };
    if (hitShip) pub.shipsRemaining[mySymbol] = Math.max(0, (pub.shipsRemaining[mySymbol] ?? TOTAL_SHIP_CELLS) - 1);

    pub.pendingShot = null;
    pub.lastActivityAt = Date.now();

    if (hitShip && pub.shipsRemaining[mySymbol] <= 0) {
      pub.status = 'finished';
      pub.winner = attackerSymbol;
    } else {
      pub.currentTurn = mySymbol; // turn passes to the defender, always alternating
    }

    return pub;
  }).then(result => {
    resolvingShot = false;
    if (result.committed) touchActivity(roomCode);
  }).catch(err => {
    resolvingShot = false;
    console.error(err);
  });
}

/* ---------- Rematch / leave ---------- */
rematchBtn.addEventListener('click', () => {
  if (!roomRef) return;
  placedShips = {}; myShips = null; readySent = false;
  selectedShipId = SHIPS[0].id;
  readyBtn.disabled = true;

  roomRef.transaction(pub => {
    if (!pub) return pub;
    pub.status = 'placing';
    pub.currentTurn = null;
    pub.pendingShot = null;
    pub.shotsFiredBy = { X: {}, O: {} };
    pub.shipsRemaining = { X: TOTAL_SHIP_CELLS, O: TOTAL_SHIP_CELLS };
    pub.winner = null;
    if (pub.players.X) pub.players.X.ready = false;
    if (pub.players.O) pub.players.O.ready = false;
    pub.lastActivityAt = Date.now();
    return pub;
  }).then(result => {
    if (result.committed) touchActivity(roomCode);
  }).catch(err => console.error(err));
});

async function leaveCurrentRoom() {
  if (roomRef && mySymbol && roomCode) {
    const uid = auth.currentUser.uid;
    await db.ref(`rooms/${roomCode}/public/players/${mySymbol}`).remove().catch(() => {});
    await db.ref(`rooms/${roomCode}/private/${uid}`).remove().catch(() => {});
  }
  returnToLobby();
}

backToLobbyBtn.addEventListener('click', leaveCurrentRoom);
leaveMatchBtn.addEventListener('click', leaveCurrentRoom);

/* ---------- Init ---------- */
renderShipTray();
renderPlacementBoard();