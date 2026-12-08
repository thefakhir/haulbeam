// Wires the slice-10 client: the KZ-4 ticker idle, the prompt at the stall that opens the order
// board, the ExchangeState and ExchangeResult events, and the Sell and ExchangeView requests.
// The server decides every sale; the client only asks and draws.
import { Players, ProximityPromptService, ReplicatedStorage, Workspace } from "@rbxts/services";
import { isModelId, modelOf } from "shared/collection/catalog";
import {
	EXCHANGE_ATTR,
	EXCHANGE_PROMPT_ANCHOR,
	EXCHANGE_REMOTES,
	EXCHANGE_RESULT_EVENT,
	EXCHANGE_STALL,
	EXCHANGE_STATE_EVENT,
	distanceToStall,
} from "shared/exchange/contract";
import { EXCHANGE } from "shared/content/generatedExchange";
import { parseView, reasonText } from "shared/exchange/view";
import { ATTR_READY, REMOTES_FOLDER } from "shared/tow/contract";
import { LiteMode } from "./controllers/LiteMode";
import { startKz4Ticker } from "./controllers/KZ4Ticker";
import { createExchangeBoard } from "./ui/ExchangeBoard";
import { registerMenu } from "./ui/MenuRail";

/** The board closes when the character walks this far from KZ-4 (a little past the server range). */
const CLOSE_DISTANCE = EXCHANGE.tradeRangeStuds + 4;

function isStallPrompt(prompt: ProximityPrompt): boolean {
	const anchor = prompt.Parent;
	return anchor !== undefined && anchor.Name === EXCHANGE_PROMPT_ANCHOR && anchor.Parent?.Name === EXCHANGE_STALL;
}

export function startExchangeClient(lite: LiteMode): void {
	startKz4Ticker(lite);
	const player = Players.LocalPlayer;
	task.spawn(() => {
		while (player.GetAttribute(ATTR_READY) !== true) player.GetAttributeChangedSignal(ATTR_READY).Wait();
		const gui = new Instance("ScreenGui");
		gui.Name = "HaulbeamExchangeHud";
		gui.ResetOnSpawn = false;
		gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling;
		// Level with the menu rail and its panels, above the rest of the HUD.
		gui.DisplayOrder = 5;
		gui.Parent = player.WaitForChild("PlayerGui");

		const remotes = new Map<string, RemoteEvent>();
		const send = (name: string, ...args: Array<unknown>) => remotes.get(name)?.FireServer(...args);
		const board = createExchangeBoard(gui, {
			sellToOrder: (slot, index, uid) => send(EXCHANGE_REMOTES.sell, "order", uid, index, slot),
			salvage: (uid) => send(EXCHANGE_REMOTES.sell, "salvage", uid),
		});
		// A world menu: no rail button; the Trade prompt opens it and the rail adds the X, closes
		// the other menus and hides the first-time guide while it is open.
		const menu = registerMenu({
			id: "exchange",
			panel: board.frame,
			onOpen: () => send(EXCHANGE_REMOTES.view),
		});
		const open = () => {
			if (player.GetAttribute(EXCHANGE_ATTR.enabled) === false) return;
			if (!menu.isOpen()) menu.open();
		};
		// Through the service, not a held prompt: with streaming on, the prompt instance may be
		// streamed out and back in as a new object.
		ProximityPromptService.PromptTriggered.Connect((prompt, who) => {
			if (who === player && isStallPrompt(prompt)) open();
		});
		// A live kill switch closes the board at once.
		player.GetAttributeChangedSignal(EXCHANGE_ATTR.enabled).Connect(() => {
			if (player.GetAttribute(EXCHANGE_ATTR.enabled) === false) menu.close();
		});

		let slotEndsAt = 0;
		/** The last board was locked: ask again now and then, so it opens when the time is up. */
		let locked = false;
		let ticks = 0;
		task.spawn(() => {
			for (;;) {
				task.wait(1);
				if (!menu.isOpen()) continue;
				const now = Workspace.GetServerTimeNow();
				board.tick(now);
				const root = player.Character?.FindFirstChild("HumanoidRootPart");
				if (root !== undefined && root.IsA("BasePart")) {
					const p = root.Position;
					if (distanceToStall({ x: p.X, y: p.Y, z: p.Z }) > CLOSE_DISTANCE) menu.close();
				}
				ticks += 1;
				if (locked && ticks % 5 === 0) send(EXCHANGE_REMOTES.view);
				// The board changed slot: ask for the new orders.
				if (slotEndsAt > 0 && now >= slotEndsAt + 1) {
					slotEndsAt = 0;
					send(EXCHANGE_REMOTES.view);
				}
			}
		});

		const folder = ReplicatedStorage.WaitForChild(REMOTES_FOLDER, 30);
		if (!folder) {
			warn("[Haulbeam] remotes folder missing; KZ-4 is off");
			return;
		}
		for (const name of [EXCHANGE_REMOTES.sell, EXCHANGE_REMOTES.view, EXCHANGE_STATE_EVENT, EXCHANGE_RESULT_EVENT]) {
			task.spawn(() => {
				const remote = folder.WaitForChild(name, 30);
				if (!remote || !remote.IsA("RemoteEvent")) return;
				remotes.set(name, remote);
				if (name === EXCHANGE_STATE_EVENT) {
					remote.OnClientEvent.Connect((raw: unknown) => {
						const view = parseView(raw);
						if (view === undefined) return;
						slotEndsAt = view.slotEndsAt;
						locked = !view.unlocked;
						board.update(view);
					});
				} else if (name === EXCHANGE_RESULT_EVENT) {
					remote.OnClientEvent.Connect((kind: unknown, ok: unknown, reason: unknown, scrap: unknown, model: unknown) => {
						if (!typeIs(ok, "boolean") || !typeIs(reason, "string") || !typeIs(scrap, "number")) return;
						if (!ok) {
							board.showResult(reasonText(reason), false);
							return;
						}
						const botName = isModelId(model) ? modelOf(model).displayName : "bot";
						const verb = kind === "salvage" ? "Salvaged" : "Sold";
						board.showResult(`${verb} ${botName} for ${scrap} Scrap`, true);
					});
				}
			});
		}
	});
}
