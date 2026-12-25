import { FigureRegistry } from "@chalkai-physics/board-engine";
import { corePack } from "@chalkai-physics/pack-core";
import { mechanicsPack } from "@chalkai-physics/pack-mechanics";
import { kinematicsPack } from "@chalkai-physics/pack-kinematics";
import { electricityPack } from "@chalkai-physics/pack-electricity";
import { electromagnetismPack } from "@chalkai-physics/pack-electromagnetism";
import { opticsPack } from "@chalkai-physics/pack-optics";
import { thermalWavesPack } from "@chalkai-physics/pack-thermal-waves";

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
