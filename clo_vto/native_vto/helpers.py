"""Shared helpers for Step 3 modules."""

import sys
import time
from pathlib import Path

workspace_root = Path(__file__).resolve().parents[2]
if str(workspace_root) not in sys.path:
    sys.path.insert(0, str(workspace_root))

from product_ingestion.run_manifest import get_latest_panels_dxf_dir

_LINE = "═" * 56


def step_header(
    step_num: int,
    step_name: str,
    extras: dict | None = None,
) -> float:
    """Print a step banner with optional key path info and return start timestamp.

    extras is an ordered dict of {label: value} lines printed between the two
    separator bars.  Use it to surface the key file paths and EXISTS checks for
    the step so the reader can diagnose problems without opening source code.
    """
    print(f"\n{_LINE}")
    print(f"[STEP {step_num:02d}] {step_name}")
    if extras:
        width = max(len(k) for k in extras)
        for key, val in extras.items():
            print(f"  {key:<{width}} : {val}")
    print(_LINE)
    return time.monotonic()


def step_footer(step_num: int, start_time: float, ok: bool, reason: str = "") -> None:
    """Print a step completion/failure line with elapsed time."""
    elapsed = time.monotonic() - start_time
    if ok:
        print(f"[STEP {step_num:02d}] ✓  completed in {elapsed:.1f}s")
    else:
        tail = f" — {reason}" if reason else ""
        print(f"[STEP {step_num:02d}] ✗  FAILED{tail}  ({elapsed:.1f}s)")


def resolve_patterns_dir():
    """Find the latest canonical panels/dxf directory."""
    try:
        return Path(get_latest_panels_dxf_dir())
    except FileNotFoundError:
        return workspace_root / "product_ingestion" / "output" / "panels" / "dxf"


# Garment packages the pipeline drapes on every avatar, by body region.
DEFAULT_GARMENTS_DIR = workspace_root / "clo_vto" / "default_garments"

# The bottomwear worn when the caller names none. Not auto-discovered by
# globbing the folder: once a second pair of trousers lands there, a glob makes
# which one every customer sees depend on filename sort order.
DEFAULT_BOTTOMWEAR_NAME = "MV2_Loose_Pants_no_logo.zpac"


def resolve_bottomwear(explicit_path=None):
    """Return the .zpac to wear as bottomwear, or None to skip bottomwear.

    explicit_path wins when given, so a caller can dress an avatar in any
    garment package without touching this file. Returns None rather than
    raising when nothing is found: a missing trousers asset should cost the
    run its trousers, not the t-shirt and the simulation with them.
    """
    if explicit_path:
        candidate = Path(explicit_path)
        return candidate if candidate.exists() else None

    candidate = DEFAULT_GARMENTS_DIR / "bottomwear" / DEFAULT_BOTTOMWEAR_NAME
    return candidate if candidate.exists() else None


def garment_pattern_indices(ctx):
    """CLO pattern indices of the t-shirt pieces this run imported.

    Not range(loaded_patterns). The scene can hold patterns this pipeline did
    not import as DXF panels — the bottomwear .zpac contributes thirteen of its
    own, and loads before the panels do, so the t-shirt no longer starts at
    index 0. step_04 records the real mapping as it imports; this is it, in
    scene order.
    """
    return sorted(ctx.piece_to_index.values())


def print_result(result, label):
    """Print one command result line and return success bool."""
    ok = result.get("success", False)
    sym = "[OK]" if ok else "[FAIL]"
    msg = result.get("message", result.get("error", str(result)))
    print(f"  {sym} {label}: {msg}")
    return ok


def find_slot(slots, keywords):
    """Find arrangement slot index by keyword match across slot fields."""
    for slot in slots:
        blob = " ".join(str(value) for value in slot.values()).lower()
        if all(keyword.lower() in blob for keyword in keywords):
            return int(slot.get("index", -1))
    return -1


def score_slots(slots, required_keywords, optional_keywords=None):
    """Score arrangement slots by keyword evidence and return ranked candidates.

    Each candidate is {'index': int, 'score': int, 'slot': dict}.
    """
    optional_keywords = optional_keywords or []
    ranked = []
    for slot in slots:
        blob = " ".join(str(v) for v in slot.values()).lower()
        score = 0
        for kw in required_keywords:
            if kw.lower() in blob:
                score += 10
        for kw in optional_keywords:
            if kw.lower() in blob:
                score += 3

        # Small preference for explicit arrangement names if present.
        name_blob = str(slot.get("name", "")).lower()
        for kw in required_keywords:
            if kw.lower() in name_blob:
                score += 2

        idx = int(slot.get("index", -1))
        if idx >= 0 and score > 0:
            ranked.append({"index": idx, "score": score, "slot": slot})

    ranked.sort(key=lambda item: item["score"], reverse=True)
    return ranked
