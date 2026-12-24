"""Active Worlds text sequence format (AWSQ, HamFon, AW 3.3+).

    AWSQ Version=1 Limbs=N Duration=<ms>
    <limb> frames=<n>
    <t_ms> <axis_x> <axis_y> <axis_z> <angle_deg> <tx> <ty> <tz> [<sx> <sy> <sz>]

Rotation is axis-angle relative to the limb's rest rotation about its own pivot;
translation moves the pivot relative to the parent. Axes: the avatar file's own frame,
+X = avatar's left, +Y up, +Z forward (verified on official walks; matches the in-world
calibration of DeltaWorldsTools).
Spec: xelagot seqspecs.html.

Reading follows the original program (its own code run on test files): the first key counts as 0 ms
and the last one always ends the sequence, whatever times they are written with. What it refuses is
opened here all the same, and SeqAnimation.warnings says so.
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass, field, replace

from . import aw_names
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
    warnings: list[str] = field(default_factory=list)  # where Active Worlds reads less of the file, or nothing

    def limb(self, name: str) -> SeqLimb | None:
        low = name.lower()
        for lb in self.limbs:
            if lb.name.lower() == low:
                return lb
        return None


MAX_JOINTS = 99
MIN_KEYS, MAX_KEYS = 2, 1000
MAX_FRAMES = 9999
# any of these bits in the version number, and the original takes the file for DirectX
_DIRECTX_BITS = 0x20666F78

_HEADER_RE = re.compile(r"^(?=.*?Version\s*=\s*(\d+))(?=.*?Limbs\s*=\s*(\d+))(?=.*?Duration\s*=\s*(\d+))AWSQ", re.I)
_LIMB_RE = re.compile(r"^([A-Za-z0-9_]+)\s+frames\s*=\s*(\d+)", re.I)
_SPLIT_RE = re.compile(r"[ \t,\r]+")


def looks_like_text_seq(data: bytes) -> bool:
    head = data[:256].lstrip()
    return head[:4].upper() == b"AWSQ" or (head.startswith((b"#", b"//")) and b"AWSQ" in data[:4096])


def _numbers(line: str) -> list[float]:
    out = []
    for word in _SPLIT_RE.split(line):
        if not word:
            continue
        try:
            v = float(word)
        except ValueError:
            break
        if not math.isfinite(v):
            break
        out.append(v)
    return out


def _key(line: str) -> SeqKey | None:
    n = _numbers(line)
    if len(n) < 8:
        return None
    axis, angle = (n[1], n[2], n[3]), n[4]
    if n[1] == n[2] == n[3]:
        axis, angle = IDENTITY_AXIS, 0.0   # three equal numbers count as no axis, so the turn is lost
    return SeqKey(t_ms=int(round(n[0])), axis=axis, angle_deg=angle, trans=(n[5], n[6], n[7]),
                  scale=(n[8], n[9], n[10]) if len(n) >= 11 else None)


def same_joint(name: str) -> str | None:
    """What two spellings of one Active Worlds joint have in common; None for a name it does not know."""
    return aw_names.to_classic(name) if aw_names.client_knows(name) else None


def overlay(old: list, new: list) -> list:
    """The same joint twice: the later keys are written over the first ones, the rest of a longer list stays."""
    return list(new) + list(old[len(new):])


def play_times(keys: list[SeqKey], duration_ms: int) -> list[SeqKey]:
    """Keys at the times they are played: the first at 0, the last at the end. One key alone does nothing."""
    if len(keys) < MIN_KEYS:
        return []
    keys[0].t_ms = 0
    keys[-1].t_ms = duration_ms
    return keys


def end_key(keys: list[SeqKey], duration_ms: int) -> list[SeqKey]:
    """Active Worlds moves a joint's last key to the end of the sequence. A joint that is done before
    that needs one more key there, or its last movement would be drawn out to the end."""
    if keys and keys[-1].t_ms < duration_ms:
        return [*keys, replace(keys[-1], t_ms=duration_ms)]
    return list(keys)


def few_joints_warning(read: int, promised: int) -> list[str]:
    if read < promised // 2:
        return [f"Active Worlds refuses it: it finds only {read} of the {promised} joints the file promises, and wants half"]
    return []


def parse_text_seq(text: str) -> SeqAnimation:
    lines = text.split("\n") if "\n" in text else text.split("\r")
    anim: SeqAnimation | None = None
    comments: list[str] = []
    rows: list[str] = []
    indented = 0
    for raw in lines:
        s = raw.strip()
        if s.startswith("#") or s.startswith("//"):
            comments.append(s)
        elif not s:
            continue
        elif anim is None:
            m = _HEADER_RE.match(s)
            if not m:
                raise SeqFormatError(f"expected AWSQ header, got: {s[:60]}")
            anim = SeqAnimation(duration_ms=int(m.group(3)), version=int(m.group(1)), comments=comments)
            promised = int(m.group(2))
            head = s
        elif raw[0].isalnum():               # only a letter or a digit begins a line that is read
            rows.append(raw)
        else:
            indented += raw[0] in " \t"
    if anim is None:
        raise SeqFormatError("empty file (no AWSQ header)")
    warn = anim.warnings
    frames = anim.duration_ms * 30 // 1000
    if not text.startswith("AWSQ") or not all(re.search(w + r"=\d", head) for w in ("Version", "Limbs", "Duration")):
        warn.append("Active Worlds refuses it: it must begin with a line spelled AWSQ Version=1 Limbs=n Duration=ms")
    elif not 1 <= frames <= MAX_FRAMES or not 1 <= promised <= MAX_JOINTS or anim.version == 0:
        warn.append(f"Active Worlds refuses it: {anim.duration_ms} ms, {promised} joints, version {anim.version} "
                    f"(34 to 333300 ms, 1 to {MAX_JOINTS} joints and version 1 are fine)")
    elif anim.version & _DIRECTX_BITS:
        warn.append(f"nothing moves in Active Worlds: it takes version {anim.version} for a DirectX file; 1 is right")
    if indented:
        warn.append(f"{indented} indented lines are passed over, as Active Worlds does")
    known: dict[str, SeqLimb] = {}
    read = at = 0
    stopped = False
    while at < len(rows):
        m = _LIMB_RE.match(rows[at])
        at += 1
        if not m:
            continue
        name, count = m.group(1), int(m.group(2))
        joint = same_joint(name)
        keys: list[SeqKey] = []
        while at < len(rows) and len(keys) < count:
            # with fewer keys than promised a joint goes on into the next one, whose heading is passed over
            if joint is None and _LIMB_RE.match(rows[at]):
                break
            key = _key(rows[at])
            at += 1
            if key is not None:
                keys.append(key)
        if len(keys) < count:
            warn.append(f"{name}: {len(keys)} of {count} keys are there; Active Worlds shows a broken pose for the missing ones")
        if not MIN_KEYS <= count <= MAX_KEYS:
            warn.append(f"{name}: {count} keys; Active Worlds stops reading there ({MIN_KEYS} to {MAX_KEYS} are fine)")
            stopped = True
        elif joint is not None and not stopped:
            read += 1
        if joint in known:
            if not stopped:
                known[joint].keys = overlay(known[joint].keys, keys)
            continue
        limb = SeqLimb(name, keys)
        anim.limbs.append(limb)
        if joint is not None:
            known[joint] = limb
    if not any(lb.keys for lb in anim.limbs):
        raise SeqFormatError("; ".join(["no joint with keys could be read"] + warn))
    if read > promised:
        warn.append(f"Active Worlds reads only the first {promised} of the {read} joints: Limbs={promised}")
    warn.extend(few_joints_warning(read, promised))
    for lb in anim.limbs:
        lb.keys = play_times(lb.keys, anim.duration_ms)
    return anim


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
        if not lb.keys:
            continue                             # left out when written: the joint stays as it stands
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
    # Limbs counts the joints Active Worlds knows. It passes over the others (those carried along for
    # Second Life), and refuses a file where it finds fewer than half of what is promised.
    limbs = [lb for lb in anim.limbs if lb.keys]
    promised = sum(aw_names.client_knows(lb.name) for lb in limbs) or len(limbs)
    lines = [f"AWSQ Version={anim.version} Limbs={promised} Duration={int(anim.duration_ms)}"]
    for c in anim.comments:
        c = c.strip()
        if not c.startswith(("#", "//")):
            c = "# " + c
        lines.append(c)
    for lb in limbs:
        keys = end_key(lb.keys, anim.duration_ms)
        lines.append(f"{lb.name} frames={len(keys)}")
        for k in keys:
            x, y, z = (f"{c:.6f}" for c in k.axis)
            if x == y == z:                      # three equal numbers would count as no axis
                z = f"{k.axis[2] + 0.000002:.6f}"
            row = (
                f"{int(k.t_ms)} {x} {y} {z} "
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
