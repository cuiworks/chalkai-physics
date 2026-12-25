import type { FigurePlugin } from "@chalkai-physics/board-engine";
import { trajectoryPlugin, strobePlugin, velocityVectorPlugin } from "./projectile.js";
import { graphPlugin } from "./graph.js";
import { circularMotionPlugin, orbitPlugin } from "./circular.js";

export * from "./projectile.js";
export * from "./graph.js";
export * from "./circular.js";

export const kinematicsPack: FigurePlugin[] = [
  trajectoryPlugin,
  strobePlugin,
  velocityVectorPlugin,
  graphPlugin,
  circularMotionPlugin,
  orbitPlugin,
];
