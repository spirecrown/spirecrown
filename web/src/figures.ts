import { UNITS } from "@spirecrown/engine";
import type { UnitType } from "@spirecrown/engine";

/** A figure's front looks toward the viewer's lower right, its back toward the upper right. */
export type View = "front" | "back";

/** Whether a unit faces a direction: the Spires and the Thornbush never do (rules 1.3 and 9.14). */
export function faces(type: UnitType): boolean {
  return UNITS[type].movement > 0;
}

/** The id of a view's symbol in the sprite: "figure-knight-back". */
export function figureId(type: UnitType, view: View): string {
  return `figure-${type}-${view}`;
}

/** The views drawn of a unit: a front and a back if it faces, and otherwise a front alone. */
export function figureViews(type: UnitType): View[] {
  return faces(type) ? ["front", "back"] : ["front"];
}
