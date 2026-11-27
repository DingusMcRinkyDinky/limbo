"""Active Worlds text sequence format (AWSQ, HamFon, AW 3.3+).

    AWSQ Version=1 Limbs=N Duration=<ms>
    <limb> frames=<n>
    <t_ms> <axis_x> <axis_y> <axis_z> <angle_deg> <tx> <ty> <tz> [<sx> <sy> <sz>]

Rotation is axis-angle relative to the limb's rest rotation about its own pivot;
translation moves the pivot relative to the parent. Axes: the avatar file's own frame,
+X = avatar's left, +Y up, +Z forward (verified on official walks; matches the in-world
calibration of DeltaWorldsTools).
Spec: xelagot seqspecs.html.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from .quat import Vec3

IDENTITY_AXIS: Vec3 = (0.0, 0.0, 1.0)


class SeqFormatError(ValueError):
    pass


@dataclass
class SeqKey:
    t_ms: int
    axis: Vec3
    angle_deg: float
    trans: Vec3 = (0.0, 0.0, 0.0)
    scale: Vec3 | None = None


@dataclass
class SeqLimb:
    name: str
    keys: list[SeqKey] = field(default_factory=list)


@dataclass
class SeqAnimation:
    duration_ms: int
    limbs: list[SeqLimb] = field(default_factory=list)
    comments: list[str] = field(default_factory=list)
    version: int = 1

    def limb(self, name: str) -> SeqLimb | None:
        low = name.lower()
        for lb in self.limbs:
            if lb.name.lower() == low:
                return lb
        return None


_HEADER_RE = re.compile(
    r"^AWSQ\s+Version\s*=\s*(\d+)\s+Limbs\s*=\s*(\d+)\s+Duration\s*=\s*(\d+)\s*$", re.I
)
_LIMB_RE = re.compile(r"^([A-Za-z0-9_]+)\s+frames\s*=\s*(\d+)\s*$", re.I)
_SPLIT_RE = re.compile(r"[\s,;]+")


def looks_like_text_seq(data: bytes) -> bool:
    head = data[:256].lstrip()
    return head[:4].upper() == b"AWSQ" or (head.startswith((b"#", b"//")) and b"AWSQ" in data[:4096])


def parse_text_seq(text: str) -> SeqAnimation:
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    anim: SeqAnimation | None = None
    comments: list[str] = []
    current: SeqLimb | None = None
    declared = 0
    for lineno, raw in enumerate(lines, 1):
        s = raw.strip()
        if not s:
            continue
        if s.startswith("#") or s.startswith("//"):
            comments.append(s)
            continue
        if anim is None:
            m = _HEADER_RE.match(s)
            if not m:
                raise SeqFormatError(f"line {lineno}: expected AWSQ header, got: {s[:60]}")
            anim = SeqAnimation(duration_ms=int(m.group(3)), version=int(m.group(1)), comments=comments)
            declared = int(m.group(2))
            continue
        m = _LIMB_RE.match(s)
        if m:
            if current is not None:
                _check_limb(current, anim.duration_ms)
            current = SeqLimb(m.group(1))
            current.__dict__["_declared"] = int(m.group(2))
            anim.limbs.append(current)
            continue
        if current is None:
            raise SeqFormatError(f"line {lineno}: keyframe before any limb header")
        parts = [p for p in _SPLIT_RE.split(s) if p]
        if len(parts) not in (8, 11):
            raise SeqFormatError(f"line {lineno}: expected 8 or 11 numbers in limb {current.name}, got {len(parts)}")
        try:
            nums = [float(p) for p in parts]
        except ValueError as e:
            raise SeqFormatError(f"line {lineno}: bad number in limb {current.name}: {e}") from None
        key = SeqKey(
            t_ms=int(round(nums[0])), axis=(nums[1], nums[2], nums[3]), angle_deg=nums[4],
            trans=(nums[5], nums[6], nums[7]),
            scale=(nums[8], nums[9], nums[10]) if len(nums) == 11 else None,
        )
        current.keys.append(key)
    if anim is None:
        raise SeqFormatError("empty file (no AWSQ header)")
    if current is not None:
        _check_limb(current, anim.duration_ms)
    if declared != len(anim.limbs):
        anim.comments.append(f"# warning: header says Limbs={declared}, file has {len(anim.limbs)}")
    return anim


def _check_limb(limb: SeqLimb, duration_ms: int) -> None:
    declared = limb.__dict__.pop("_declared", None)
    if declared is not None and declared != len(limb.keys):
        raise SeqFormatError(f"limb {limb.name}: header says frames={declared}, found {len(limb.keys)}")
    if not limb.keys:
        raise SeqFormatError(f"limb {limb.name}: no keyframes")


def validate(anim: SeqAnimation) -> list[str]:
    """Return a list of problems that would make AW reject or misplay the file."""
    problems = []
    if anim.duration_ms <= 0:
        problems.append("Duration must be > 0")
    if not anim.limbs:
        problems.append("no limbs")
    seen = set()
    for lb in anim.limbs:
        if lb.name.lower() in seen:
            problems.append(f"{lb.name}: duplicate limb")
        seen.add(lb.name.lower())
        if len(lb.keys) < 2:
            problems.append(f"{lb.name}: needs at least 2 keys")
            continue
        if lb.keys[0].t_ms != 0:
            problems.append(f"{lb.name}: first key must be at 0 ms (is {lb.keys[0].t_ms})")
        if lb.keys[-1].t_ms <= 0 or lb.keys[-1].t_ms > anim.duration_ms:
            problems.append(f"{lb.name}: last key {lb.keys[-1].t_ms} ms must be within (0, {anim.duration_ms}]")
        for a, b in zip(lb.keys, lb.keys[1:]):
            if b.t_ms <= a.t_ms:
                problems.append(f"{lb.name}: key times not increasing at {b.t_ms} ms")
                break
    return problems


def format_text_seq(anim: SeqAnimation, strict: bool = True) -> str:
    problems = validate(anim)
    if problems and strict:
        raise SeqFormatError("; ".join(problems))
    lines = [f"AWSQ Version={anim.version} Limbs={len(anim.limbs)} Duration={int(anim.duration_ms)}"]
    for c in anim.comments:
        c = c.strip()
        if not c.startswith(("#", "//")):
            c = "# " + c
        lines.append(c)
    for lb in anim.limbs:
        lines.append(f"{lb.name} frames={len(lb.keys)}")
        for k in lb.keys:
            row = (
                f"{int(k.t_ms)} {k.axis[0]:.6f} {k.axis[1]:.6f} {k.axis[2]:.6f} "
                f"{k.angle_deg:.4f} {k.trans[0]:.4f} {k.trans[1]:.4f} {k.trans[2]:.4f}"
            )
            if k.scale is not None:
                row += f" {k.scale[0]:.4f} {k.scale[1]:.4f} {k.scale[2]:.4f}"
            lines.append(row)
    return "\r\n".join(lines) + "\r\n"


def read_text_seq(path) -> SeqAnimation:
    with open(path, "rb") as f:
        data = f.read()
    return parse_text_seq(data.decode("utf-8-sig", errors="replace"))


def write_text_seq(anim: SeqAnimation, path) -> None:
    with open(path, "wb") as f:
        f.write(format_text_seq(anim).encode("ascii", errors="replace"))
