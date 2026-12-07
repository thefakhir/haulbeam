// Client adapter for the slice-3 remotes: Capacitor and BuyUpgrade out, CapacitorResult and
// UpgradeResult in. Like the other adapters, remotes are looked up in the background and a send
// before they exist is dropped.
import { ReplicatedStorage } from "@rbxts/services";
import { REMOTES_FOLDER } from "shared/tow/contract";
import { CapacitorAction, TRAINING_REMOTES } from "shared/training/contract";
import { ChargeGrade } from "shared/training/capacitor";

export interface TrainingNet {
	readonly capacitor: (action: CapacitorAction) => void;
	readonly buyUpgrade: (id: string) => void;
	readonly onCapacitorResult: (handler: (grade: ChargeGrade, gain: number) => void) => void;
	readonly onUpgradeResult: (handler: (id: string, ok: boolean, reason: string) => void) => void;
}

function isGrade(value: unknown): value is ChargeGrade {
	return value === "perfect" || value === "good" || value === "miss" || value === "capped";
}

export function createTrainingNet(): TrainingNet {
	const remotes = new Map<string, RemoteEvent>();
	const chargeHandlers = new Array<(grade: ChargeGrade, gain: number) => void>();
	const upgradeHandlers = new Array<(id: string, ok: boolean, reason: string) => void>();
	task.spawn(() => {
		const folder = ReplicatedStorage.WaitForChild(REMOTES_FOLDER, 30);
		if (!folder) return;
		for (const [, name] of pairs(TRAINING_REMOTES)) {
			task.spawn(() => {
				const remote = folder.WaitForChild(name, 30);
				if (!remote || !remote.IsA("RemoteEvent")) return;
				remotes.set(name, remote);
				if (name === TRAINING_REMOTES.capacitorResult) {
					remote.OnClientEvent.Connect((grade: unknown, gain: unknown) => {
						if (!isGrade(grade) || !typeIs(gain, "number")) return;
						for (const h of chargeHandlers) h(grade, gain);
					});
				} else if (name === TRAINING_REMOTES.upgradeResult) {
					remote.OnClientEvent.Connect((id: unknown, ok: unknown, reason: unknown) => {
						if (!typeIs(id, "string") || !typeIs(ok, "boolean") || !typeIs(reason, "string")) return;
						for (const h of upgradeHandlers) h(id, ok, reason);
					});
				}
			});
		}
	});
	return {
		capacitor: (action) => remotes.get(TRAINING_REMOTES.capacitor)?.FireServer(action),
		buyUpgrade: (id) => remotes.get(TRAINING_REMOTES.buyUpgrade)?.FireServer(id),
		onCapacitorResult: (handler) => {
			chargeHandlers.push(handler);
		},
		onUpgradeResult: (handler) => {
			upgradeHandlers.push(handler);
		},
	};
}
