"""Step 3d: Put the avatar in the pose everything will be solved in.

Runs immediately after the .zpac import, which re-poses the avatar, and before
the t-shirt is imported. From here until the solve, nothing touches the body.

Two separate problems are handled here, and it is worth keeping them apart.

1. The .zpac moves the avatar. Its .pos member carries Avatar/Pose/skeleton
   data and CLO applies it on import, so a body that went in A-pose comes out
   arms-down — under a t-shirt that steps 5-10 already arranged and sewed
   against the old pose. Measured; see step_03b_capture_pose for the A/B, and
   note that the SDK's bSizeAndPoseFromAvatar does *not* prevent it.

2. Whatever pose is set here is the one the t-shirt is arranged, sewn and
   solved against, because this runs before any panel is imported. That is the
   point of doing it here: the previous ordering corrected the pose after the
   cloth had already been pulled together, which is far too late.

The default is "captured", the avatar's own pose. It is the only pose
guaranteed to match this avatar's skeleton; the stock T-pose presets are
template poses and may not.

Modes
-----
captured  The snapshot step 3b took from this scene. The avatar's own pose.
tpose     A stock CLO T-pose preset; falls back to the snapshot if none exists.
none      Leave whatever pose the .zpac left behind.

Non-blocking: a failed pose change costs the drape, not the run.
"""

from __future__ import annotations

from pathlib import Path

from .helpers import print_result

POSE_DRAIN_TIMEOUT = 60

_CLO_PRESETS = Path("C:/Program Files/CLO Standalone OnlineAuth/Preset/Avatar")

# Stock T-poses, tried in order. Male first: both the default avatar and the
# bundled trousers are male. These are template poses, not this avatar's own,
# so a mismatched skeleton is possible — which is why "captured" remains
# reachable and why the chosen file is recorded in the run report.
TPOSE_CANDIDATES = [
    _CLO_PRESETS / "Tpose" / "MaleTemplate_Tpose.pos",
    _CLO_PRESETS / "Tpose" / "MaleJinnyTemplate_Tpose.pos",
    _CLO_PRESETS / "Tpose" / "Mixamo_Tpose.pos",
]


def _resolve_pose(ctx):
    """Return (path, description) for the pose to apply, or (None, reason)."""
    mode = (getattr(ctx, "simulation_pose", "captured") or "captured").lower()

    explicit = getattr(ctx, "simulation_pose_file", None)
    if explicit:
        path = Path(explicit)
        if path.exists():
            return path, f"explicit file ({path.name})"
        return None, f"explicit pose file not found: {path}"

    captured = getattr(ctx, "captured_pose_path", None)
    captured = Path(captured) if captured and Path(captured).exists() else None

    if mode == "none":
        return None, "simulation_pose=none — keeping the package's pose"

    if mode == "captured":
        if captured:
            return captured, "snapshot from this run (A-pose)"
        return None, "simulation_pose=captured but no snapshot was taken"

    # tpose
    for candidate in TPOSE_CANDIDATES:
        if candidate.exists():
            return candidate, f"CLO T-pose preset ({candidate.name})"

    if captured:
        return captured, "no T-pose preset on this machine — fell back to the snapshot"

    return None, "no T-pose preset and no snapshot available"


def run(ctx) -> bool:
    print("\n[3d] Setting the pose everything will be solved in ...")

    if not ctx.bottomwear_loaded and getattr(ctx, "simulation_pose", "captured") == "none":
        print("  [SKIP] Nothing disturbed the pose and no pose was requested.")
        return True

    pose_path, source = _resolve_pose(ctx)
    if pose_path is None:
        print(f"  [SKIP] {source}.")
        if ctx.bottomwear_loaded:
            print("         The avatar keeps the package's pose; the t-shirt may drape badly.")
        ctx.pose_restored = False
        ctx.restored_pose_source = source
        return True

    print(f"  mode      : {getattr(ctx, 'simulation_pose', 'captured')}")
    print(f"  pose file : {pose_path}")
    print(f"  source    : {source}")

    ok = print_result(
        # bottom_to_ground False: the avatar never left the floor, and re-dropping
        # it would move the body out from under garments already arranged on it.
        ctx.client.import_pose(str(pose_path), pose_and_translation=True, bottom_to_ground=False),
        "import_pose",
    )
    if not ok:
        print("  [WARN] CLO rejected the pose — continuing with whatever pose is set.")
        ctx.pose_restored = False
        ctx.restored_pose_source = f"FAILED: {source}"
        return True

    try:
        ctx.client.wait_for_queue(timeout=POSE_DRAIN_TIMEOUT)
    except Exception as exc:
        print(f"  [WARN] pose change drain timed out: {exc}")

    print("  [OK] Pose applied — the t-shirt will be sewn and solved in this pose.")
    ctx.pose_restored = True
    ctx.restored_pose_source = source
    return True
