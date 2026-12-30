# Default Garments

Ready-made CLO garment packages (`.zpac`) that the VTO pipeline drapes on
every avatar. These are the counterpart to `../default_panels/`, not a
replacement for it:

| Folder                | Format      | What the pipeline does with it              |
|-----------------------|-------------|---------------------------------------------|
| `../default_panels/`  | 4 × `.dxf`  | Imports flat panels, arranges, sews 10 seams |
| `default_garments/`   | 1 × `.zpac` | Imports once — already sewn and arranged     |

## Why `.zpac` needs no panels, no edge manifest and no seams

A `.zpac` is CLO's native garment package. Unzip one and you find:

```
MV2 Loose Pants.pac     ← patterns, sewing lines, fabrics  (opaque CLO binary)
MV2 Loose Pants.pos     ← 3D arrangement on the body
MV2 Loose Pants_0.btn   ← buttons
MV2 Loose Pants_0.bth   ← buttonholes
*.png / *.jpg           ← fabric, zipper and trim textures
clofiles.json           ← manifest of the above
```

The `.pac` payload is proprietary and only CLO can read it, so there is no
offline path to DXF panels and no `edge_manifest.json` to maintain. Seams,
arrangement points and fabrics are restored by CLO on import. That is the
whole point of using this format for garments we did not author ourselves.

## Current contents

```
bottomwear/MV2_Loose_Pants_no_logo.zpac    Loose trousers, default bottomwear
```

## How the pipeline loads it

`step_09b_import_bottomwear.py` runs **after** seam creation and **before**
simulation, calling `POST /import-zpac` on the CLO REST plugin. The plugin
calls `IMPORT_API->ImportZpac()` with:

- `ImportObjectType = 2` — Garment. The SDK default is `0`, which means
  Avatar, and would make CLO try to read trousers as a body.
- `bAdd = true` — add to the scene. The SDK default is `false`, which
  **replaces** the garment already there, i.e. deletes the t-shirt.
- an explicit option struct — passing one is what suppresses CLO's modal
  import dialog. Omit it and a headless run blocks forever on a dialog.

Order matters. Steps 5–9 wire the t-shirt's seams by pattern index, so the
trousers' patterns must not enter the index space until that wiring is done.

## Adding another garment

1. In CLO, open or build the garment, fit it on a base avatar, then
   `File → Export → ZPac`.
2. Drop the file in the folder for its category (`bottomwear/`, and create
   `topwear/`, `footwear/` … as needed).
3. Point the pipeline at it with `--bottomwear-zpac <path>`, or make it the
   default by giving it the name resolved in `helpers.resolve_bottomwear()`.

## Not committed

`.zpac` files are multi-megabyte binaries and are gitignored, exactly as the
`.dxf` panels, `.avt` avatars and `.zprj` projects already are. The folders,
this README and the `.gitkeep` files are tracked; the assets are not. Fetch
them from the team asset store when setting up a new machine.
