import { GameLoop } from "./engine/loop";
import { TILE_SIZE } from "./engine/types";

/**
 * Minimal runnable skeleton. This is the shared baseline every later subagent
 * builds on. It proves the build/dev pipeline works and establishes the
 * canvas + loop wiring. It renders a placeholder tiled map and a bouncing
 * marker so `npm run dev` shows motion. Replace the placeholder render once
 * the renderer and scene systems land (see .tasks/).
 */

const app = document.getElementById("app");
if (!app) throw new Error("#app container missing");

const canvas = document.createElement("canvas");
const ctx = canvas.getContext("2d");
if (!ctx) throw new Error("2D canvas context unavailable");
app.appendChild(canvas);

function resize(): void {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
}
window.addEventListener("resize", resize);
resize();

let marker = { x: 100, y: 100, vx: 120, vy: 90 };
let tick = 0;

function update(dtMs: number): void {
  const dt = dtMs / 1000;
  marker.x += marker.vx * dt;
  marker.y += marker.vy * dt;
  if (marker.x < 0 || marker.x > canvas.width) marker.vx *= -1;
  if (marker.y < 0 || marker.y > canvas.height) marker.vy *= -1;
  tick++;
}

function render(_alpha: number): void {
  if (!ctx) return;
  ctx.fillStyle = "#1b2a1b";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Placeholder tile grid.
  ctx.strokeStyle = "rgba(255,255,255,0.05)";
  ctx.lineWidth = 1;
  for (let x = 0; x < canvas.width; x += TILE_SIZE) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvas.height);
    ctx.stroke();
  }
  for (let y = 0; y < canvas.height; y += TILE_SIZE) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  ctx.fillStyle = "#d8c84a";
  ctx.beginPath();
  ctx.arc(marker.x, marker.y, 10, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#d8d8c8";
  ctx.font = "16px Tahoma, sans-serif";
  ctx.fillText("Red Tide - engine skeleton OK", 16, 28);
  ctx.fillText(`tick: ${tick}`, 16, 50);
}

const loop = new GameLoop(update, render);
loop.start();
