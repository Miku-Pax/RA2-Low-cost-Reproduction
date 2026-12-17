import type { MissionDef } from "../mission";
import { buildCampaignMap } from "../maps";

/**
 * Western Pact — Mission 3: "Break the Atlas"
 *
 * Original lore: the Union has raised an Atlas Missile Silo above the drowned
 * city of Keln and aimed it at the Pact capital. The player lands a full
 * expeditionary base and must level the Union stronghold, destroying the Atlas
 * Silo before its countdown completes. Full assault with a superweapon
 * objective. Win by destroying the Atlas Silo (and breaking the enemy base).
 * Lose if the player's base falls or the Atlas timer elapses (the missile fires).
 */

const MAP = buildCampaignMap({
  name: "Drowned Keln",
  width: 40,
  height: 30,
  rockBorder: true,
  ridges: [{ tx: 18, gapTy: 13, gapH: 6 }],
  ore: [
    { tx: 7, ty: 8, radius: 2, amount: 900 },
    { tx: 7, ty: 22, radius: 2, amount: 900 },
    { tx: 32, ty: 15, radius: 2, amount: 800 },
  ],
  spawns: [{ tx: 6, ty: 15 }],
});

export const alliesM3: MissionDef = {
  id: "allies-m3",
  faction: "allies",
  order: 3,
  name: "Break the Atlas",
  briefing: [
    "Above the drowned city of Keln, the Union has raised an Atlas Missile Silo. Its reticle is already locked on our capital.",
    "You have an expeditionary base and a window. Build, mass your armour, and punch through the ridge gap into the Keln stronghold.",
    "Destroy the Atlas Silo before its countdown finishes. If that missile launches, there will be nothing left to defend.",
  ],
  seed: 303,
  map: MAP,
  intro: { focus: { tx: 6, ty: 15 } },
  players: [
    {
      kind: "human",
      faction: "allies",
      teamId: 0,
      startingCredits: 7000,
      buildings: [{ defId: "yard", at: { tx: 5, ty: 14 } }],
      units: [
        { defId: "allies-warp-harvester", at: { tx: 8, ty: 9 } },
        { defId: "allies-hunter-tank", at: { tx: 9, ty: 15 } },
        { defId: "allies-hunter-tank", at: { tx: 9, ty: 17 } },
        { defId: "allies-rifleman", at: { tx: 8, ty: 14 } },
        { defId: "allies-rifleman", at: { tx: 8, ty: 16 } },
      ],
    },
    {
      kind: "ai",
      faction: "soviets",
      teamId: 1,
      difficulty: "normal",
      startingCredits: 5000,
      buildings: [
        { defId: "yard", at: { tx: 32, ty: 14 } },
        { defId: "power-plant", at: { tx: 30, ty: 11 } },
        { defId: "power-plant", at: { tx: 30, ty: 18 } },
        { defId: "barracks", at: { tx: 28, ty: 12 } },
        { defId: "war-factory", at: { tx: 28, ty: 16 } },
        { defId: "soviets-flak-cannon", at: { tx: 25, ty: 13 } },
        { defId: "soviets-flak-cannon", at: { tx: 25, ty: 17 } },
        { defId: "soviets-atlas-missile", at: { tx: 34, ty: 20 } },
      ],
      units: [
        { defId: "soviets-rhombus-mbt", at: { tx: 24, ty: 15 } },
        { defId: "soviets-trooper", at: { tx: 24, ty: 13 } },
        { defId: "soviets-trooper", at: { tx: 24, ty: 17 } },
      ],
    },
  ],
  objectives: [
    { id: "destroy-atlas", text: "Destroy the Atlas Missile Silo" },
    { id: "break-base", text: "Break the Union stronghold" },
    { id: "survive", text: "Keep your own base intact", optional: true },
  ],
  buildTriggers(ctx) {
    const ENEMY = 1;
    const atlasId = (ctx.spawned.get(ENEMY)?.get("soviets-atlas-missile") ?? [])[0] ?? 0;
    const playerYard = (ctx.spawned.get(0)?.get("yard") ?? [])[0] ?? 0;

    return [
      {
        id: "scout-contact",
        condition: {
          kind: "areaEntered",
          playerId: 0,
          area: { tx: 18, ty: 15 },
          radiusTiles: 3,
        },
        actions: [
          { kind: "reveal", area: { tx: 32, ty: 16 }, radiusTiles: 7 },
          { kind: "message", text: "Stronghold in sight. The Atlas Silo is on the far side. Hit it hard." },
        ],
      },
      {
        id: "atlas-down",
        condition: { kind: "entityDestroyed", entity: () => atlasId },
        actions: [
          { kind: "completeObjective", objectiveId: "destroy-atlas" },
          { kind: "message", text: "Atlas Silo destroyed. The capital is safe. Finish the stronghold." },
        ],
      },
      {
        id: "base-broken",
        condition: { kind: "playerDefeated", playerId: ENEMY },
        actions: [
          { kind: "completeObjective", objectiveId: "break-base" },
          { kind: "completeObjective", objectiveId: "survive" },
        ],
      },
      {
        id: "win",
        condition: { kind: "allObjectivesComplete" },
        actions: [
          { kind: "message", text: "Keln is ours. The Atlas is scrap. Western Pact victory." },
          { kind: "win" },
        ],
      },
      {
        id: "atlas-fires",
        condition: { kind: "timer", afterMs: 300_000 },
        actions: [
          {
            // If the Atlas is still alive when the countdown ends, it launches.
            kind: "custom",
            run: ({ world, state }) => {
              if (world.ecs.alive(atlasId) && state.outcome === "ongoing") {
                state.messages.push({
                  atMs: world.tick * (1000 / 60),
                  text: "The Atlas launches. The capital is lost.",
                });
                state.outcome = "lost";
                const o = state.objective("destroy-atlas");
                if (o && o.status === "active") o.status = "failed";
              }
            },
          },
        ],
      },
      {
        id: "lose-base",
        condition: { kind: "entityDestroyed", entity: () => playerYard },
        actions: [
          { kind: "failObjective", objectiveId: "survive" },
          {
            kind: "custom",
            // Losing the yard only loses the mission if you cannot otherwise
            // continue (no units left to finish the job).
            run: ({ world, state }) => {
              if (state.outcome !== "ongoing") return;
              const p = world.players[0];
              if (p && p.defeated) {
                state.outcome = "lost";
              }
            },
          },
        ],
      },
      {
        id: "lose-defeated",
        condition: { kind: "playerDefeated", playerId: 0 },
        actions: [{ kind: "lose" }],
      },
    ];
  },
};
