"""JSON-in / JSON-out entry points for the browser app (called through Pyodide).

Files are kept in a registry by id so the page can convert the same source
repeatedly with new settings without re-sending bytes. Every function returns
plain dicts / lists / numbers / strings / bytes.
"""
from __future__ import annotations

import io
import math
import zipfile
from pathlib import Path

from . import aw_names, ground
from . import quat as Q
from .clip import Clip
from . import armpose
from .avatar import Avatar, load_avatar_bytes
from .preview import _clip_json, _seq_json, _skeleton_json, avatar_json
from .retarget import (DEFAULT_MAP, LIMB_SETS, RetargetOptions, RestPose, rest_pose_from_avatar, retarget,
                       retarget_reverse, scale_factor, SL_TO_AW)
from .seq_binary import binary_to_text, read_binary_seq, text_to_binary, write_binary_seq, looks_like_binary_seq
from .seq_dx import format_dx_seq
from .seq_text import SeqAnimation, SeqKey, SeqLimb, format_text_seq, parse_text_seq, looks_like_text_seq
from .sl_anim import looks_like_anim, read_anim, unknown_joints, upload_problems, write_anim
from .sl_bvh import bvh_to_clip, looks_like_bvh, parse_bvh, write_bvh
from .sl_skeleton import default_skeleton

_sources: dict[str, dict] = {}
_avatars: dict[str, dict] = {}
_counter = 0


def _new_id(prefix: str) -> str:
    global _counter
    _counter += 1
    return f"{prefix}{_counter}"


def _bytes(data) -> bytes:
    if isinstance(data, (bytes, bytearray)):
        return bytes(data)
    try:
        return bytes(data.to_py())  # pyodide JsProxy
    except AttributeError:
        return bytes(data)


def _unzip_single(data: bytes, suffixes: tuple[str, ...]) -> tuple[str | None, bytes]:
    """Unpack a zip with one file, or a gzip (old AW object paths serve .zip files that
    are really gzip). Returns (inner name or None, bytes)."""
    if data[:2] == b"\x1f\x8b":
        import gzip
        return None, gzip.decompress(data)
    if not zipfile.is_zipfile(io.BytesIO(data)):
        return None, data
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        names = [n for n in zf.namelist() if n.lower().endswith(suffixes) and not n.endswith("/")]
        if len(names) != 1:
            raise ValueError("zip must contain exactly one " + "/".join(suffixes) + " file")
        return names[0], zf.read(names[0])


# --- loading -----------------------------------------------------------------------

def load_source(name: str, data) -> dict:
    """Load a .anim, .bvh or .seq (text/binary) file. Returns a summary with an id."""
    raw = _bytes(data)
    inner, raw = _unzip_single(raw, (".anim", ".bvh", ".seq"))
    if inner:
        name = inner
    stem = Path(name).stem
    entry: dict = {"name": name, "stem": stem}
    if looks_like_bvh(raw):
        bvh = parse_bvh(raw.decode("utf-8-sig", errors="replace"))
        clip, unmapped = bvh_to_clip(bvh, name=stem)
        entry.update(kind="bvh", side="sl", clip=clip, unmapped=unmapped)
    elif looks_like_text_seq(raw):
        entry.update(kind="seq_text", side="aw", seq=parse_text_seq(raw.decode("utf-8-sig", errors="replace")))
    elif looks_like_binary_seq(raw):
        entry.update(kind="seq_binary", side="aw", seq=binary_to_text(read_binary_seq(raw)))
    elif raw.lstrip()[:3] == b"xof":
        from .seq_dx import read_dx_seq
        seq, dxinfo = read_dx_seq(raw.lstrip())
        entry.update(kind="seq_dx", side="aw", seq=seq, dx=dxinfo)
    elif looks_like_anim(raw) or name.lower().endswith(".anim"):
        clip, info = read_anim(raw, name=stem)
        entry.update(kind="anim", side="sl", clip=clip)
    else:
        raise ValueError(f"{name}: not a .anim, .bvh or .seq file")
    sid = _new_id("s")
    _sources[sid] = entry
    out = {"id": sid, "name": name, "kind": entry["kind"], "side": entry["side"]}
    if entry["side"] == "sl":
        clip = entry["clip"]
        out.update(duration_ms=int(round(clip.duration * 1000)), joints=len(clip.tracks),
                   moving=sum(1 for t in clip.tracks.values() if t.has_motion()), loop=clip.loop,
                   unmapped=entry.get("unmapped", []))
    else:
        seq = entry["seq"]
        out.update(duration_ms=seq.duration_ms, limbs=[lb.name for lb in seq.limbs],
                   unknown_limbs=[lb.name for lb in seq.limbs if not aw_names.client_knows(lb.name)],
                   warnings=list(seq.warnings))
    return out


def load_avatar(name: str, data) -> dict:
    """An avatar: classic .rwx, DirectX .x (text, binary, compressed) or an Assimp binary
    dump (how the official ".x" avatars are served), bare or zipped/gzipped."""
    av = load_avatar_bytes(name, _bytes(data))
    aid = _new_id("a")
    _avatars[aid] = {"name": av.name, "model": av}
    limbs = av.limbs()
    return {"id": aid, "name": av.name, "kind": av.kind, "height_m": av.height_m(), "limbs": limbs,
            "vertices": av.vertex_count(), "faces": av.face_count(),
            "hip_m": av.ground_model().pelvis_height(), "avatar": avatar_json(av)}


def forget(id_: str) -> None:
    _sources.pop(id_, None)
    _avatars.pop(id_, None)


# --- conversion ----------------------------------------------------------------------

def _settings(s: dict | None) -> dict:
    d = {"names": "auto", "scale_by": None, "source_height": 1.76, "height": None, "scale": None,
         "ground": "none", "bob": 1.0, "pelvis_offset": 0.0, "neutral_first": False, "limbs": None,
         "child_translation": False, "loop_trim": True, "rest_fix": True, "floor_ref": "all",
         "keep_extra": True}
    if s:
        try:
            s = s.to_py()
        except AttributeError:
            pass
        d.update({k: v for k, v in dict(s).items() if v is not None})
    return d


def _avatar_limbs(model: Avatar | None, settings: dict) -> list[str]:
    if settings.get("limbs"):
        key = settings["limbs"]
        if isinstance(key, str):
            return list(LIMB_SETS.get(key, [l.strip() for l in key.split(",") if l.strip()]))
        return list(key)
    if model is not None:
        return model.limbs()
    return list(LIMB_SETS["classic17"])


def convert_to_aw(source_id: str, avatar_id: str | None, settings=None) -> dict:
    """SL source -> AW sequence + everything the page needs to show it."""
    st = _settings(settings)
    src = _sources[source_id]
    if src["side"] != "sl":
        raise ValueError("source is already an Active Worlds sequence")
    clip: Clip = src["clip"]
    model = _avatars[avatar_id]["model"] if avatar_id else None
    limbs = _avatar_limbs(model, st)
    names = st["names"]
    if names == "auto":
        names = "classic" if (model is not None and model.kind == "rwx") else "cav"
    notes = [f"limb names: {names}"]

    gmodel_av = model.ground_model() if model is not None else None
    target_hip = gmodel_av.pelvis_height() if gmodel_av else None
    th = st["height"] or (model.height_m() if model is not None else None)
    if st["scale"]:
        scale = float(st["scale"])
        notes.append(f"translation scale {scale:.3f} (given)")
    else:
        by = st["scale_by"] or ("hip" if target_hip else "height")
        scale = scale_factor(th, st["source_height"], target_hip, by=by)
        basis = f"hip height {target_hip:.2f} m vs SL 1.07 m" if (by == "hip" and target_hip) else f"height {th or st['source_height']:.2f} m vs SL {st['source_height']:.2f} m"
        notes.append(f"translation scale {scale:.3f} by {basis}")

    rest = None
    if model is not None and st["rest_fix"]:
        rest = rest_pose_from_avatar(model, limbs)
        big = [(l, math.degrees(Q.to_axis_angle(q)[1])) for l, q in rest.rotation.items() if math.degrees(Q.to_axis_angle(q)[1]) > 2.0]
        if big:
            notes.append("rest pose compensation: " + ", ".join(f"{l} {a:.0f}°" for l, a in big))
    opts = RetargetOptions(limbs=limbs, name_style=names, scale=scale, neutral_first=bool(st["neutral_first"]),
                           child_translation=bool(st["child_translation"]), loop_trim=bool(st["loop_trim"]), rest=rest,
                           keep_extra=bool(st["keep_extra"]))
    anim, report = retarget(clip, opts)
    if report.folded:
        notes.append("folded: " + "; ".join(f"{k} += {', '.join(v)}" for k, v in report.folded.items()))
    if report.extra_joints:
        notes.append(f"{len(report.extra_joints)} Second Life joints without a limb of their own are carried along "
                     "unchanged under their own names (Active Worlds ignores them; saving back to Second Life restores them)")
    elif report.dropped_joints:
        notes.append(f"{len(report.dropped_joints)} moving SL joints have no limb here")
    if abs(float(st["bob"]) - 1.0) > 1e-9:
        ground.scale_vertical(anim, float(st["bob"]))
    gmodel = gmodel_av if gmodel_av else ground.model_from_skeleton(height_m=th or st["source_height"] * scale, label="stick figure")
    gmodel.label = _avatars[avatar_id]["name"] if avatar_id else "stick figure"
    source_curve = None
    if st["ground"] == "contact":
        raw_anim, _ = retarget(clip, RetargetOptions(**{**opts.__dict__, "scale": 1.0, "rest": None}))
        stick = ground.model_from_skeleton()
        f_src, _ = ground.fit_vertical_scale(raw_anim, stick)
        ground.scale_vertical(raw_anim, f_src)
        src_rep = ground.analyse(raw_anim, stick)
        source_curve = list(zip(src_rep.times_ms, src_rep.clearance))
    ground.REFERENCE = st["floor_ref"]
    grep = ground.apply_fix(anim, gmodel, st["ground"], offset=float(st["pelvis_offset"]), source_curve=source_curve)
    notes.append(grep.summary())
    skel = default_skeleton()
    return {
        "title": src["stem"], "source": _clip_json(clip), "skeleton": _skeleton_json(skel, set(clip.tracks)),
        "seq": _seq_json(anim), "avatar": avatar_json(model) if model is not None else None,
        "limbMap": {k: v for k, v in DEFAULT_MAP.items()}, "slToAw": list(SL_TO_AW), "scale": scale,
        "sourceHeight": st["source_height"], "targetHeight": th or st["source_height"] * scale,
        "notes": notes, "names": names, "limbs": report.limbs_written,
        "ground": {"min": grep.min_clearance, "max": grep.max_clearance, "fix": grep.fix},
    }


def show_aw(source_id: str, avatar_id: str | None, made_for: str = "auto") -> dict:
    """An AW sequence on the avatar (or a stick figure). The only change made: arm limbs
    are converted when the sequence was made for the other standing pose (arms down vs
    T-pose). made_for: "auto" (guess), "down", "tpose" or "asis" (no conversion)."""
    src = _sources[source_id]
    if src["side"] != "aw":
        raise ValueError("source is a Second Life animation; use convert_to_aw")
    seq: SeqAnimation = src["seq"]
    model = _avatars[avatar_id]["model"] if avatar_id else None
    guess, reason = armpose.guess_made_for(seq)
    used = guess if made_for in (None, "", "auto") else (None if made_for == "asis" else made_for)
    pivots = model.limb_pivots() if model is not None else None
    target = armpose.avatar_kind(pivots)
    changed: list = []
    if used is not None:
        seq, changed = armpose.convert(seq, used, pivots)
    made = {"guess": guess or "asis", "reason": reason, "used": used or "asis", "avatar": target or "none",
            "changed": len(changed)}
    skel = default_skeleton()
    return {
        "title": src["stem"], "source": {"duration": 0, "loop": True, "tracks": {}, "name": ""},
        "skeleton": _skeleton_json(skel, set()), "seq": _seq_json(seq),
        "avatar": avatar_json(model) if model is not None else None,
        "limbMap": {k: v for k, v in DEFAULT_MAP.items()}, "slToAw": list(SL_TO_AW), "scale": 1.0,
        "sourceHeight": 1.76, "targetHeight": model.height_m() if model is not None else 1.76,
        "notes": [f"Active Worlds sequence {src['name']}, shown as stored apart from the arm conversion below; no scaling. "
                  "The fit controls only move the pelvis on top of it."]
                 + ([f"arms converted from {armpose.LABELS[used]} to {armpose.LABELS[target]}: {len(changed)} limbs"] if changed else []),
        "names": "as loaded", "limbs": [lb.name for lb in seq.limbs], "madeFor": made,
    }


def show_avatar(avatar_id: str | None) -> dict:
    """The avatar (or stick figure) standing still, for the page before anything is loaded."""
    model = _avatars[avatar_id]["model"] if avatar_id else None
    skel = default_skeleton()
    return {
        "title": _avatars[avatar_id]["name"] if avatar_id else "stick figure",
        "source": {"duration": 0, "loop": True, "tracks": {}, "name": ""},
        "skeleton": _skeleton_json(skel, set()), "seq": {"duration_ms": 1000, "limbs": []},
        "avatar": avatar_json(model) if model is not None else None,
        "limbMap": {k: v for k, v in DEFAULT_MAP.items()}, "slToAw": list(SL_TO_AW), "scale": 1.0,
        "sourceHeight": 1.76, "targetHeight": model.height_m() if model is not None else 1.76,
        "notes": ["standing still: add an animation or pick an official sequence"], "names": "", "limbs": [],
    }


# --- export ------------------------------------------------------------------------------

def _seq_from_json(limbs_json, duration_ms: int) -> SeqAnimation:
    try:
        limbs_json = limbs_json.to_py()
    except AttributeError:
        pass
    anim = SeqAnimation(duration_ms=int(duration_ms))
    for l in limbs_json:
        lb = SeqLimb(l["name"])
        for k in l["keys"]:
            lb.keys.append(SeqKey(int(k[0]), (k[1], k[2], k[3]), float(k[4]), (k[5], k[6], k[7])))
        anim.limbs.append(lb)
    return anim


def export_aw(limbs_json, duration_ms: int, fmt: str, comment: str = "", set_name: str = "limbo") -> bytes:
    anim = _seq_from_json(limbs_json, duration_ms)
    if comment:
        anim.comments.append("# " + comment)
    if fmt == "binary":
        return write_binary_seq(text_to_binary(anim))
    if fmt == "dx":
        # the DirectX animation format takes each limb's first key as its neutral pose (AW wiki, DX Animation)
        from .retarget import _layout_keys
        for lb in anim.limbs:
            if lb.keys:
                lb.keys = _layout_keys(lb.keys, anim.duration_ms, True)
        return format_dx_seq(anim, set_name=set_name).encode("ascii", "replace")
    return format_text_seq(anim).encode("ascii", "replace")


def export_sl(limbs_json, duration_ms: int, fmt: str, avatar_id: str | None = None, scale: float = 1.0,
              name: str = "animation") -> dict:
    """AW limbs (as shown on the page) -> Second Life .anim or .bvh: {data, notes}. Raises ValueError
    (a plain message) for what the uploader would refuse: over 60 s, or no Second Life joint at all."""
    anim = _seq_from_json(limbs_json, duration_ms)
    rest = None
    limbs = [aw_names.to_classic(lb.name) or lb.name for lb in anim.limbs]
    if avatar_id:
        rest = rest_pose_from_avatar(_avatars[avatar_id]["model"], limbs)
    clip, _ = retarget_reverse(anim, limbs, rest=rest, scale=scale, name=name)
    problems = upload_problems(clip)
    if problems:
        raise ValueError(problems[0])
    if fmt == "bvh":
        return {"data": write_bvh(clip).encode("ascii"), "notes": []}
    left = unknown_joints(clip)
    notes = [f"left out {len(left)} limb{'s' if len(left) != 1 else ''} Second Life has no joint for "
             f"({', '.join(left[:6])}{', …' if len(left) > 6 else ''}): with them the upload is refused"] if left else []
    return {"data": write_anim(clip), "notes": notes}


IMAGE_SUFFIXES = (".jpg", ".jpeg", ".png", ".bmp", ".gif", ".tga")


def zip_images(data) -> dict:
    """The images inside a zip (a model zipped with its textures): file name (no folders) -> bytes."""
    raw = _bytes(data)
    out = {}
    if raw[:2] != b"PK":
        return out
    import io, zipfile
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        for n in zf.namelist():
            if n.lower().endswith(IMAGE_SUFFIXES) and not n.endswith("/"):
                out[n.replace("\\", "/").rsplit("/", 1)[-1]] = zf.read(n)
    return out


def unzip_text(data) -> str:
    """The first file of a zip (or a gzip, or plain bytes) as text: object-path registries
    such as avatars.zip -> avatars.dat."""
    raw = _bytes(data)
    if raw[:2] == b"\x1f\x8b":
        import gzip
        return gzip.decompress(raw).decode("latin-1")
    if raw[:2] == b"PK":
        import io, zipfile
        with zipfile.ZipFile(io.BytesIO(raw)) as zf:
            names = [n for n in zf.namelist() if not n.endswith("/")]
            return zf.read(names[0]).decode("latin-1") if names else ""
    return raw.decode("latin-1")
