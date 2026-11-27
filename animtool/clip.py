"""Format-neutral animation clip.

Rotations are joint-local quaternions relative to the joint's rest rotation,
expressed in the Second Life avatar axes (+X forward, +Y left, +Z up); all SL
rest rotations are identity, so this is also the parent-joint frame.
Positions are offsets from the rest position in metres, same axes.
Times are seconds.
"""
from __future__ import annotations

from bisect import bisect_right
from dataclasses import dataclass, field

from . import quat as Q
from .quat import Quat, Vec3


@dataclass
class Track:
    name: str
    rot: list[tuple[float, Quat]] = field(default_factory=list)
    pos: list[tuple[float, Vec3]] = field(default_factory=list)
    priority: int = 0

    def rot_at(self, t: float) -> Quat:
        return _sample(self.rot, t, Q.slerp, Q.IDENTITY)

    def pos_at(self, t: float) -> Vec3:
        return _sample(self.pos, t, Q.vlerp, Q.ZERO3)

    def has_motion(self, rot_eps: float = 1e-4, pos_eps: float = 1e-4) -> bool:
        if any(Q.angle_between(Q.IDENTITY, q) > rot_eps for _, q in self.rot):
            return True
        return any(Q.vlen(p) > pos_eps for _, p in self.pos)


def _sample(keys, t, interp, default):
    if not keys:
        return default
    times = [k[0] for k in keys]
    i = bisect_right(times, t)
    if i == 0:
        return keys[0][1]
    if i >= len(keys):
        return keys[-1][1]
    t0, v0 = keys[i - 1]
    t1, v1 = keys[i]
    if t1 <= t0:
        return v1
    return interp(v0, v1, (t - t0) / (t1 - t0))


@dataclass
class Clip:
    name: str = ""
    duration: float = 0.0
    loop: bool = False
    loop_in: float = 0.0
    loop_out: float = 0.0
    ease_in: float = 0.0
    ease_out: float = 0.0
    base_priority: int = 0
    hand_pose: int = 0
    emote: str = ""
    tracks: dict[str, Track] = field(default_factory=dict)
    source: str = ""
    extra: dict = field(default_factory=dict)  # format-specific leftovers (e.g. SL constraints)

    def track(self, name: str) -> Track:
        tr = self.tracks.get(name)
        if tr is None:
            tr = Track(name)
            self.tracks[name] = tr
        return tr

    def key_times(self) -> list[float]:
        times = {0.0, self.duration}
        for tr in self.tracks.values():
            times.update(t for t, _ in tr.rot)
            times.update(t for t, _ in tr.pos)
        return sorted(times)
