import type { MissionDef } from "../mission";
import { buildCampaignMap } from "../maps";

/**
 * Red Union — Mission 2: "Anvil at Ferrous Gate"
 *
 * Original lore: the Union seizes the Ferrous Gate foundry, the supply heart of
 * the northern front. The player raises a base at the foundry and holds it
 * against Pact counterattacks until the great furnaces are relit and the line
 * is secured. Mirror of the Allied defend mission. Win by surviving to the
 * relief timer; lose if the Construction Yard is destroyed.
 */

const MAP = buildCampaignMap({
  name: "Ferrous Gate",
  width: 34,
  height: 26,
  rockBorder: true,
  ridges: [{ tx: 14, gapTy: 11, gapH: 4 }],
  ore: [{ tx: 27, ty: 13, radius: 2, amount: 800 }],
  spawns: [{ tx: 28, ty: 13 }],
});

const WAVE_AT = { tx: 7, ty: 13 };

export const sovietsM2: MissionDef = {
  id: "soviets-m2",
  faction: "soviets",
  order: 2,
  name: "Anvil at Ferrous Gate",
  briefing: [
    "Ferrous Gate is the supply heart of the northern front. Its furnaces forge a third of our armour. We have taken it. We will keep it.",
    "Deploy and raise a full base around the foundry. The Pact will throw everything they have through the western pass to take it back.",
    "Hold the anvil until our engineers relight the furnaces and the line is secure. If the yard falls, the front collapses with it.",
  ],
  seed: 212,
  map: MAP,
  intro: { focus: { tx: 28, ty: 13 } },
  players: [
    {
      kind: "human",
      faction: "soviets",
      teamId: 0,
      startingCredits: 4000,
      buildings: [{ defId: "yard", at: { tx: 28, ty: 12 } }],
      units: [
        { defId: "soviets-ore-crawler", at: { tx: 26, ty: 15 } },
        { defId: "soviets-trooper", at: { tx: 25, ty: 11 } },
        { defId: "soviets-trooper", at: { tx: 25, ty: 16 } },
        { defId: "soviets-rhombus-mbt", at: { tx: 24, ty: 13 } },
      ],
    },
    {
      kind: "ai",
      faction: "allies",
      teamId: 1,
      difficulty: "easy",
      startingCredits: 0,
    },
  ],
  objectives: [
    { id: "survive", text: "Hold the foundry until the line is secured" },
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
            message: "Pact skirmishers at the western pass!",
            units: [
              { defId: "allies-rifleman", at: WAVE_AT },
              { defId: "allies-rifleman", at: { tx: 7, ty: 14 } },
              { defId: "allies-scout-buggy", at: { tx: 6, ty: 13 } },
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
            message: "Pact armour incoming. Brace the anvil.",
            units: [
              { defId: "allies-hunter-tank", at: WAVE_AT },
              { defId: "allies-hunter-tank", at: { tx: 7, ty: 12 } },
              { defId: "allies-rifleman", at: { tx: 6, ty: 13 } },
              { defId: "allies-rifleman", at: { tx: 6, ty: 14 } },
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
            message: "Their last push. Hold the gate!",
            units: [
              { defId: "allies-hunter-tank", at: WAVE_AT },
              { defId: "allies-hunter-tank", at: { tx: 7, ty: 11 } },
              { defId: "allies-phantom-tank", at: { tx: 7, ty: 15 } },
              { defId: "allies-marksman", at: { tx: 6, ty: 13 } },
              { defId: "allies-marksman", at: { tx: 6, ty: 14 } },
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
          { kind: "message", text: "The furnaces are lit. The line holds. Ferrous Gate is Union steel." },
          { kind: "win" },
        ],
      },
      {
        id: "lose-yard",
        condition: { kind: "entityDestroyed", entity: () => yardId },
        actions: [
          { kind: "failObjective", objectiveId: "keep-yard" },
          { kind: "message", text: "The yard is rubble. The front collapses." },
          { kind: "lose" },
        ],
      },
    ];
  },
};
