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
from .triangles import triangulate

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
        tri, colors = [], []
        for f, color, texture in zip(c.faces, c.face_colors, c.face_textures):
            if texture and not any(color):
                color = (1.0, 1.0, 1.0)       # a picture on black, the start colour: the picture is not shown here
            for t in triangulate([c.vertices[k] for k in f]):
                tri.extend(f[k] for k in t)
                colors.append(color)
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


def _skinned_json(model, max_measure_points: int = 4000) -> dict:
    """A skinned avatar in the viewer's clump format (decametres, row-vector matrices like
    RenderWare), plus the skin: model-space vertices with up to four bone weights each, and
    per-bone measuring points (each vertex rigidly on its heaviest bone) for the floor tests."""
    from .xmodel import mat_point, transpose
    clumps = []
    limbs = aw_names.assign_limbs([n.name for n in model.nodes])
    for i, n in enumerate(model.nodes):
        m = transpose(n.matrix)                     # row-vector form, translation in m[12..14]
        m = [round(v, 6) for v in m]
        m[12], m[13], m[14] = round(m[12] / 10.0, 6), round(m[13] / 10.0, 6), round(m[14] / 10.0, 6)
        clumps.append({"id": i, "parent": n.parent, "tag": None, "classic": limbs[i], "name": n.name,
                       "matrix": m, "positions": [], "indices": [], "colors": [], "measure": []})
    holders = model.mesh_nodes()
    skins = []
    measure: dict = {i: [] for i in range(len(model.nodes))}
    for mi, mesh in enumerate(model.meshes):
        wm = model.mesh_matrix(mi, holders)   # the space the bones bind the mesh in (not always its node's)
        pos = []
        for p in mesh.positions:
            q = mat_point(wm, p)
            pos.extend((round(q[0] / 10.0, 5), round(q[1] / 10.0, 5), round(q[2] / 10.0, 5)))
        nv = len(mesh.positions)
        per_vertex: list = [[] for _ in range(nv)]
        bone_nodes = []
        for b in mesh.bones:
            bi = model.node_index(b.node)
            if bi is None:
                continue
            slot = len(bone_nodes)
            bone_nodes.append(bi)
            for v, w in b.weights:
                if v < nv and w > 0:
                    per_vertex[v].append((w, slot, b.offset))
        idx, wts = [], []
        for v in range(nv):
            top = sorted(per_vertex[v], key=lambda t: -t[0])[:4]
            tot = sum(t[0] for t in top) or 1.0
            for k in range(4):
                if k < len(top):
                    idx.append(top[k][1]); wts.append(round(top[k][0] / tot, 4))
                else:
                    idx.append(0); wts.append(0.0)
            if top:
                w, slot, off = top[0]
                lp = mat_point(off, mesh.positions[v])
                measure[bone_nodes[slot]].append((lp[0] / 10.0, lp[1] / 10.0, lp[2] / 10.0))
            else:
                measure[holders.get(mi, 0)].append(tuple(c / 10.0 for c in mat_point(wm, mesh.positions[v])))
        tri = []
        for f in mesh.faces:
            for k in range(1, len(f) - 1):
                tri.extend((f[0], f[k], f[k + 1]))
        col = model.colors[mesh.material] if mesh.material < len(model.colors) else (0.8, 0.8, 0.8)
        skins.append({"positions": pos, "indices": tri, "color": [round(c, 3) for c in col],
                      "bones": bone_nodes, "skinIndex": idx, "skinWeight": wts, "rigid": not mesh.bones})
        if len(mesh.normals) == len(mesh.positions):   # the author's normals, turned like the vertices (smooth across seams)
            import math as _m
            nn = []
            for n in mesh.normals:
                x = wm[0] * n[0] + wm[1] * n[1] + wm[2] * n[2]; y = wm[4] * n[0] + wm[5] * n[1] + wm[6] * n[2]; z = wm[8] * n[0] + wm[9] * n[1] + wm[10] * n[2]
                ln = _m.sqrt(x * x + y * y + z * z) or 1.0
                nn.extend((round(x / ln, 4), round(y / ln, 4), round(z / ln, 4)))
            skins[-1]["normals"] = nn
        tex = model.textures[mesh.material] if mesh.material < len(model.textures) else ("", "")
        if mesh.uvs and tex[0]:   # an image on this part: its texture coordinates (DirectX: v down from the top)
            skins[-1].update(texture=tex[0], opacity=tex[1], uvs=[round(c, 5) for uv in mesh.uvs for c in uv])
        if not mesh.bones:   # an unskinned mesh rides on the node that holds it
            skins[-1]["holder"] = holders.get(mi, 0)
    total = sum(len(v) for v in measure.values())
    stride = max(1, total // max_measure_points)
    for i, pts in measure.items():
        clumps[i]["measure"] = [round(c, 5) for p in pts[::stride] for c in p]
    lo, hi = model.bbox()
    return {"clumps": clumps, "skins": skins, "height_m": hi[1] - lo[1]}


def avatar_json(avatar) -> dict:
    """JSON for the viewer from a limbo.avatar.Avatar of either kind."""
    if avatar.kind == "rwx":
        return _rwx_json(avatar.model)
    return _skinned_json(avatar.model)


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
    template = resources.files("limbo").joinpath("data/preview_template.html").read_text(encoding="utf-8")
    payload = json.dumps(data, separators=(",", ":")).replace("</", "<\\/")
    html = template.replace("__THREE_URL__", THREE_URL).replace("__DATA__", payload)
    out_path.write_text(html, encoding="utf-8")
    return out_path
