// The template sources BotBuilder asks, in order (see TemplateSource.ts). Empty in slice 2: every
// bot and prop uses the primitive fallback. Slice 1b plugs its AssetLoader in here, which is
// the only change needed to show the restyled meshes:
//   import { assetLoaderTemplates } from "./AssetLoader";
//   export const TEMPLATE_SOURCES: ReadonlyArray<TemplateSource> = [assetLoaderTemplates];
import { TemplateSource } from "./TemplateSource";

export const TEMPLATE_SOURCES: ReadonlyArray<TemplateSource> = [];
