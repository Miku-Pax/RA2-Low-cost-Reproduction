/**
 * Input subsystem barrel: pointer/keyboard capture, selection picking, and
 * control groups. Command mapping lives in `src/game/ui/commands.ts`.
 */
export { PointerInput, EDGE_MARGIN, PAN_SPEED, ZOOM_STEP } from "./pointer";
export type { PointerHandlers, Modifiers, DragBox } from "./pointer";
export {
  Selection,
  pickInRect,
  pickAt,
  pickSameKindOnScreen,
  rectFromCorners,
  rectContains,
  CLICK_SLOP,
} from "./selection";
export type { Rect, SelectMode } from "./selection";
export {
  ControlGroups,
  GROUP_SLOTS,
  DOUBLE_TAP_MS,
  isGroupSlot,
} from "./controlgroups";
export type { GroupSlot } from "./controlgroups";
