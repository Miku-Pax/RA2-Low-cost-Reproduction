import type { MissionDef } from "../mission";
import { capturedOne } from "../mission";
import { buildCampaignMap } from "../maps";

/**
 * Western Pact — Mission 1: "Signal From the Shoal"
 *
 * Original lore: the Red Tide has washed over the coastal provinces. A lone
 * Pact listening station on the Shoal has gone dark. The player leads a small
 * strike team to reach the station, escort its last technician to safety, and
 * clear the raiders prowling the approach. Small combat / escort opener; no base
 * building. Win by escorting the technician to the extraction point after the
 * raiders are broken. Lose if the strike team or the technician is wiped out.
 */

const MAP = buildCampaignMap({
  name: "The Shoal",
  width: 28,
  height: 20,
  rockBorder: true,
  spawns: [{ tx: 3, ty: 10 }],
});

/** Captured ids filled in by the trigger builder via the mission context. */
export const alliesM1: MissionDef = {
  id: "allies-m1",
  faction: "allies",
  order: 1,
  name: "Signal From the Shoal",
  briefing: [
    "The Red Union calls it the Red Tide: a creeping advance that has already swallowed three coastal provinces.",
    "Our listening post on the Shoal went silent at dawn. One technician, Corporal Vane, is still transmitting a weak carrier signal from the ruins.",
    "Take your strike team east. Break the raider patrols, reach Vane, and walk her back to the extraction beach. We do not leave people to the Tide.",
  ],
  seed: 101,
  map: MAP,
  intro: { focus: { tx: 5, ty: 10 } },
  players: [
    {
      kind: "human",
      faction: "allies",
      teamId: 0,
      startingCredits: 0,
      units: [
        { defId: "allies-rifleman", at: { tx: 3, ty: 9 } },
        { defId: "allies-rifleman", at: { tx: 3, ty: 10 } },
        { defId: "allies-rifleman", at: { tx: 3, ty: 11 } },
        { defId: "allies-scout-buggy", at: { tx: 4, ty: 10 } },
      ],
    },
    {
      // Red Union raiders.
      kind: "ai",
      faction: "soviets",
      teamId: 1,
      difficulty: "easy",
      startingCredits: 0,
      units: [
        { defId: "soviets-trooper", at: { tx: 14, ty: 7 } },
        { defId: "soviets-trooper", at: { tx: 15, ty: 12 } },
        { defId: "soviets-scout", at: { tx: 18, ty: 10 } },
      ],
    },
    {
      // Corporal Vane (neutral escortee) on the player's team so she is never
      // fired on; she joins the player's control on contact.
      kind: "neutral",
      faction: "allies",
      teamId: 0,
      startingCredits: 0,
      units: [{ defId: "allies-engineer", at: { tx: 21, ty: 10 } }],
    },
  ],
  objectives: [
    { id: "clear-raiders", text: "Destroy the raider patrol" },
    { id: "reach-vane", text: "Reach Corporal Vane at the station" },
    { id: "escort", text: "Escort Vane to the extraction beach" },
  ],
  buildTriggers(ctx) {
    const RAIDERS = 1;
    const VANE = 2;
    const vaneId = capturedOne(ctx, VANE, "allies-engineer");

    return [
      {
        id: "raiders-cleared",
        condition: { kind: "playerHasNoUnits", playerId: RAIDERS },
        actions: [
          { kind: "completeObjective", objectiveId: "clear-raiders" },
          { kind: "message", text: "Raider patrol broken. The road to the station is clear." },
        ],
      },
      {
        id: "found-vane",
        condition: {
          kind: "areaEntered",
          playerId: 0,
          area: { tx: 21, ty: 10 },
          radiusTiles: 3,
        },
        actions: [
          { kind: "completeObjective", objectiveId: "reach-vane" },
          { kind: "reveal", area: { tx: 24, ty: 10 }, radiusTiles: 4 },
          {
            // Vane joins the strike team: hand her to the player so she can be
            // ordered to the beach.
            kind: "custom",
            run: ({ world }) => {
              const owner = world.ecs.get(vaneId, "owner");
              if (owner) owner.playerId = 0;
            },
          },
          { kind: "message", text: "Corporal Vane: 'Thank the stars. The beach is just east. Lead on.'" },
        ],
      },
      {
        id: "escorted",
        condition: {
          kind: "custom",
          test: (world) => {
            const tf = world.ecs.get(vaneId, "transform");
            if (!tf) return false;
            const tile = world.map.worldToTile(tf.pos);
            return tile.tx >= 24;
          },
        },
        actions: [
          { kind: "completeObjective", objectiveId: "escort" },
        ],
      },
      {
        id: "win",
        condition: { kind: "allObjectivesComplete" },
        actions: [{ kind: "win" }],
      },
      {
        id: "lose-vane",
        condition: { kind: "entityDestroyed", entity: () => vaneId },
        actions: [
          { kind: "failObjective", objectiveId: "escort" },
          { kind: "message", text: "Corporal Vane is lost. The Tide took the Shoal." },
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
