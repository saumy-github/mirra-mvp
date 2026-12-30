"""Main runner for the isolated CLO-native VTO lane."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
PACKAGE_ROOT = Path(__file__).resolve().parent
DEFAULT_OUTPUT_ROOT = PACKAGE_ROOT / "output"
DEFAULT_AVT_NAME = "clo_test.avt"
DEFAULT_CSV_PATH = REPO_ROOT / "clo_avatar_generation" / "schema" / "measurement_template_unconfirmed.csv"
DEFAULT_BASE_AVATAR = REPO_ROOT / "clo_avatar_generation" / "input" / "base-1.avt"

if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


def _discover_default_avt() -> Path:
    preferred = DEFAULT_OUTPUT_ROOT / DEFAULT_AVT_NAME
    if preferred.exists():
        return preferred

    output_candidates = sorted(DEFAULT_OUTPUT_ROOT.glob("*.avt"))
    if len(output_candidates) == 1:
        return output_candidates[0]

    template_root = PACKAGE_ROOT / "avt_templates"
    template_candidates = sorted(template_root.glob("*.avt"))
    if len(template_candidates) == 1:
        return template_candidates[0]

    if DEFAULT_BASE_AVATAR.exists():
        return DEFAULT_BASE_AVATAR

    if not output_candidates and not template_candidates:
        raise FileNotFoundError(
            f"No .avt file found in {DEFAULT_OUTPUT_ROOT}, {template_root}, or {DEFAULT_BASE_AVATAR}."
        )

    if output_candidates:
        return output_candidates[0]
    return template_candidates[0]


def _default_report_path(avt_path: Path) -> Path:
    return DEFAULT_OUTPUT_ROOT / f"{avt_path.stem}__native_vto_report.json"


def main() -> int:
    parser = argparse.ArgumentParser(description="Run the isolated CLO-native VTO pipeline.")
    parser.add_argument("--avt-path", default=None)
    parser.add_argument("--csv-path", default=None)
    parser.add_argument("--patterns-dir", default=None)
    parser.add_argument("--use-default-csv", action="store_true")
    parser.add_argument("--report-path", default=None)
    parser.add_argument(
        "--use-default-panels",
        action="store_true",
        help="Use pre-built DXF panels from clo_vto/default_panels/dxf/ "
             "instead of generated panels. Decouples VTO from panel generation.",
    )
    parser.add_argument(
        "--ingestion-output-dir",
        default=None,
        help="Root of a product_ingestion run output directory (contains "
             "image_info/ and panels/). Required with --use-default-panels "
             "to locate colors.json and texture atlases.",
    )
    parser.add_argument(
        "--bottomwear-zpac",
        default=None,
        help="CLO garment package (.zpac) to wear below the waist. Defaults to "
             "the package in clo_vto/default_garments/bottomwear/. Unlike the "
             "t-shirt's DXF panels this needs no edge manifest and no seam "
             "map — a .zpac already contains its patterns, sewing lines, "
             "arrangement and fabrics.",
    )
    parser.add_argument(
        "--zpac-adopt-pose",
        action="store_true",
        help="Let the bottomwear .zpac re-pose the avatar to the pose it was "
             "fitted in. Off by default: the t-shirt is sewn in steps 4-9 "
             "against the avatar's own pose, so a package that moves the body "
             "afterwards leaves it bunched at the shoulders and sleeves.",
    )
    parser.add_argument(
        "--sim-pose",
        choices=["captured", "tpose", "none"],
        default="captured",
        help="Pose the garments are solved in, applied before the t-shirt is "
             "imported. captured (default) restores the avatar's own pose, "
             "snapshotted before the .zpac moved it. tpose forces a stock CLO "
             "T-pose. none keeps whatever pose the .zpac imposed.",
    )
    parser.add_argument(
        "--sim-pose-file",
        default=None,
        metavar="POS",
        help="An explicit .pos file to solve in, overriding --sim-pose. CLO "
             "ships presets under Preset/Avatar/Tpose and Preset/Avatar/InitPose.",
    )
    parser.add_argument(
        "--garment-color",
        default="000000",
        metavar="RRGGBB",
        help="Hex colour forced onto every garment piece after simulation. "
             "Defaults to 000000 (black). Overrides the per-panel colours "
             "step 8 extracts from product ingestion, and is the only way to "
             "colour the trousers, which bring their own fabrics from inside "
             "the .zpac. Trims (buttons, zips) keep their own materials.",
    )
    parser.add_argument(
        "--no-garment-color",
        action="store_true",
        help="Keep each piece's own colour instead of forcing one. Use this "
             "once real product colours matter more than a uniform look.",
    )
    parser.add_argument(
        "--no-bottomwear",
        action="store_true",
        help="Run the t-shirt alone, leaving the avatar bare-legged. Useful "
             "when bisecting a simulation problem, since the trousers roughly "
             "double the geometry the solver has to resolve.",
    )
    # Run identity — decides the output directory. Given explicitly rather
    # than derived from paths; path-sniffing is how avatar discovery got loose.
    parser.add_argument("--user-id", default=None, help="For example u_011.")
    parser.add_argument("--cloth-id", default=None, help="For example c_001.")
    parser.add_argument("--size-id", default=None, help="For example s_001.")
    # Strict modes exist on create_context but had no way in until now.
    parser.add_argument(
        "--strict-seams",
        action="store_true",
        help="Abort instead of falling back to DEFAULT_SEAMS when the edge manifest is missing.",
    )
    parser.add_argument(
        "--strict-dxf-units",
        action="store_true",
        help="Abort when DXF units cannot be determined instead of assuming scale 1.0.",
    )
    parser.add_argument(
        "--strict-seam-hash",
        action="store_true",
        help="Require a non-empty geometry hash baseline in step 9.",
    )
    args = parser.parse_args()

    from clo_vto.native_vto.pipeline import run_pipeline

    avt_path = Path(args.avt_path) if args.avt_path else _discover_default_avt()

    csv_path = None
    if args.csv_path:
        csv_path = str(Path(args.csv_path))
    elif args.use_default_csv and DEFAULT_CSV_PATH.exists():
        csv_path = str(DEFAULT_CSV_PATH)

    report_path = args.report_path or str(_default_report_path(avt_path))

    garment_color = None
    if not args.no_garment_color:
        raw = args.garment_color.strip().lstrip("#")
        if len(raw) != 6:
            parser.error(f"--garment-color expects RRGGBB hex, got {args.garment_color!r}")
        try:
            garment_color = tuple(int(raw[i:i + 2], 16) for i in (0, 2, 4))
        except ValueError:
            parser.error(f"--garment-color is not valid hex: {args.garment_color!r}")

    ok = run_pipeline(
        avatar_path=str(avt_path),
        patterns_dir=str(Path(args.patterns_dir)) if args.patterns_dir else None,
        csv_path=csv_path,
        report_path=report_path,
        use_default_panels=args.use_default_panels,
        ingestion_output_dir=args.ingestion_output_dir,
        user_id=args.user_id,
        cloth_id=args.cloth_id,
        size_id=args.size_id,
        garment_color=garment_color,
        bottomwear_path=args.bottomwear_zpac,
        bottomwear_adopt_pose=args.zpac_adopt_pose,
        simulation_pose=args.sim_pose,
        simulation_pose_file=args.sim_pose_file,
        skip_bottomwear=args.no_bottomwear,
        allow_seam_fallback=not args.strict_seams,
        strict_dxf_units=args.strict_dxf_units,
        strict_seam_hash=args.strict_seam_hash,
    )
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
