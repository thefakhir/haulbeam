// Server entry point. Slice 1 adds the boot order (world, then LoadCharacter, then Ready).
import { Players } from "@rbxts/services";
import { wreckSeed } from "shared/formulas";

Players.PlayerAdded.Connect((player) => {
	print(`[Haulbeam] ${player.Name} joined; first wreck seed ${wreckSeed(1, 0)}`);
});
