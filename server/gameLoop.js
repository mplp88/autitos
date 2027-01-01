export const MAX_PLAYERS = 8;

export const VIRTUAL_WIDTH = 1600;
export const VIRTUAL_HEIGHT = 900;

const TRACK_POINTS = [
  { x: 0.16, y: 0.78 },
  { x: 0.5, y: 0.83 },
  { x: 0.84, y: 0.78 },
  { x: 0.9, y: 0.54 },
  { x: 0.81, y: 0.3 },
  { x: 0.66, y: 0.38 },
  { x: 0.52, y: 0.18 },
  { x: 0.36, y: 0.39 },
  { x: 0.21, y: 0.2 },
  { x: 0.11, y: 0.48 },
];

const CHECKPOINT_OFFSET = 2;
const CHECKPOINT_RADIUS = 56;
const CHECKPOINT_JITTER = 26;
const CHECKPOINT_VALIDATION_RADIUS = CHECKPOINT_RADIUS + CHECKPOINT_JITTER + 10;

const MAX_SPEED = 7;
const MAX_WHEEL = 1.6;

const WIN_LAPS = 1;
const START_COUNTDOWN_MS = 20_000;
const INTERMISSION_MS = 60_000;

const PRESETS = [
  {
    name: 'Jugador 1',
    bodyColor: [230, 57, 70],
    borderColor: [150, 20, 30],
    accentColor: [230, 57, 70],
  },
  {
    name: 'Jugador 2',
    bodyColor: [37, 99, 235],
    borderColor: [29, 78, 216],
    accentColor: [59, 130, 246],
  },
  {
    name: 'Jugador 3',
    bodyColor: [34, 197, 94],
    borderColor: [21, 128, 61],
    accentColor: [74, 222, 128],
  },
  {
    name: 'Jugador 4',
    bodyColor: [234, 179, 8],
    borderColor: [161, 98, 7],
    accentColor: [250, 204, 21],
  },
  {
    name: 'Jugador 5',
    bodyColor: [236, 72, 153],
    borderColor: [190, 24, 93],
    accentColor: [244, 114, 182],
  },
  {
    name: 'Jugador 6',
    bodyColor: [139, 92, 246],
    borderColor: [91, 33, 163],
    accentColor: [167, 139, 250],
  },
  {
    name: 'Jugador 7',
    bodyColor: [249, 115, 22],
    borderColor: [194, 65, 12],
    accentColor: [251, 146, 60],
  },
  {
    name: 'Jugador 8',
    bodyColor: [6, 182, 212],
    borderColor: [14, 116, 144],
    accentColor: [34, 211, 238],
  },
];

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function sendJson(ws, payload) {
  if (ws?.readyState !== 1) return;
  ws.send(JSON.stringify(payload));
}

function getTrackPoints() {
  return TRACK_POINTS.map((point) => ({
    x: point.x * VIRTUAL_WIDTH,
    y: point.y * VIRTUAL_HEIGHT,
  }));
}

function getCheckpointPosition(checkpointIndex) {
  const points = getTrackPoints();
  const index = (checkpointIndex + CHECKPOINT_OFFSET) % points.length;
  return points[index];
}

function getPreset(slotIndex) {
  return (
    PRESETS[slotIndex] || {
      name: `Jugador ${slotIndex + 1}`,
      bodyColor: [200, 200, 200],
      borderColor: [100, 100, 100],
      accentColor: [255, 255, 255],
    }
  );
}

function sanitizePlayerName(value) {
  const name = String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, 18);

  return name || 'Jugador';
}

export function createRoom({ maxPlayers = MAX_PLAYERS } = {}) {
  const players = [];
  const queue = [];

  let nextClientId = 1;

  // idle | waiting | racing | intermission
  let phase = 'idle';
  let countdownEndsAt = null;
  let intermissionEndsAt = null;
  let lastJoinAt = null;

  let winner = null;
  let round = 0;
  let lastRaceStateKey = '';

  function sendToAll(wss, payload, excludedClient = null) {
    if (!wss) return;

    const serialized = JSON.stringify(payload);

    for (const client of wss.clients) {
      if (client.readyState === 1 && client !== excludedClient) {
        client.send(serialized);
      }
    }
  }

  function broadcastRoomState(wss) {
    for (const car of players) {
      sendJson(car.ws, {
        type: 'room_state',
        activePlayers: players.length,
        maxPlayers,
        queuePosition: 0,
        queueSize: queue.length,
      });
    }

    queue.forEach((entry, index) => {
      sendJson(entry.ws, {
        type: 'room_state',
        activePlayers: players.length,
        maxPlayers,
        queuePosition: index + 1,
        queueSize: queue.length,
      });
    });
  }

  function pickFreeSlotIndex() {
    const usedSlots = new Set(players.map((player) => player.slotIndex));

    for (let i = 0; i < maxPlayers; i++) {
      if (!usedSlots.has(i)) return i;
    }

    return -1;
  }

  function createCar(ws, clientId, slotIndex, name) {
    const preset = getPreset(slotIndex);

    const column = Math.floor(slotIndex / 2);
    const row = slotIndex % 2;

    return {
      id: `p${slotIndex + 1}`,
      clientId,
      slotIndex,
      ws,

      name: sanitizePlayerName(name) || preset.name,
      bodyColor: preset.bodyColor,
      borderColor: preset.borderColor,
      accentColor: preset.accentColor,

      x: VIRTUAL_WIDTH * 0.47 - column * 62,
      y: VIRTUAL_HEIGHT * 0.815 + (row === 0 ? -18 : 18),

      angle: 0,
      speed: 0,
      wheelAngle: 0,
      onGrass: false,

      nextCheckpoint: 0,
      checkpointsPassed: 0,
      laps: 0,

      lapStartTime: null,
      lastLapMs: null,
      bestLapMs: null,
    };
  }

  function getScoreboard() {
    return [...players]
      .sort((a, b) => {
        if (b.laps !== a.laps) return b.laps - a.laps;

        if (b.checkpointsPassed !== a.checkpointsPassed) {
          return b.checkpointsPassed - a.checkpointsPassed;
        }

        const bestA = a.bestLapMs ?? Infinity;
        const bestB = b.bestLapMs ?? Infinity;

        return bestA - bestB;
      })
      .map((car) => ({
        id: car.id,
        name: car.name,

        bodyColor: car.bodyColor,
        borderColor: car.borderColor,
        accentColor: car.accentColor,

        laps: car.laps,
        checkpointsPassed: car.checkpointsPassed,
        nextCheckpoint: car.nextCheckpoint,

        lastLapMs: car.lastLapMs,
        bestLapMs: car.bestLapMs,
      }));
  }

  function broadcastScoreboard(wss) {
    sendToAll(wss, {
      type: 'scoreboard',
      scoreboard: getScoreboard(),
      maxPlayers,
      playerCount: players.length,
      queueCount: queue.length,
    });
  }

  function getNextStartAt() {
    if (phase === 'waiting') {
      return countdownEndsAt;
    }

    if (phase === 'intermission') {
      const joinWaitEndsAt = lastJoinAt ? lastJoinAt + START_COUNTDOWN_MS : 0;

      return Math.max(intermissionEndsAt || 0, joinWaitEndsAt);
    }

    return null;
  }

  function getRaceCars() {
    return players.map((car) => ({
      id: car.id,
      name: car.name,

      bodyColor: car.bodyColor,
      borderColor: car.borderColor,
      accentColor: car.accentColor,

      x: car.x,
      y: car.y,
      angle: car.angle,
      speed: car.speed,
      wheelAngle: car.wheelAngle,
      onGrass: car.onGrass,

      laps: car.laps,
      checkpointsPassed: car.checkpointsPassed,
      nextCheckpoint: car.nextCheckpoint,
    }));
  }

  function broadcastRaceState(wss, force = false, includeCars = false) {
    const now = Date.now();
    const nextStartAt = getNextStartAt();

    const remainingMs =
      nextStartAt === null ? null : Math.max(0, nextStartAt - now);

    const stateKey = [
      phase,
      remainingMs === null ? '' : Math.ceil(remainingMs / 1000),
      winner?.id || '',
      round,
    ].join(':');

    if (!force && stateKey === lastRaceStateKey) return;

    lastRaceStateKey = stateKey;

    sendToAll(wss, {
      type: 'race_state',
      phase,
      remainingMs,
      winner,
      round,
      winLaps: WIN_LAPS,
      ...(includeCars ? { cars: getRaceCars() } : {}),
    });
  }

  function sendQueuePositions() {
    queue.forEach((entry, index) => {
      sendJson(entry.ws, {
        type: 'queue',
        position: index + 1,
        queueSize: queue.length,
      });
    });
  }

  function startWaitingCountdown(now) {
    phase = 'waiting';
    countdownEndsAt = now + START_COUNTDOWN_MS;
    intermissionEndsAt = null;
    lastJoinAt = now;
    winner = null;
  }

  function resetCarForRace(car, now) {
    const column = Math.floor(car.slotIndex / 2);
    const row = car.slotIndex % 2;

    car.x = VIRTUAL_WIDTH * 0.47 - column * 62;
    car.y = VIRTUAL_HEIGHT * 0.815 + (row === 0 ? -18 : 18);

    car.angle = 0;
    car.speed = 0;
    car.wheelAngle = 0;
    car.onGrass = false;

    car.nextCheckpoint = 0;
    car.checkpointsPassed = 0;
    car.laps = 0;

    car.lapStartTime = now;
    car.lastLapMs = null;
    car.bestLapMs = null;
  }

  function promoteNextPlayer(freedSlot, wss) {
    while (queue.length > 0) {
      const nextEntry = queue.shift();

      if (!nextEntry || nextEntry.ws.readyState !== 1) {
        continue;
      }

      const car = createCar(
        nextEntry.ws,
        nextEntry.clientId,
        freedSlot,
        nextEntry.name,
      );

      players.push(car);

      sendJson(nextEntry.ws, {
        type: 'promoted',
        role: 'player',
        playerId: car.id,
        clientId: nextEntry.clientId,
      });

      return true;
    }

    return false;
  }

  function fillFreeSlots(wss) {
    if (phase === 'racing') return;

    let promoted = false;

    while (queue.length > 0) {
      const freeSlot = pickFreeSlotIndex();
      if (freeSlot === -1) break;

      if (promoteNextPlayer(freeSlot, wss)) {
        promoted = true;
      }
    }

    sendQueuePositions();

    if (promoted) {
      broadcastScoreboard(wss);
    }
  }

  function startRace(now, wss) {
    fillFreeSlots(wss);

    if (players.length === 0) {
      phase = 'idle';
      countdownEndsAt = null;
      intermissionEndsAt = null;
      lastJoinAt = null;
      winner = null;

      broadcastRaceState(wss, true);
      return;
    }

    for (const car of players) {
      resetCarForRace(car, now);
    }

    phase = 'racing';
    countdownEndsAt = null;
    intermissionEndsAt = null;
    lastJoinAt = null;
    winner = null;
    round++;

    broadcastRaceState(wss, true, true);
    broadcastScoreboard(wss);
  }

  function startIntermission(winnerCar, now, wss) {
    phase = 'intermission';
    countdownEndsAt = null;
    intermissionEndsAt = now + INTERMISSION_MS;

    winner = {
      id: winnerCar.id,
      name: winnerCar.name,
    };

    // Los jugadores que esperaban durante la carrera pueden ocupar
    // los lugares disponibles para la próxima ronda.
    fillFreeSlots(wss);

    broadcastRaceState(wss, true);
    broadcastScoreboard(wss);
  }

  function handleConnect(ws, wss, requestedName = '') {
    const clientId = `c${nextClientId++}`;
    const name = sanitizePlayerName(requestedName);
    const now = Date.now();

    const slotIndex = pickFreeSlotIndex();

    // Durante la carrera nadie nuevo ocupa un lugar activo.
    const mustWait = phase === 'racing' || queue.length > 0 || slotIndex === -1;

    if (mustWait) {
      queue.push({ ws, clientId, name });

      if (phase === 'waiting') {
        // Cada nueva conexión reinicia el minuto de largada.
        startWaitingCountdown(now);
      } else if (phase === 'intermission') {
        lastJoinAt = now;
      }

      sendJson(ws, {
        type: 'welcome',
        role: 'spectator',
        playerId: null,
        clientId,
        queuePosition: queue.length,
        queueSize: queue.length,
      });

      sendQueuePositions();
      broadcastRoomState(wss);
      broadcastScoreboard(wss);
      broadcastRaceState(wss, true);

      return {
        role: 'spectator',
        clientId,
        playerId: null,
      };
    }

    const car = createCar(ws, clientId, slotIndex, name);
    players.push(car);

    if (phase === 'idle') {
      startWaitingCountdown(now);
    } else if (phase === 'waiting') {
      // Reinicia el contador si alguien entra antes de largar.
      startWaitingCountdown(now);
    } else if (phase === 'intermission') {
      // Durante los 2 minutos, cada nueva conexión reinicia
      // el minuto de espera para la siguiente largada.
      lastJoinAt = now;
    }

    sendJson(ws, {
      type: 'welcome',
      role: 'player',
      playerId: car.id,
      clientId,
    });

    broadcastScoreboard(wss);
    broadcastRoomState(wss);
    broadcastRaceState(wss, true);

    return {
      role: 'player',
      clientId,
      playerId: car.id,
    };
  }

  function handleDisconnect(clientId, wss) {
    const playerIndex = players.findIndex(
      (player) => player.clientId === clientId,
    );

    if (playerIndex !== -1) {
      players.splice(playerIndex, 1);

      if (phase !== 'racing') {
        fillFreeSlots(wss);
      }

      // Si todos los jugadores activos se desconectaron,
      // los que estaban en cola pueden iniciar una nueva espera.
      if (players.length === 0) {
        phase = 'idle';
        countdownEndsAt = null;
        intermissionEndsAt = null;
        lastJoinAt = null;
        winner = null;

        if (queue.length > 0) {
          fillFreeSlots(wss);

          if (players.length > 0) {
            startWaitingCountdown(Date.now());
          }
        }
      }

      broadcastScoreboard(wss);
      broadcastRoomState(wss);
      broadcastRaceState(wss, true);
      return;
    }

    const queueIndex = queue.findIndex((entry) => entry.clientId === clientId);

    if (queueIndex !== -1) {
      queue.splice(queueIndex, 1);

      sendQueuePositions();
      broadcastScoreboard(wss);
      broadcastRaceState(wss, true);
    }
  }

  function handleClientTransform(clientId, data, wss) {
    if (phase !== 'racing') return;

    const car = players.find((player) => player.clientId === clientId);

    if (!car || !data || typeof data !== 'object') return;

    const x = Number(data.x);
    const y = Number(data.y);
    const angle = Number(data.angle);
    const speed = Number(data.speed);
    const wheelAngle = Number(data.wheelAngle);

    if (![x, y, angle, speed, wheelAngle].every(Number.isFinite)) {
      return;
    }

    car.x = clamp(x, -100, VIRTUAL_WIDTH + 100);
    car.y = clamp(y, -100, VIRTUAL_HEIGHT + 100);

    car.angle = angle;
    car.speed = clamp(speed, -MAX_SPEED * 1.5, MAX_SPEED * 1.5);
    car.wheelAngle = clamp(wheelAngle, -MAX_WHEEL * 1.5, MAX_WHEEL * 1.5);

    car.onGrass = Boolean(data.onGrass);

    sendToAll(
      wss,
      {
        type: 'peer_transform',
        car: {
          id: car.id,
          name: car.name,

          bodyColor: car.bodyColor,
          borderColor: car.borderColor,
          accentColor: car.accentColor,

          x: car.x,
          y: car.y,
          angle: car.angle,
          speed: car.speed,
          wheelAngle: car.wheelAngle,
          onGrass: car.onGrass,
        },
      },
      car.ws,
    );
  }

  function handleClientCheckpoint(clientId, data, wss) {
    if (phase !== 'racing') return;

    const car = players.find((player) => player.clientId === clientId);

    if (!car || !data || typeof data !== 'object') return;

    const checkpointIndex = Number(data.checkpointIndex);

    if (
      !Number.isInteger(checkpointIndex) ||
      checkpointIndex !== car.nextCheckpoint
    ) {
      return;
    }

    const target = getCheckpointPosition(checkpointIndex);
    const distance = Math.hypot(car.x - target.x, car.y - target.y);

    // Validamos usando la última transformación recibida del jugador.
    if (distance > CHECKPOINT_VALIDATION_RADIUS) {
      return;
    }

    const now = Date.now();

    if (car.lapStartTime === null) {
      car.lapStartTime = now;
    }

    car.checkpointsPassed++;
    car.nextCheckpoint = (car.nextCheckpoint + 1) % TRACK_POINTS.length;

    if (car.checkpointsPassed >= TRACK_POINTS.length) {
      car.laps++;
      car.checkpointsPassed = 0;

      car.lastLapMs = now - car.lapStartTime;

      if (car.bestLapMs === null || car.lastLapMs < car.bestLapMs) {
        car.bestLapMs = car.lastLapMs;
      }

      car.lapStartTime = now;

      if (car.laps >= WIN_LAPS) {
        startIntermission(car, now, wss);
        return;
      }
    }

    broadcastScoreboard(wss);
  }

  function tick(wss) {
    const now = Date.now();

    if (phase === 'waiting') {
      if (players.length === 0) {
        phase = 'idle';
        countdownEndsAt = null;
        broadcastRaceState(wss, true);
        return;
      }

      if (countdownEndsAt !== null && now >= countdownEndsAt) {
        startRace(now, wss);
        return;
      }
    }

    if (phase === 'intermission') {
      if (queue.length > 0 && pickFreeSlotIndex() !== -1) {
        fillFreeSlots(wss);
      }

      const nextStartAt = getNextStartAt();

      if (nextStartAt !== null && now >= nextStartAt) {
        startRace(now, wss);
        return;
      }
    }

    broadcastRaceState(wss);
  }

  return {
    handleConnect,
    handleDisconnect,
    handleClientTransform,
    handleClientCheckpoint,
    broadcastScoreboard,
    tick,
  };
}
