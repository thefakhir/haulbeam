// Client entry point. Slice 1 adds WreckDrift, TowInput and the Beam; slice 1b the zone look;
// slice 2 the fleet.
import { CONTENT_VERSION } from "shared/version";
import { startZoneLook } from "./controllers/ZoneLook";
import { startFleetClient } from "./fleetClient";
import { startTowClient } from "./towClient";

print(`[Haulbeam] client started, content version ${CONTENT_VERSION}`);

startZoneLook("dockRing");
startTowClient();
startFleetClient();
