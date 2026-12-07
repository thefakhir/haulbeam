// Client entry point. Slice 1 adds WreckDrift, TowInput and the Beam; slice 1b the zone look;
// slice 2 the fleet; slice 3 tension, the Capacitor Rig and the upgrades shop; slice 4 the reveal
// card and the odds viewer; slice 5 the zone gates, Relay Pads and per-zone looks; slice 6 the
// weather bar, weather looks and mutation looks.
import { CONTENT_VERSION } from "shared/version";
import { startCollectionClient } from "./collectionClient";
import { startZoneLook } from "./controllers/ZoneLook";
import { startFleetClient } from "./fleetClient";
import { startTowClient } from "./towClient";
import { startTrainingClient } from "./trainingClient";
import { startWeatherClient } from "./weatherClient";
import { startZoneClient } from "./zoneClient";

print(`[Haulbeam] client started, content version ${CONTENT_VERSION}`);

startZoneLook("dockRing");
const lite = startFleetClient();
startTowClient(startTrainingClient(lite));
startCollectionClient();
startZoneClient();
startWeatherClient();
