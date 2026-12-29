(() => {
  "use strict";

  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");

  const overlay = document.getElementById("overlay");
  const overlayTitle = document.getElementById("overlay-title");
  const overlaySubtitle = document.getElementById("overlay-subtitle");
  const startBtn = document.getElementById("start-btn");
  const retryBtn = document.getElementById("retry-btn");

  const hudLevel = document.getElementById("hud-level");
  const hudShards = document.getElementById("hud-shards");
  const hudFrost = document.getElementById("hud-frost");
  const hudDeaths = document.getElementById("hud-deaths");

  const TILE = 32;
  const COLS = 30; // 960 / 32
  const ROWS = 17; // 544 -> fits 540 cleanly (bottom 4px cropped)

  const GRAVITY = 1550;
  const MOVE_SPEED = 245;
  const JUMP_SPEED = -540;
  const FROST_DURATION = 4.5; // seconds water stays frozen
  const FROST_COOLDOWN = 0.75; // seconds between casts
  const FROST_RADIUS = 135; // px reach from player center

  // Tile legend:
  // '#' = solid rock/ice ground
  // '~' = water surface (freezable!)
  // 'w' = deep water (lethal if touched)
  // 'P' = player spawn
  // 'E' = exit portal
  // '*' = frost shard (optional/collectible, all required to open portal)
  const LEVELS = [
    [
      "##############################",
      "#............................#",
      "#............................#",
      "#............................#",
      "#............................#",
      "#................*...........#",
      "#...............###..........#",
      "#............................#",
      "#.......*....................#",
      "#......###...........*.......#",
      "#...................###....E.#",
      "#..P........###...........####",
      "######~~~~~~###~~~~~~#########",
      "######wwwwww###wwwwww#########",
      "######wwwwww###wwwwww#########",
      "##############################",
      "##############################"
    ],
    [
      "##############################",
      "#............................#",
      "#............................#",
      "#....................*.......#",
      "#...................####.....#",
      "#............*...............#",
      "#...........###..............#",
      "#......*.....................#",
      "#.....###..............*.....#",
      "#.....................###..E.#",
      "#..P......................####",
      "#####~~~~~~~#####~~~~~~~######",
      "#####wwwwwww#####wwwwwww######",
      "#####wwwwwww#####wwwwwww######",
      "#####wwwwwww#####wwwwwww######",
      "##############################",
      "##############################"
    ],
    [
      "##############################",
      "#............................#",
      "#............................#",
      "#.....*................*.....#",
      "#....###..............###....#",
      "#..........*.................#",
      "#.........###.......*........#",
      "#..................###.......#",
      "#............................#",
      "#..P.....................E...#",
      "####~~~~~~~###~~~~~~~#########",
      "####wwwwwww###wwwwwww#########",
      "####wwwwwww###wwwwwww#########",
      "####wwwwwww###wwwwwww#########",
      "####wwwwwww###wwwwwww#########",
      "##############################",
      "##############################"
    ]
  ];

  const keys = new Set();

  const state = {
    mode: "menu", // "menu" | "playing" | "won"
    levelIndex: 0,
    deaths: 0,
    firstFreezeDone: false,
    grid: [],
    waterTiles: [], // interactive water surface objects: { id, c, r, x, y, shape, state, value, reset() }
    frozenTiles: new Map(), // "c,r" -> remaining seconds
    pointerPos: { x: -999, y: -999 },
    shards: [],
    portal: { x: 0, y: 0, w: 28, h: 40 },
    particles: [],
    frostRings: [],
    frostCooldown: 0,
    statusMessage: "",
    statusTimer: 0,
    coyoteTimer: 0,
    jumpBuffer: 0,
    player: {
      x: 64,
      y: 200,
      w: 22,
      h: 28,
      vx: 0,
      vy: 0,
      onGround: false,
      facing: 1
    }
  };

  function createWaterTile(c, r) {
    return {
      id: `${c},${r}`,
      c,
      r,
      x: c * TILE,
      y: r * TILE,
      shape: { type: "rect", w: TILE, h: TILE },
      state: "idle", // "idle" | "selected" | "completed"
      value: 0, // remaining frozen duration in seconds
      reset() {
        this.state = "idle";
        this.value = 0;
      }
    };
  }

  function loadLevel(index) {
    state.levelIndex = index;
    state.grid = [];
    state.waterTiles = [];
    state.frozenTiles.clear();
    state.shards = [];
    state.particles = [];
    state.frostRings = [];
    state.frostCooldown = 0;
    state.coyoteTimer = 0;
    state.jumpBuffer = 0;

    const raw = LEVELS[index];
    for (let r = 0; r < ROWS; r++) {
      const row = raw[r].split("");
      for (let c = 0; c < COLS; c++) {
        const ch = row[c];
        if (ch === "P") {
          state.player.x = c * TILE + (TILE - state.player.w) / 2;
          state.player.y = r * TILE + (TILE - state.player.h);
          state.player.vx = 0;
          state.player.vy = 0;
          state.player.onGround = false;
          row[c] = ".";
        } else if (ch === "E") {
          state.portal = {
            x: c * TILE + 2,
            y: r * TILE - 8,
            w: 28,
            h: 40
          };
          row[c] = ".";
        } else if (ch === "*") {
          state.shards.push({
            x: c * TILE + TILE / 2,
            y: r * TILE + TILE / 2,
            collected: false,
            bobOffset: c * 0.7 + r * 0.4
          });
          row[c] = ".";
        } else if (ch === "~") {
          state.waterTiles.push(createWaterTile(c, r));
        }
      }
      state.grid.push(row);
    }

    updateHud();
  }

  function updateHud() {
    hudLevel.textContent = `${state.levelIndex + 1} / ${LEVELS.length}`;
    const collected = state.shards.filter((s) => s.collected).length;
    hudShards.textContent = `${collected} / ${state.shards.length}`;
    hudDeaths.textContent = String(state.deaths);

    if (state.frostCooldown <= 0) {
      hudFrost.textContent = "READY";
      hudFrost.className = "value ready";
    } else {
      hudFrost.textContent = `${state.frostCooldown.toFixed(1)}s`;
      hudFrost.className = "value cooldown";
    }
  }

  function spawnParticles(x, y, color, count = 10) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 40 + Math.random() * 140;
      state.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 30,
        life: 0.35 + Math.random() * 0.35,
        maxLife: 0.7,
        size: 2 + Math.random() * 3,
        color
      });
    }
  }

  function setStatus(message, duration = 1.6) {
    state.statusMessage = message;
    state.statusTimer = duration;
  }

  function castFrost(targetX, targetY) {
    if (state.mode !== "playing") return;
    if (state.frostCooldown > 0) {
      setStatus("Frost recharging...", 0.8);
      return;
    }

    const px =
      typeof targetX === "number" ? targetX : state.player.x + state.player.w / 2;
    const py =
      typeof targetY === "number" ? targetY : state.player.y + state.player.h / 2;

    state.frostCooldown = FROST_COOLDOWN;
    state.frostRings.push({ x: px, y: py, r: 10, maxR: FROST_RADIUS, life: 0.32 });

    let frozenCount = 0;
    let refreshedCount = 0;
    for (const tile of state.waterTiles) {
      const tx = tile.x + tile.shape.w / 2;
      const ty = tile.y + tile.shape.h / 2;
      const dist = Math.hypot(tx - px, ty - py);
      if (dist <= FROST_RADIUS) {
        if (tile.state === "completed") {
          // Prevent double credit: refresh duration without counting as newly frozen
          tile.value = FROST_DURATION;
          state.frozenTiles.set(tile.id, FROST_DURATION);
          refreshedCount += 1;
        } else {
          tile.state = "completed";
          tile.value = FROST_DURATION;
          state.frozenTiles.set(tile.id, FROST_DURATION);
          spawnParticles(tx, ty - 8, "#7dd3fc", 6);
          frozenCount += 1;
        }
      }
    }

    if (frozenCount > 0) {
      state.firstFreezeDone = true;
      setStatus(`Froze ${frozenCount} water tile${frozenCount === 1 ? "" : "s"} (${FROST_DURATION}s)`, 1.6);
    } else if (refreshedCount > 0) {
      setStatus(`Refreshed ${refreshedCount} frozen tile${refreshedCount === 1 ? "" : "s"}`, 1.2);
    } else {
      spawnParticles(px, py, "#bae6fd", 8);
      setStatus("No water in range", 1.2);
    }
    updateHud();
  }

  function isSolidAt(c, r) {
    if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return true;
    const ch = state.grid[r][c];
    if (ch === "#") return true;
    if (ch === "~" && state.frozenTiles.has(`${c},${r}`)) return true;
    return false;
  }

  function isHazardAt(c, r) {
    if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return false;
    const ch = state.grid[r][c];
    if (ch === "w") return true;
    if (ch === "~" && !state.frozenTiles.has(`${c},${r}`)) return true;
    return false;
  }

  function rectOverlapsTileType(x, y, w, h, checkFn) {
    const left = Math.floor(x / TILE);
    const right = Math.floor((x + w - 0.01) / TILE);
    const top = Math.floor(y / TILE);
    const bottom = Math.floor((y + h - 0.01) / TILE);

    for (let r = top; r <= bottom; r++) {
      for (let c = left; c <= right; c++) {
        if (checkFn(c, r)) return { c, r };
      }
    }
    return null;
  }

  function killPlayer() {
    state.deaths += 1;
    spawnParticles(
      state.player.x + state.player.w / 2,
      state.player.y + state.player.h / 2,
      "#38bdf8",
      18
    );
    loadLevel(state.levelIndex);
  }

  function update(dt, nowSec) {
    if (state.mode !== "playing") return;

    // Cooldowns & timers
    if (state.frostCooldown > 0) {
      state.frostCooldown = Math.max(0, state.frostCooldown - dt);
    }
    if (state.statusTimer > 0) {
      state.statusTimer = Math.max(0, state.statusTimer - dt);
      if (state.statusTimer === 0) state.statusMessage = "";
    }
    if (state.coyoteTimer > 0) state.coyoteTimer -= dt;
    if (state.jumpBuffer > 0) state.jumpBuffer -= dt;

    // Collision check before thawing
    const p = state.player;
    const solidBeforeThaw = rectOverlapsTileType(p.x, p.y + 1, p.w, p.h, isSolidAt);

    // Update interactive water tile states & frozen timers (restore water on expiry)
    let anyThawed = false;
    for (const tile of state.waterTiles) {
      if (tile.value > 0) {
        tile.value = Math.max(0, tile.value - dt);
        if (tile.value <= 0) {
          tile.reset();
          state.frozenTiles.delete(tile.id);
          anyThawed = true;
        } else {
          tile.state = "completed";
          state.frozenTiles.set(tile.id, tile.value);
        }
      } else {
        const hit =
          state.pointerPos.x >= tile.x &&
          state.pointerPos.x <= tile.x + tile.shape.w &&
          state.pointerPos.y >= tile.y &&
          state.pointerPos.y <= tile.y + tile.shape.h;
        tile.state = hit ? "selected" : "idle";
      }
    }

    // Collision check immediately after thawing
    if (anyThawed && solidBeforeThaw && rectOverlapsTileType(p.x + 2, p.y + 4, p.w - 4, p.h - 4, isHazardAt)) {
      killPlayer();
      return;
    }

    // Horizontal input
    const left = keys.has("ArrowLeft") || keys.has("KeyA");
    const right = keys.has("ArrowRight") || keys.has("KeyD");

    if (left && !right) {
      p.vx = -MOVE_SPEED;
      p.facing = -1;
    } else if (right && !left) {
      p.vx = MOVE_SPEED;
      p.facing = 1;
    } else {
      p.vx = 0;
    }

    // Jump execution (coyote time + jump buffer)
    if (state.jumpBuffer > 0 && state.coyoteTimer > 0) {
      p.vy = JUMP_SPEED;
      p.onGround = false;
      state.coyoteTimer = 0;
      state.jumpBuffer = 0;
      spawnParticles(p.x + p.w / 2, p.y + p.h, "#e0f2fe", 6);
    }

    // Gravity
    p.vy = Math.min(900, p.vy + GRAVITY * dt);

    // Move X
    p.x += p.vx * dt;
    const hitX = rectOverlapsTileType(p.x, p.y, p.w, p.h, isSolidAt);
    if (hitX) {
      if (p.vx > 0) {
        p.x = hitX.c * TILE - p.w;
      } else if (p.vx < 0) {
        p.x = (hitX.c + 1) * TILE;
      }
      p.vx = 0;
    }

    // Move Y
    p.y += p.vy * dt;
    p.onGround = false;
    const hitY = rectOverlapsTileType(p.x, p.y, p.w, p.h, isSolidAt);
    if (hitY) {
      if (p.vy > 0) {
        p.y = hitY.r * TILE - p.h;
        p.onGround = true;
        state.coyoteTimer = 0.1;
      } else if (p.vy < 0) {
        p.y = (hitY.r + 1) * TILE;
      }
      p.vy = 0;
    }

    // Hazard check (unfrozen water)
    if (rectOverlapsTileType(p.x + 2, p.y + 4, p.w - 4, p.h - 4, isHazardAt)) {
      killPlayer();
      return;
    }

    // Collect shards using exact AABB sprite bounds (prevents double credit via collected === false)
    for (const shard of state.shards) {
      if (shard.collected === true) continue;
      const half = 10;
      const sx = shard.x - half;
      const sy = shard.y - half;
      const sw = half * 2;
      const sh = half * 2;
      const overlapsShard =
        p.x < sx + sw &&
        p.x + p.w > sx &&
        p.y < sy + sh &&
        p.y + p.h > sy;
      if (overlapsShard) {
        shard.collected = true;
        spawnParticles(shard.x, shard.y, "#67e8f9", 12);
        updateHud();
      }
    }

    // Portal check (requires all shards)
    const allCollected = state.shards.every((s) => s.collected);
    if (allCollected) {
      const po = state.portal;
      const overlapsPortal =
        p.x < po.x + po.w &&
        p.x + p.w > po.x &&
        p.y < po.y + po.h &&
        p.y + p.h > po.y;

      if (overlapsPortal) {
        if (state.levelIndex + 1 < LEVELS.length) {
          loadLevel(state.levelIndex + 1);
        } else {
          state.mode = "won";
          overlayTitle.textContent = "EXPEDITION COMPLETE";
          overlaySubtitle.textContent = `You cleared all ${LEVELS.length} levels with ${state.deaths} death${state.deaths === 1 ? "" : "s"}!`;
          startBtn.textContent = "Play Again";
          overlay.classList.remove("hidden");
        }
      }
    }

    // Update particles & frost rings
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const pt = state.particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.life -= dt;
      if (pt.life <= 0) state.particles.splice(i, 1);
    }

    for (let i = state.frostRings.length - 1; i >= 0; i--) {
      const ring = state.frostRings[i];
      ring.life -= dt;
      ring.r += (ring.maxR - 10) * (dt / 0.32);
      if (ring.life <= 0) state.frostRings.splice(i, 1);
    }

    updateHud();
    void nowSec;
  }

  function render(nowSec) {
    // Low-contrast 2D arctic background (separated from high-contrast usable objects)
    const sky = ctx.createLinearGradient(0, 0, 0, canvas.height);
    sky.addColorStop(0, "#05101c");
    sky.addColorStop(1, "#0a1f33");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Soft aurora ribbon
    ctx.save();
    ctx.fillStyle = "rgba(34, 211, 238, 0.06)";
    ctx.beginPath();
    ctx.moveTo(0, 120);
    ctx.quadraticCurveTo(260, 50 + Math.sin(nowSec * 0.6) * 14, 520, 110);
    ctx.quadraticCurveTo(760, 160, 960, 80);
    ctx.lineTo(960, 190);
    ctx.quadraticCurveTo(700, 220, 460, 160);
    ctx.quadraticCurveTo(220, 120, 0, 180);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Distant muted mountain silhouettes
    ctx.fillStyle = "#0b2238";
    ctx.beginPath();
    ctx.moveTo(0, 420);
    ctx.lineTo(140, 250);
    ctx.lineTo(290, 360);
    ctx.lineTo(470, 210);
    ctx.lineTo(660, 350);
    ctx.lineTo(820, 240);
    ctx.lineTo(960, 340);
    ctx.lineTo(960, 540);
    ctx.lineTo(0, 540);
    ctx.closePath();
    ctx.fill();

    // Subtle background stars
    ctx.fillStyle = "rgba(186, 230, 253, 0.16)";
    for (let i = 0; i < 28; i++) {
      const sx = ((i * 137) % 940) + 10;
      const sy = ((i * 73) % 210) + 15;
      ctx.fillRect(sx, sy, 2, 2);
    }

    // Tiles
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const ch = state.grid[r][c];
        const x = c * TILE;
        const y = r * TILE;

        if (ch === "#") {
          ctx.fillStyle = "#1e3a5f";
          ctx.fillRect(x, y, TILE, TILE);
          ctx.fillStyle = "#38bdf8";
          ctx.fillRect(x, y, TILE, 4);
        } else if (ch === "w") {
          ctx.fillStyle = "rgba(14, 116, 144, 0.72)";
          ctx.fillRect(x, y, TILE, TILE);
        }
      }
    }

    // Interactive water surface objects (distinct idle, selected, completed states)
    for (const tile of state.waterTiles) {
      const { x, y, shape } = tile;
      if (tile.state === "completed") {
        // Frozen ice platform with remaining-time bar
        const ratio = tile.value / FROST_DURATION;
        const blink = ratio < 0.3 && Math.floor(nowSec * 12) % 2 === 0;
        ctx.fillStyle = blink ? "#7dd3fc" : "#e0f2fe";
        ctx.fillRect(x, y, shape.w, 12);
        ctx.fillStyle = "rgba(14, 116, 144, 0.65)";
        ctx.fillRect(x, y + 12, shape.w, shape.h - 12);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x + 1, y + 1, shape.w - 2, 10);
        // Duration bar
        ctx.fillStyle = "#0284c7";
        ctx.fillRect(x + 2, y + 9, (shape.w - 4) * ratio, 2);
      } else if (tile.state === "selected") {
        // Hovered / targeted water surface
        const wave = Math.sin(nowSec * 4 + tile.c * 0.6) * 2;
        ctx.fillStyle = "rgba(103, 232, 249, 0.78)";
        ctx.fillRect(x, y + 3 + wave, shape.w, shape.h - 3 - wave);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(x, y + 3 + wave, shape.w, 3);
        ctx.strokeStyle = "#fef08a";
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, shape.w - 2, shape.h - 2);
      } else {
        // Idle liquid water surface with wave
        const wave = Math.sin(nowSec * 4 + tile.c * 0.6) * 2;
        ctx.fillStyle = "rgba(34, 211, 238, 0.52)";
        ctx.fillRect(x, y + 4 + wave, shape.w, shape.h - 4 - wave);
        ctx.fillStyle = "#67e8f9";
        ctx.fillRect(x, y + 4 + wave, shape.w, 3);
      }
    }

    // Shards
    for (const shard of state.shards) {
      if (shard.collected) continue;
      const bob = Math.sin(nowSec * 3.5 + shard.bobOffset) * 4;
      ctx.save();
      ctx.translate(shard.x, shard.y + bob);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = "#67e8f9";
      ctx.fillRect(-7, -7, 14, 14);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-7, -7, 14, 14);
      ctx.restore();
    }

    // Exit portal
    const allCollected = state.shards.every((s) => s.collected);
    const po = state.portal;
    ctx.save();
    ctx.fillStyle = allCollected ? "rgba(52, 211, 153, 0.25)" : "rgba(148, 163, 184, 0.18)";
    ctx.fillRect(po.x, po.y, po.w, po.h);
    ctx.strokeStyle = allCollected ? "#34d399" : "#64748b";
    ctx.lineWidth = 2.5;
    ctx.strokeRect(po.x, po.y, po.w, po.h);
    ctx.restore();

    // Frost rings
    for (const ring of state.frostRings) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, ring.r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(103, 232, 249, ${Math.max(0, ring.life / 0.32)})`;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }

    // Player
    const p = state.player;
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(p.x, p.y, p.w, p.h);
    // Scarf / visor accent
    ctx.fillStyle = "#22d3ee";
    ctx.fillRect(p.facing > 0 ? p.x + 11 : p.x + 3, p.y + 6, 8, 5);
    ctx.fillStyle = "#0284c7";
    ctx.fillRect(p.x, p.y + 15, p.w, 4);

    // First-interaction hint (removed permanently after first successful freeze)
    if (state.mode === "playing" && !state.firstFreezeDone && state.levelIndex === 0) {
      const hintX = 285;
      const hintY = 330 + Math.sin(nowSec * 3) * 3;
      ctx.save();
      ctx.fillStyle = "rgba(6, 18, 30, 0.85)";
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(hintX - 115, hintY - 18, 230, 30, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#e0f2fe";
      ctx.font = "bold 12px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Press E or Click water to freeze", hintX, hintY - 3);
      ctx.restore();
    }

    // Transient on-screen status message (legal freeze / out-of-range / recharge)
    if (state.statusMessage) {
      ctx.save();
      ctx.fillStyle = "rgba(6, 18, 30, 0.85)";
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(canvas.width / 2 - 140, 14, 280, 28, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#e0f2fe";
      ctx.font = "bold 12px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(state.statusMessage, canvas.width / 2, 28);
      ctx.restore();
    }

    // Particles
    for (const pt of state.particles) {
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x, pt.y, pt.size, pt.size);
    }
    ctx.globalAlpha = 1;
  }

  let lastTime = 0;
  function loop(timestamp) {
    if (!lastTime) lastTime = timestamp;
    const dt = Math.min(0.05, (timestamp - lastTime) / 1000);
    lastTime = timestamp;
    const nowSec = timestamp / 1000;

    update(dt, nowSec);
    render(nowSec);

    requestAnimationFrame(loop);
  }

  function startGame() {
    state.deaths = 0;
    state.mode = "playing";
    overlay.classList.add("hidden");
    loadLevel(0);
  }

  function getCanvasCoords(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * canvas.width,
      y: ((clientY - rect.top) / rect.height) * canvas.height
    };
  }

  startBtn.addEventListener("click", startGame);
  retryBtn.addEventListener("click", () => {
    if (state.mode === "playing") {
      loadLevel(state.levelIndex);
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    state.pointerPos = getCanvasCoords(e.clientX, e.clientY);
  });

  canvas.addEventListener("pointerleave", () => {
    state.pointerPos = { x: -999, y: -999 };
  });

  canvas.addEventListener("pointerdown", (e) => {
    const { x, y } = getCanvasCoords(e.clientX, e.clientY);
    state.pointerPos = { x, y };
    castFrost(x, y);
  });

  window.addEventListener("keydown", (e) => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
      e.preventDefault();
    }
    keys.add(e.code);

    if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") {
      state.jumpBuffer = 0.12;
    }
    if (e.code === "KeyE" || e.code === "KeyF" || e.code === "ShiftLeft" || e.code === "ShiftRight") {
      castFrost();
    }
    if (e.code === "KeyR" && state.mode === "playing") {
      loadLevel(state.levelIndex);
    }
    if (e.code === "KeyH" && state.mode === "playing") {
      setStatus("A/D Move | Space Jump | E/Click Freeze Water | R Retry", 2.8);
    }
  });

  window.addEventListener("keyup", (e) => {
    keys.delete(e.code);
  });

  window.addEventListener("blur", () => {
    keys.clear();
    state.jumpBuffer = 0;
    state.pointerPos = { x: -999, y: -999 };
  });

  loadLevel(0);
  requestAnimationFrame(loop);
})();
