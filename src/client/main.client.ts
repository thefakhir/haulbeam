// Client entry point. Slice 1 adds WreckDrift, TowInput and the Beam; slice 1b the zone look;
// slice 2 the fleet; slice 3 tension, the Capacitor Rig and the upgrades shop; slice 4 the reveal
// card and the odds viewer; slice 5 the zone gates, Relay Pads and per-zone looks; slice 6 the
// weather bar, weather looks and mutation looks; slice 7 the Registry; slice 9a the update banner;
// slice 10 KZ-4; slice 11a the cosmetic shop.
import { CONTENT_VERSION } from "shared/version";
import { startCollectionClient } from "./collectionClient";
import { startExchangeClient } from "./exchangeClient";
import { startSpaceBackdrop } from "./controllers/SpaceBackdrop";
import { startHomeDockLook } from "./controllers/HomeDockLook";
import { startFeedClient } from "./feedClient";
import { startFirstSessionClient } from "./firstSessionClient";
import { startZoneLook } from "./controllers/ZoneLook";
import { startPhotoStage } from "./controllers/PhotoStage";
import { startFleetClient } from "./fleetClient";
import { startRegistryClient } from "./registryClient";
import { startShopClient } from "./shopClient";
import { startSuitClient } from "./suitClient";
import { startTowClient } from "./towClient";
import { startTrainingClient } from "./trainingClient";
import { startWeatherClient } from "./weatherClient";
import { startZoneClient } from "./zoneClient";
import { startRetireBanner } from "./ui/RetireBanner";
import { startDriveClient } from "./driveClient";
import { startDailyClient } from "./dailyClient";
import { startEchoLook } from "./controllers/EchoLook";
import { startStreakTrails } from "./controllers/StreakTrail";

print(`[Haulbeam] client started, content version ${CONTENT_VERSION}`);

startZoneLook("dockRing");
startSpaceBackdrop("dockRing");
const lite = startFleetClient();
startHomeDockLook();
startTowClient(startTrainingClient(lite));
startSuitClient(lite);
startCollectionClient();
startZoneClient();
startWeatherClient();
startRegistryClient();
startRetireBanner();
startExchangeClient(lite);
startDriveClient();
startFeedClient();
startPhotoStage();
startShopClient();
startFirstSessionClient(lite);
startDailyClient();
startEchoLook();
startStreakTrails();
