let car1; // Rojo - Flechas
let car2; // Azul - WASD

const MAX_WHEEL = 1.6; // Máximo giro visual del volante (~90°)
const MAX_KMH = 180; // Escala máxima del velocímetro
const ENABLE_GRASS_SLOWDOWN = true; // Ponelo en false para desactivar el efecto
const TRACK_ASPHALT_WIDTH = 84; // Mismo lineWidth que el asfalto en drawTrack()
const GRASS_MAX_SPEED = 3.2; // Velocidad tope en el pasto (normal: 7)
const GRASS_DRAG = 0.91; // Freno extra cuando pisa el pasto
const ENABLE_CAR_COLLISION = true; // Ponelo en false para desactivar el choque
const CAR_COLLISION_RADIUS = 24; // ~mitad del largo del auto (46px)
const COLLISION_PUSH_PX = 12; // Cuántos px se separan/impulsan al chocar
const COLLISION_BOUNCE = 0.55; // Qué tanto se frena/invierte la velocidad
const COLLISION_COOLDOWN_MS = 140; // Evita rebotes dobles en el mismo toque

let trackPath = null;
let lastTrackW = 0;
let lastTrackH = 0;

// Radios fijos pedidos (sin cambiar tamaño de volantes ni velocímetros)
const WHEEL_RADIUS = 52;
const SPEEDO_RADIUS = 72;
const HUD_MARGIN = 24;

const pressedCodes = new Set();

function keyPressed(event) {
  if (event && event.code) pressedCodes.add(event.code);
}

function keyReleased(event) {
  if (event && event.code) pressedCodes.delete(event.code);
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

const CHECKPOINT_RADIUS = 56;
const CHECKPOINT_OFFSET = 2; // El 3er punto (índice 2) pasa a ser el CP 1
const CHECKPOINT_JITTER = 26; // Máximo desvío en px (ajustable)

function getCheckpointJitter(car, realIndex) {
  if (!car.checkpointOffsets[realIndex]) {
    const angle = random(TWO_PI);
    const radius = random(0, CHECKPOINT_JITTER);
    car.checkpointOffsets[realIndex] = {
      dx: cos(angle) * radius,
      dy: sin(angle) * radius,
    };
  }
  return car.checkpointOffsets[realIndex];
}

function getCheckpointPosition(car, pts, realIndex) {
  const base = pts[realIndex];
  const jitter = getCheckpointJitter(car, realIndex);
  return {
    x: base.x + jitter.dx,
    y: base.y + jitter.dy,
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
  const realIndex = getCheckpointIndex(car.nextCheckpoint, n);
  const target = getCheckpointPosition(car, pts, realIndex);
  const d = dist(car.x, car.y, target.x, target.y);

  if (d <= CHECKPOINT_RADIUS) {
    if (car.lapStartTime === null && car.speed > 0) {
      car.lapStartTime = millis();
    }

    // Reroll del offset de este CP para la próxima vuelta
    delete car.checkpointOffsets[realIndex];

    car.nextCheckpoint = (car.nextCheckpoint + 1) % n;
    car.checkpointsPassed++;

    if (car.checkpointsPassed >= n) {
      car.laps++;
      car.checkpointsPassed = 0;

      if (car.lapStartTime !== null) {
        const now = millis();
        car.lastLapMs = now - car.lapStartTime;
        if (car.bestLapMs === null || car.lastLapMs < car.bestLapMs) {
          car.bestLapMs = car.lastLapMs;
        }
        car.lapStartTime = now;
      }
    }
  }
}

function drawCheckpoints(pts) {
  const n = pts.length;
  const pulse = sin(frameCount * 0.12) * 5;

  const drawForCar = (car) => {
    const realIndex = getCheckpointIndex(car.nextCheckpoint, n);
    const cp = getCheckpointPosition(car, pts, realIndex);
    const [r, g, b] = car.accentColor;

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
    text(`CP ${car.nextCheckpoint + 1}`, 0, 0);
    pop();
  };

  drawForCar(car1);
  drawForCar(car2);
}

function getStartPose() {
  const startX = width * 0.47;
  const startY = height * 0.815;
  return { x: startX, y: startY, angle: 0 };
}

function createCar({
  x,
  y,
  angle,
  bodyColor,
  borderColor,
  accentColor,
  controls,
}) {
  return {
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
    controls,
    nextCheckpoint: 0,
    checkpointsPassed: 0,
    checkpointOffsets: {}, // { [realIndex]: { dx, dy } }
    laps: 0,
    lapStartTime: null,
    lastLapMs: null,
    bestLapMs: null,
  };
}

function setup() {
  createCanvas(windowWidth, windowHeight);
  const start = getStartPose();

  car1 = createCar({
    x: start.x,
    y: start.y - 14,
    angle: start.angle,
    bodyColor: [230, 57, 70],
    borderColor: [150, 20, 30],
    accentColor: [230, 57, 70],
    controls: {
      up: UP_ARROW,
      down: DOWN_ARROW,
      left: LEFT_ARROW,
      right: RIGHT_ARROW,
    },
  });

  car2 = createCar({
    x: start.x,
    y: start.y + 16,
    angle: start.angle,
    bodyColor: [37, 99, 235],
    borderColor: [29, 78, 216],
    accentColor: [59, 130, 246],
    controls: {
      up: 'KeyW',
      down: 'KeyS',
      left: 'KeyA',
      right: 'KeyD',
    },
  });
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  trackPath = null;
}

function draw() {
  background(58, 125, 68);
  const trackPts = getTrackPoints();
  drawTrack(trackPts);
  drawCheckpoints(trackPts);

  updateCar(car1);
  updateCar(car2);
  updateCheckpoints(car1, trackPts);
  updateCheckpoints(car2, trackPts);
  handleCarCollision(car1, car2);

  drawCar(car1);
  drawCar(car2);

  const wheelOffset = WHEEL_RADIUS * 1.3 + HUD_MARGIN;
  const speedoOffset = SPEEDO_RADIUS + HUD_MARGIN;

  drawSteeringWheel(car2, wheelOffset, wheelOffset, WHEEL_RADIUS, 'P2 (WASD)');
  drawSpeedometer(
    car2,
    width - speedoOffset,
    speedoOffset,
    SPEEDO_RADIUS,
    color(59, 130, 246),
  );

  drawSteeringWheel(
    car1,
    wheelOffset,
    height - wheelOffset,
    WHEEL_RADIUS,
    'P1 (Flechas)',
  );
  drawSpeedometer(
    car1,
    width - speedoOffset,
    height - speedoOffset,
    SPEEDO_RADIUS,
    color(230, 57, 70),
  );

  drawHUD(wheelOffset);
}

function updateCar(car) {
  const { up, down, left, right } = car.controls;

  // Fix: usar isControlDown para que WASD funcione
  if (isControlDown(up)) {
    car.speed += car.accel;
  } else if (isControlDown(down)) {
    car.speed -= car.accel * 0.8;
  } else {
    car.speed *= car.friction;
  }

  car.speed = constrain(car.speed, -car.maxSpeed * 0.5, car.maxSpeed);
  if (abs(car.speed) < 0.03) car.speed = 0;

  // Efecto pasto (se puede desactivar con ENABLE_GRASS_SLOWDOWN = false)
  applyGrassSlowdown(car);

  let steering = 0;
  if (isControlDown(left)) steering = -1;
  if (isControlDown(right)) steering = 1;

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
}

function drawGrassParticles(car) {
  const intensity = map(abs(car.speed), 0.5, car.maxSpeed, 0.4, 1, true);
  const spread = 4 * intensity;

  push();
  noStroke();

  // Motas en las ruedas traseras (izquierda y derecha)
  const wheelYPositions = [-13, 13];
  for (const wy of wheelYPositions) {
    fill(42, 92, 38, 175 * intensity);
    circle(-20 + random(-spread, spread), wy + random(-2.5, 2.5), random(4, 7));

    fill(92, 148, 56, 140 * intensity);
    circle(-25 + random(-spread, spread), wy + random(-3, 3), random(3, 5.5));
  }

  // Si va en reversa, tirá un poco hacia adelante
  if (car.speed < 0) {
    fill(42, 92, 38, 130 * intensity);
    circle(20 + random(-2, 2), -12 + random(-2, 2), 4.5);
    circle(20 + random(-2, 2), 12 + random(-2, 2), 4.5);
  }

  pop();
}

function drawGrassParticles(car) {
  const intensity = map(abs(car.speed), 0.5, car.maxSpeed, 0.4, 1, true);
  const spread = 4 * intensity;

  push();
  noStroke();

  // Motas en las ruedas traseras (izquierda y derecha)
  const wheelYPositions = [-13, 13];
  for (const wy of wheelYPositions) {
    fill(42, 92, 38, 175 * intensity);
    circle(-20 + random(-spread, spread), wy + random(-2.5, 2.5), random(4, 7));

    fill(92, 148, 56, 140 * intensity);
    circle(-25 + random(-spread, spread), wy + random(-3, 3), random(3, 5.5));
  }

  // Si va en reversa, tirá un poco hacia adelante
  if (car.speed < 0) {
    fill(42, 92, 38, 130 * intensity);
    circle(20 + random(-2, 2), -12 + random(-2, 2), 4.5);
    circle(20 + random(-2, 2), 12 + random(-2, 2), 4.5);
  }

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

function drawHUD(wheelOffset) {
  noStroke();
  textSize(13);
  textAlign(CENTER, TOP);
  fill(255, 255, 255, 230);
  text('P2: W A S D   |   P1: ↑ ↓ ← →', width / 2, 16);

  const kmh1 = round(abs(car1.speed) * 20);
  const kmh2 = round(abs(car2.speed) * 20);
  const labelX = wheelOffset + WHEEL_RADIUS * 1.3 + 16;

  function formatLap(ms) {
    if (ms === null) return '--:--.-';
    const totalSec = ms / 1000;
    const mins = floor(totalSec / 60);
    const secs = (totalSec % 60).toFixed(1).padStart(4, '0');
    return `${mins}:${secs}`;
  }

  textSize(14);
  textAlign(LEFT, CENTER);

  fill(147, 197, 253);
  text(
    `P2: ${kmh2} km/h  |  Vueltas: ${car2.laps}  (${car2.checkpointsPassed}/${trackNormalizedPoints.length})  |  Última: ${formatLap(car2.lastLapMs)}  |  Mejor: ${formatLap(car2.bestLapMs)}`,
    labelX,
    wheelOffset,
  );

  fill(252, 165, 165);
  text(
    `P1: ${kmh1} km/h  |  Vueltas: ${car1.laps}  (${car1.checkpointsPassed}/${trackNormalizedPoints.length})  |  Última: ${formatLap(car1.lastLapMs)}  |  Mejor: ${formatLap(car1.bestLapMs)}`,
    labelX,
    height - wheelOffset,
  );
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
  ctx.lineWidth = 96;
  ctx.stroke(trackPath);

  ctx.strokeStyle = 'rgb(52, 58, 66)';
  ctx.lineWidth = 84;
  ctx.stroke(trackPath);

  ctx.setLineDash([18, 18]);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.lineWidth = 3;
  ctx.stroke(trackPath);
  ctx.setLineDash([]);

  ctx.restore();

  // Línea de largada/llegada escalada con la recta inferior
  const lineX = width * 0.5;
  const lineY1 = height * 0.78;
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

