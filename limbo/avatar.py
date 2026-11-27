"""One interface over the two kinds of avatar: classic tagged RenderWare (.rwx) and
skinned models (DirectX .x, Assimp binary dumps). Everything here is in metres, in the
avatar file's frame (+X = avatar's left, +Y up, +Z forward)."""
from __future__ import annotations

import gzip
import io
import zipfile
from dataclasses import dataclass
from pathlib import Path

from . import aw_names
from .rwx import RwxModel, parse_rwx, transform_point
from .xmodel import SkinnedModel, looks_like_assbin, looks_like_x, mat_point, read_model


class AvatarFormatError(ValueError):
    pass


AVATAR_SUFFIXES = (".rwx", ".x", ".assbin")


def unpack(data: bytes, suffixes=AVATAR_SUFFIXES) -> tuple[str | None, bytes]:
    """A gzip, or a zip with one matching file (the official object path serves both)."""
    if data[:2] == b"\x1f\x8b":
        return None, gzip.decompress(data)
    if zipfile.is_zipfile(io.BytesIO(data)):
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            names = [n for n in zf.namelist() if n.lower().endswith(suffixes) and not n.endswith("/")]
            if len(names) != 1:
                raise AvatarFormatError("the zip must hold exactly one " + " / ".join(suffixes) + " file")
            return names[0], zf.read(names[0])
    return None, data


@dataclass
class Avatar:
    name: str
    kind: str                 # "rwx" or "skinned"
    model: object             # RwxModel or SkinnedModel

    # --- limbs -----------------------------------------------------------------------
    def limb_nodes(self) -> dict:
        """classic limb -> node (clump for rwx, node index for skinned), first occurrence wins."""
        out = {}
        if self.kind == "rwx":
            for c in self.model.root.iter_all():
                limb = aw_names.TAG_TO_CLASSIC.get(c.tag) if c.tag is not None else None
                if limb and limb not in out:
                    out[limb] = c
        else:
            for i, n in enumerate(self.model.nodes):
                limb = aw_names.to_classic(n.name)
                if limb and limb not in out:
                    out[limb] = i
        return out

    def limbs(self) -> list:
        return aw_names.sort_classic(self.limb_nodes())

    def limb_pivots(self) -> dict:
        """classic limb -> rest position of its pivot, metres."""
        out = {}
        for limb, node in self.limb_nodes().items():
            if self.kind == "rwx":
                p = transform_point(node.world_matrix(), (0.0, 0.0, 0.0))
                out[limb] = (p[0] * 10.0, p[1] * 10.0, p[2] * 10.0)
            else:
                m = self.model.world_matrix(node)
                out[limb] = (m[3], m[7], m[11])
        return out

    def limb_parents(self, limbs: list) -> dict:
        """classic limb -> nearest ancestor that is also one of `limbs` (None for the root)."""
        present = set(limbs)
        nodes = self.limb_nodes()
        out = {}
        for limb in limbs:
            node = nodes.get(limb)
            parent_limb = None
            if node is not None:
                if self.kind == "rwx":
                    p = node.parent
                    while p is not None:
                        pl = aw_names.TAG_TO_CLASSIC.get(p.tag) if p.tag is not None else None
                        if pl in present:
                            parent_limb = pl
                            break
                        p = p.parent
                else:
                    p = self.model.nodes[node].parent
                    while p is not None:
                        pl = aw_names.to_classic(self.model.nodes[p].name)
                        if pl in present:
                            parent_limb = pl
                            break
                        p = self.model.nodes[p].parent
            else:
                p = aw_names.PARENT.get(limb)
                while p is not None and p not in present:
                    p = aw_names.PARENT.get(p)
                parent_limb = p
            out[limb] = parent_limb
        return out

    # --- size -------------------------------------------------------------------------
    def height_m(self) -> float:
        if self.kind == "rwx":
            return self.model.height_m() or 0.0
        lo, hi = self.model.bbox()
        return hi[1] - lo[1]

    def vertex_count(self) -> int:
        return self.model.vertex_count()

    def face_count(self) -> int:
        return self.model.face_count()

    def ground_model(self):
        from . import ground
        if self.kind == "rwx":
            return ground.model_from_rwx(self.model, label=self.name)
        return ground.model_from_skinned(self.model, label=self.name)


def load_avatar_bytes(name: str, data: bytes) -> Avatar:
    inner, raw = unpack(data)
    if inner:
        name = inner
    low = name.lower()
    if looks_like_assbin(raw) or looks_like_x(raw):
        return Avatar(name=name, kind="skinned", model=read_model(raw, name))
    if low.endswith(".rwx") or b"modelbegin" in raw[:4096].lower() or b"clumpbegin" in raw[:4096].lower():
        return Avatar(name=name, kind="rwx", model=parse_rwx(raw.decode("latin-1")))
    raise AvatarFormatError(f"{name}: not an .rwx, .x or Assimp avatar")


def load_avatar(path) -> Avatar:
    p = Path(path)
    return load_avatar_bytes(p.name, p.read_bytes())
