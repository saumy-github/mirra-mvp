"""Step 9b: Import the default bottomwear garment package (.zpac).

Runs between seam creation (step 9) and simulation (step 10), so the avatar
goes into the physics solve wearing both halves of an outfit rather than a
t-shirt alone.

Why a .zpac rather than DXF panels
----------------------------------
The t-shirt reaches CLO as four flat DXF panels, which steps 4-9 then have to
import, verify, arrange on the body and sew with ten explicit seams. A .zpac
is CLO's own garment package: the patterns, their sewing lines, their 3D
arrangement and their fabrics are all inside it, and CLO restores the lot on
import. There is no edge manifest to maintain and no seam map to get wrong,
which is the only practical way to wear a garment we did not author.

Why before the t-shirt rather than after its seams
--------------------------------------------------
This used to run after seam creation, to keep the .zpac's patterns out of the
index space steps 5-9 address the t-shirt by. That protected the indices but
broke the garment: defining seams does not assemble anything, the simulation
does, and importing a .zpac is itself enough to make CLO settle the cloth. The
t-shirt was therefore being pulled together while the package held the avatar
arms-down, and correcting the pose afterwards lifted the arms out of sleeves
that had already closed up, leaving them hanging above the arms.

So the package loads first, the pose is corrected immediately after, and the
body is not touched again before the solve. The index shift is handled where it
belongs: step 4 records each panel's real index as it imports, and steps 5-6
read that mapping instead of assuming the t-shirt starts at index 0.

Non-blocking by design
----------------------
Every failure path returns True. A missing or unloadable trousers package
should cost the run its trousers, not the t-shirt, the simulation and the GLB
behind it. The outcome is recorded on the context either way, so a bare-legged
avatar is visible in run_report.json instead of being a mystery.
"""

from __future__ import annotations

from pathlib import Path

from .helpers import print_result

# Seconds to wait for CLO to drain the queued import-zpac command.
#
# Matches step 4's budget rather than the client's 30s default. A .zpac is
# a few megabytes of patterns, sewing lines and up to a few dozen textures,
# all decompressed and rebuilt on CLO's main thread, so it is comfortably
# slower than one DXF panel. Waiting too long is harmless here; giving up
# early is not, because the import keeps running inside CLO and lands in the
# scene after the step has already reported failure.
IMPORT_DRAIN_TIMEOUT = 180


def _skip(ctx, reason: str) -> bool:
    """Record why no bottomwear was worn and let the pipeline continue."""
    print(f"  [SKIP] {reason}")
    print("         Continuing without bottomwear — the avatar will be bare-legged.")
    ctx.bottomwear_loaded = False
    ctx.bottomwear_skip_reason = reason
    return True


def run(ctx) -> bool:
    print("\n[9b] Importing bottomwear garment package ...")

    if getattr(ctx, "skip_bottomwear", False):
        return _skip(ctx, "skip_bottomwear=True — disabled for this run.")

    zpac_path = getattr(ctx, "bottomwear_path", None)
    if zpac_path is None:
        return _skip(
            ctx,
            "No bottomwear .zpac found. Expected "
            "clo_vto/default_garments/bottomwear/ to hold one — see that "
            "folder's README; .zpac assets are gitignored and fetched separately.",
        )

    zpac_path = Path(zpac_path)
    if not zpac_path.exists():
        return _skip(ctx, f"Bottomwear package not found on disk: {zpac_path}")

    size_mb = zpac_path.stat().st_size / (1024 * 1024)
    print(f"  package : {zpac_path}")
    print(f"  size    : {size_mb:.1f} MB")

    # An older plugin has no /import-zpac route at all. Without this check the
    # POST fails with a bare HTTP error that reads like a broken garment rather
    # than a DLL that predates the feature.
    # Asked for directly rather than read off ctx: sdk_capabilities is filled
    # in by step 5, which now runs after this one, so the usual lookup would
    # find an empty dict and check nothing.
    caps = ctx.client.get_capabilities()
    if isinstance(caps, dict) and caps.get("success") and not caps.get("has_zpac_import", False):
        return _skip(
            ctx,
            f"Installed plugin v{caps.get('plugin_version', '?')} has no "
            "/import-zpac route. Rebuild and reinstall the CLO REST plugin "
            "(clo_workspace/build_plugin.py), then restart CLO.",
        )

    before = ctx.client.get_pattern_count()
    before_count = int(before.get("count", 0)) if before.get("success", True) else 0
    print(f"  Patterns before import: {before_count}")

    # add=True is the whole reason this is safe to run after step 9. The SDK's
    # own default replaces the current garment, which here would delete the
    # t-shirt the pipeline just finished sewing.
    # adopt_pose=False keeps the avatar in the pose the t-shirt was sewn
    # against. See PipelineContext.bottomwear_adopt_pose for the measurement.
    adopt_pose = bool(getattr(ctx, "bottomwear_adopt_pose", False))
    print(f"  adopt avatar pose from package: {adopt_pose}")
    queued_ok = print_result(
        ctx.client.import_zpac(
            str(zpac_path), add=True, size_and_pose_from_avatar=adopt_pose
        ),
        zpac_path.name,
    )
    if not queued_ok:
        return _skip(ctx, "CLO plugin rejected the import-zpac command.")

    try:
        ctx.client.wait_for_queue(timeout=IMPORT_DRAIN_TIMEOUT)
    except Exception as exc:
        print(f"  [WARN] import-zpac drain timed out: {exc}")
        print("         Checking the pattern count anyway — CLO may have finished.")

    after = ctx.client.get_pattern_count()
    after_count = int(after.get("count", 0)) if after.get("success", True) else before_count
    print(f"  Patterns after import : {after_count}")

    # The pattern count is the only honest check available. CLO reports the
    # queued command as successful whether or not the package actually produced
    # geometry, so an unchanged count means nothing arrived regardless of what
    # the result line said.
    #
    # Deliberately no retry here, unlike step 4's. There it is a recovery; here
    # it is a hazard — if the first import did land and merely reported late,
    # a retry dresses the avatar in two overlapping pairs of trousers that the
    # solver then has to resolve against each other.
    gained = after_count - before_count
    if gained <= 0:
        return _skip(
            ctx,
            "Pattern count did not change after import — the package produced "
            "no geometry. Check the CLO window for an import dialog, and the "
            "plugin trace log for the import-zpac BEGIN/END pair.",
        )

    print(f"  [OK] Bottomwear loaded — {gained} pattern pieces added.")
    ctx.bottomwear_loaded = True
    ctx.bottomwear_skip_reason = ""
    ctx.bottomwear_pattern_count = gained
    return True
