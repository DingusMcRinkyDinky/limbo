"""Active Worlds limb names: tag numbers, the classic standard and its variants.

Styles:
  classic    lfshoulder          (binary SEQ, HamFon text SEQ, RWX tag table)
  aw_classic aw_lfshoulder       (classic with the aw_ prefix used by bone-named avatars)
  cav        aw_shoulderl        (skinned CAV / Delta avatars, AW wiki alias table)
  dx         aw_shoulder_l       (names seen in the AW wiki DX Animation example)

Sources: xelagot seqspecs (tags 1-42), AW wiki "Skinned avatars" (aliases, back2=55,
chest=56), DeltaWorldsTools bones.py/seq.py (finger and face names).
"""
from __future__ import annotations

STYLES = ("classic", "aw_classic", "cav", "dx")

TAG_TO_CLASSIC: dict[int, str] = {
    1: "pelvis", 2: "back", 3: "neck", 4: "head",
    5: "rtsternum", 6: "rtshoulder", 7: "rtelbow", 8: "rtwrist", 9: "rtfingers",
    10: "lfsternum", 11: "lfshoulder", 12: "lfelbow", 13: "lfwrist", 14: "lffingers",
    15: "rthip", 16: "rtknee", 17: "rtankle", 18: "rttoes",
    19: "lfhip", 20: "lfknee", 21: "lfankle", 22: "lftoes",
    23: "neck2", 24: "tail", 25: "tail2", 26: "tail3", 27: "tail4",
    28: "obj1", 29: "obj2", 30: "obj3",
    31: "hair", 32: "hair2", 33: "hair3", 34: "hair4",
    35: "rtbreast", 36: "lfbreast", 37: "rteye", 38: "lfeye",
    39: "lips", 40: "nose", 41: "rtear", 42: "lfear",
    55: "back2", 56: "chest",
}
CLASSIC_TO_TAG = {v: k for k, v in TAG_TO_CLASSIC.items()}

# Parent limb in the standard humanoid hierarchy (classic names). Optional limbs
# (sternum, back2, chest, neck2, toes) are skipped when the avatar lacks them.
PARENT: dict[str, str | None] = {
    "pelvis": None,
    "back": "pelvis", "back2": "back", "chest": "back2",
    "neck": "chest", "neck2": "neck", "head": "neck2",
    "rtsternum": "chest", "rtshoulder": "rtsternum", "rtelbow": "rtshoulder", "rtwrist": "rtelbow", "rtfingers": "rtwrist",
    "lfsternum": "chest", "lfshoulder": "lfsternum", "lfelbow": "lfshoulder", "lfwrist": "lfelbow", "lffingers": "lfwrist",
    "rthip": "pelvis", "rtknee": "rthip", "rtankle": "rtknee", "rttoes": "rtankle",
    "lfhip": "pelvis", "lfknee": "lfhip", "lfankle": "lfknee", "lftoes": "lfankle",
    "tail": "pelvis", "tail2": "tail", "tail3": "tail2", "tail4": "tail3",
    "hair": "head", "hair2": "hair", "hair3": "hair2", "hair4": "hair3",
    "rtbreast": "chest", "lfbreast": "chest", "rteye": "head", "lfeye": "head",
    "lips": "head", "nose": "head", "rtear": "head", "lfear": "head",
}
OPTIONAL_LIMBS = {"back2", "chest", "neck2", "rtsternum", "lfsternum", "rttoes", "lftoes", "rtfingers", "lffingers"}

# Classic order used when writing files (pelvis first, then legs, spine, arms, head).
CLASSIC_ORDER = [
    "pelvis",
    "lfhip", "lfknee", "lfankle", "lftoes",
    "rthip", "rtknee", "rtankle", "rttoes",
    "back", "back2", "chest",
    "lfsternum", "lfshoulder", "lfelbow", "lfwrist", "lffingers",
    "rtsternum", "rtshoulder", "rtelbow", "rtwrist", "rtfingers",
    "neck", "neck2", "head",
    "tail", "tail2", "tail3", "tail4",
    "obj1", "obj2", "obj3",
    "hair", "hair2", "hair3", "hair4",
    "lfbreast", "rtbreast", "lfeye", "rteye", "lflid", "rtlid", "lfear", "rtear",
    "lips", "lipupper", "liplower", "nose", "mandible", "chin",
]
for _side in ("lf", "rt"):
    for _f in range(1, 6):
        for _j in range(1, 4):
            CLASSIC_ORDER.append(f"{_side}{_f}finger{_j}")

# Irregular CAV spellings from the AW wiki alias table (classic -> cav).
_CAV_IRREGULAR = {
    "lfliplower": "aw_lipdownl", "rtliplower": "aw_liplowerr",
    "lflipupper": "aw_lipupperl", "rtlipupper": "aw_lipupperr",
}
# Extra input aliases accepted on top of the regular rules (lowercase -> classic).
_EXTRA_ALIASES = {
    "aw_obj": "obj1", "obj": "obj1", "aw_lipdownl": "lfliplower", "aw_liplowerl": "lfliplower",
    "lflipdown": "lfliplower", "lipdownl": "lfliplower",
    "lips2": "rtlipupper", "lips3": "lflipupper", "lips4": "liplower", "lips5": "rtliplower", "lips6": "lfliplower",
    "hips": "pelvis", "hip": "pelvis", "root": "pelvis", "spine1": "back", "spine2": "back2",
}


def _split_side(classic: str) -> tuple[str | None, str]:
    if classic.startswith("lf"):
        return "l", classic[2:]
    if classic.startswith("rt"):
        return "r", classic[2:]
    return None, classic


def style_name(classic: str, style: str) -> str:
    """Render a classic limb name in the requested style."""
    classic = classic.lower()
    if classic == "obj1":
        classic = "obj"  # the program knows obj, obj2 and obj3, not obj1
    if style == "classic":
        return classic
    if style == "aw_classic":
        return "aw_" + classic
    side, base = _split_side(classic)
    if style == "cav":
        if classic in _CAV_IRREGULAR:
            return _CAV_IRREGULAR[classic]
        return f"aw_{base}{side}" if side else f"aw_{base}"
    if style == "dx":
        return f"aw_{base}_{side}" if side else f"aw_{base}"
    raise ValueError(f"unknown name style {style!r}; choose from {STYLES}")


def to_classic(name: str) -> str | None:
    """Map any supported spelling (classic, aw_classic, cav, dx, tag number) to classic.
    Returns None for names that are not AW limbs."""
    n = name.strip().lower().replace(" ", "").replace("-", "_")
    if not n:
        return None
    if n.isdigit():
        return TAG_TO_CLASSIC.get(int(n))
    if n in _EXTRA_ALIASES:
        return _EXTRA_ALIASES[n]
    if n in CLASSIC_TO_TAG or n in _KNOWN_CLASSIC:
        return n
    if n.startswith("aw_"):
        n = n[3:]
    if n in _EXTRA_ALIASES:
        return _EXTRA_ALIASES[n]
    if n in _KNOWN_CLASSIC:
        return n
    # cav: base + l/r ;  dx: base_l / base_r
    for suffix, side in (("_l", "lf"), ("_r", "rt"), ("l", "lf"), ("r", "rt")):
        if n.endswith(suffix) and len(n) > len(suffix):
            cand = side + n[: -len(suffix)]
            if cand in _KNOWN_CLASSIC:
                return cand
    return None


# The joint names the original program looks up (its table has 82 joints), without the aw_ prefix.
# A joint with a side has three spellings: rtshoulder, shoulderr and shoulder_r. Any other name in a
# sequence is read past without a word, such as spine2, hips and the third joint of a finger.
_CLIENT_ONE = {
    "pelvis", "back", "back2", "chest", "neck", "neck2", "head", "tail", "tail2", "tail3", "tail4",
    "obj", "obj2", "obj3", "hair", "hair2", "hair3", "hair4", "nose", "chin", "muscle", "mandible",
    "lips", "lipupper", "lips2", "lips3", "lips4", "liplower", "lips5", "lips6", "moveall", "rotateall",
}
_CLIENT_SIDED = {
    "sternum", "shoulder", "elbow", "wrist", "fingers", "hip", "knee", "ankle", "toes", "breast", "eye", "ear",
    "brow", "browouter", "lid", "cheek", "lipupper", "liplower",
} | {f"{f}finger{j}" for f in range(1, 6) for j in (1, 2)}
_CLIENT_NAMES = _CLIENT_ONE | {"lflipdown", "lipdownl", "lipdown_l"} | {
    s for b in _CLIENT_SIDED for s in (f"rt{b}", f"{b}r", f"{b}_r", f"lf{b}", f"{b}l", f"{b}_l")}


def client_knows(name: str) -> bool:
    """Whether Active Worlds itself moves a joint by this name. Limbo understands more names than that."""
    n = name.strip().lower()
    return 3 <= len(n) <= 16 and (n[3:] if n.startswith("aw_") else n) in _CLIENT_NAMES


def name_rank(name: str) -> int:
    """How directly a name spells its limb: 0 classic or aw_classic, 1 a CAV/DX spelling,
    2 an alternative name (spine1, hips, ...). Lower wins when two bones claim one limb."""
    n = name.strip().lower().replace(" ", "").replace("-", "_")
    c = to_classic(name)
    if c is None:
        return 9
    if n == c or n == "aw_" + c:
        return 0
    if n in _EXTRA_ALIASES or n[3:] in _EXTRA_ALIASES:
        return 2
    return 1


def assign_limbs(names) -> list:
    """For bone names in file order: the classic limb each one drives, or None. When several
    bones map to one limb, only the most direct spelling gets it (aw_back2 over spine2), first
    in file order on a tie, like a viewer that looks the limb up by name."""
    best: dict = {}
    for i, nm in enumerate(names):
        c = to_classic(nm)
        if c is None:
            continue
        r = name_rank(nm)
        if c not in best or r < best[c][0]:
            best[c] = (r, i)
    out = [None] * len(names)
    for c, (_, i) in best.items():
        out[i] = c
    return out


_KNOWN_CLASSIC = set(CLASSIC_ORDER) | set(TAG_TO_CLASSIC.values()) | {
    "lfcheek", "rtcheek", "lfbrow", "rtbrow", "lfbrowouter", "rtbrowouter",
    "lfliplower", "rtliplower", "lflipupper", "rtlipupper", "lflid", "rtlid",
    "lipupper", "liplower", "mandible", "chin", "spine0",
}


def sort_classic(names) -> list[str]:
    order = {n: i for i, n in enumerate(CLASSIC_ORDER)}
    return sorted(set(names), key=lambda n: (order.get(n, 10_000), n))
