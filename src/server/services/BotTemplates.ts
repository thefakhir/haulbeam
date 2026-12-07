// The template sources BotBuilder asks, in order (see TemplateSource.ts): the uploaded meshes from
// AssetLoader (slice 1b), prepared in MeshTemplates.ts. When a mesh is not ready BotBuilder builds
// the primitive fallback from packages/primitive-bot-grammar.
import { assetLoaderTemplates } from "./MeshTemplates";
import { TemplateSource } from "./TemplateSource";

export const TEMPLATE_SOURCES: ReadonlyArray<TemplateSource> = [assetLoaderTemplates];
