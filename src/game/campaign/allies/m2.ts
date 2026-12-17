import type { MissionDef } from "../mission";
import { buildCampaignMap } from "../maps";

/**
 * Western Pact — Mission 2: "Hold the Causeway"
 *
 * Original lore: the Pact has clawed back a harbour town, Marrow Causeway, the
 * last dry crossing before the inland reservoirs. The player establishes a
 * forward base and must hold it against escalating Red Union assault waves until
 * relief arrives. Base-build + defend. Win by surviving the final wave (a timer
 * that fires relief and victory). Lose if the base (yard + production) falls.
 */

const MAP = buildCampaignMap({
  name: "Marrow Causeway",
  width: 34,
  height: 26,
  rockBorder: true,
  ridges: [{ tx: 20, gapTy: 11, gapH: 4 }],
  ore: [{ tx: 7, ty: 13, radius: 2, amount: 800 }],
  spawns: [{ tx: 6, ty: 13 }],
});

/** Spawn tiles for Red Union attack waves, east of the ridge gap. */
const WAVE_AT = { tx: 27, ty: 13 };

export const alliesM2: MissionDef = {
  id: "allies-m2",
  faction: "allies",
  order: 2,
  name: "Hold the Causeway",
  briefing: [
    "Marrow Causeway is ours again, but barely. It is the last dry crossing before the inland reservoirs, and the Union wants it back.",
    "Deploy your Construction Yard and raise a proper base. Power, refinery, barracks, defenses. You know the drill.",
    "Union columns will come through the ridge gap in waves, each heavier than the last. Hold until the relief convoy arrives. Do not let them break the yard.",
  ],
  seed: 202,
  map: MAP,
  intro: { focus: { tx: 6, ty: 13 } },
  players: [
    {
      kind: "human",
      faction: "allies",
      teamId: 0,
      startingCredits: 4000,
      buildings: [{ defId: "yard", at: { tx: 5, ty: 12 } }],
      units: [
        { defId: "allies-warp-harvester", at: { tx: 8, ty: 15 } },
        { defId: "allies-rifleman", at: { tx: 7, ty: 11 } },
        { defId: "allies-rifleman", at: { tx: 7, ty: 16 } },
        { defId: "allies-hunter-tank", at: { tx: 9, ty: 13 } },
      ],
    },
    {
      kind: "ai",
      faction: "soviets",
      teamId: 1,
      difficulty: "easy",
      startingCredits: 0,
    },
  ],
  objectives: [
    { id: "survive", text: "Hold the base until relief arrives" },
    { id: "keep-yard", text: "Do not lose the Construction Yard" },
  ],
  buildTriggers(ctx) {
    const ENEMY = 1;
    const yardId = (ctx.spawned.get(0)?.get("yard") ?? [])[0] ?? 0;
    return [
      {
        id: "wave-1",
        condition: { kind: "timer", afterMs: 20_000 },
        actions: [
          {
            kind: "reinforce",
            playerId: ENEMY,
            message: "First Union column sighted at the ridge gap!",
            units: [
              { defId: "soviets-trooper", at: WAVE_AT },
              { defId: "soviets-trooper", at: { tx: 27, ty: 14 } },
              { defId: "soviets-scout", at: { tx: 28, ty: 13 } },
            ],
          },
        ],
      },
      {
        id: "wave-2",
        condition: { kind: "timer", afterMs: 60_000 },
        actions: [
          {
            kind: "reinforce",
            playerId: ENEMY,
            message: "Second wave inbound. Armour this time.",
            units: [
              { defId: "soviets-rhombus-mbt", at: WAVE_AT },
              { defId: "soviets-rhombus-mbt", at: { tx: 27, ty: 15 } },
              { defId: "soviets-trooper", at: { tx: 28, ty: 12 } },
              { defId: "soviets-trooper", at: { tx: 28, ty: 14 } },
            ],
          },
        ],
      },
      {
        id: "wave-3",
        condition: { kind: "timer", afterMs: 110_000 },
        actions: [
          {
            kind: "reinforce",
            playerId: ENEMY,
            message: "Final push! Everything they have left.",
            units: [
              { defId: "soviets-rhombus-mbt", at: WAVE_AT },
              { defId: "soviets-rhombus-mbt", at: { tx: 27, ty: 12 } },
              { defId: "soviets-rhombus-mbt", at: { tx: 27, ty: 15 } },
              { defId: "soviets-pyro", at: { tx: 28, ty: 13 } },
              { defId: "soviets-pyro", at: { tx: 28, ty: 14 } },
            ],
          },
        ],
      },
      {
        id: "relief",
        condition: { kind: "timer", afterMs: 150_000 },
        actions: [
          { kind: "completeObjective", objectiveId: "survive" },
          { kind: "completeObjective", objectiveId: "keep-yard" },
          { kind: "message", text: "Relief convoy on the causeway. The Union pulls back. Marrow holds." },
          { kind: "win" },
        ],
      },
      {
        id: "lose-yard",
        condition: { kind: "entityDestroyed", entity: () => yardId },
        actions: [
          { kind: "failObjective", objectiveId: "keep-yard" },
          { kind: "message", text: "The Construction Yard is gone. The Causeway is lost." },
          { kind: "lose" },
        ],
      },
    ];
  },
};
