"""Step 3b: Snapshot the avatar's pose, before anything can disturb it.

Importing a .zpac re-poses the avatar. The package's .pos member carries
Avatar/Pose/skeleton data and CLO applies it on import, so a body that went in
A-pose comes out arms-down. That is destructive at step 9b, because steps 4-9
have by then arranged and sewn the t-shirt against the pose the avatar had at
the time, and the garment ends up draping over a shape it was never fitted to.

Measured, not assumed: a controlled A/B on one avatar and one set of panels,
differing only by --no-bottomwear, held A-pose without the package and dropped
to arms-down with it. The obvious lever, the SDK's bSizeAndPoseFromAvatar, was
then tried and made no difference, so CLO applies the skeleton regardless.

That leaves snapshot-and-restore: capture here, put it back in step 9c.

Non-blocking. ExportPose lives in the same EXPORT_API family as ExportAVT,
which has raised hardware exceptions on this plugin before, so it is SEH
guarded on the plugin side and a failure here only costs the restore, which
then falls back to a stock CLO preset.
"""

from __future__ import annotations

from .helpers import print_result

POSE_DRAIN_TIMEOUT = 60


def run(ctx) -> bool:
    print("\n[3b] Capturing avatar pose ...")

    if ctx.skip_bottomwear or ctx.bottomwear_path is None:
        print("  [SKIP] No bottomwear this run — nothing will disturb the pose.")
        return True

    if ctx.bottomwear_adopt_pose:
        print("  [SKIP] bottomwear_adopt_pose=True — the package's pose is wanted.")
        return True

    # Asked for directly rather than read off ctx: sdk_capabilities is not
    # populated until step 5, which runs after this one, so the usual lookup
    # would silently find an empty dict and check nothing.
    caps = ctx.client.get_capabilities()
    if isinstance(caps, dict) and caps.get("success") and not caps.get("has_pose_capture", False):
        print(
            f"  [SKIP] Plugin v{caps.get('plugin_version', '?')} has no /export-pose "
            "route — step 9c will fall back to a CLO preset pose."
        )
        return True

    pose_path = ctx.output_dir / "avatar_pose.pos"
    print(f"  pose file : {pose_path}")

    ok = print_result(ctx.client.export_pose(str(pose_path)), "export_pose")
    if ok:
        try:
            ctx.client.wait_for_queue(timeout=POSE_DRAIN_TIMEOUT)
        except Exception as exc:
            print(f"  [WARN] pose export drain timed out: {exc}")

    # The queued command reporting success is not proof a file was written.
    if pose_path.exists() and pose_path.stat().st_size > 0:
        ctx.captured_pose_path = pose_path
        print(f"  [OK] Pose captured — {pose_path.stat().st_size} bytes.")
    else:
        ctx.captured_pose_path = None
        print("  [WARN] No pose file written — step 9c will fall back to a preset.")

    return True
