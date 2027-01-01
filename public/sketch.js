const MAX_WHEEL = 1.6; // Máximo giro visual del volante (~90°)
const MAX_KMH = 180; // Escala máxima del velocímetro
const ENABLE_GRASS_SLOWDOWN = true; // Ponelo en false para desactivar el efecto
const TRACK_ASPHALT_WIDTH = 100; // Mismo lineWidth que el asfalto en drawTrack()
const GRASS_MAX_SPEED = 3.2; // Velocidad tope en el pasto (normal: 7)
const GRASS_DRAG = 0.91; // Freno extra cuando pisa el pasto
const ENABLE_CAR_COLLISION = false; // Ponelo en false para desactivar el choque
const CAR_COLLISION_RADIUS = 24; // ~mitad del largo del auto (46px)
const COLLISION_PUSH_PX = 12; // Cuántos px se separan/impulsan al chocar
const COLLISION_BOUNCE = 0.55; // Qué tanto se frena/invierte la velocidad
const COLLISION_COOLDOWN_MS = 140; // Evita rebotes dobles en el mismo toque
const PLAYER_COUNT = 8; // Cambiá a 2, 4 u 8 para probar
const WS_URL = `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}`;
const VIRTUAL_WIDTH = 1600;
const VIRTUAL_HEIGHT = 900;
const GHOST_INTERPOLATION_DELAY = 100;
const TRANSFORM_SEND_INTERVAL_MS = 45;
const CHECKPOINT_RADIUS = 56;
const CHECKPOINT_OFFSET = 2; // El 3er punto (índice 2) pasa a ser el CP 1
const CHECKPOINT_JITTER = 26; // Máximo desvío en px (ajustable)

// Radios fijos pedidos (sin cambiar tamaño de volantes ni velocímetros)
const WHEEL_RADIUS = 52;
const SPEEDO_RADIUS = 72;
const HUD_MARGIN = 24;

const PLAYER_PRESETS = [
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
    borderColor: [91, 33, 182],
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
const FALLBACK_PRESET = {
  name: 'Jugador',
  bodyColor: [200, 200, 200],
  borderColor: [100, 100, 100],
  accentColor: [255, 255, 255],
};

let myRole = 'connecting'; // "player" | "spectator"
let queuePosition = null;
let queueCount = 0;
let socket = null;
let myPlayerId = null;
let netConnected = false;
let lastSentInputKey = '';
let lastTransformSentAt = 0;
let currentPing = null;
let lastPing = 0;
let pingInterval = null;
let pingSentAt = null;
let raceState;
let goMessageUntil = 0;

let confettiParticles = [];
let confettiStartedAt = 0;
let celebrationRound = null;

let cars = [];

let trackPath = null;
let lastTrackW = 0;
let lastTrackH = 0;

let roomState = {
  activePlayers: 0,
  maxPlayers: 8,
  queuePosition: 0,
  queueSize: 0,
};

const pressedCodes = new Set();

function keyPressed(event) {
  if (!event) return;
  if (
    ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code)
  ) {
    event.preventDefault();
  }
  if (event.code) pressedCodes.add(event.code);
}

function keyReleased(event) {
  if (event && event.code) pressedCodes.delete(event.code); // <-- Linea 114
}

function isControlDown(control) {
  if (typeof control === 'string') {
    return pressedCodes.has(control);
  }
  return keyIsDown(control);
}

// Puntos normalizados (0..1) para que la pista crezca con la pantalla
// e incluya curvas suaves + sector de zig-zag arriba
const trackNormalizedPoints = [
  { x: 0.16, y: 0.78 }, // Recta inferior izquierda
  { x: 0.5, y: 0.83 }, // Largada / recta inferior
  { x: 0.84, y: 0.78 }, // Curva inferior derecha
  { x: 0.9, y: 0.54 },
  { x: 0.81, y: 0.3 }, // Entrada al zig-zag
  { x: 0.66, y: 0.38 },
  { x: 0.52, y: 0.18 },
  { x: 0.36, y: 0.39 },
  { x: 0.21, y: 0.2 }, // Curva superior izquierda
  { x: 0.11, y: 0.48 },
];

function getTrackPoints() {
  return trackNormalizedPoints.map((p) => ({
    x: p.x * width,
    y: p.y * height,
  }));
}

function getCheckpointJitter(car, pts, realIndex) {
  if (!car.checkpointOffsets) {
    car.checkpointOffsets = {};
  }

  if (!car.checkpointOffsets[realIndex]) {
    const prev = pts[(realIndex - 1 + pts.length) % pts.length];

    const next = pts[(realIndex + 1) % pts.length];

    // Dirección local de la pista.
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const length = Math.hypot(dx, dy) || 1;

    // Normal perpendicular en coordenadas reales de pantalla.
    const normalX = -dy / length;
    const normalY = dx / length;

    // La mayoría quedan cerca del centro.
    const maxOffset = (28 / 1080) * height;
    const distance = Math.pow(random(), 2.2) * maxOffset;
    const direction = random() < 0.5 ? -1 : 1;
    const offset = distance * direction;

    car.checkpointOffsets[realIndex] = {
      dx: normalX * offset,
      dy: normalY * offset,
    };
  }

  return car.checkpointOffsets[realIndex];
}

function getCheckpointPosition(car, pts, realIndex) {
  const base = pts[realIndex];
  const jitter = getCheckpointJitter(car, pts, realIndex);

  // Vector desde el checkpoint hacia el centro de la pantalla.
  const centerX = width / 2;
  const centerY = height / 2;

  const dx = centerX - base.x;
  const dy = centerY - base.y;
  const length = Math.hypot(dx, dy) || 1;

  const inwardOffset = 30;

  return {
    x: base.x + jitter.dx + (dx / length) * inwardOffset,
    y: base.y + jitter.dy + (dy / length) * inwardOffset,
  };
}

function getCheckpointIndex(
  logicalIndex,
  total = trackNormalizedPoints.length,
) {
  return (logicalIndex + CHECKPOINT_OFFSET) % total;
}

function updateCheckpoints(car, pts) {
  const n = pts.length;
  if (!n) return;

  const cpIndex = Number.isFinite(car.nextCheckpoint) ? car.nextCheckpoint : 0;
  const realIndex = getCheckpointIndex(cpIndex, n);
  const target = getCheckpointPosition(car, pts, realIndex);
  const d = dist(car.x, car.y, target.x, target.y);

  if (d <= CHECKPOINT_RADIUS) {
    // Evita re-disparar el mismo CP en frames consecutivos
    if (car.lastSentCheckpoint === cpIndex) return;

    const nowMs = millis();
    if (car.lastCheckpointAt && nowMs - car.lastCheckpointAt < 350) return;
    car.lastCheckpointAt = nowMs;

    if (car.lapStartTime === null && abs(car.speed) > 0) {
      car.lapStartTime = nowMs;
    }

    delete car.checkpointOffsets[realIndex];
    car.lastSentCheckpoint = cpIndex;

    if (netConnected && myRole === 'player' && car.id === myPlayerId) {
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(
          JSON.stringify({
            type: 'checkpoint',
            data: {
              checkpointIndex: cpIndex,
              x: (car.x / width) * VIRTUAL_WIDTH,
              y: (car.y / height) * VIRTUAL_HEIGHT,
            },
          }),
        );
      }
      // Avance optimista para que el aro cambie de lugar al instante
      car.nextCheckpoint = (cpIndex + 1) % n;
      return;
    }

    car.nextCheckpoint = (cpIndex + 1) % n;
    car.checkpointsPassed++;

    if (car.checkpointsPassed >= n) {
      car.laps++;
      car.checkpointsPassed = 0;

      if (car.lapStartTime !== null) {
        car.lastLapMs = nowMs - car.lapStartTime;
        if (car.bestLapMs === null || car.lastLapMs < car.bestLapMs) {
          car.bestLapMs = car.lastLapMs;
        }
        car.lapStartTime = nowMs;
      }
    }
  }
}

function drawCheckpoints(pts) {
  const n = pts.length;
  const pulse = sin(frameCount * 0.12) * 5;

  const localCar = getLocalCar() || cars[0];
  if (!localCar) return;

  const cpIndex = Number.isFinite(localCar.nextCheckpoint)
    ? localCar.nextCheckpoint
    : 0;
  const realIndex = getCheckpointIndex(cpIndex, n);
  const cp =
    netConnected && localCar.serverCheckpointTarget
      ? {
          x: localCar.serverCheckpointTarget.x * width,
          y: localCar.serverCheckpointTarget.y * height,
        }
      : getCheckpointPosition(localCar, pts, realIndex);

  const [r, g, b] = localCar.accentColor;

  push();
  translate(cp.x, cp.y);

  noFill();
  stroke(r, g, b, 190);
  strokeWeight(3);
  circle(0, 0, (CHECKPOINT_RADIUS + pulse) * 2);

  fill(r, g, b, 45);
  noStroke();
  circle(0, 0, CHECKPOINT_RADIUS * 1.4);

  fill(255);
  textAlign(CENTER, CENTER);
  textSize(12);
  text(`CP ${cpIndex + 1}`, 0, 0);
  pop();
}

function getStartPose() {
  const startX = width * 0.47;
  const startY = height * 0.815;
  return { x: startX, y: startY, angle: 0 };
}

function createCar({
  id,
  name,
  x,
  y,
  angle,
  bodyColor,
  borderColor,
  accentColor,
  controls,
}) {
  return {
    id,
    name,
    x,
    y,
    angle,
    speed: 0,
    maxSpeed: 7,
    accel: 0.16,
    friction: 0.97,
    wheelAngle: 0,
    bodyColor,
    borderColor,
    accentColor,
    controls, // null si es un jugador remoto
    // Estado preparado para multiplayer (input normalizado -1..1 / boolean)
    input: { up: false, down: false, left: false, right: false },
    // Carrera y colisiones
    nextCheckpoint: 0,
    lastSentCheckpoint: null,
    lastSentCheckpointAt: 0,
    checkpointsPassed: 0,
    laps: 0,
    lapStartTime: null,
    lastLapMs: null,
    bestLapMs: null,
    checkpointOffsets: {},
    serverCheckpointTarget: null,
    onGrass: false,
    collisionCooldown: 0,
    targetX: undefined,
    targetY: undefined,
    targetAngle: undefined,
  };
}

function getLocalControls(index) {
  if (index === 0) {
    return {
      up: UP_ARROW,
      down: DOWN_ARROW,
      left: LEFT_ARROW,
      right: RIGHT_ARROW,
    };
  }
  return null; // Jugadores 2..8 listos para control remoto (WebSocket)
}

function initPlayers(count) {
  if (!Array.isArray(PLAYER_PRESETS) || PLAYER_PRESETS.length === 0) {
    cars = [];
    return;
  }

  const maxSlots = Math.min(count, PLAYER_PRESETS.length);
  const clamped = constrain(maxSlots, 1, PLAYER_PRESETS.length);
  const start = getStartPose();
  cars = [];

  for (let i = 0; i < clamped; i++) {
    const preset = PLAYER_PRESETS[i] || FALLBACK_PRESET;
    const col = Math.floor(i / 2);
    const row = i % 2;

    cars.push(
      createCar({
        id: `p${i + 1}`,
        name: preset.name,
        x: start.x - col * 62,
        y: start.y + (row === 0 ? -18 : 18),
        angle: start.angle,
        bodyColor: preset.bodyColor,
        borderColor: preset.borderColor,
        accentColor: preset.accentColor,
        controls: getLocalControls(i),
      }),
    );
  }
}

function setup() {
  createCanvas(windowWidth, windowHeight);
  initPlayers(PLAYER_COUNT);

  const connectionScreen = document.getElementById('connection-screen');
  const nameInput = document.getElementById('player-name');
  const connectButton = document.getElementById('connect-button');

  nameInput.focus();

  function connect() {
    const playerName = nameInput.value;
    connectionScreen.style.display = 'none';
    initNetwork(playerName);
  }

  connectButton.addEventListener('click', connect);

  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      connect();
    }
  });
}

function windowResized() {
  const prevW = width || 1;
  const prevH = height || 1;
  resizeCanvas(windowWidth, windowHeight);
  trackPath = null;
  lastTrackW = 0;
  lastTrackH = 0;
  for (const car of cars) {
    car.checkpointOffsets = {};
    if (car.targetX !== undefined) {
      car.targetX = (car.targetX / prevW) * width;
    }
    if (car.targetY !== undefined) {
      car.targetY = (car.targetY / prevH) * height;
    }
  }
}

function draw() {
  background(58, 125, 68);
  const trackPts = getTrackPoints();
  drawTrack(trackPts);

  const localCar = getLocalCar();

  if (netConnected) {
    if (myRole === 'player' && localCar && raceState?.phase === 'racing') {
      localCar.controls = localCar.controls || {
        up: UP_ARROW,
        down: DOWN_ARROW,
        left: LEFT_ARROW,
        right: RIGHT_ARROW,
      };
      updateCar(localCar);
      updateCheckpoints(localCar, trackPts);
      sendLocalTransform(localCar);
    }

    for (const car of cars) {
      // El auto propio nunca pasa por la interpolación de red.
      if (car.id === myPlayerId) continue;

      if (netConnected) {
        updateGhostInterpolation(car);
      }
    }
  } else {
    for (const car of cars) {
      updateCar(car);
      updateCheckpoints(car, trackPts);
    }
  }

  drawCheckpoints(trackPts);

  for (const car of cars) {
    drawCar(car);
  }

  const wheelOffset = WHEEL_RADIUS * 1.3 + HUD_MARGIN;
  const speedoOffset = SPEEDO_RADIUS + HUD_MARGIN;

  if (localCar) {
    drawSteeringWheel(
      localCar,
      wheelOffset,
      height - wheelOffset,
      WHEEL_RADIUS,
      localCar.name,
    );
    drawSpeedometer(
      localCar,
      width - speedoOffset,
      height - speedoOffset,
      SPEEDO_RADIUS,
      color(...localCar.accentColor),
    );
  }

  drawHUD(wheelOffset, localCar);
  drawRaceStatus();
  drawNetworkStats();
}

function updateCar(car) {
  readLocalInput(car);

  if (car.input.up) {
    car.speed += car.accel;
  } else if (car.input.down) {
    car.speed -= car.accel * 0.8;
  } else {
    car.speed *= car.friction;
  }

  car.speed = constrain(car.speed, -car.maxSpeed * 0.5, car.maxSpeed);
  if (abs(car.speed) < 0.03) car.speed = 0;

  // Efecto pasto (se puede desactivar con ENABLE_GRASS_SLOWDOWN = false)
  applyGrassSlowdown(car);

  let steering = 0;
  if (car.input.left) steering = -1;
  if (car.input.right) steering = 1;

  if (steering !== 0) {
    car.wheelAngle = lerp(car.wheelAngle, steering * MAX_WHEEL, 0.15);
  } else {
    car.wheelAngle = lerp(car.wheelAngle, 0, 0.12);
    if (abs(car.wheelAngle) < 0.005) car.wheelAngle = 0;
  }

  if (abs(car.speed) > 0.05) {
    const direction = car.speed > 0 ? 1 : -1;
    const speedFactor = map(abs(car.speed), 0, car.maxSpeed, 0.2, 1);
    car.angle += car.wheelAngle * 0.038 * speedFactor * direction;
  }

  car.x += cos(car.angle) * car.speed;
  car.y += sin(car.angle) * car.speed;

  if (car.x < -30) car.x = width + 30;
  if (car.x > width + 30) car.x = -30;
  if (car.y < -30) car.y = height + 30;
  if (car.y > height + 30) car.y = -30;
}

function drawCar(car) {
  push();
  const isGhost = netConnected && car.id !== myPlayerId;

  drawingContext.globalAlpha = isGhost ? 0.48 : 1;

  translate(car.x, car.y);
  rotate(car.angle);

  // Sombra
  noStroke();
  fill(0, 0, 0, 60);
  rectMode(CENTER);
  rect(-2, 4, 48, 26, 7);

  // Partículas de pasto/tierra cuando está fuera del asfalto y en movimiento
  if (ENABLE_GRASS_SLOWDOWN && car.onGrass && abs(car.speed) > 0.5) {
    drawGrassParticles(car);
  }

  // Ruedas traseras
  fill(25);
  rect(-14, -14, 12, 5, 2);
  rect(-14, 14, 12, 5, 2);

  // Ruedas delanteras vinculadas al volante
  push();
  translate(14, -14);
  rotate(car.wheelAngle * 0.3);
  rect(0, 0, 12, 5, 2);
  pop();

  push();
  translate(14, 14);
  rotate(car.wheelAngle * 0.3);
  rect(0, 0, 12, 5, 2);
  pop();

  // Carrocería
  fill(...car.bodyColor);
  stroke(...car.borderColor);
  strokeWeight(1.5);
  rect(0, 0, 46, 24, 6);

  // Parabrisas y luneta
  noStroke();
  fill(168, 218, 220);
  rect(6, 0, 10, 18, 3);
  rect(-13, 0, 6, 16, 2);

  // Faros delanteros
  fill(255, 243, 176);
  ellipse(22, -7, 4, 5);
  ellipse(22, 7, 4, 5);

  pop();

  drawCarLabel(car);
}

function drawGrassParticles(car) {
  const intensity = map(abs(car.speed), 0.5, car.maxSpeed, 0.4, 1, true);
  const spread = 4 * intensity;

  push();
  noStroke();

  const wheelYPositions = [-13, 13];
  for (const wy of wheelYPositions) {
    fill(42, 92, 38, 175 * intensity);
    circle(-20 + random(-spread, spread), wy + random(-2.5, 2.5), random(4, 7));

    fill(92, 148, 56, 140 * intensity);
    circle(-25 + random(-spread, spread), wy + random(-3, 3), random(3, 5.5));
  }

  if (car.speed < 0) {
    fill(42, 92, 38, 130 * intensity);
    circle(20 + random(-2, 2), -12 + random(-2, 2), 4.5);
    circle(20 + random(-2, 2), 12 + random(-2, 2), 4.5);
  }

  pop();
}

function drawCarLabel(car) {
  push();
  translate(car.x, car.y - 30);

  textSize(11);
  textAlign(CENTER, CENTER);
  const paddingX = 6;
  const labelW = textWidth(car.name) + paddingX * 2;

  noStroke();
  fill(15, 18, 24, 175);
  rectMode(CENTER);
  rect(0, 0, labelW, 18, 6);

  fill(...car.accentColor);
  text(car.name, 0, 0.5);
  pop();
}

function drawSteeringWheel(car, wx, wy, radius = 52, label = 'P1') {
  push();
  translate(wx, wy);

  noStroke();
  fill(15, 18, 24, 190);
  circle(0, 0, radius * 2.6);

  push();
  rotate(car.wheelAngle);

  noFill();
  stroke(30);
  strokeWeight(radius * 0.29);
  circle(0, 0, radius * 2);

  stroke(...car.accentColor);
  strokeWeight(radius * 0.25);
  arc(0, 0, radius * 2, radius * 2, -HALF_PI - 0.12, -HALF_PI + 0.12);

  stroke(55);
  strokeWeight(radius * 0.21);
  line(-radius * 0.87, 0, radius * 0.87, 0);
  line(0, 0, 0, radius * 0.87);

  noStroke();
  fill(40);
  circle(0, 0, radius * 0.62);
  fill(90);
  circle(0, 0, radius * 0.29);
  pop();

  fill(255);
  textSize(10);
  textAlign(CENTER, CENTER);
  text(label, 0, radius * 1.48);

  pop();
}

function drawSpeedometer(car, sx, sy, radius = 72, needleColor = null) {
  const startAngle = radians(135);
  const endAngle = radians(405);
  const kmh = abs(car.speed) * 20;
  const pointerColor = needleColor || color(...car.accentColor);

  push();
  translate(sx, sy);

  fill(15, 18, 24, 215);
  stroke(80, 88, 102);
  strokeWeight(4);
  circle(0, 0, radius * 2);

  noFill();
  stroke(230, 57, 70, 200);
  strokeWeight(5);
  const redStart = map(110, 0, MAX_KMH, startAngle, endAngle);
  arc(0, 0, radius * 1.72, radius * 1.72, redStart, endAngle);

  textAlign(CENTER, CENTER);
  textSize(10);
  for (let v = 0; v <= MAX_KMH; v += 10) {
    const a = map(v, 0, MAX_KMH, startAngle, endAngle);
    const isMajor = v % 20 === 0;
    const inner = isMajor ? radius * 0.72 : radius * 0.8;
    const outer = radius * 0.88;

    stroke(v >= 110 ? color(230, 57, 70) : color(220));
    strokeWeight(isMajor ? 2.2 : 1.2);
    line(cos(a) * inner, sin(a) * inner, cos(a) * outer, sin(a) * outer);

    if (isMajor) {
      noStroke();
      fill(v >= 110 ? color(255, 120, 120) : color(220));
      const tx = cos(a) * (radius * 0.56);
      const ty = sin(a) * (radius * 0.56);
      text(v, tx, ty);
    }
  }

  noStroke();
  fill(160);
  textSize(9);
  text('km/h', 0, 26);

  const gear = car.speed > 0.05 ? 'D' : car.speed < -0.05 ? 'R' : 'N';
  fill(gear === 'R' ? color(255, 160, 60) : color(110, 231, 183));
  textSize(12);
  text(gear, 0, 42);

  const needleAngle = map(
    constrain(kmh, 0, MAX_KMH),
    0,
    MAX_KMH,
    startAngle,
    endAngle,
  );
  push();
  rotate(needleAngle);
  stroke(pointerColor);
  strokeWeight(3.5);
  line(-12, 0, radius * 0.62, 0);

  noStroke();
  fill(pointerColor);
  triangle(radius * 0.78, 0, radius * 0.58, -6, radius * 0.58, 6);
  pop();

  noStroke();
  fill(45, 50, 60);
  circle(0, 0, 16);
  fill(180);
  circle(0, 0, 6);

  pop();
}

function formatLap(ms) {
  if (ms === null) return '--:--.-';
  const totalSec = ms / 1000;
  const mins = floor(totalSec / 60);
  const secs = (totalSec % 60).toFixed(1).padStart(4, '0');
  return `${mins}:${secs}`;
}

function drawPlayerHudLine(car, x, y) {
  if (!car) return;

  const kmh = round(abs(car.speed) * 20);
  const [r, g, b] = car.accentColor;

  fill(r, g, b);
  text(
    `${car.name}: ${kmh} km/h  |  Vueltas: ${car.laps}  (${car.checkpointsPassed}/${trackNormalizedPoints.length})  |  Última: ${formatLap(car.lastLapMs)}  |  Mejor: ${formatLap(car.bestLapMs)}`,
    x,
    y,
  );
}

function drawHUD(wheelOffset, localCar = cars[0]) {
  noStroke();
  textSize(13);
  textAlign(CENTER, TOP);
  fill(255, 255, 255, 230);
  text('Control: ↑ ↓ ← →', width / 2, 16);

  const labelX = wheelOffset + WHEEL_RADIUS * 1.3 + 16;

  textSize(14);
  textAlign(LEFT, CENTER);

  drawPlayerHudLine(localCar, labelX, height - wheelOffset);

  drawLeaderboard();

  if (netConnected && myRole === 'spectator') {
    push();

    const message =
      `Espectando · Sala ${roomState.activePlayers}/${roomState.maxPlayers}` +
      ` · En cola #${roomState.queuePosition}`;

    noStroke();
    fill(15, 18, 24, 210);
    rectMode(CENTER);
    rect(width / 2, 100, Math.min(width - 24, 440), 34, 8);

    fill(250, 204, 21);
    textSize(13);
    textAlign(CENTER, CENTER);
    text(message, width / 2, 100);

    pop();
  }
}

function drawLeaderboard() {
  const sorted = [...cars].sort((a, b) => {
    if (b.laps !== a.laps) return b.laps - a.laps;
    return b.checkpointsPassed - a.checkpointsPassed;
  });

  const x = width - 190;
  const y = height * 0.5 - (sorted.length * 18) / 2;

  push();
  noStroke();
  fill(15, 18, 24, 175);
  rectMode(CORNER);
  rect(x - 10, y - 10, 175, sorted.length * 18 + 16, 8);

  textSize(11);
  textAlign(LEFT, CENTER);
  sorted.forEach((car, idx) => {
    fill(...car.accentColor);
    text(`${idx + 1}. ${car.name}`, x, y + idx * 18 + 4);
    fill(230);
    textAlign(RIGHT, CENTER);
    text(`V${car.laps}`, x + 152, y + idx * 18 + 4);
    textAlign(LEFT, CENTER);
  });
  pop();
}

function buildTrackPath() {
  const ctx = drawingContext;
  const path = new Path2D();
  const pts = getTrackPoints();
  const n = pts.length;

  const startX = (pts[n - 1].x + pts[0].x) / 2;
  const startY = (pts[n - 1].y + pts[0].y) / 2;
  path.moveTo(startX, startY);

  for (let i = 0; i < n; i++) {
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const midX = (curr.x + next.x) / 2;
    const midY = (curr.y + next.y) / 2;
    path.quadraticCurveTo(curr.x, curr.y, midX, midY);
  }

  path.closePath();
  return path;
}

function drawTrack() {
  if (!trackPath || lastTrackW !== width || lastTrackH !== height) {
    trackPath = buildTrackPath();
    lastTrackW = width;
    lastTrackH = height;
  }

  const ctx = drawingContext;

  push();
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  ctx.strokeStyle = 'rgba(220, 220, 220, 0.7)';
  ctx.lineWidth = 112;
  ctx.stroke(trackPath);

  ctx.strokeStyle = 'rgb(52, 58, 66)';
  ctx.lineWidth = 100;
  ctx.stroke(trackPath);

  ctx.setLineDash([18, 18]);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.lineWidth = 3;
  ctx.stroke(trackPath);
  ctx.setLineDash([]);

  ctx.restore();

  // Línea de largada/llegada escalada con la recta inferior
  const lineX = width * 0.5;
  const lineY1 = height * 0.75; // Antes 0.78
  const lineY2 = height * 0.88;
  stroke(255);
  strokeWeight(4);
  line(lineX, lineY1, lineX, lineY2);
  pop();
}

function isCarOnGrass(car) {
  if (!trackPath) return false;

  const ctx = drawingContext;
  ctx.save();
  ctx.lineWidth = TRACK_ASPHALT_WIDTH;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const onAsphalt = ctx.isPointInStroke(trackPath, car.x, car.y);
  ctx.restore();

  return !onAsphalt;
}

function applyGrassSlowdown(car) {
  if (!ENABLE_GRASS_SLOWDOWN) {
    car.onGrass = false;
    return;
  }

  car.onGrass = isCarOnGrass(car);

  if (car.onGrass) {
    // Reduce la velocidad de a poco si viene rápido
    if (abs(car.speed) > GRASS_MAX_SPEED) {
      car.speed *= GRASS_DRAG;
    } else {
      // Un poquito más de resistencia aunque vaya despacio
      car.speed *= 0.97;
    }
  }
}

function handleCarCollision(a, b) {
  if (!ENABLE_CAR_COLLISION) return;

  const now = millis();
  if ((a.collisionCooldown || 0) > now || (b.collisionCooldown || 0) > now) {
    return;
  }

  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distSq = dx * dx + dy * dy;
  const minDist = CAR_COLLISION_RADIUS * 2;

  if (distSq >= minDist * minDist) return;

  const dist = Math.sqrt(distSq) || 0.001;
  // Normal unitaria desde A hacia B
  const nx = dx / dist;
  const ny = dy / dist;

  // 1. Separar los autos para evitar que queden superpuestos
  const overlap = minDist - dist;
  const separate = overlap * 0.5 + COLLISION_PUSH_PX * 0.5;
  a.x -= nx * separate;
  a.y -= ny * separate;
  b.x += nx * separate;
  b.y += ny * separate;

  // 2. Impulso en direcciones opuestas sobre su propio eje de avance
  const impulseA = -(nx * Math.cos(a.angle) + ny * Math.sin(a.angle));
  const impulseB = nx * Math.cos(b.angle) + ny * Math.sin(b.angle);

  const baseSpeedA = a.speed;
  const baseSpeedB = b.speed;

  a.speed = baseSpeedA * -COLLISION_BOUNCE + impulseA * 2.2;
  b.speed = baseSpeedB * -COLLISION_BOUNCE + impulseB * 2.2;

  // Pequeño sacudón en el volante para que se note el golpe
  a.wheelAngle = constrain(
    a.wheelAngle + (impulseA >= 0 ? 0.35 : -0.35),
    -MAX_WHEEL,
    MAX_WHEEL,
  );
  b.wheelAngle = constrain(
    b.wheelAngle + (impulseB >= 0 ? 0.35 : -0.35),
    -MAX_WHEEL,
    MAX_WHEEL,
  );

  a.collisionCooldown = now + COLLISION_COOLDOWN_MS;
  b.collisionCooldown = now + COLLISION_COOLDOWN_MS;
}

function handleAllCarCollisions() {
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      handleCarCollision(cars[i], cars[j]);
    }
  }
}

function readLocalInput(car) {
  if (!car.controls) return;
  car.input.up = isControlDown(car.controls.up);
  car.input.down = isControlDown(car.controls.down);
  car.input.left = isControlDown(car.controls.left);
  car.input.right = isControlDown(car.controls.right);
}

function initNetwork(playerName = 'Jugador') {
  playerName =
    playerName
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .trim()
      .slice(0, 18) || 'Jugador';

  socket = new WebSocket(`${WS_URL}?name=${encodeURIComponent(playerName)}`);

  socket.addEventListener('open', () => {
    netConnected = true;
    lastSentInputKey = '';
    lastTransformSentAt = 0;
  });

  socket.addEventListener('message', (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }

    if (msg.type === 'welcome') {
      myRole = msg.role || (msg.playerId ? 'player' : 'spectator');
      myPlayerId = msg.playerId ?? null;
      queuePosition = msg.queuePosition ?? null;
      queueCount = msg.queueSize ?? queueCount;
      lastSentInputKey = '';

      startPingMonitor();

      return;
    }

    if (msg.type === 'queue') {
      myRole = 'spectator';
      myPlayerId = null;
      queuePosition = msg.position ?? null;
      queueCount = msg.queueSize ?? queueCount;
      return;
    }

    if (msg.type === 'promoted') {
      myRole = 'player';
      myPlayerId = msg.playerId ?? null;
      queuePosition = null;
      lastSentInputKey = '';
      const car = cars.find((c) => c.id === myPlayerId);
      if (car) car.lastSentCheckpoint = null;
      return;
    }

    if (msg.type === 'race_state') {
      const isNewRound =
        msg.phase === 'racing' && (!raceState || msg.round !== raceState.round);

      const previousPhase = raceState?.phase;

      if (msg.phase === 'racing' && previousPhase !== 'racing') {
        goMessageUntil = millis() + 1200;
      }

      raceState = {
        phase: msg.phase,
        remainingMs: msg.remainingMs,
        winner: msg.winner,
        round: msg.round,
        winLaps: msg.winLaps,
      };

      if (
        msg.phase === 'intermission' &&
        (previousPhase !== 'intermission' || celebrationRound !== msg.round)
      ) {
        startCelebration(msg.round);
      }

      if (isNewRound && Array.isArray(msg.cars)) {
        syncRaceStart(msg.cars);
      }

      return;
    }

    if (msg.type === 'room_state') {
      roomState = {
        activePlayers: msg.activePlayers ?? 0,
        maxPlayers: msg.maxPlayers ?? 8,
        queuePosition: msg.queuePosition ?? 0,
        queueSize: msg.queueSize ?? 0,
      };

      return;
    }

    if (msg.type === 'peer_transform' && msg.car) {
      applyPeerTransform(msg.car);
      return;
    }

    if (msg.type === 'scoreboard' && Array.isArray(msg.scoreboard)) {
      applyScoreboard(msg.scoreboard);
      return;
    }

    if (msg.type === 'state' && Array.isArray(msg.cars)) {
      queueCount = msg.queueCount ?? queueCount;
      applyServerState(msg.cars);
    }

    if (msg.type === 'pong') {
      if (pingSentAt !== null) {
        currentPing = Math.round(performance.now() - pingSentAt);
        pingSentAt = null;
      }
      return;
    }
  });

  socket.addEventListener('close', () => {
    netConnected = false;
    raceState = null;
    myRole = 'connecting';
    for (const car of cars) {
      car.targetX = undefined;
      car.targetY = undefined;
      car.targetAngle = undefined;
      car.lastSentCheckpoint = null;
    }
  });
}

function sendLocalInput() {
  if (netConnected && myRole !== 'player') return;
  const localCar = getLocalCar();
  if (!localCar || !localCar.controls) return;

  const input = {
    up: isControlDown(localCar.controls.up),
    down: isControlDown(localCar.controls.down),
    left: isControlDown(localCar.controls.left),
    right: isControlDown(localCar.controls.right),
  };

  localCar.input = input;

  if (!netConnected || !socket || socket.readyState !== WebSocket.OPEN) return;

  const key = `${input.up ? 1 : 0}${input.down ? 1 : 0}${input.left ? 1 : 0}${input.right ? 1 : 0}`;
  if (key === lastSentInputKey) return;

  lastSentInputKey = key;
  socket.send(JSON.stringify({ type: 'input', input }));
}

function getLocalCar() {
  if (!netConnected) {
    return cars.find((c) => c.controls) || cars[0] || null;
  }
  if (myRole !== 'player') return null;
  if (myPlayerId) {
    const found = cars.find((c) => c.id === myPlayerId);
    if (found) return found;
  }
  return null;
}

function applyServerState(serverCars) {
  const byId = new Map(cars.map((c) => [c.id, c]));
  const nextCars = [];

  const presets = Array.isArray(globalThis.PLAYER_PRESETS)
    ? globalThis.PLAYER_PRESETS
    : [];

  for (let i = 0; i < serverCars.length; i++) {
    const s = serverCars[i];
    const preset = presets[i] || presets[0] || FALLBACK_PRESET;
    const existing = byId.get(s.id);

    const bodyColor = s.bodyColor || preset.bodyColor;
    const borderColor = s.borderColor || preset.borderColor;
    const accentColor = s.accentColor || preset.accentColor;

    const car =
      existing ||
      createCar({
        id: s.id,
        name: s.name || preset.name,
        x: 0,
        y: 0,
        angle: 0,
        bodyColor,
        borderColor,
        accentColor,
        controls: null,
      });

    car.name = s.name || car.name;
    car.bodyColor = bodyColor;
    car.borderColor = borderColor;
    car.accentColor = accentColor;

    // Guardamos posición normalizada para que escale limpio en cualquier pantalla
    car.targetX = (s.x / VIRTUAL_WIDTH) * width;
    car.targetY = (s.y / VIRTUAL_HEIGHT) * height;
    car.targetAngle = s.angle;
    car.speed = s.speed;
    car.wheelAngle = s.wheelAngle;
    car.laps = s.laps ?? 0;
    car.nextCheckpoint = s.nextCheckpoint ?? 0;
    car.serverCheckpointTarget = s.checkpointTarget || null;
    car.lastLapMs = s.lastLapMs ?? null;
    car.bestLapMs = s.bestLapMs ?? null;
    car.onGrass = Boolean(s.onGrass);

    if (!existing) {
      car.x = car.targetX;
      car.y = car.targetY;
      car.angle = car.targetAngle;
    }

    const isActivePlayer =
      (typeof myRole === 'string' ? myRole === 'player' : true) &&
      s.id === myPlayerId;

    car.controls = isActivePlayer
      ? {
          up: UP_ARROW,
          down: DOWN_ARROW,
          left: LEFT_ARROW,
          right: RIGHT_ARROW,
        }
      : null;

    nextCars.push(car);
  }

  cars = nextCars;
}

function syncRaceStart(serverCars) {
  applyServerState(serverCars);

  for (const s of serverCars) {
    const car = cars.find((c) => c.id === s.id);
    if (!car) continue;

    car.x = (s.x / VIRTUAL_WIDTH) * width;
    car.y = (s.y / VIRTUAL_HEIGHT) * height;
    car.angle = s.angle ?? 0;

    car.targetX = car.x;
    car.targetY = car.y;
    car.targetAngle = car.angle;

    car.speed = 0;
    car.wheelAngle = 0;
    car.onGrass = false;

    car.laps = 0;
    car.checkpointsPassed = 0;
    car.nextCheckpoint = 0;

    car.lastLapMs = null;
    car.bestLapMs = null;
    car.lastSentCheckpoint = null;

    car.checkpointOffsets = {};
    car.snapshots = [];
    car.hasReceivedTransform = false;
  }
}

function sendLocalTransform(car) {
  if (!car || !netConnected || myRole !== 'player') return;
  if (!socket || socket.readyState !== WebSocket.OPEN) return;

  const now = performance.now();
  if (now - lastTransformSentAt < TRANSFORM_SEND_INTERVAL_MS) return;
  lastTransformSentAt = now;

  socket.send(
    JSON.stringify({
      type: 'transform',
      data: {
        x: (car.x / width) * VIRTUAL_WIDTH,
        y: (car.y / height) * VIRTUAL_HEIGHT,
        angle: car.angle,
        speed: car.speed,
        wheelAngle: car.wheelAngle,
        onGrass: Boolean(car.onGrass),
      },
    }),
  );
}

function applyPeerTransform(peer) {
  if (!peer || !peer.id || peer.id === myPlayerId) return;

  let car = cars.find((c) => c.id === peer.id);
  const preset = FALLBACK_PRESET;

  if (!car) {
    car = createCar({
      id: peer.id,
      name: peer.name || preset.name,
      x: 0,
      y: 0,
      angle: 0,
      bodyColor: peer.bodyColor || preset.bodyColor,
      borderColor: peer.borderColor || preset.borderColor,
      accentColor: peer.accentColor || preset.accentColor,
      controls: null,
    });

    car.snapshots = [];
    cars.push(car);
  }

  const snapshot = {
    time: millis(),
    x: (peer.x / VIRTUAL_WIDTH) * width,
    y: (peer.y / VIRTUAL_HEIGHT) * height,
    angle: peer.angle ?? car.angle,
    speed: peer.speed ?? car.speed,
    wheelAngle: peer.wheelAngle ?? car.wheelAngle,
    onGrass: Boolean(peer.onGrass),
  };

  if (!car.snapshots) {
    car.snapshots = [];
  }

  // Primera actualización: ubicamos el fantasma directamente.
  if (!car.hasReceivedTransform) {
    car.x = snapshot.x;
    car.y = snapshot.y;
    car.angle = snapshot.angle;
    car.hasReceivedTransform = true;
  }

  car.snapshots.push(snapshot);

  // Conservamos solamente las últimas 12 posiciones.
  if (car.snapshots.length > 12) {
    car.snapshots.shift();
  }

  car.speed = snapshot.speed;
  car.wheelAngle = snapshot.wheelAngle;
  car.onGrass = snapshot.onGrass;
}

function updateGhostInterpolation(car) {
  if (!car.snapshots || car.snapshots.length === 0) return;

  const renderTime = millis() - GHOST_INTERPOLATION_DELAY;
  const snapshots = car.snapshots;

  // Buscamos dos snapshots que rodeen el momento que queremos dibujar.
  let previous = null;
  let next = null;

  for (let i = 0; i < snapshots.length - 1; i++) {
    if (
      snapshots[i].time <= renderTime &&
      snapshots[i + 1].time >= renderTime
    ) {
      previous = snapshots[i];
      next = snapshots[i + 1];
      break;
    }
  }

  // Si todavía no tenemos dos posiciones para interpolar,
  // mantenemos la última posición conocida.
  if (!previous || !next) return;

  const duration = next.time - previous.time;

  const alpha =
    duration > 0 ? constrain((renderTime - previous.time) / duration, 0, 1) : 1;

  car.x = lerp(previous.x, next.x, alpha);
  car.y = lerp(previous.y, next.y, alpha);

  // Interpolación angular por el camino más corto.
  const angleDiff = atan2(
    sin(next.angle - previous.angle),
    cos(next.angle - previous.angle),
  );

  car.angle = previous.angle + angleDiff * alpha;

  car.speed = lerp(previous.speed, next.speed, alpha);
  car.wheelAngle = lerp(previous.wheelAngle, next.wheelAngle, alpha);

  car.onGrass = alpha < 0.5 ? previous.onGrass : next.onGrass;

  // Eliminamos snapshots que ya quedaron atrás.
  while (snapshots.length > 2 && snapshots[1].time < renderTime) {
    snapshots.shift();
  }
}

function applyScoreboard(entries) {
  const activeIds = new Set(entries.map((e) => e.id));
  cars = cars.filter((c) => activeIds.has(c.id) || c.id === myPlayerId);

  const trackLen = trackNormalizedPoints.length;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const preset = PLAYER_PRESETS[i] || FALLBACK_PRESET;
    let car = cars.find((c) => c.id === entry.id);

    if (!car) {
      const start = getStartPose();
      car = createCar({
        id: entry.id,
        name: entry.name || preset.name,
        x: start.x,
        y: start.y,
        angle: start.angle,
        bodyColor: entry.bodyColor || preset.bodyColor,
        borderColor: entry.borderColor || preset.borderColor,
        accentColor: entry.accentColor || preset.accentColor,
        controls: null,
      });
      cars.push(car);
    }

    car.name = entry.name || car.name;
    if (entry.accentColor) car.accentColor = entry.accentColor;

    const serverLaps = entry.laps ?? 0;
    const serverCpPassed = entry.checkpointsPassed ?? 0;
    const serverNext = entry.nextCheckpoint ?? 0;

    if (entry.id === myPlayerId) {
      const localProgress =
        (car.laps ?? 0) * trackLen + (car.checkpointsPassed ?? 0);
      const serverProgress = serverLaps * trackLen + serverCpPassed;

      car.laps = Math.max(car.laps ?? 0, serverLaps);
      car.checkpointsPassed =
        serverProgress >= localProgress
          ? serverCpPassed
          : car.checkpointsPassed;
      car.lastLapMs = entry.lastLapMs ?? car.lastLapMs;
      car.bestLapMs = entry.bestLapMs ?? car.bestLapMs;

      // Solo pisamos nextCheckpoint si el servidor confirmó un avance o sincronizó
      if (
        serverProgress >= localProgress &&
        serverNext !== car.nextCheckpoint
      ) {
        car.nextCheckpoint = serverNext;
        car.lastSentCheckpoint = null;
      } else if (serverNext === car.nextCheckpoint) {
        car.lastSentCheckpoint = null;
      }
      continue;
    }

    // Autos remotos: confiamos directo en el scoreboard del servidor
    car.laps = serverLaps;
    car.checkpointsPassed = serverCpPassed;
    car.lastLapMs = entry.lastLapMs ?? null;
    car.bestLapMs = entry.bestLapMs ?? null;

    const prevNext = car.nextCheckpoint;
    car.nextCheckpoint = serverNext;
    if (car.nextCheckpoint !== prevNext) {
      car.lastSentCheckpoint = null;
    }
  }
}

function drawNetworkStats() {
  push();

  const margin = 16;
  const x = width - margin;
  const y = 16;

  textAlign(RIGHT, TOP);
  textSize(14);
  textStyle(BOLD);
  noStroke();

  // Fondo
  fill(0, 0, 0, 130);
  rectMode(CORNER);
  rect(x - 112, y - 5, 112, 54, 7);

  // FPS
  fill(255);
  text(`FPS: ${Math.round(frameRate())}`, x - 10, y);

  // Ping
  if (currentPing !== null) {
    fill(
      currentPing < 80 ? '#70e090' : currentPing < 150 ? '#ffd166' : '#ff6b6b',
    );
  } else {
    fill(180);
  }

  text(
    `PING: ${currentPing !== null ? currentPing + ' ms' : '--'}`,
    x - 10,
    y + 25,
  );

  pop();
}

function drawRaceStatus() {
  if (!netConnected || !raceState) return;

  const remaining = Math.max(0, Math.ceil((raceState.remainingMs ?? 0) / 1000));

  const minutes = String(Math.floor(remaining / 60)).padStart(2, '0');
  const seconds = String(remaining % 60).padStart(2, '0');
  const countdown = `${minutes}:${seconds}`;

  // Cuenta regresiva central para la largada.
  if (
    (raceState.phase === 'waiting' || raceState.phase === 'intermission') &&
    remaining <= 10
  ) {
    drawStartCountdown(remaining);
    return;
  }

  // Mensaje de largada confirmado por el servidor.
  if (raceState.phase === 'racing' && millis() < goMessageUntil) {
    drawStartCountdown(0);
    return;
  }

  // Celebración de victoria.
  if (raceState.phase === 'intermission') {
    const winnerName = raceState.winner?.name || 'Un jugador';

    push();

    noStroke();
    fill(0, 0, 0, 175);
    rectMode(CORNER);
    rect(0, 0, width, height);

    const panelWidth = Math.min(width - 32, 480);
    const panelHeight = 190;
    const panelX = width / 2 - panelWidth / 2;
    const panelY = height / 2 - panelHeight / 2;

    fill(25, 30, 45, 245);
    stroke(255, 210, 70);
    strokeWeight(3);
    rectMode(CORNER);
    rect(panelX, panelY, panelWidth, panelHeight, 18);

    noStroke();
    textAlign(CENTER, CENTER);

    fill(255, 210, 70);
    textSize(Math.min(34, width * 0.075));
    textStyle(BOLD);
    text('¡TENEMOS UN GANADOR!', width / 2, panelY + 42);

    fill(255);
    textSize(Math.min(30, width * 0.08));
    text(winnerName, width / 2, panelY + 92);

    fill(210);
    textSize(16);
    textStyle(NORMAL);
    text('¡Felicitaciones!', width / 2, panelY + 132);

    fill(255, 210, 70);
    textSize(18);
    text(`Próxima carrera en ${countdown}`, width / 2, panelY + 160);

    pop();

    drawConfetti();
    return;
  }

  // Mensajes normales.
  let message = '';

  if (raceState.phase === 'idle') {
    message = 'Esperando jugadores...';
  } else if (raceState.phase === 'waiting') {
    message = `La carrera comienza en ${countdown}`;
  } else if (raceState.phase === 'racing') {
    message = `Carrera ${raceState.round} · Primero en llegar a ${raceState.winLaps} vueltas gana`;
  }

  if (!message) return;

  push();

  textSize(15);
  textStyle(BOLD);
  textAlign(CENTER, CENTER);

  const panelWidth = Math.min(width - 32, textWidth(message) + 36);
  const panelHeight = 36;
  const panelX = width / 2 - panelWidth / 2;
  const panelY = 43;

  noStroke();
  fill(0, 0, 0, 175);
  rectMode(CORNER);
  rect(panelX, panelY, panelWidth, panelHeight, 8);

  fill(255);
  text(message, width / 2, panelY + panelHeight / 2);

  pop();
}

function startPingMonitor() {
  if (pingInterval) clearInterval(pingInterval);

  pingInterval = setInterval(() => {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      currentPing = null;
      return;
    }

    pingSentAt = performance.now();

    socket.send(
      JSON.stringify({
        type: 'ping',
      }),
    );
  }, 1000);
}

function startCelebration(round) {
  celebrationRound = round;
  confettiStartedAt = millis();
  confettiParticles = [];

  for (let i = 0; i < 180; i++) {
    confettiParticles.push({
      x: random(width),
      y: random(-height, 0),
      vx: random(-2, 2),
      vy: random(2, 7),
      size: random(5, 11),
      rotation: random(TWO_PI),
      rotationSpeed: random(-0.12, 0.12),
      color: [
        color(255, 80, 80),
        color(255, 210, 60),
        color(70, 190, 255),
        color(130, 255, 130),
        color(220, 120, 255),
        color(255, 255, 255),
      ][floor(random(6))],
    });
  }
}

function drawConfetti() {
  if (!confettiParticles.length) return;

  const elapsed = millis() - confettiStartedAt;

  // La celebración dura aproximadamente 8 segundos.
  if (elapsed > 8000) {
    confettiParticles = [];
    return;
  }

  push();
  rectMode(CENTER);
  noStroke();

  for (const p of confettiParticles) {
    p.x += p.vx;
    p.y += p.vy;
    p.vy += 0.035;
    p.rotation += p.rotationSpeed;

    if (p.y > height + 20) continue;

    push();
    translate(p.x, p.y);
    rotate(p.rotation);
    fill(p.color);
    rect(0, 0, p.size, p.size * 0.65);
    pop();
  }

  pop();
}

function drawStartCountdown(number) {
  push();

  textAlign(CENTER, CENTER);
  textStyle(BOLD);

  if (number === 0) {
    fill(255, 210, 50);
    textSize(Math.min(width * 0.19, 110));
    text('¡VAMOS!', width / 2, height / 2);
  } else {
    // Fondo oscuro para destacar la largada.
    noStroke();
    fill(0, 0, 0, 145);
    rectMode(CORNER);
    rect(0, 0, width, height);

    // Pulso suave del número.
    const pulse = 1 + Math.sin(millis() * 0.012) * 0.06;

    fill(255, 255, 255);
    textSize(Math.min(width * 0.28, 160) * pulse);
    text(number, width / 2, height / 2);

    // Pequeño indicador inferior.
    fill(255, 210, 50);
    textSize(18);
    text('PREPARADOS...', width / 2, height / 2 + 100);
  }

  pop();
}

