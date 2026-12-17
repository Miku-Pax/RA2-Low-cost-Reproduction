import { installAtlasProvider } from "./engine/render/loadAtlases";
import { Menu } from "./game/ui/menu";
import { createSkirmish } from "./game/modes/skirmish";
import { MatchView } from "./game/modes/matchview";
import { didPlayerWin } from "./game/modes/victory";
import { CampaignUi, ObjectiveTracker } from "./game/ui/briefing";
import { createMission, type MissionDef } from "./game/campaign/mission";
import { markCompleted } from "./game/campaign";

/**
 * Screen router: Menu -> (Skirmish setup | Campaign) -> Match -> Results.
 *
 * The router owns the top-level flow and nothing else. Each screen is isolated:
 *   - the {@link Menu} overlay renders the main menu, skirmish setup and results
 *     and emits a `SkirmishConfig` when the player starts a skirmish;
 *   - the {@link CampaignUi} overlay renders mission select, briefing and the
 *     mission success/fail screen, and emits a chosen {@link MissionDef};
 *   - a match (skirmish or mission) runs as a deterministic sim driven by a
 *     {@link MatchView} (canvas/input/HUD/minimap/audio). Missions add an
 *     objective-tracker overlay and persist progression on a win.
 *   - when a match ends (or the player quits) the view is disposed and the
 *     appropriate results / menu screen is shown.
 */

const app = document.getElementById("app");
if (!app) throw new Error("#app container missing");

// Install the real procedurally-generated sprite atlas once for the session.
installAtlasProvider();

const menu = new Menu();
menu.mount(app);
const campaign = new CampaignUi();
campaign.mount(app);
campaign.hide();

let activeView: MatchView | null = null;
let activeTracker: ObjectiveTracker | null = null;

function toMenu(): void {
  disposeMatch();
  campaign.hide();
  menu.showMain();
}

function disposeMatch(): void {
  if (activeView) {
    activeView.dispose();
    activeView = null;
  }
  if (activeTracker) {
    activeTracker.dispose();
    activeTracker = null;
  }
}

function startMatch(config: Parameters<typeof createSkirmish>[0]): void {
  menu.hide();
  const match = createSkirmish(config);
  const localId = match.localPlayerId >= 0 ? match.localPlayerId : 0;

  match.onMatchOver((status) => {
    const won = didPlayerWin(status, localId, match.world);
    const draw = status.outcome === "draw";
    const durationSec = match.elapsedMs / 1000;
    // Let the final frame render, then surface the result over the frozen field.
    disposeMatch();
    menu.showResults({ won, draw, durationSec });
  });

  const view = new MatchView(match, app!, () => toMenu());
  activeView = view;
  view.start();
}

function startMission(mission: MissionDef): void {
  campaign.hide();
  menu.hide();
  const runtime = createMission(mission);
  const tracker = new ObjectiveTracker();
  tracker.mount(app!);
  activeTracker = tracker;

  runtime.onMissionOver((result) => {
    if (result.outcome === "won") markCompleted(mission.id);
    disposeMatch();
    campaign.showResults(mission, result.outcome === "won", result.durationSec);
  });

  const view = new MatchView(
    runtime,
    app!,
    () => {
      // Quit-to-menu from the HUD returns to the campaign select screen.
      disposeMatch();
      menu.hide();
      campaign.showSelect(mission.faction);
    },
    () => tracker.update(runtime.state),
  );
  activeView = view;
  // Reveal callback so trigger `reveal` actions lift fog for the player.
  runtime.setRevealFn((area, radius) => view.revealArea(area.tx, area.ty, radius));
  view.start();
}

menu.setCallbacks({
  onStartSkirmish: (config) => startMatch(config),
  onCampaign: () => {
    menu.hide();
    campaign.showSelect();
  },
  onBackToMenu: () => toMenu(),
});

campaign.setCallbacks({
  onStartMission: (mission) => startMission(mission),
  onBackToMenu: () => toMenu(),
  onContinue: () => {
    // After a results screen, return to the mission select (next unlocked).
    campaign.showSelect();
  },
});

menu.showMain();
