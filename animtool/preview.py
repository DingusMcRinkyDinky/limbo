"""Build a self-contained HTML preview: SL source figure next to the AW result."""
from __future__ import annotations

import json
from importlib import resources
from pathlib import Path

from . import aw_names
from . import quat as Q
from .clip import Clip
from .retarget import DEFAULT_MAP, SL_TO_AW
from .rwx import RwxModel
from .seq_text import SeqAnimation
from .sl_skeleton import Skeleton, default_skeleton

THREE_URL = "https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"


def _skeleton_json(skel: Skeleton, joints: set[str]) -> list[dict]:
    """Bones to draw: every joint on the path from the root to an animated joint, plus
    the main body chain so the figure is recognisable."""
    skip = ("mHand", "mFace", "mSpine", "mWing", "mTail", "mGroin", "mHind", "mEye")
    keep = {j for j in joints if not j.startswith(skip)} | {"mPelvis", "mTorso", "mChest", "mNeck", "mHead", "mSkull",
                          "mCollarLeft", "mShoulderLeft", "mElbowLeft", "mWristLeft",
                          "mCollarRight", "mShoulderRight", "mElbowRight", "mWristRight",
                          "mHipLeft", "mKneeLeft", "mAnkleLeft", "mFootLeft", "mToeLeft",
                          "mHipRight", "mKneeRight", "mAnkleRight", "mFootRight", "mToeRight"}
    for j in list(keep):
        b = skel.bones.get(j)
        while b is not None and b.parent:
            keep.add(b.parent)
            b = skel.bones[b.parent]
    out = []
    for name in skel.order:
        if name not in keep:
            continue
        b = skel.bones[name]
        out.append({"name": name, "parent": b.parent, "pos": list(b.pos), "end": list(b.end)})
    return out


def _clip_json(clip: Clip) -> dict:
    tracks = {}
    for name, tr in clip.tracks.items():
        if not tr.rot and not tr.pos:
            continue
        tracks[name] = {
            "rot": [[round(t, 5)] + [round(c, 6) for c in q] for t, q in tr.rot],
            "pos": [[round(t, 5)] + [round(c, 5) for c in p] for t, p in tr.pos],
        }
    return {"duration": clip.duration, "loop": clip.loop, "tracks": tracks, "name": clip.name}


def _seq_json(anim: SeqAnimation) -> dict:
    limbs = []
    for lb in anim.limbs:
        classic = aw_names.to_classic(lb.name) or lb.name
        limbs.append({
            "name": lb.name, "classic": classic,
            "keys": [[k.t_ms, *[round(c, 6) for c in k.axis], round(k.angle_deg, 4), *[round(c, 5) for c in k.trans]] for k in lb.keys],
        })
    return {"duration_ms": anim.duration_ms, "limbs": limbs}


def _rwx_json(model: RwxModel) -> dict:
    clumps = []
    ids: dict[int, int] = {}
    for i, c in enumerate(model.root.iter_all()):
        ids[id(c)] = i
    for c in model.root.iter_all():
        tri = []
        for f in c.faces:
            for k in range(1, len(f) - 1):
                tri.extend((f[0], f[k], f[k + 1]))
        colors = []
        for fi, f in enumerate(c.faces):
            colors.extend([c.face_colors[fi]] * (len(f) - 2))
        clumps.append({
            "id": ids[id(c)],
            "parent": ids[id(c.parent)] if c.parent is not None else None,
            "tag": c.tag,
            "classic": aw_names.TAG_TO_CLASSIC.get(c.tag) if c.tag is not None else None,
            "matrix": [round(v, 6) for v in c.matrix],
            "positions": [round(v, 5) for p in c.vertices for v in p],
            "indices": tri,
            "colors": [round(v, 3) for col in colors for v in col],
        })
    return {"clumps": clumps, "height_m": model.height_m()}


def build_preview(clip: Clip, anim: SeqAnimation, avatar: RwxModel | None, out_path: Path,
                  title: str = "", scale: float = 1.0, source_height: float = 1.76,
                  target_height: float | None = None, notes: list[str] | None = None) -> Path:
    skel = default_skeleton()
    data = {
        "title": title or clip.name,
        "source": _clip_json(clip),
        "skeleton": _skeleton_json(skel, set(clip.tracks)),
        "seq": _seq_json(anim),
        "avatar": _rwx_json(avatar) if avatar is not None else None,
        "limbMap": {k: v for k, v in DEFAULT_MAP.items()},
        "slToAw": list(SL_TO_AW),
        "scale": scale,
        "sourceHeight": source_height,
        "targetHeight": target_height or (avatar.height_m() if avatar else None) or source_height * scale,
        "notes": notes or [],
    }
    template = resources.files("animtool").joinpath("data/preview_template.html").read_text(encoding="utf-8")
    payload = json.dumps(data, separators=(",", ":")).replace("</", "<\\/")
    html = template.replace("__THREE_URL__", THREE_URL).replace("__DATA__", payload)
    out_path.write_text(html, encoding="utf-8")
    return out_path
