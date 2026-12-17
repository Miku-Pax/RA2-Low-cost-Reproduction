import type { MissionDef } from "../mission";
import { capturedOne } from "../mission";
import { buildCampaignMap } from "../maps";

/**
 * Red Union — Mission 1: "The Commissar's Column"
 *
 * Original lore: the Union advance has stalled at the Ashfork rail yards where a
 * Pact ambush pinned down Commissar Doryan's column. The player leads a vanguard
 * to break the ambush, link up with the stranded Commissar, and escort him back
 * to the rally point. Mirror of the Allied opener: small combat / escort. Win by
 * escorting Doryan west after the ambushers are destroyed; lose if the vanguard
 * or the Commissar is wiped out.
 */

const MAP = buildCampaignMap({
  name: "Ashfork Yards",
  width: 28,
  height: 20,
  rockBorder: true,
  spawns: [{ tx: 24, ty: 10 }],
});

export const sovietsM1: MissionDef = {
  id: "soviets-m1",
  faction: "soviets",
  order: 1,
  name: "The Commissar's Column",
  briefing: [
    "The advance has stalled at the Ashfork rail yards. A Pact ambush caught Commissar Doryan's column in the open and pinned it down.",
    "Doryan still holds the signal tower, but his escort is gone. The Union does not abandon its own.",
    "Lead the vanguard in from the east. Crush the ambushers, reach the Commissar, and walk him back to the western rally. Make the Pact regret the Ashfork.",
  ],
  seed: 111,
  map: MAP,
  intro: { focus: { tx: 22, ty: 10 } },
  players: [
    {
      kind: "human",
      faction: "soviets",
      teamId: 0,
      startingCredits: 0,
      units: [
        { defId: "soviets-trooper", at: { tx: 24, ty: 9 } },
        { defId: "soviets-trooper", at: { tx: 24, ty: 10 } },
        { defId: "soviets-trooper", at: { tx: 24, ty: 11 } },
        { defId: "soviets-scout", at: { tx: 23, ty: 10 } },
      ],
    },
    {
      // Pact ambushers.
      kind: "ai",
      faction: "allies",
      teamId: 1,
      difficulty: "easy",
      startingCredits: 0,
      units: [
        { defId: "allies-rifleman", at: { tx: 13, ty: 7 } },
        { defId: "allies-rifleman", at: { tx: 12, ty: 12 } },
        { defId: "allies-scout-buggy", at: { tx: 9, ty: 10 } },
      ],
    },
    {
      // Commissar Doryan (neutral escortee) on the player's team so he is never
      // fired on; he joins the player's control on contact.
      kind: "neutral",
      faction: "soviets",
      teamId: 0,
      startingCredits: 0,
      units: [{ defId: "soviets-engineer", at: { tx: 6, ty: 10 } }],
    },
  ],
  objectives: [
    { id: "clear-ambush", text: "Destroy the Pact ambush" },
    { id: "reach-doryan", text: "Reach Commissar Doryan" },
    { id: "escort", text: "Escort Doryan to the western rally" },
  ],
  buildTriggers(ctx) {
    const AMBUSH = 1;
    const DORYAN = 2;
    const doryanId = capturedOne(ctx, DORYAN, "soviets-engineer");

    return [
      {
        id: "ambush-cleared",
        condition: { kind: "playerHasNoUnits", playerId: AMBUSH },
        actions: [
          { kind: "completeObjective", objectiveId: "clear-ambush" },
          { kind: "message", text: "Ambush broken. The yards are ours. Reach the Commissar." },
        ],
      },
      {
        id: "found-doryan",
        condition: {
          kind: "areaEntered",
          playerId: 0,
          area: { tx: 6, ty: 10 },
          radiusTiles: 3,
        },
        actions: [
          { kind: "completeObjective", objectiveId: "reach-doryan" },
          { kind: "reveal", area: { tx: 3, ty: 10 }, radiusTiles: 4 },
          {
            kind: "custom",
            run: ({ world }) => {
              const owner = world.ecs.get(doryanId, "owner");
              if (owner) owner.playerId = 0;
            },
          },
          { kind: "message", text: "Commissar Doryan: 'You came. Good. West, comrades. Quickly.'" },
        ],
      },
      {
        id: "escorted",
        condition: {
          kind: "custom",
          test: (world) => {
            const tf = world.ecs.get(doryanId, "transform");
            if (!tf) return false;
            return world.map.worldToTile(tf.pos).tx <= 3;
          },
        },
        actions: [{ kind: "completeObjective", objectiveId: "escort" }],
      },
      {
        id: "win",
        condition: { kind: "allObjectivesComplete" },
        actions: [{ kind: "win" }],
      },
      {
        id: "lose-doryan",
        condition: { kind: "entityDestroyed", entity: () => doryanId },
        actions: [
          { kind: "failObjective", objectiveId: "escort" },
          { kind: "message", text: "Commissar Doryan has fallen. The column is leaderless." },
          { kind: "lose" },
        ],
      },
      {
        id: "lose-wipe",
        condition: { kind: "playerHasNoUnits", playerId: 0 },
        actions: [{ kind: "lose" }],
      },
    ];
  },
};
