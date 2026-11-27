"""Second Life avatar skeleton (avatar_skeleton.xml from the viewer, vendored).

Positions are the rest offsets from the parent in metres, SL axes
(+X forward, +Y left, +Z up). mPelvis's position is relative to the avatar root.
"""
from __future__ import annotations

import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from functools import lru_cache
from importlib import resources

from .quat import Vec3


@dataclass
class Bone:
    name: str
    parent: str | None
    pos: Vec3
    end: Vec3
    pivot: Vec3
    aliases: list[str] = field(default_factory=list)
    group: str = ""
    children: list[str] = field(default_factory=list)


@dataclass
class Skeleton:
    bones: dict[str, Bone]
    order: list[str]
    alias_map: dict[str, str]  # lowercase alias or name -> bone name

    def resolve(self, name: str) -> str | None:
        return self.alias_map.get(name.strip().lower())

    def world_rest_position(self, name: str) -> Vec3:
        x = y = z = 0.0
        b = self.bones[name]
        while b is not None:
            x += b.pos[0]
            y += b.pos[1]
            z += b.pos[2]
            b = self.bones[b.parent] if b.parent else None
        return (x, y, z)

    def height_m(self) -> float:
        """Rest height from the lowest to the highest bone end (mToe bottom to mSkull top)."""
        zs = []
        for name in self.order:
            p = self.world_rest_position(name)
            zs.append(p[2])
            b = self.bones[name]
            zs.append(p[2] + b.end[2])
        return max(zs) - min(zs)


def _vec(s: str | None, default=(0.0, 0.0, 0.0)) -> Vec3:
    if not s:
        return default
    parts = s.split()
    return (float(parts[0]), float(parts[1]), float(parts[2]))


def parse_skeleton(xml_text: str) -> Skeleton:
    root = ET.fromstring(xml_text)
    bones: dict[str, Bone] = {}
    order: list[str] = []

    def walk(el, parent):
        for child in el:
            if child.tag != "bone":
                continue  # collision_volume etc.
            name = child.get("name")
            b = Bone(
                name=name, parent=parent, pos=_vec(child.get("pos")), end=_vec(child.get("end")),
                pivot=_vec(child.get("pivot")), aliases=(child.get("aliases") or "").split(),
                group=child.get("group") or "",
            )
            bones[name] = b
            order.append(name)
            if parent:
                bones[parent].children.append(name)
            walk(child, name)

    walk(root, None)
    alias_map: dict[str, str] = {}
    for b in bones.values():
        alias_map[b.name.lower()] = b.name
        for a in b.aliases:
            alias_map.setdefault(a.lower(), b.name)
    return Skeleton(bones=bones, order=order, alias_map=alias_map)


@lru_cache(maxsize=1)
def default_skeleton() -> Skeleton:
    text = resources.files("animtool").joinpath("data/avatar_skeleton.xml").read_text(encoding="utf-8")
    return parse_skeleton(text)
