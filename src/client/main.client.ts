// Client entry point. Slice 1 adds WreckDrift, TowInput and the Beam.
import { CONTENT_VERSION } from "shared/version";
import { startTowClient } from "./towClient";

print(`[Haulbeam] client started, content version ${CONTENT_VERSION}`);

startTowClient();
