import { FigureRegistry } from "@chalkaloud/board-engine";
import { corePack } from "@chalkaloud/pack-core";
import { mechanicsPack } from "@chalkaloud/pack-mechanics";
import { kinematicsPack } from "@chalkaloud/pack-kinematics";
import { electricityPack } from "@chalkaloud/pack-electricity";
import { electromagnetismPack } from "@chalkaloud/pack-electromagnetism";
import { opticsPack } from "@chalkaloud/pack-optics";
import { thermalWavesPack } from "@chalkaloud/pack-thermal-waves";

let sharedRegistry: FigureRegistry | null = null;

export function getRegistry(): FigureRegistry {
  if (!sharedRegistry) {
    sharedRegistry = new FigureRegistry()
      .register(corePack)
      .register(mechanicsPack)
      .register(kinematicsPack)
      .register(electricityPack)
      .register(electromagnetismPack)
      .register(opticsPack)
      .register(thermalWavesPack);
  }
  return sharedRegistry;
}
