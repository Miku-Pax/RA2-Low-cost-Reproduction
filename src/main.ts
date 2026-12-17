import { GameLoop } from "./engine/loop";
import { FIXED_STEP_MS, type EntityId, type Player, type Vec2 } from "./engine/types";
import { GameWorld } from "./game/sim/world";
import { createSim } from "./game/sim/step";
import { TileMap } from "./engine/map/tilemap";
import { createFog } from "./engine/map/fog";
import { placeBuilding, queueProduction } from "./game/sim/production";
import { FACTIONS } from "./game/data/factions";
import { getUnit, getBuilding } from "./game/data";
import duelCrossing from "./game/data/maps/duel-crossing.json";
import type { MapFileFormat } from "./engine/map/format";
import { Camera } from "./engine/render/camera";
import { Renderer } from "./engine/render/world";
import { Minimap, minimapClickToCamera, MinimapLayout } from "./engine/render/minimap";
import { PointerInput } from "./engine/input/pointer";
import { installAtlasProvider } from "./engine/render/loadAtlases";
import { createAudio } from "./engine/audio/mixer";
import { bindAudio } from "./game/audio/bindings";
import {
  Selection,
  pickAt,
  pickInRect,
  pickSameKindOnScreen,
  rectFromCorners,
  type Rect,
} from "./engine/input/selection";
import { ControlGroups, isGroupSlot } from "./engine/input/controlgroups";
import { Hud } from "./game/ui/hud";
import {
  contextCommand,
  attackMoveCommand,
  stopCommand,
  rallyCommand,
} from "./game/ui/commands";

/**
 * Demo bootstrap for FEAT-004. This is a TEMPORARY scene (the full menu/router
 * arrives in a later feature) that proves the render + input + HUD stack:
 *   - loads the Duel Crossing sample map into a deterministic sim world;
 *   - seeds each player a base (yard + power + refinery + barracks) and a few
 *     units, with the local player's barracks producing riflemen;
 *   - runs the existing fixed-step loop, rendering terrain, units, buildings,
 *     projectiles, fog, selection boxes and health bars;
 *   - wires pointer/keyboard selection, control groups, context commands and a
 *     clickable minimap, plus the DOM sidebar HUD.
 *
 * The sim stays authoritative: input only submits `Command`s and the renderer
 * only reads world state.
 */

const LOCAL_PLAYER = 0;

const app = document.getElementById("app");
if (!app) throw new Error("#app container missing");

// --- World + sim -----------------------------------------------------------
const map = TileMap.fromFile(duelCrossing as MapFileFormat);
const players: Player[] = [
  {
    id: 0,
    kind: "human",
    faction: "allies",
    credits: 5000,
    power: { produced: 0, consumed: 0 },
    color: FACTIONS.allies.color,
    defeated: false,
    teamId: 0,
  },
  {
    id: 1,
    kind: "ai",
    faction: "soviets",
    credits: 5000,
    power: { produced: 0, consumed: 0 },
    color: FACTIONS.soviets.color,
    defeated: false,
    teamId: 1,
  },
];
const world = new GameWorld({ seed: 1337, map, players });
const sim = createSim(world);
const fog = createFog(map.width, map.height);

seedBase(0, { tx: 3, ty: 2 });
seedBase(1, { tx: 11, ty: 8 });
spawnStartingUnits();

/** Place a small starting base of buildings for a player near a tile. */
function seedBase(playerId: number, at: { tx: number; ty: number }): void {
  placeBuilding(world, playerId, "yard", at);
  placeBuilding(world, playerId, "power-plant", { tx: at.tx, ty: at.ty + 3 });
  placeBuilding(world, playerId, "ore-refinery", { tx: at.tx + 3, ty: at.ty });
  const barracks = placeBuilding(world, playerId, "barracks", { tx: at.tx + 3, ty: at.ty + 3 });
  if (barracks) {
    const trooper = playerId === 0 ? "allies-rifleman" : "soviets-trooper";
    queueProduction(world, barracks, trooper);
    queueProduction(world, barracks, trooper);
  }
}

/** Spawn a couple of mobile units per player so there is motion on screen. */
function spawnStartingUnits(): void {
  spawnUnit(0, "allies-rifleman", { tx: 2, ty: 5 });
  spawnUnit(0, "allies-scout-buggy", { tx: 3, ty: 6 });
  spawnUnit(0, "allies-warp-harvester", { tx: 4, ty: 5 });
  spawnUnit(1, "soviets-trooper", { tx: 12, ty: 6 });
  spawnUnit(1, "soviets-scout", { tx: 11, ty: 6 });
}

function spawnUnit(playerId: number, defId: string, tile: { tx: number; ty: number }): EntityId {
  const def = getUnit(defId);
  if (!def) return 0;
  const id = world.ecs.create();
  world.ecs.add(id, "transform", { pos: map.tileToWorld(tile), facing: 0 });
  world.ecs.add(id, "unitKind", { defId });
  world.ecs.add(id, "owner", { playerId });
  world.ecs.add(id, "health", { hp: def.hp, max: def.hp, armor: def.armor });
  world.ecs.add(id, "vision", { range: def.vision });
  world.ecs.add(id, "selectable", { selected: false, radius: 24 * 0.4 });
  world.ecs.add(id, "mobility", { speed: def.speed, domain: def.domain === "water" ? "water" : "land" });
  if (def.weapon) world.ecs.add(id, "weapon", { defId, cooldownMs: 0 });
  if (def.role === "harvester") {
    world.ecs.add(id, "harvester", { carrying: 0, capacity: 1000, state: "idle" });
  }
  return id;
}

// --- Canvas + renderer ------------------------------------------------------
const canvas = document.createElement("canvas");
canvas.style.position = "absolute";
canvas.style.inset = "0";
app.appendChild(canvas);
const ctx = canvas.getContext("2d");
if (!ctx) throw new Error("2D canvas context unavailable");

const camera = new Camera();
camera.setBounds(map.width, map.height);
camera.centerOn(map.tileToWorld({ tx: 4, ty: 4 }));
camera.setZoom(1.5);

// Install the real procedurally-generated sprite atlas (replaces the FEAT-004
// placeholder provider). Images decode asynchronously; the renderer shows a
// brief coloured marker per entity until they are ready.
installAtlasProvider();

const renderer = new Renderer(ctx, { viewerPlayerId: LOCAL_PLAYER, fog });

// HUD overlay (DOM) + its minimap canvas.
const hud = new Hud();
hud.mount(app);
const minimapCanvas = document.createElement("canvas");
minimapCanvas.width = 200;
minimapCanvas.height = 200;
minimapCanvas.style.width = "100%";
minimapCanvas.style.height = "100%";
hud.minimapHost.appendChild(minimapCanvas);
const minimap = new Minimap(minimapCanvas, { viewerPlayerId: LOCAL_PLAYER, fog });

// --- Audio ------------------------------------------------------------------
// The mixer starts suspended and resumes on the first user gesture (browser
// autoplay policy). Bindings play synthesized, original SFX for sim events.
const audio = createAudio(window);
const audioCues = bindAudio(world.events, audio, { localPlayerId: LOCAL_PLAYER });

// --- Input ------------------------------------------------------------------
const selection = new Selection(world);
const groups = new ControlGroups(world);
const pointer = new PointerInput(canvas, camera);
pointer.attach();

let attackMoveArmed = false;

pointer.setHandlers({
  onClick(screen, mods) {
    const worldPt = camera.screenToWorld(screen);
    if (attackMoveArmed) {
      submit(attackMoveCommand(world, worldPt, selection.toArray()));
      attackMoveArmed = false;
      audioCues.order();
      return;
    }
    const hit = pickAt(world, worldPt);
    const owned = hit !== 0 && world.ecs.get(hit, "owner")?.playerId === LOCAL_PLAYER;
    if (owned) {
      selection.apply([hit], mods.shift ? "add" : "replace");
      audioCues.select();
    } else if (!mods.shift) {
      selection.clear();
    }
  },
  onDoubleClick(screen, mods) {
    const worldPt = camera.screenToWorld(screen);
    const hit = pickAt(world, worldPt);
    if (hit === 0 || world.ecs.get(hit, "owner")?.playerId !== LOCAL_PLAYER) return;
    const viewport = viewportRect();
    const sameKind = pickSameKindOnScreen(world, LOCAL_PLAYER, hit, viewport);
    selection.apply(sameKind, mods.shift ? "add" : "replace");
  },
  onBoxSelect(rect, mods) {
    const ids = pickInRect(world, LOCAL_PLAYER, rect);
    selection.apply(ids, mods.shift ? "add" : "replace");
    if (ids.length > 0) audioCues.select();
  },
  onContext(screen, mods) {
    const worldPt = camera.screenToWorld(screen);
    const sel = selection.toArray();
    // Right-click with a single owned building selected sets its rally point.
    const rally = rallyCommand(world, LOCAL_PLAYER, sel, worldPt);
    if (rally.length > 0) {
      submit(rally);
      audioCues.order();
      return;
    }
    const hit = pickAt(world, worldPt);
    const cmds = contextCommand(
      world,
      { entity: hit, world: worldPt },
      { playerId: LOCAL_PLAYER, selection: sel, queue: mods.shift },
    );
    submit(cmds);
    if (cmds.length > 0) audioCues.order();
  },
  onKey(key, mods) {
    handleKey(key, mods.ctrl, mods.shift);
  },
});

function handleKey(key: string, ctrl: boolean, shift: boolean): void {
  const n = Number(key);
  if (isGroupSlot(n)) {
    if (ctrl) {
      if (shift) groups.append(n, selection.toArray());
      else groups.assign(n, selection.toArray());
    } else {
      const now = performance.now();
      const doubleTap = groups.wasDoubleTap(n, now);
      const members = groups.recall(n, now);
      selection.set(members);
      if (doubleTap && members.length > 0) centerOnEntities(members);
    }
    return;
  }
  switch (key) {
    case "a":
      attackMoveArmed = true;
      break;
    case "s":
      submit(stopCommand(world, selection.toArray()));
      break;
    case "escape":
      selection.clear();
      attackMoveArmed = false;
      break;
  }
}

/** Current viewport as a world-space rect (for select-all-of-type on screen). */
function viewportRect(): Rect {
  const tl = camera.screenToWorld({ x: 0, y: 0 });
  const br = camera.screenToWorld({ x: canvas.width, y: canvas.height });
  return rectFromCorners(tl, br);
}

function centerOnEntities(ids: EntityId[]): void {
  let x = 0;
  let y = 0;
  let n = 0;
  for (const id of ids) {
    const tf = world.ecs.get(id, "transform");
    if (!tf) continue;
    x += tf.pos.x;
    y += tf.pos.y;
    n++;
  }
  if (n > 0) camera.centerOn({ x: x / n, y: y / n });
}

function submit(cmds: ReturnType<typeof contextCommand>): void {
  for (const cmd of cmds) world.submit(cmd);
}

// Minimap click/drag -> camera.
function minimapLocal(e: MouseEvent): Vec2 {
  const rect = minimapCanvas.getBoundingClientRect();
  const sx = minimapCanvas.width / rect.width;
  const sy = minimapCanvas.height / rect.height;
  return { x: (e.clientX - rect.left) * sx, y: (e.clientY - rect.top) * sy };
}
let minimapDragging = false;
function minimapNavigate(e: MouseEvent): void {
  const layout = new MinimapLayout(minimapCanvas.width, minimapCanvas.height, map.width, map.height);
  minimapClickToCamera(layout, minimapLocal(e), camera);
}
minimapCanvas.addEventListener("mousedown", (e) => {
  minimapDragging = true;
  minimapNavigate(e);
});
window.addEventListener("mousemove", (e) => {
  if (minimapDragging) minimapNavigate(e);
});
window.addEventListener("mouseup", () => {
  minimapDragging = false;
});

// HUD callbacks.
hud.setCallbacks({
  onBuild(defId) {
    const bld = getBuilding(defId);
    if (bld) {
      // Simple demo placement: drop next to the local yard if legal.
      tryPlaceBuilding(defId);
      return;
    }
    // Unit: queue on the first owned building that can produce its role.
    const unit = getUnit(defId);
    if (!unit) return;
    const factory = findFactoryFor(unit.role);
    if (factory) world.submit({ t: "queueProduction", building: factory, defId });
  },
  onCancel(index) {
    const building = selection.toArray().find((id) => world.ecs.has(id, "production"));
    if (building !== undefined) world.submit({ t: "cancelProduction", building, index });
  },
  onPause(paused) {
    simPaused = paused;
    world.submit({ t: "pause", paused });
  },
  onMenu() {
    // The full menu arrives in a later feature; for the demo, toggle pause.
    simPaused = !simPaused;
  },
});

function findFactoryFor(role: string): EntityId | undefined {
  const wants: Record<string, string> = {
    infantry: "infantry",
    vehicle: "vehicle",
    aircraft: "aircraft",
    ship: "ship",
    harvester: "vehicle",
    mcv: "vehicle",
  };
  const kind = wants[role] ?? "infantry";
  for (const id of world.ecs.query("production", "owner", "buildingKind")) {
    if (world.ecs.get(id, "owner")!.playerId !== LOCAL_PLAYER) continue;
    const def = getBuilding(world.ecs.get(id, "buildingKind")!.defId);
    if (def?.produces?.includes(kind as never)) return id;
  }
  return undefined;
}

function tryPlaceBuilding(defId: string): void {
  // Demo: scan tiles outward from the local yard for a legal placement.
  let yardTile: { tx: number; ty: number } | undefined;
  for (const id of world.ecs.query("buildingKind", "owner", "transform")) {
    if (world.ecs.get(id, "owner")!.playerId !== LOCAL_PLAYER) continue;
    if (world.ecs.get(id, "buildingKind")!.defId !== "yard") continue;
    yardTile = map.worldToTile(world.ecs.get(id, "transform")!.pos);
    break;
  }
  if (!yardTile) return;
  for (let r = 2; r <= 10; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const at = { tx: yardTile.tx + dx, ty: yardTile.ty + dy };
        if (placeBuilding(world, LOCAL_PLAYER, defId, at)) return;
      }
    }
  }
}

// --- Fog reveal (render-side helper; reads world, writes only the fog map) ---
function revealFog(): void {
  fog.clearFrame();
  for (const id of world.ecs.query("transform", "vision", "owner")) {
    if (world.ecs.get(id, "owner")!.playerId !== LOCAL_PLAYER) continue;
    const tf = world.ecs.get(id, "transform")!;
    const vis = world.ecs.get(id, "vision")!;
    const tile = map.worldToTile(tf.pos);
    fog.reveal(LOCAL_PLAYER, tile.tx, tile.ty, vis.range);
  }
}

// --- Loop -------------------------------------------------------------------
let simPaused = false;

function resize(): void {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  camera.setView(canvas.width, canvas.height);
}
window.addEventListener("resize", resize);
resize();

function update(_dtMs: number): void {
  if (!simPaused) sim.step();
  selection.prune();
  groups.pruneAll();
  revealFog();
}

function render(alpha: number): void {
  pointer.updatePan(FIXED_STEP_MS, { x: canvas.width, y: canvas.height });
  renderer.draw(world, camera, alpha);
  drawMarquee();
  minimap.draw(world, camera);
  hud.update(world, LOCAL_PLAYER, selection.toArray());
}

/** Draw the live drag-box marquee while the player is dragging a selection. */
function drawMarquee(): void {
  const box = pointer.dragBox;
  if (!ctx || !box) return;
  const r: Rect = rectFromCorners(box.startScreen, box.currentScreen);
  ctx.strokeStyle = "rgba(138,255,223,0.9)";
  ctx.lineWidth = 1;
  ctx.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
}

revealFog();
const loop = new GameLoop(update, render);
loop.start();

