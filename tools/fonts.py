"""Find the team's typeface, or the closest one this machine has.

KMR Waldenburg is licensed, so it is never in Git. Put the .ttf files in cad-files/fonts beside the repository,
in $IHOT_FONTS, or install them as normal fonts.
"""

import os
from pathlib import Path

HOME, REPO = Path.home(), Path(__file__).resolve().parents[1]
PLACES = [Path(p) for p in (os.environ.get("IHOT_FONTS"), REPO.parent / "cad-files/fonts", HOME / "Library/Fonts", HOME / ".local/share/fonts") if p]
STAND_INS = [
    "/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansCondensed-Bold.ttf",
    "/usr/share/fonts/dejavu-sans-fonts/DejaVuSansCondensed-Bold.ttf",
]


def face(weight="CondensedBold"):
    """Path to a font file, or an empty string if the machine has none of them."""
    for d in PLACES:
        if (d / f"KMRWaldenburg-{weight}.ttf").exists():
            return str(d / f"KMRWaldenburg-{weight}.ttf")
    return next((f for f in STAND_INS if Path(f).exists()), "")
