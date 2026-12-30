"""Pipeline context object and initializer."""

import json
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

workspace_root = Path(__file__).resolve().parents[2]
package_root = Path(__file__).resolve().parents[1]
if str(workspace_root) not in sys.path:
    sys.path.insert(0, str(workspace_root))

from .client import CLORestClient
from .helpers import resolve_bottomwear, resolve_patterns_dir
from .avatar_resolution import describe as describe_avatar_resolution
from .logging_setup import ensure_utf8_stdout
from .avatar_resolution import resolve_avatar
from .run_manifest import build_vto_run_id, get_next_vto_run_dir
from .seams import DEFAULT_SEAMS, SeamManifestError, load_seams_from_manifest

# Used when a caller supplies no run identity — CLI debugging, mostly. Keeps
# such runs out of the real per-user tree instead of colliding with it.
FALLBACK_USER_ID = "u_adhoc"
FALLBACK_CLOTH_ID = "c_adhoc"
FALLBACK_SIZE_ID = "s_adhoc"


@dataclass
class PipelineContext:
    """Mutable context shared by all step modules."""

    client: CLORestClient
    workspace_root: Path
    avatar_path: Path
    patterns_dir: Path
    output_dir: Path
    project_dir: Path
    pattern_files: list[str]
    seams: list[dict]
    using_default_seams: bool = True
    avatar_loaded: bool = False
    loaded_patterns: int = 0
    slots: list[dict] = field(default_factory=list)
    slot_map: dict[str, int] = field(default_factory=dict)
    imported_files: list[str] = field(default_factory=list)
    imported_pattern_names: list[str] = field(default_factory=list)
    edge_ok: bool = False
    slot_ok: bool = False
    arrangement_ok: bool = False
    ready_for_sewing: bool = False
    expected_pattern_count: int = 4
    imported_pieces: list[str] = field(default_factory=list)
    piece_to_index: dict[str, int] = field(default_factory=dict)
    index_to_piece: dict[int, str] = field(default_factory=dict)
    pattern_import_scale: float = 1.0
    pattern_import_scales: dict[str, float] = field(default_factory=dict)
    pattern_hashes: dict[str, str] = field(default_factory=dict)
    pattern_geometry_hash: str = ""
    scale_metrics: dict = field(default_factory=dict)
    slot_candidates: dict[str, list[dict]] = field(default_factory=dict)
    slot_fallback_mode: str = ""
    edge_counts: dict[str, int] = field(default_factory=dict)
    edge_sources: dict[str, str] = field(default_factory=dict)
    sdk_capabilities: dict = field(default_factory=dict)
    avatar_debug: dict = field(default_factory=dict)
    import_scale_debug: dict = field(default_factory=dict)
    slot_diagnostics: list[dict] = field(default_factory=list)
    seam_results: list[dict] = field(default_factory=list)
    step_results: list[dict] = field(default_factory=list)
    # Edge manifest loaded from panels_dir/../edge_manifest.json
    edge_manifest: dict = field(default_factory=dict)
    # P07: When True, step_09 requires a non-empty geometry hash baseline and
    # aborts if missing.  False = warn-only (default for backward compat).
    strict_seam_hash: bool = False
    # P10: When True, step_04 aborts if DXF units cannot be determined.
    # False = fall back to scale 1.0 with a warning (default for backward compat).
    strict_dxf_units: bool = False
    # Texture pipeline paths (resolved from ingestion output).
    # step_08 falls back to deriving these from patterns_dir if not set.
    colors_json_path: Optional[Path] = None
    textures_dir: Optional[Path] = None
    graphic_diffuse_path: Optional[Path] = None
    # Default panels mode — decouples VTO from panel generation.
    # When True, patterns_dir points at clo_vto/default_panels/dxf/ and
    # texture paths are resolved from ingestion_output_dir instead.
    use_default_panels: bool = False
    default_panels_dir: Optional[Path] = None
    ingestion_output_dir: Optional[Path] = None
    # Phase 2: GLB post-processing paths.
    # glb_path is set by step_11 after CLO exports; step_12 reads it.
    # textured_glb_path is set by step_12 after texture injection.
    # skip_glb_postprocess=True disables step_12 entirely.
    glb_path: Optional[Path] = None
    textured_glb_path: Optional[Path] = None
    # Set by step_13 once hair opacity is composed in. Left unset on every failure path,
    # so a cosmetic problem falls back to step_12's output instead of losing the try-on.
    final_glb_path: Optional[Path] = None
    skip_glb_postprocess: bool = False
    # Run identity. output_dir is <output>/<user>/<cloth>/<size>/<NNN>/.
    user_id: str = FALLBACK_USER_ID
    cloth_id: str = FALLBACK_CLOTH_ID
    size_id: str = FALLBACK_SIZE_ID
    run_number: int = 0
    run_id: str = ""
    # How avatar_path was chosen, from avatar_resolution.resolve_avatar(). Recorded so a
    # run that silently fell back to the stock template is visible in the run output
    # rather than only in the console.
    avatar_resolution: dict = field(default_factory=dict)
    # Set by step_10b once the project is saved.
    zprj_path: Optional[Path] = None
    project_avatars: list[str] = field(default_factory=list)
    # Bottomwear — a CLO garment package (.zpac) imported by step_03c,
    # before the t-shirt exists, so the avatar is dressed rather than
    # bare-legged. None means no package was resolved, which skips the step
    # instead of failing the run.
    bottomwear_path: Optional[Path] = None
    skip_bottomwear: bool = False
    # Let the .zpac re-pose the avatar to the pose it was fitted in.
    # Off, because it is destructive mid-pipeline: the t-shirt is arranged
    # and sewn in steps 4-9 against the avatar's own pose, and a package
    # imported afterwards that moves the body leaves that garment draping
    # over a shape it was never fitted to. Measured: with this on, the
    # avatar dropped from A-pose to arms-down and the t-shirt bunched at
    # the shoulders and sleeve caps.
    bottomwear_adopt_pose: bool = False
    # Pose snapshot taken by step_03b and reapplied by step_03d, undoing the
    # re-posing that importing a .zpac performs. None means the snapshot
    # could not be made and step_03d falls back to a stock CLO preset.
    captured_pose_path: Optional[Path] = None
    pose_restored: bool = False
    restored_pose_source: str = ""
    # Which pose the garments are solved in, applied by step_03d.
    # "captured" by default: the avatar's own pose, snapshotted by step 3b
    # before the .zpac moved it. Restoring it before the t-shirt is even
    # imported means the panels are arranged, sewn and solved against the
    # pose the avatar keeps, and nothing moves the body afterwards.
    # "tpose" forces a stock CLO T-pose; "none" keeps the package's pose.
    simulation_pose: str = "captured"
    simulation_pose_file: Optional[Path] = None
    bottomwear_loaded: bool = False
    bottomwear_pattern_count: int = 0
    # Why the avatar ended up without trousers, when it did. Carried into
    # run_report.json so a bare-legged render is explained there rather than
    # only in a console nobody kept.
    bottomwear_skip_reason: str = ""
    # Garment colour override, applied by step_10a after the solve. (r, g, b),
    # 0-255, or None to keep whatever colour each piece already carries.
    # Reaches every pattern piece in the scene, which is how the trousers get
    # coloured at all: they arrive from inside the .zpac with their own
    # fabrics, long after step 8 has finished naming t-shirt panels.
    garment_color: Optional[tuple[int, int, int]] = None
    garment_color_applied: bool = False
    garment_color_pieces: int = 0


def _load_manifest(patterns_dir: Path) -> dict:
    """Try to load edge_manifest.json from the panels directory.

    patterns_dir is typically …/panels/dxf; the manifest lives one level up
    at …/panels/edge_manifest.json.
    """
    manifest_path = patterns_dir.parent / "edge_manifest.json"
    if not manifest_path.exists():
        return {}
    try:
        return json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _discover_default_native_avatar() -> Path:
    """Deprecated: globbed a shared directory and was user-agnostic.

    It could hand a shopper another user's avatar, which with real faces on those avatars
    is a privacy incident rather than a mix-up. `avatar_resolution.resolve_avatar()`
    replaced it on the live path; this remains only so that an old caller fails loudly
    instead of silently picking a stranger's face.

    See `.agent/clo-avatar-vto/avatar-personalization-split-decision-26_10_28.md` Part 8.
    """
    raise RuntimeError(
        "_discover_default_native_avatar() is retired - it globbed clo_vto/output/*.avt and "
        "was user-agnostic. Pass user_id (or an explicit avatar_path) to create_context(), "
        "which resolves through avatar_resolution.resolve_avatar()."
    )


_DEFAULT_PANELS_DIR = Path(__file__).resolve().parents[1] / "default_panels"


def create_context(
    seam_map=None,
    avatar_path: Optional[Path | str] = None,
    patterns_dir: Optional[Path | str] = None,
    allow_seam_fallback: bool = True,
    strict_seam_hash: bool = False,
    strict_dxf_units: bool = False,
    use_default_panels: bool = False,
    ingestion_output_dir: Optional[Path | str] = None,
    user_id: Optional[str] = None,
    cloth_id: Optional[str] = None,
    size_id: Optional[str] = None,
    bottomwear_path: Optional[Path | str] = None,
    skip_bottomwear: bool = False,
    bottomwear_adopt_pose: bool = False,
    simulation_pose: str = "captured",
    simulation_pose_file: Optional[Path | str] = None,
    garment_color: Optional[tuple[int, int, int]] = None,
):
    """Build a pipeline context with default paths and seam map.

    Seam resolution order:
    1. Explicit seam_map argument (highest priority).
    2. edge_manifest.json found alongside the DXF patterns (auto-generated).
    3. DEFAULT_SEAMS fallback (only if allow_seam_fallback=True; P08).

    Parameters
    ----------
    allow_seam_fallback : bool
        If False, raise SeamManifestError instead of silently falling back to
        DEFAULT_SEAMS when the manifest is missing or incomplete (P08).
    strict_seam_hash : bool
        If True, step_09 requires a non-empty geometry hash baseline (P07).
    strict_dxf_units : bool
        If True, step_04 aborts when DXF units cannot be determined (P10).
    use_default_panels : bool
        If True, patterns_dir is overridden to clo_vto/default_panels/dxf/.
        Texture artifact paths are derived from ingestion_output_dir instead
        of from patterns_dir. Decouples VTO from panel generation.
    ingestion_output_dir : Path | str | None
        Root directory of the product ingestion run output (contains
        image_info/ and panels/). Only used when use_default_panels=True.
    bottomwear_path : Path | str | None
        A CLO garment package (.zpac) to wear below the waist. Defaults to the
        package in clo_vto/default_garments/bottomwear/. Unlike the t-shirt's
        DXF panels this needs no edge manifest and no seam map — a .zpac
        already contains its patterns, sewing lines, arrangement and fabrics.
    skip_bottomwear : bool
        Run the t-shirt alone. Useful when bisecting a simulation problem,
        since the trousers double the geometry the solver has to resolve.
    garment_color : (int, int, int) | None
        Force every garment piece to this RGB after simulation. None keeps the
        per-piece colours, which means the t-shirt shows whatever product
        ingestion extracted and the trousers show the fabrics baked into their
        .zpac.
    """
    user_id = user_id or FALLBACK_USER_ID
    cloth_id = cloth_id or FALLBACK_CLOTH_ID
    size_id = size_id or FALLBACK_SIZE_ID

    output_dir = get_next_vto_run_dir(user_id, cloth_id, size_id)
    project_dir = output_dir / "projects"
    project_dir.mkdir(parents=True, exist_ok=True)
    run_number = int(output_dir.name)
    run_id = build_vto_run_id(user_id, cloth_id, size_id, run_number)

    # One rule for every consumer: faced.glb -> faced.avt -> avatar.avt -> base template,
    # each rung keyed by this user. Never a glob over a shared directory.
    avatar_choice = resolve_avatar(
        None if user_id == FALLBACK_USER_ID else user_id,
        explicit=avatar_path,
    )
    if avatar_choice.path is None:
        raise RuntimeError(
            f"No avatar could be resolved for {user_id!r}, and the base template is missing."
        )
    avatar_path = avatar_choice.path
    print(f"  {describe_avatar_resolution(avatar_choice)}")
    for _warning in avatar_choice.warnings:
        print(f"  ! {_warning}")

    if use_default_panels:
        # This print carries a non-ASCII arrow and runs before the pipeline's own setup,
        # so the stream fix has to happen here too.
        ensure_utf8_stdout()
        patterns_dir = (_DEFAULT_PANELS_DIR / "dxf").resolve()
        print(f"  [DEFAULT PANELS MODE] patterns_dir → {patterns_dir}")
    elif patterns_dir:
        patterns_dir = Path(patterns_dir).resolve()
    else:
        patterns_dir = Path(resolve_patterns_dir()).resolve()

    if ingestion_output_dir:
        ingestion_output_dir = Path(ingestion_output_dir).resolve()

    # Resolved here rather than inside step_03c so the chosen package is printed
    # in the pipeline header, beside the avatar and the panels. A run that is
    # about to produce a bare-legged avatar should say so before it spends five
    # minutes simulating, not after.
    resolved_bottomwear = None
    if not skip_bottomwear:
        found = resolve_bottomwear(bottomwear_path)
        if found is not None:
            resolved_bottomwear = Path(found).resolve()
        elif bottomwear_path:
            print(f"  ! Bottomwear package not found at {bottomwear_path} — skipping bottomwear.")
        else:
            print(
                "  ! No default bottomwear .zpac in clo_vto/default_garments/bottomwear/ "
                "— skipping bottomwear."
            )

    # Determine seams and whether they come from the manifest
    using_default_seams = True
    edge_manifest: dict = {}

    if seam_map is not None:
        resolved_seams = seam_map
        using_default_seams = False
    else:
        edge_manifest = _load_manifest(patterns_dir)
        if edge_manifest:
            manifest_path = patterns_dir.parent / "edge_manifest.json"
            manifest_seams = load_seams_from_manifest(manifest_path)
            if manifest_seams:
                resolved_seams = manifest_seams
                using_default_seams = False
                print(f"  Loaded {len(manifest_seams)} seams from edge manifest.")
            else:
                # P08: manifest present but incomplete — fallback only if allowed.
                if not allow_seam_fallback:
                    raise SeamManifestError(
                        "Edge manifest found but incomplete and allow_seam_fallback=False. "
                        "Regenerate panels to produce a valid edge_manifest.json."
                    )
                resolved_seams = DEFAULT_SEAMS
                print("  WARNING: Edge manifest found but incomplete — using DEFAULT_SEAMS.")
        else:
            # P08: no manifest at all — fallback only if allowed.
            if not allow_seam_fallback:
                raise SeamManifestError(
                    "No edge_manifest.json found and allow_seam_fallback=False. "
                    f"Expected at: {patterns_dir.parent / 'edge_manifest.json'}"
                )
            resolved_seams = DEFAULT_SEAMS

    ctx = PipelineContext(
        client=CLORestClient(),
        workspace_root=workspace_root,
        avatar_path=avatar_path,
        patterns_dir=patterns_dir,
        output_dir=output_dir,
        project_dir=project_dir,
        pattern_files=[
            "front_panel.dxf",
            "back_panel.dxf",
            "sleeve_left.dxf",
            "sleeve_right.dxf",
        ],
        seams=resolved_seams,
        using_default_seams=using_default_seams,
        edge_manifest=edge_manifest,
        strict_seam_hash=strict_seam_hash,
        strict_dxf_units=strict_dxf_units,
        use_default_panels=use_default_panels,
        default_panels_dir=_DEFAULT_PANELS_DIR if use_default_panels else None,
        ingestion_output_dir=ingestion_output_dir,
        user_id=user_id,
        cloth_id=cloth_id,
        size_id=size_id,
        avatar_resolution=avatar_choice.as_dict(),
        run_number=run_number,
        run_id=run_id,
        bottomwear_path=resolved_bottomwear,
        skip_bottomwear=skip_bottomwear,
        bottomwear_adopt_pose=bottomwear_adopt_pose,
        simulation_pose=simulation_pose,
        simulation_pose_file=Path(simulation_pose_file) if simulation_pose_file else None,
        garment_color=garment_color,
    )
    return ctx
