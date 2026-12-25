import type { FigurePlugin } from "@chalkai-physics/board-engine";
import { groundPlugin, wallPlugin, ceilingPlugin, inclinePlugin } from "./surfaces.js";
import { blockPlugin, ballPlugin, leverPlugin, cartPlugin } from "./bodies.js";
import { pulleyPlugin, ropePlugin, springPlugin } from "./connectors.js";
import { forcePlugin, forceDecomposePlugin, forceComposePlugin, motionArrowPlugin } from "./forces.js";

export * from "./surfaces.js";
export * from "./bodies.js";
export * from "./connectors.js";
export * from "./forces.js";

export const mechanicsPack: FigurePlugin[] = [
  groundPlugin,
  wallPlugin,
  ceilingPlugin,
  inclinePlugin,
  blockPlugin,
  ballPlugin,
  cartPlugin,
  leverPlugin,
  pulleyPlugin,
  ropePlugin,
  springPlugin,
  forcePlugin,
  forceDecomposePlugin,
  forceComposePlugin,
  motionArrowPlugin,
];
