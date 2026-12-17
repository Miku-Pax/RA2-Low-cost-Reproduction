import type { MissionDef } from "../mission";
import { buildCampaignMap } from "../maps";

/**
 * Red Union — Mission 3: "The Rift Must Close"
 *
 * Original lore: the Pact has activated a Rift Gate at the Verge, a tear in
 * space it uses to teleport reinforcements behind our lines. The player lands a
 * full assault force and must level the Pact bastion and collapse the Rift Gate
 * before it stabilizes. Mirror of the Allied finale. Win by destroying the Rift
 * Gate (and breaking the Pact base). Lose if the player's base falls or the Rift
 * Gate stabilizes (timer).
 */

const MAP = buildCampaignMap({
  name: "The Verge",
  width: 40,
  height: 30,
  rockBorder: true,
  ridges: [{ tx: 21, gapTy: 13, gapH: 6 }],
  ore: [
    { tx: 32, ty: 8, radius: 2, amount: 900 },
    { tx: 32, ty: 22, radius: 2, amount: 900 },
    { tx: 7, ty: 15, radius: 2, amount: 800 },
  ],
  spawns: [{ tx: 33, ty: 15 }],
});

export const sovietsM3: MissionDef = {
  id: "soviets-m3",
  faction: "soviets",
  order: 3,
  name: "The Rift Must Close",
  briefing: [
    "At the Verge, the Pact has torn open a Rift Gate. Through it they teleport fresh divisions behind our lines faster than we can grind them down.",
    "We end this at the source. Land the assault force, build, and smash through the ridge into the Pact bastion.",
    "Collapse the Rift Gate before it stabilizes. If it locks open, the Pact will pour through forever and the war is lost.",
  ],
  seed: 313,
  map: MAP,
  intro: { focus: { tx: 33, ty: 15 } },
  players: [
    {
      kind: "human",
      faction: "soviets",
      teamId: 0,
      startingCredits: 7000,
      buildings: [{ defId: "yard", at: { tx: 32, ty: 14 } }],
      units: [
        { defId: "soviets-ore-crawler", at: { tx: 31, ty: 9 } },
        { defId: "soviets-rhombus-mbt", at: { tx: 30, ty: 15 } },
        { defId: "soviets-rhombus-mbt", at: { tx: 30, ty: 17 } },
        { defId: "soviets-trooper", at: { tx: 31, ty: 14 } },
        { defId: "soviets-trooper", at: { tx: 31, ty: 16 } },
      ],
    },
    {
      kind: "ai",
      faction: "allies",
      teamId: 1,
      difficulty: "normal",
      startingCredits: 5000,
      buildings: [
        { defId: "yard", at: { tx: 6, ty: 14 } },
        { defId: "power-plant", at: { tx: 8, ty: 11 } },
        { defId: "power-plant", at: { tx: 8, ty: 18 } },
        { defId: "barracks", at: { tx: 10, ty: 12 } },
        { defId: "war-factory", at: { tx: 10, ty: 16 } },
        { defId: "allies-bunker", at: { tx: 13, ty: 13 } },
        { defId: "allies-bunker", at: { tx: 13, ty: 17 } },
        { defId: "allies-rift-gate", at: { tx: 3, ty: 19 } },
      ],
      units: [
        { defId: "allies-hunter-tank", at: { tx: 15, ty: 15 } },
        { defId: "allies-rifleman", at: { tx: 15, ty: 13 } },
        { defId: "allies-rifleman", at: { tx: 15, ty: 17 } },
      ],
    },
  ],
  objectives: [
    { id: "close-rift", text: "Destroy the Pact Rift Gate" },
    { id: "break-base", text: "Break the Pact bastion" },
    { id: "survive", text: "Keep your own base intact", optional: true },
  ],
  buildTriggers(ctx) {
    const ENEMY = 1;
    const riftId = (ctx.spawned.get(ENEMY)?.get("allies-rift-gate") ?? [])[0] ?? 0;
    const playerYard = (ctx.spawned.get(0)?.get("yard") ?? [])[0] ?? 0;

    return [
      {
        id: "scout-contact",
        condition: {
          kind: "areaEntered",
          playerId: 0,
          area: { tx: 21, ty: 15 },
          radiusTiles: 3,
        },
        actions: [
          { kind: "reveal", area: { tx: 6, ty: 15 }, radiusTiles: 7 },
          { kind: "message", text: "Bastion ahead. The Rift Gate glows at the rear. Tear it down." },
        ],
      },
      {
        id: "rift-down",
        condition: { kind: "entityDestroyed", entity: () => riftId },
        actions: [
          { kind: "completeObjective", objectiveId: "close-rift" },
          { kind: "message", text: "The Rift Gate collapses. No more ghosts behind our lines. Finish them." },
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
          { kind: "message", text: "The Verge is sealed. The Union holds the field. Victory." },
          { kind: "win" },
        ],
      },
      {
        id: "rift-stabilizes",
        condition: { kind: "timer", afterMs: 300_000 },
        actions: [
          {
            kind: "custom",
            run: ({ world, state }) => {
              if (world.ecs.alive(riftId) && state.outcome === "ongoing") {
                state.messages.push({
                  atMs: world.tick * (1000 / 60),
                  text: "The Rift Gate stabilizes. The Pact pours through. The war is lost.",
                });
                state.outcome = "lost";
                const o = state.objective("close-rift");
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
            run: ({ world, state }) => {
              if (state.outcome !== "ongoing") return;
              const p = world.players[0];
              if (p && p.defeated) state.outcome = "lost";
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
