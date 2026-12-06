import type { ClientPrefs, WorldId } from '../../core/protocol';
import { FactoryWorld } from './factory/FactoryWorld';
import { MapWorld } from './map/MapWorld';
import { ProceduralWorld } from './procedural';
import { StreetWorld } from './street/StreetWorld';
import type { World } from './World';

export { WORLDS, worldInfo, type World, type WorldInfo } from './World';

/** Builds the world a display asked for. The procedural drive needs WebGL and may throw. */
export function createWorld(id: WorldId, prefs: ClientPrefs, onContextLost: () => void): World {
  switch (id) {
    case 'map':
      return new MapWorld(prefs);
    case 'street':
      return new StreetWorld(prefs);
    case 'factory':
      return new FactoryWorld(prefs);
    default:
      return new ProceduralWorld(prefs, onContextLost);
  }
}
