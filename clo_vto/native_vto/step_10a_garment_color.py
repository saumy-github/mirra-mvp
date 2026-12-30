"""Step 10a: Force every garment in the scene to one colour.

Runs after the solve (step_10_simulate) and before the project is saved and
exported, so both the .zprj and the GLB carry the colour.

Why after simulation rather than before
---------------------------------------
Colour is a material property, not geometry: nothing about it changes how the
cloth falls, so re-solving afterwards is unnecessary. Running it here also
means one pass over whatever is actually in the scene, instead of step 8's
problem of knowing each piece's name and provenance in advance. Step 8 colours
the four t-shirt panels it imported by name, from colours extracted during
product ingestion; it has no way to reach the trousers, which arrive later and
bring their own fabrics from inside the .zpac.

What this reaches, and what it does not
---------------------------------------
The plugin resolves a pattern to its fabric via GetFabricIndexForPattern, so
every pattern piece in the scene is covered — t-shirt panels and the .zpac's
pieces alike. Several patterns usually share one fabric, so some pieces are set
more than once; that is harmless and cheaper than asking CLO which fabric each
piece uses.

Trims are not patterns. Buttons, buttonholes and zipper hardware live outside
the pattern index space, so they keep the colours the package shipped with. For
black trousers that reads correctly — a metal zip on black cloth — but it does
mean "everything is black" is not literally true, and the GLB will still show
Button_*, Buttonhole_* and Zipper_* in their original materials.

This step is cosmetic and never blocks the pipeline.
"""

from __future__ import annotations

from .helpers import print_result

# How long to wait for CLO to confirm the colour batch. Fabric calls are
# dispatched via PostMessage and confirmed through /fabric-status rather than
# the normal queue drain, which is why this uses wait_for_fabric.
#
# Scales with piece count: a t-shirt alone is 4 calls, a t-shirt plus the
# default trousers is 17. 20s was enough for 17 with room to spare.
FABRIC_CONFIRM_TIMEOUT = 20


def run(ctx) -> bool:
    colour = getattr(ctx, "garment_color", None)

    if colour is None:
        print("\n[10a] Garment colour override disabled — keeping per-piece colours.")
        return True

    r, g, b = colour
    print(f"\n[10a] Setting every garment piece to RGB({r}, {g}, {b}) ...")

    resp = ctx.client.get_pattern_count()
    count = int(resp.get("count", 0)) if resp.get("success", True) else 0
    if count <= 0:
        print("  [SKIP] No patterns in the scene — nothing to colour.")
        ctx.garment_color_applied = False
        return True

    print(f"  Colouring {count} pattern pieces (indices 0-{count - 1}).")

    ctx.client.reset_fabric_status()
    dispatched = 0
    for idx in range(count):
        result = ctx.client.set_fabric_color(idx, r, g, b)
        if result.get("success"):
            dispatched += 1
        else:
            # One piece refusing is not worth losing the render over; say which.
            print_result(result, f"colour pattern {idx}")

    ok = ctx.client.wait_for_fabric(timeout=FABRIC_CONFIRM_TIMEOUT)
    if not ok:
        print("  [WARN] Colour dispatch did not confirm — check /fabric-status.")
        print("         The render may show original colours.")

    print(f"  [OK] Colour dispatched to {dispatched}/{count} pieces.")
    print("       Trims (buttons, zips) keep their own materials — they are not patterns.")

    ctx.garment_color_applied = ok and dispatched > 0
    ctx.garment_color_pieces = dispatched
    return True
