# Roblox constraints for Haulbeam art (code-only pipeline, no Studio)

Researched 2026-12-05. Every claim below is tagged:

- **[DOC]**: read on an official Roblox page on 2026-12-05. The docs carry `last_updated: 2026-12-04`.
- **[FORUM]**: a DevForum post. It is staff only where the text says so.
- **[REPO]**: a tool's own GitHub README or API metadata.
- **[JUDGEMENT]**: my recommendation. Roblox does not publish it.
- **[UNVERIFIED]**: nobody has tried it on our account yet. See "Verify on first upload" at the end.

Until 2026-12-07 nothing had been uploaded, and every upload fact was from documentation. The first-upload
results are now in "First upload results (2026-12-07)" near the end. Where they contradict an earlier line, they win.

## Sources actually read

- Assets usage guide: https://create.roblox.com/docs/cloud/guides/usage-assets
- Assets API reference: https://create.roblox.com/docs/cloud/reference/features/assets
- Open Cloud rate limits: https://create.roblox.com/docs/cloud/reference/rate-limits
- Mesh specifications: https://create.roblox.com/docs/art/modeling/specifications
- Texture specifications: https://create.roblox.com/docs/art/modeling/texture-specifications
- 3D Importer: https://create.roblox.com/docs/art/modeling/3d-importer
- AssetService: https://create.roblox.com/docs/reference/engine/classes/AssetService
- InsertService: https://create.roblox.com/docs/reference/engine/classes/InsertService
- Engine classes: https://create.roblox.com/docs/reference/engine/classes/SurfaceAppearance, …/MeshPart, …/MaterialVariant, …/EditableMesh, …/EditableImage, …/Lighting, …/Sky, …/Highlight, …/BloomEffect, …/ColorCorrectionEffect
- Technology enum: https://create.roblox.com/docs/reference/engine/enums/Technology
- Lighting and effects guides: https://create.roblox.com/docs/environment/lighting, …/environment/atmosphere, …/environment/skybox, …/environment/post-processing-effects, https://create.roblox.com/docs/effects/beams, …/effects/particle-emitters, …/effects/trails, …/effects/highlighting
- Materials: https://create.roblox.com/docs/parts/materials
- Performance: https://create.roblox.com/docs/performance-optimization/improve
- Asset moderation and privacy: https://create.roblox.com/docs/projects/assets, https://create.roblox.com/docs/projects/assets/privacy
- DevForum, "Open Cloud Upload Support for More Asset Types" (staff, 23 Oct 2025): https://devforum.roblox.com/t/open-cloud-upload-support-for-more-asset-types/4022082
- DevForum, "How to get MeshId from Model upload?" (2024–2025): https://devforum.roblox.com/t/how-to-get-meshid-from-model-upload-cloud-assets-api/3226166
- DevForum, "New Open Cloud Meshes Decimated…" (Apr 2026, no staff reply): https://devforum.roblox.com/t/new-open-cloud-meshes-decimated-compared-to-ones-uploaded-with-legacy-api/4588202
- GitHub: jackTabsCode/asphalt, Roblox/tarmac, Sleitnick/rbxcloud, rojo-rbx/rojo, rojo-rbx/rbx-dom, lune-org/lune (READMEs and `gh api` metadata)

---

## 1. Uploading meshes and images through Open Cloud

### Accepted types [DOC: usage guide, "Supported asset types and limits"]

| assetType | Files | Content-Type | Notes |
|---|---|---|---|
| `Model` | `.fbx`, `.gltf`, `.glb`, `.rbxm`, `.rbxmx` | `model/fbx`, `model/gltf+json`, `model/gltf-binary`, `model/x-rbxm` | Imported as a `Model` container holding one or more `MeshPart`s. Uploaded as a **package**. Hand-edited `.rbxm`/`.rbxmx` files "might not upload or function". |
| `Mesh` | Roblox mesh format only (`model/x-file-mesh-data`) | | Accepts **only** content downloaded from the Asset Delivery API. **We cannot upload our own .glb as a `Mesh`.** |
| `Image` | `.png`, `.jpeg`, `.bmp`, `.tga` | `image/png` etc. | Must be smaller than 8000×8000. Use `Image`, not `Decal`: a Decal ID does not load in texture properties. Not updatable. |
| `Decal` | as Image | | Avoid. It creates a second image asset. |

- **No `.obj` through Open Cloud.** The Studio Importer reads `.obj`, but the API does not list it. [DOC]
- **File size:** at most 20 MB per create or update call, one asset per call. [DOC]
- **Content updates:** the guide says "you can only update the asset content for `.fbx` files". The reference says content updates are supported for "Models and Places". Both statements are on the official pages. **Plan for new-asset-per-change with glb.** [DOC, contradictory]
- **Import settings:** the API exposes none (scale, normals, merging and so on). asphalt's README says so directly: "Roblox does not offer control over the import settings through the web API." [REPO]
- **glTF hierarchy:** a `.glb` imports as a `Model` inside the top-level `Model`, with **one `MeshPart` per glTF primitive**. A primitive is one material slot. Node and mesh names that clash get a `_Node` suffix. [DOC: 3D Importer page; the page describes Studio import, so assuming the API matches is UNVERIFIED]
- **Vertex colours:** the Importer supports them for `.fbx` and `.gltf` [DOC]. A Roblox staff reply says a GLB with vertex colours "uploads as expected" through the API [FORUM, staff]. A community guide says imported vertex colour is **multiplied by `MeshPart.Color`**, and does nothing under a SurfaceAppearance [FORUM, community].
- **Embedded textures:** no official page says that textures inside a glb or fbx survive the Open Cloud import. Several forum threads report them being dropped. **Rule: upload every texture separately as `Image`.** [FORUM + JUDGEMENT]

### Request shape [DOC: reference, `POST /assets/v1/assets`]

```
POST https://apis.roblox.com/assets/v1/assets
x-api-key: <key>            (scope asset:write; API key owner = user or group)
multipart/form-data:
  request     = '{"assetType":"Model","displayName":"bot_scuttler_a",
                  "description":"…","creationContext":{"creator":{"userId":"<id>"}}}'
  fileContent = @bot_scuttler_a.glb;type=model/gltf-binary
→ 200 {"path":"operations/<id>", "done":false, …}
GET https://apis.roblox.com/assets/v1/operations/<id>   (poll until done)
→ response.assetId, response.revisionId, response.moderationResult.moderationState
```

- Send each property as its own form field. A JSON body can fail with 415. [DOC]
- `creationContext` also takes `expectedPrice` (the fee in Robux you expect; the call fails if the real fee is higher) and `assetPrivacy` (`Default` | `OpenUse` | `Restricted`). [DOC]
- An Experimental chunked `:multipartUpload` family of endpoints also exists. [DOC]

### Geometry and texture limits

| Limit | Value | Source |
|---|---|---|
| Triangles per mesh | **20,000** ("Individual meshes can not exceed 20,000 triangles") | [DOC: mesh specifications] |
| Over 20k through Open Cloud | Reportedly **auto-decimated**, not rejected | [FORUM, community, no staff reply] |
| Vertices per mesh | Not documented on the pages read | — |
| Bone influences | At most 4 per vertex. Joints need scale 1,1,1 and rotation 0,0,0. Root at 0,0,0. One animation track per file. | [DOC] |
| Bones per mesh | Not documented on the pages read | — |
| Materials per mesh | **One** ("Mesh objects can only have one material assigned") | [DOC: texture specifications] |
| UV | A single UV set, inside 0–1. Overlaps are allowed. | [DOC] |
| Texture resolution | **Contradictory.** The same page says "up to 4096×4096" and, under UV mapping, "up to 1024×1024 pixel spaces for texture maps". The PBR budget table lists 1024 as "maximum". | [DOC] |
| Normal maps | OpenGL tangent space only | [DOC] |
| Roughness, metalness, emissive | 8-bit single-channel grey (only the red channel is read) | [DOC] |

**Working rule:** never author a map above 1024. Use 512 or less for robots.

---

## 2. Using uploaded assets from code

### The central gap

A `Model` upload returns a **Model (package) asset ID, not mesh IDs**. [DOC + FORUM]

- `MeshPart.MeshId` and `MeshContent` are `NotAccessibleSecurity`, so scripts cannot set them. [DOC]
- Rojo and rbx-dom have a history of problems serialising MeshPart mesh IDs, so do not hand-author MeshParts in `*.model.json`. [FORUM, JUDGEMENT]

### Path A: the documented one (use this)

1. Upload each robot or prop as its own `Model` (glb).
2. Commit the returned asset ID to a manifest.
3. At runtime, **on the server**:
   - call `AssetService:LoadAssetAsync(modelId)`, which returns the asset wrapped in a `Model` (sandboxed; scripts inside do not run). `InsertService:LoadAsset` works the same way for assets you own. [DOC]
   - Wrap the call in `pcall`. [DOC]
   - Store the MeshParts as templates in ReplicatedStorage and clone them.
   - If loading fails, or moderation is still pending, fall back to the primitive-part bot from PLAN 1.10. This matches PLAN 3.5's placeholder rule. [JUDGEMENT]
4. **Ownership:** `LoadAsset` only loads assets created or owned by the game's creator, assets shared by the owner, or Roblox assets. **Upload under the same user or group that owns the universe.** `LoadAssetAsync` can load third-party assets only if "Allow Loading Third Party Assets" is on. [DOC]
5. Clones of the same MeshPart share mesh content, so they instance into one draw call (see section 5).

### Path B: mesh IDs for `CreateMeshPartAsync` [UNVERIFIED]

`AssetService:CreateMeshPartAsync(Content.fromAssetId(meshId), {CollisionFidelity=…, RenderFidelity=…})` builds a MeshPart from a mesh ID at runtime. It has Security None and yields. [DOC]

Getting the mesh IDs from a Model upload is not supported by any documented endpoint. The options:

- **Open Cloud Asset Delivery.** Call `GET https://apis.roblox.com/asset-delivery-api/v1/assetId/{id}` (scope `legacy-asset:manage`). It returns a CDN `location`. Download the processed `.rbxm` and parse it offline with Lune's `roblox` library (rbx-dom). [DOC for the endpoint; the parsing is UNVERIFIED]
  - In the forum thread, the file began with `<roblox!`. That is the binary-rbxm magic, so it should parse.
  - The processed `.rbxm` could also be committed as-is to the Rojo tree. That avoids the runtime load. [UNVERIFIED]
- **Open Cloud Luau Execution:** load the model in a task and print the mesh IDs. This was reported to work in Nov 2024, then returned 403 in Apr 2025. [FORUM]
- `AssetService:GetAssetIdsForPackageAsync(packageId)` returns the asset IDs inside a package [DOC]. Whether it lists mesh IDs for an uploaded Model is [UNVERIFIED].

### Textures and PBR at runtime

PBR is **not Studio-only**.

| Property or API | Script-writable? | Source |
|---|---|---|
| `MeshPart.TextureID` / `TextureContent` | **Yes** (ReadWrite, Security None) | [DOC] |
| `MeshPart.Color` (multiplies vertex colour) | Yes | [DOC + FORUM] |
| `SurfaceAppearance.ColorMap/NormalMap/RoughnessMap/MetalnessMap/EmissiveMaskContent` | **No** (PluginSecurity) | [DOC] |
| `AssetService:CreateSurfaceAppearanceAsync({ColorMap, NormalMap, RoughnessMap, MetalnessMap, EmissiveMask})` | **Yes**, Security None. The maps are fixed after creation. | [DOC] |
| `SurfaceAppearance.Color`, `EmissiveStrength`, `EmissiveTint`, `AlphaMode`, `ResampleMode` | **Yes** | [DOC] |
| `MaterialVariant` map properties (custom tiling materials) | No (PluginSecurity). They are serialisable, so they can probably be authored in a Rojo `.model.json`. | [DOC; the Rojo route is UNVERIFIED] |

- Per-rarity tint: set `SurfaceAppearance.Color` (or `MeshPart.Color` for vertex-coloured meshes) **instead of uploading another texture**. The performance page says exactly this. [DOC]
- Emissive glow on eyes and accents: an emissive mask plus `EmissiveStrength`/`EmissiveTint`. These are animatable from scripts. [DOC]
- Creating a SurfaceAppearance on the server with asset-URI content should replicate. The docs warn only that **EditableImage** content does not replicate (clients see a checkerboard). [DOC + JUDGEMENT]

### EditableMesh and EditableImage

- Both **fail by default in published games**. They need "Enable Mesh / Image APIs" turned on in the Creator Dashboard. [DOC]
- Both have strict client memory budgets. EditableImage content does not replicate from server to client. [DOC]
- **Not needed for Haulbeam.** Do not build on them. Possible later use: procedural decals on the client. [JUDGEMENT]

---

## 3. Moderation, rate limits and cost

### Moderation [DOC]

- Every upload is moderated, by humans and automatically. It "generally happens within a few hours".
- Until approval, players cannot see the asset.
- The operation result carries `moderationResult.moderationState` ∈ `Unspecified | Reviewing | Rejected | Approved`.
- Malicious uploads can get games taken down or accounts terminated.
- **Never upload anything that infringes IP.** This is the reason for the licence manifest.

### Privacy [DOC]

- New Images, Decals and Meshes are **Open Use by default**, unless Asset Privacy is turned on in the Creator Dashboard. Models and packages are not affected by that setting.
- Open Use cannot be reversed.
- Your own assets always load in your own games.

### Rate limits [DOC]

| Endpoint | Limit (per API-key owner) |
|---|---|
| Create Asset (`POST /assets/v1/assets`) | **120/min** |
| Get Operation | 300/min |
| Get Asset | 600/min |
| Update Asset | 120/min |
| Asset Delivery | 1000/min |
| List asset quotas (`GET /cloud/v2/users/{id}/asset-quotas`) | 60/min |

- Undocumented limits may also apply. Handle HTTP 429 and `retry-after`, and back off exponentially.
- Upload quotas: Audio is 100/month ID-verified, 10/month otherwise. Video is 20/day for 13+ and ID-verified.
- No published quota for Image or Model uploads. Query the `asset-quotas` endpoint (filter `quotaType == RateLimitUpload`) before bulk uploads.

### Cost

- The `expectedPrice` field means some uploads can carry a fee. asphalt says video uploads need it.
- **No page I read gives a fee for Image, Mesh or Model uploads. I did not find a statement that they are free either.**
- Rule: always send `expectedPrice: 0` for Image and Model. If Roblox ever charges, the call fails with 400 instead of spending Robux. [DOC for the mechanism; the zero-fee assumption is UNVERIFIED]

---

## 4. Rendering features we can use to style the world

All of these are standard engine features. A browser mockup may legitimately imitate any of them, at roughly the strength listed.

| Feature | Facts | Mockup may imitate |
|---|---|---|
| **Lighting** | `Lighting.Technology` (Voxel, ShadowMap, Future, …) is **RobloxScriptSecurity**, so scripts cannot set it. It is "superseded by" `LightingStyle` (`Realistic` / `Soft`) and `PrioritizeLightingQuality`, both script-writable. Set `Technology=Future` in the Rojo project file (serialised). `ShadowSoftness` works only under Realistic. [DOC] | Soft sun shadows, coloured point lights near neon, ambient and outdoor-ambient tint, ColorShift_Top/Bottom rim tint. |
| **Atmosphere** | Density, Offset, Color, Decay, Glare, Haze. [DOC] | Distance haze and horizon glow in violet. |
| **Sky** | Six faces (`SkyboxBk/Dn/Ft/Lf/Rt/Up` or `…Content`), seamless on all edges. `SkyboxOrientation` can be animated cheaply on all platforms. Sun and moon size, `StarCount`, `CelestialBodiesShown`. Face resolution is **not documented**. [DOC] | A painted space skybox with planet and nebula, slowly rotating. |
| **Post-processing** | Bloom, Blur, ColorCorrection (Brightness, Contrast, Saturation, TintColor), DepthOfField, SunRays, **ColorGradingEffect** (tonemapper presets). On Lighting they apply to everyone; on the Camera, per player. Some are dropped at low quality levels. [DOC] | Bloom on neon and emissive, mild colour grade, DoF in shop and showcase views only. |
| **Neon material** | Glows with Bloom. Its texture ships with the client. [DOC] | Glowing strips, eyes and beam cores. |
| **Beam** | Textured ribbon between two Attachments. Curves, width, ColorSequence, LightEmission, texture scroll. [DOC] | **The tractor beam itself**: additive, scrolling, curved. |
| **ParticleEmitter** | Up to 400 particles/s per emitter (**100/s on mobile**). Flipbooks. LightEmission 0–1 (1 = additive). [DOC] | Sparks, dust and motes in the beam. Keep counts small. |
| **Trail** | Needs 2 Attachments. Texture modes Wrap/Stretch/Static. [DOC] | Thruster and tow trails. |
| **Highlight** | The docs say at most **255** at once on the client (PLAN 1.10 says about 31; the docs win, but keep PLAN's ≤4 rule for mobile). The first one costs up to about 1 ms of GPU on mobile; more cost little. Adding or removing one causes a geometry rebuild, so toggle `Enabled` instead. [DOC] | Selection and rarity outline on hover. |
| **SurfaceAppearance PBR** | See section 2. | Glossy painted metal, rough rubber, emissive panels. |

**A mockup must NOT show:**

- screen-space reflections or ray-traced reflections beyond what Future plus environment specular gives;
- volumetric god-rays other than SunRays;
- per-pixel refraction on mobile (Glass refraction is off on mobile [DOC]);
- more than one material per mesh;
- hair or cloth simulation;
- custom shaders (Roblox has none).

---

## 5. Mobile budgets

Official numbers are only these:

- the 20k-triangle cap;
- the texture table: 256 for about a 5-stud object, 512 for 10 studs, 1024 for 20 studs. PBR: 256 per 2×2×2-stud cube, 1024 "maximum";
- the particle rates;
- the Highlight note.

Everything else in this table is **[JUDGEMENT]** for an 8-player, mobile-first idle game with docks of robots.

| Asset | Triangles | Textures | Mesh parts |
|---|---|---|---|
| Common robot (dock instance, many on screen) | **800–2,000** | Shared palette atlas, 256–512 | 1–4 rigid pieces |
| Hero or Colossal robot (Mech Strider, thumbnail) | 3,000–6,000 | 512 (1024 only for the thumbnail rig) | ≤ 8 |
| Small prop (crate, scrap, canister) | 100–600 | Atlas | 1 |
| Station or dock module | 1,000–4,000 | Atlas or trim sheet, 512 | 1–3 |
| Skybox face | — | 1024 (not documented; my choice) | — |
| Whole visible scene on mobile | aim ≤ 150k triangles, ≤ 300 draw calls | | |

Draw-call rules [DOC: performance page]:

- Same mesh content plus identical SurfaceAppearance (or identical TextureContent, or the same material when neither exists) ⇒ **one instanced draw call**. So:
  - **upload each unique mesh once and clone it**, never per-scene;
  - give rarities and variants **the same textures and tint them with `Color`**;
  - avoid many unique textures.
- Decals, textures and particles batch badly. Keep them sparse.
- Transparency overdraw is costly. Avoid stacked translucent shells (this matters for the Epic ForceField and Echo looks).
- Use `RenderFidelity=Automatic` (or `Performance`), not `Precise`.
- Turn off `CastShadow` on small or moving parts.
- Below quality level 4, shadows switch off automatically.
- `Model.LevelOfDetail = SLIM` with StreamingEnabled gives automatic far LODs.
- Collision: Default and Precise fidelity use a lot of memory. **Art meshes should be `CanCollide=false`, `CanQuery=false`, `CollisionFidelity=Box`, with a primitive hitbox part.** [DOC + JUDGEMENT]
- Skinned meshes are costly to move. Prefer rigid pieces animated with `BulkMoveTo` or Motor6D `Transform` (PLAN 1.10 already says this). [DOC]

---

## 6. Repo-to-asset-ID tools (Rojo / roblox-ts)

| Tool | Status, Dec 2026 | Fit |
|---|---|---|
| **asphalt** (jackTabsCode/asphalt, MIT) | Active: v2.0.2 on 2026-07-07, last push 2026-07-28. [REPO] | **Recommended.** Syncs images, audio, video, animations, rbxm models and fbx/gltf/glb through Open Cloud. Writes a committed `asphalt.lock.toml` (hash → ID). **Generates TypeScript** definitions for roblox-ts. `--dry-run` exits non-zero when hashes change, which suits CI. Alpha-bleeds images and converts SVG to PNG. Its README warns that 3D models get no import settings. |
| **Tarmac** (Roblox/tarmac, MIT) | Latest release v0.8.2 on 2025-01-31, last push 2025-07. Not archived. [REPO] | Older image-focused resource compiler. asphalt calls itself "a modern alternative". Do not start new work on it. I did not read its model-support details. |
| **rbxcloud** (Sleitnick/rbxcloud, MIT) | v0.17.0 on 2025-03-23, no pushes since. [REPO] | General Open Cloud CLI and Rust library. Usable for one-off calls. I did not check whether it supports Model uploads. Not maintained in 2026. |
| **Rojo** 7.7.1 (2026-10-02), **roblox-ts** (pushed 2026-12-01), **Lune** (pushed 2026-11-30), **rbx-dom** (pushed 2026-11-18) | Active. [REPO] | Rojo builds the place: Lighting properties, Sky, post-effects, and any serialisable property. Lune can parse downloaded `.rbxm` for Path B. |

**Recommended pipeline [JUDGEMENT]:**

1. `art/out/<family>/*.glb` and `art/out/tex/*.png` go into `asphalt.toml` inputs.
2. `asphalt sync` (manual `assets.yml` with the `ASSETS` key, scope `asset:read` + `asset:write`; the creator must equal the universe owner) produces `asphalt.lock.toml` and a generated `assets.d.ts`/`.luau`.
3. A server bootstrap calls `LoadAssetAsync` on each model ID, applies `TextureID` or `CreateSurfaceAppearanceAsync` from the image IDs, and caches templates. It falls back to primitive bots on failure.
4. PLAN 3.5's own `assets.json` manifest can be replaced by the asphalt lockfile, or the two can be kept in step.

---

## Verify on first upload (one test glb on Haulbeam-TEST, before any bulk work)

1. Upload one small glb with 2 primitives, vertex colours and one embedded texture. Record:
   - the operation result;
   - the time until `Approved`;
   - whether any fee or `expectedPrice` error appears.
2. Call `LoadAssetAsync(id)` in a TEST server (Open Cloud Luau Execution smoke test). Record:
   - hierarchy (`Model > Model > MeshPart×2`?) and `_Node` names;
   - **scale** (metres vs studs; does 1 Blender metre become 1 stud?);
   - pivot and orientation (+Y up, −Z forward?);
   - whether vertex colours render;
   - whether the embedded texture came through (expect not);
   - `MeshPart.MeshId` read back, for Path B.
3. Confirm that `CreateSurfaceAppearanceAsync` with uploaded Image IDs, created on the server, replicates and renders on a client.
4. Try Asset Delivery download and parse with Lune (Path B).
5. Check `GetAssetIdsForPackageAsync(modelId)` output.
6. Upload a 25k-triangle mesh. Confirm whether it is decimated or rejected.

---

## First upload results (2026-12-07)

Run on Haulbeam-TEST with the `ASSETS` key, by `smoke/asset-probe.luau` (Open Cloud Luau Execution, two runs) and
`scripts/assets-sync.sh`. Tag **[TESTED]** means we saw it happen on our account. The test model was
`scuttler_rustback.glb`: 4 mesh objects, vertex colours (`COLOR_0`), no embedded texture.

**Decision: Path A works. The game loads meshes with `LoadAssetAsync`; the primitive builder stays as the fallback.**

| Check | Result |
|---|---|
| Upload a `.glb` as `Model` | [TESTED] Works through `POST /assets/v1/assets` with `expectedPrice: 0`, and through asphalt 2.0.2 (`asphalt sync --expected-price 0 cloud`). No fee and no price error on 14 Models and 9 Images. |
| Time to `Approved` | [TESTED] `dock_platform.glb` read `Approved` 8 s after upload; all 23 slice-1b uploads read `Approved` when polled right after the batch finished (under 2 minutes after it started). A larger or flagged file may take longer; the fallback covers that. |
| `AssetService:LoadAssetAsync(id)` | [TESTED] Works in a server context (1.2 s cold). `InsertService:LoadAsset` returns the same tree. |
| Hierarchy | [TESTED] `Model 'Model'` > `Model '<upload displayName>'` > one wrapper Model per glTF node > one `MeshPart` per node. The MeshPart is named after the glTF **mesh** and the wrapper after the **node**, with `_Node` added only when the two names are the same: robots (mesh named like the node) arrive as `Model 'glow_eyes_Node'` > `MeshPart 'glow_eyes'`, props and environment (mesh `<node>_mesh`) as `Model 'glow_ring'` > `MeshPart 'glow_ring_mesh'` (checked on all 18 slice-3 models). `AssetLoader` matches a MeshPart by its own name, else by its wrapper's name without `_Node`, and renames it to the node name. Walk descendants; never look up by fixed depth. |
| Scale | [TESTED] **1 Blender metre = 1 stud.** Part sizes match the `.glb` bounds to 3 decimals (3.059 x 2.500 x 3.127). |
| Pivot | [TESTED] The inner Model's pivot is the `.glb` origin (base centre). The outer wrapper's pivot is its bounding-box centre. Use the inner Model's pivot. |
| Facing | [TESTED] **Turned 180° about Y.** The eyes sit at z = -0.26 in the `.glb` and at z = +0.26 in Roblox (x is negated too, so it is a rotation, not a mirror). The `.glb` front (-Z) arrives facing +Z. `AssetLoader` corrects this once per template with a 180° yaw, so templates face -Z (a CFrame's LookVector). The restyle scripts are unchanged, so no `.glb` hash changes. |
| Materials and colours | [TESTED] The glTF materials are dropped: every MeshPart arrives as `Plastic`, colour `#A3A2A5`. `AssetLoader` sets Material and Color per part from `src/shared/generated/art.ts`, which `tools/artgen.ts` reads out of each `.glb` (node -> HB_ slot and colour). |
| Vertex colours | **UNVERIFIED.** Only an EditableMesh exposes them to a script, and the EditableMesh API is off for the experience ("Go to the Security Tab in Experience Settings to enable this API"). Asset Delivery download (Path B parse) returned 403 "Scope not authorized" (the `ASSETS` key has no `legacy-asset:manage`). Check by eye in the Windows play test. If they do not render, the look falls back to flat slot colour plus lighting (bible 3.2). |
| Embedded texture | **Not run.** The test `.glb` has no image. None of our `.glb` files carry images or UVs, so it does not matter for v1. |
| `MeshPart.MeshId` / `MeshContent` | [TESTED] Readable from a script (`rbxassetid://...`), one mesh id per part. `AssetService:CreateMeshPartAsync(part.MeshContent)` builds a MeshPart of the same size. So Path B (mesh ids without `LoadAssetAsync`) is possible if ever needed. |
| `CreateSurfaceAppearanceAsync` | [TESTED] **Refuses uploaded image ids.** With `Content.fromUri("rbxassetid://<Image>")` it fails: "MetalnessMap value should be an EditableImage Content"; with a plain string: "ColorMap value should be an EditableImage Content". It works with EditableImage content, but the EditableImage API is off and its content does not replicate. **So environment PBR through SurfaceAppearance is not used.** |
| `MeshPart.TextureID` | [TESTED] Script-writable with an uploaded Image id. Colour only, and it needs UVs; none of our meshes have `TEXCOORD_0`. |
| `MaterialVariant` maps | [TESTED] Not writable from a script ("lacking capability Plugin"). Whether Rojo can write them into the place file is UNVERIFIED. |
| Surfaces in slice 1b | Tiled `Texture` objects with the uploaded colour maps (`deck_tread_color`, `hull_plating_color`) on primitive deck Parts, tinted by `Texture.Color3`; flat zone colour when an id is missing. Normal, roughness and metal maps are not uploaded until a path that can use them exists (a MaterialVariant written by Rojo is the candidate). |
| `GetAssetIdsForPackageAsync(modelId)` | [TESTED] HTTP 404. An uploaded Model is not a package. |
| Client replication | **Not run** (a Luau Execution task has no client). Template MeshParts in ReplicatedStorage replicate like any instance; confirm by eye in the Windows play test. |
| 25k-triangle upload | **Not run.** Every shipped mesh is under 7,000 triangles. |
| asphalt | [TESTED] Installs through Rokit (`jackTabsCode/asphalt@2.0.2`). Sends `expectedPrice` when given `--expected-price 0` (read in its source: `src/web_api.rs`). Backs off on 429. Does not read quotas, so `scripts/assets-sync.sh` reads `GET /cloud/v2/users/{id}/asset-quotas` first (it works with the `ASSETS` key; Image and Model have no upload quota listed). Its lockfile maps a blake3 content hash to an id; its Luau codegen maps the file path to `rbxassetid://id`, which `tools/artgen.ts` reads. |

## Rules for artists (checklist)

- [ ] **Format:** export `.glb` (glTF binary), +Y up. One file per robot, prop or module. No `.obj`. Keep the `.blend` source in `art/src/`.
- [ ] **One material per mesh piece.** Every material slot becomes its own MeshPart and draw call. Prefer **one shared palette atlas** (or vertex colours) for the whole game, so pieces instance.
- [ ] **Triangles:** at most 20,000 per mesh (hard cap). Budgets: common robot 800–2,000; hero 3,000–6,000; prop 100–600; module 1,000–4,000.
- [ ] **Rigid, not skinned,** unless there is a strong reason. Split moving parts (legs, rings, tool) into separate objects named for the code that animates them. If skinned: at most 4 influences per vertex, joints at scale 1 and rotation 0, root at the origin, one animation.
- [ ] **UVs:** one UV set, inside 0–1, overlaps allowed.
- [ ] **Textures:** PNG, power of two, **≤ 1024 and normally 256–512.** Export them as separate files. Do not rely on textures embedded in the glb. They are uploaded as `Image`.
- [ ] **PBR: yes, sparingly.** ColorMap (RGB), Normal (**OpenGL**, tangent space), Roughness, Metalness and EmissiveMask (8-bit grey, red channel read). Prefer one shared PBR set per family and **tint rarities with `Color`**. No unique texture per variant.
- [ ] **Glow:** neon accents are either separate pieces (Neon material) or an emissive mask. Never bake glow or bloom into the albedo.
- [ ] **No baked lighting or AO that fights Roblox lighting.** A light AO in the albedo is fine. No baked shadows on the ground.
- [ ] **Pivot** at the base centre on the ground. Real scale: 1 m = 1 stud until the first-upload test says otherwise.
- [ ] **Collision:** art meshes are visual only. Gameplay uses primitive hitboxes.
- [ ] **Naming:** `family_variant_piece` in lower snake case, for example `scuttler_a_body`, `scuttler_a_leg`, `prop_crate_small`. Textures: `<set>_color.png`, `_normal.png`, `_rough.png`, `_metal.png`, `_emit.png`. Node names differ from mesh names (avoids `_Node` suffixes).
- [ ] **Licence:** every vendor source is recorded in `art/assets.json` and `art/ASSETS.md` before an output file is committed.
- [ ] **Silhouette first:** robots must stay readable at about 40 px on a phone screen. Check the contact sheet.
