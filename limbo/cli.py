"""Command-line interface."""
from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path

from . import __version__
from . import quat as Q


def _read_file(path: Path) -> bytes:
    """Read a file, transparently unpacking a gzip or a zip that holds one file."""
    import gzip
    import io
    import zipfile
    data = path.read_bytes()
    if data[:2] == b"\x1f\x8b":
        return gzip.decompress(data)
    if zipfile.is_zipfile(io.BytesIO(data)):
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            names = [n for n in zf.namelist() if not n.endswith("/")]
            if len(names) == 1:
                return zf.read(names[0])
    return data


def _sniff(path: Path) -> str:
    data = _read_file(path)
    from . import rwx, seq_binary, seq_text, sl_anim, sl_bvh

    ext = path.suffix.lower()
    if sl_bvh.looks_like_bvh(data):
        return "bvh"
    if seq_text.looks_like_text_seq(data):
        return "seq_text"
    if seq_binary.looks_like_binary_seq(data):
        return "seq_binary"
    if ext == ".anim" or sl_anim.looks_like_anim(data):
        return "anim"
    if rwx.looks_like_rwx(data) or ext == ".rwx":
        return "rwx"
    if data.lstrip()[:3] == b"xof":
        return "x"
    return "unknown"


def _fmt_vec(v) -> str:
    return f"({v[0]:+.3f}, {v[1]:+.3f}, {v[2]:+.3f})"


def inspect_anim(path: Path, verbose: bool) -> None:
    from .sl_anim import read_anim

    clip, info = read_anim(_read_file(path), name=path.stem)
    print(f"Second Life .anim  {path.name}  ({info.size} bytes)")
    print(f"  version {info.version}.{info.sub_version}  base priority {clip.base_priority}  hand pose {clip.hand_pose}")
    print(f"  duration {clip.duration:.3f} s  loop={clip.loop} in={clip.loop_in:.3f} out={clip.loop_out:.3f}  "
          f"ease in/out {clip.ease_in:.2f}/{clip.ease_out:.2f}  emote {clip.emote!r}")
    print(f"  joints {info.num_joints}  constraints {info.num_constraints}")
    moving = sum(1 for t in clip.tracks.values() if t.has_motion())
    print(f"  joints with actual motion: {moving}")
    print(f"  {'joint':20s} {'prio':>4s} {'rot':>5s} {'pos':>5s}  max rot   position range (m)")
    for name, prio, nrot, npos in sorted(info.joints, key=lambda j: j[0]):
        tr = clip.tracks[name]
        max_ang = max((math.degrees(Q.angle_between(Q.IDENTITY, q)) for _, q in tr.rot), default=0.0)
        line = f"  {name:20s} {prio:4d} {nrot:5d} {npos:5d}  {max_ang:6.1f}°"
        if npos:
            xs = [p[0] for _, p in tr.pos]
            ys = [p[1] for _, p in tr.pos]
            zs = [p[2] for _, p in tr.pos]
            line += f"  x[{min(xs):+.3f},{max(xs):+.3f}] y[{min(ys):+.3f},{max(ys):+.3f}] z[{min(zs):+.3f},{max(zs):+.3f}]"
        if verbose or nrot or npos:
            print(line)


def inspect_bvh(path: Path, verbose: bool) -> None:
    from .sl_bvh import bvh_hip_height_m, bvh_rest_height_m, bvh_to_clip, read_bvh
    from .sl_skeleton import default_skeleton

    bvh = read_bvh(path)
    print(f"BVH  {path.name}")
    print(f"  joints {len(bvh.order)}  channels {bvh.channel_count()}  frames {len(bvh.frames)} "
          f"(declared {bvh.declared_frames})  frame time {bvh.frame_time:.5f} s ({1 / bvh.frame_time:.1f} fps)")
    hip = bvh_hip_height_m(bvh)
    print(f"  root {bvh.root.name} offset {_fmt_vec(bvh.root.offset)} channels {' '.join(bvh.root.channels)}")
    if hip:
        print(f"  hip height {hip:.3f} m (SL default skeleton: 1.067 m)   rest height {bvh_rest_height_m(bvh):.3f} m")
    skel = default_skeleton()
    unmapped = [j for j in bvh.order if skel.resolve(j) is None]
    print(f"  SL duration after upload rules: {max(0, len(bvh.frames) - 2) * bvh.frame_time:.3f} s;  unmapped joints: {len(unmapped)}")
    if unmapped:
        print("   ", ", ".join(unmapped[:20]) + (" ..." if len(unmapped) > 20 else ""))
    if verbose:
        clip, _ = bvh_to_clip(bvh, skel, name=path.stem)
        for name in bvh.order:
            j = bvh.joints[name]
            sl = skel.resolve(name) or "-"
            tr = clip.tracks.get(sl)
            max_ang = max((math.degrees(Q.angle_between(Q.IDENTITY, q)) for _, q in tr.rot), default=0.0) if tr else 0.0
            depth = 0
            p = j.parent
            while p:
                depth += 1
                p = bvh.joints[p].parent
            print(f"  {'  ' * depth}{name} -> {sl}  ch={len(j.channels)}  max rot {max_ang:.1f}°")


def inspect_seq_text(path: Path, verbose: bool) -> None:
    from .aw_names import to_classic
    from .seq_text import read_text_seq, validate

    from .seq_text import parse_text_seq
    anim = parse_text_seq(_read_file(path).decode("utf-8-sig", errors="replace"))
    print(f"Active Worlds text .seq (AWSQ)  {path.name}")
    print(f"  version {anim.version}  limbs {len(anim.limbs)}  duration {anim.duration_ms} ms")
    for c in anim.comments:
        print(f"  {c}")
    problems = validate(anim)
    for p in anim.warnings + problems:
        print(f"  PROBLEM: {p}")
    print(f"  {'limb':16s} {'classic':12s} {'keys':>5s}  max angle  translation range")
    for lb in anim.limbs:
        classic = to_classic(lb.name) or "?"
        max_ang = max((abs(((k.angle_deg + 180) % 360) - 180) for k in lb.keys), default=0.0)
        tr = [k.trans for k in lb.keys]
        span = max(Q.vlen(Q.vsub(a, tr[0])) for a in tr) if tr else 0.0
        line = f"  {lb.name:16s} {classic:12s} {len(lb.keys):5d}  {max_ang:7.1f}°"
        if span > 1e-6:
            xs, ys, zs = [t[0] for t in tr], [t[1] for t in tr], [t[2] for t in tr]
            line += f"   x[{min(xs):+.3f},{max(xs):+.3f}] y[{min(ys):+.3f},{max(ys):+.3f}] z[{min(zs):+.3f},{max(zs):+.3f}]"
        print(line)


def inspect_seq_binary(path: Path, verbose: bool) -> None:
    from .aw_names import to_classic
    from .seq_binary import read_binary_seq

    seq = read_binary_seq(_read_file(path))
    print(f"Active Worlds binary .seq (LifeForms)  {path.name}")
    print(f"  magic {seq.magic:#x}  total frames {seq.total_frames} (30 fps -> {(seq.total_frames - 1) / 30:.3f} s)  "
          f"model {seq.model_name!r}  root {seq.root_name!r}")
    for p in seq.warnings:
        print(f"  PROBLEM: {p}")
    print(f"  joints {len(seq.joints)}  blocks {len(seq.blocks)}")
    for j in seq.joints:
        max_ang = max((math.degrees(Q.to_axis_angle(q)[1]) for _, q in j.keys), default=0.0)
        print(f"  {j.name:16s} {to_classic(j.name) or '?':12s} keys {len(j.keys):5d}  max angle {max_ang:6.1f}°")
    loc = seq.location_keys()
    if loc:
        xs, ys, zs = [v[0] for _, v in loc], [v[1] for _, v in loc], [v[2] for _, v in loc]
        print(f"  location keys {len(loc)}: x[{min(xs):+.3f},{max(xs):+.3f}] y[{min(ys):+.3f},{max(ys):+.3f}] z[{min(zs):+.3f},{max(zs):+.3f}]")
    for i, b in enumerate(seq.blocks[3:], 4):
        print(f"  block {i}: {len(b.keys)} keys x {b.data_len} bytes")


def inspect_rwx(path: Path, verbose: bool) -> None:
    from .aw_names import TAG_TO_CLASSIC
    from .rwx import read_rwx, transform_point

    from .rwx import parse_rwx
    model = parse_rwx(_read_file(path).decode("latin-1"))
    print(f"RenderWare .rwx  {path.name}")
    print(f"  clumps {len(model.clumps()) - 1}  vertices {model.vertex_count()}  faces {model.face_count()}  protos {len(model.protos)}")
    bb = model.bbox()
    if bb:
        print(f"  bbox (decametres) min {_fmt_vec(bb[0])} max {_fmt_vec(bb[1])}   height {model.height_m():.2f} m")
    tagged = model.tagged()
    names = {t: TAG_TO_CLASSIC.get(t, "?") for t in sorted(tagged)}
    print(f"  tags ({len(tagged)}): " + ", ".join(f"{t}={n}" for t, n in names.items()))
    missing = [f"{t}={n}" for t, n in TAG_TO_CLASSIC.items() if t <= 22 and t not in tagged]
    if missing:
        print(f"  standard limbs missing: {', '.join(missing)}")
    if model.unknown_commands:
        print(f"  unhandled commands: {dict(model.unknown_commands)}")
    if model.skipped_faces:
        print(f"  faces skipped, they name vertices that do not exist: {model.skipped_faces}")
    if model.ignored_lines:
        shown = "; ".join(f"line {n} ({why})" for n, why in model.ignored_lines[:5])
        print(f"  lines passed over, as Active Worlds does: {len(model.ignored_lines)}: {shown}")
    if verbose:
        def show(c, depth):
            if c.parent is None:
                for ch in c.children:
                    show(ch, depth)
                return
            piv = transform_point(c.world_matrix(), (0.0, 0.0, 0.0))
            tag = f"tag {c.tag} ({TAG_TO_CLASSIC.get(c.tag, '?')})" if c.tag is not None else "untagged"
            print(f"  {'  ' * depth}{tag}: {len(c.vertices)} verts, {len(c.faces)} faces, pivot {_fmt_vec(piv)}")
            for ch in c.children:
                show(ch, depth + 1)
        show(model.root, 0)


def cmd_inspect(args) -> int:
    rc = 0
    for p in args.files:
        path = Path(p)
        if not path.exists():
            print(f"{p}: not found", file=sys.stderr)
            rc = 1
            continue
        kind = _sniff(path)
        try:
            if kind == "anim":
                inspect_anim(path, args.verbose)
            elif kind == "bvh":
                inspect_bvh(path, args.verbose)
            elif kind == "seq_text":
                inspect_seq_text(path, args.verbose)
            elif kind == "seq_binary":
                inspect_seq_binary(path, args.verbose)
            elif kind == "rwx":
                inspect_rwx(path, args.verbose)
            elif kind == "x":
                print(f"{path.name}: DirectX text file (model or animation); inspect support pending")
            else:
                print(f"{p}: unrecognised format ({kind})", file=sys.stderr)
                rc = 1
        except ValueError as e:
            print(f"{p}: {e}", file=sys.stderr)
            rc = 1
        print()
    return rc



# --- convert / preview --------------------------------------------------------------

def _load_clip(path: Path):
    from .sl_anim import read_anim
    from .sl_bvh import bvh_to_clip, read_bvh

    kind = _sniff(path)
    if kind == "anim":
        clip, _ = read_anim(_read_file(path), name=path.stem)
        return clip, []
    if kind == "bvh":
        from .sl_bvh import parse_bvh
        clip, unmapped = bvh_to_clip(parse_bvh(_read_file(path).decode("utf-8-sig", errors="replace")), name=path.stem)
        return clip, unmapped
    raise ValueError(f"{path.name}: not a .anim or .bvh file ({kind})")


def _load_avatar(path: str | None):
    if not path:
        return None
    from .rwx import read_rwx
    from .rwx import parse_rwx
    p = Path(path)
    if _sniff(p) != "rwx":
        raise ValueError(f"{p.name}: only .rwx avatars are supported for now")
    return parse_rwx(_read_file(p).decode("latin-1"))


def _limbs_for(args, avatar):
    from .aw_names import TAG_TO_CLASSIC
    from .retarget import LIMB_SETS
    if args.limbs:
        if args.limbs in LIMB_SETS:
            return list(LIMB_SETS[args.limbs])
        return [l.strip() for l in args.limbs.split(",") if l.strip()]
    if avatar is not None:
        return [TAG_TO_CLASSIC[t] for t in sorted(avatar.tagged()) if t in TAG_TO_CLASSIC]
    return list(LIMB_SETS["classic17"])


def _convert_one(src: Path, args, avatar, target_height: float | None, out_dir: Path, tag: str):
    """Convert one file for one target height. Returns (paths written, notes)."""
    from . import ground
    from .preview import build_preview
    from .retarget import RetargetOptions, retarget, scale_factor
    from .seq_binary import text_to_binary, write_binary_seq
    from .seq_text import format_text_seq

    clip, unmapped = _load_clip(src)
    notes = []
    if unmapped:
        notes.append(f"{len(unmapped)} BVH joints not in the SL skeleton were ignored")
    limbs = _limbs_for(args, avatar)
    name_style = args.names
    if name_style == "auto":
        # classic tagged .rwx avatars answer to classic names; skinned/CAV avatars (and
        # the unknown case) to aw_* CAV names, which 5.1+ browsers use
        name_style = "classic" if (avatar is not None and Path(args.avatar).suffix.lower() == ".rwx") else "cav"
    notes.append(f"limb names: {name_style}")

    # scale for the avatar size
    if args.scale is not None:
        scale = args.scale
        scale_note = f"translation scale {scale:.3f} (given)"
    else:
        model_for_hip = ground.model_from_rwx(avatar) if avatar is not None else None
        target_hip = model_for_hip.pelvis_height() if model_for_hip else None
        th = target_height or (avatar.height_m() if avatar is not None else None)
        by = args.scale_by or ("hip" if target_hip else "height")
        scale = scale_factor(th, args.source_height, target_hip, by=by)
        basis = f"hip height ({target_hip:.2f} m vs SL 1.07 m)" if (by == "hip" and target_hip) else "height"
        scale_note = f"translation scale {scale:.3f} by {basis} (target {th or args.source_height:.2f} m vs SL {args.source_height:.2f} m)"
    notes.append(scale_note)

    rest = None
    if avatar is not None and not args.no_rest_fix:
        from .retarget import rest_pose_from_avatar
        rest = rest_pose_from_avatar(avatar, limbs)
        big = [(l, math.degrees(Q.to_axis_angle(q)[1])) for l, q in rest.rotation.items()]
        big = [(l, a) for l, a in big if a > 2.0]
        if big:
            notes.append("rest pose compensation: " + ", ".join(f"{l} {a:.0f}°" for l, a in big))
    opts = RetargetOptions(
        rest=rest,
        limbs=limbs, name_style=name_style, scale=scale, neutral_first=args.neutral_first,
        child_translation=args.child_translation, loop_trim=not args.no_loop_trim,
        invert_xz=frozenset(l.strip() for l in (args.invert_xz or "").split(",") if l.strip()),
        drop_static=args.drop_static,
    )
    anim, report = retarget(clip, opts)
    if report.folded:
        notes.append("folded: " + "; ".join(f"{k} += {', '.join(v)}" for k, v in report.folded.items()))
    if report.dropped_joints:
        notes.append(f"{len(report.dropped_joints)} moving SL joints have no limb here: " + ", ".join(report.dropped_joints[:8]) + (" ..." if len(report.dropped_joints) > 8 else ""))

    # ground analysis / fix on the avatar or on a stick figure of the target height
    if avatar is not None:
        gmodel = ground.model_from_rwx(avatar, label=Path(args.avatar).name)
    else:
        gmodel = ground.model_from_skeleton(height_m=target_height or args.source_height * scale, label="stick figure")
    if abs(args.bob - 1.0) > 1e-9:
        ground.scale_vertical(anim, args.bob)
        notes.append(f"vertical pelvis motion x{args.bob:.2f} (--bob)")
    if args.guess_source:
        # which leg length keeps the feet planted on the SL skeleton with the raw motion?
        raw_anim, _ = retarget(clip, RetargetOptions(**{**opts.__dict__, "scale": 1.0, "rest": None}))
        f, resid = ground.fit_vertical_scale(raw_anim, ground.model_from_skeleton())
        notes.append(f"source guess: pelvis bob fits legs of {1.067 / f:.2f} m hip height (SL default 1.07; x{f:.2f}, "
                     f"residual {resid * 100:.1f} cm) - only meaningful for walks/idles")
    source_curve = None
    if args.ground == "contact":
        # contact phases are read off the SL figure after fitting its own up/down amplitude
        # (the clip was rarely made for the default skeleton), so stance plateaus sit at the minimum
        raw_anim, _ = retarget(clip, RetargetOptions(**{**opts.__dict__, "scale": 1.0, "rest": None}))
        stick = ground.model_from_skeleton()
        f_src, _ = ground.fit_vertical_scale(raw_anim, stick)
        ground.scale_vertical(raw_anim, f_src)
        src_rep = ground.analyse(raw_anim, stick)
        source_curve = list(zip(src_rep.times_ms, src_rep.clearance))
    ground.REFERENCE = args.floor_ref
    grep = ground.apply_fix(anim, gmodel, args.ground, offset=args.pelvis_offset, source_curve=source_curve)
    notes.append(grep.summary())

    written = []
    stem = src.stem + tag
    fmts = {"both": {"text", "binary"}, "all": {"text", "binary", "dx"}}.get(args.format, {args.format})
    if "dx" in fmts:
        from .seq_dx import format_dx_seq
        if not args.neutral_first:
            # the DX format assumes the first key is the neutral pose
            dx_anim, _ = retarget(clip, RetargetOptions(**{**opts.__dict__, "neutral_first": True}))
        else:
            dx_anim = anim
        if grep.fix != "none":
            ground.apply_fix(dx_anim, gmodel, args.ground, offset=args.pelvis_offset, source_curve=source_curve)
        p = (out_dir / ("dx" if len(fmts) > 1 else "") / f"{stem}.seq")
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(format_dx_seq(dx_anim, set_name=src.stem, conjugate=args.dx_conjugate).encode("ascii", "replace"))
        written.append(p)
    if "text" in fmts:
        p = (out_dir / ("text" if len(fmts) > 1 else "") / f"{stem}.seq")
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(format_text_seq(anim).encode("ascii", "replace"))
        written.append(p)
    if "binary" in fmts:
        p = (out_dir / ("binary" if len(fmts) > 1 else "") / f"{stem}.seq")
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(write_binary_seq(text_to_binary(anim)))
        written.append(p)
    if args.preview:
        p = out_dir / f"{stem}.preview.html"
        build_preview(clip, anim, avatar, p, title=f"{src.stem}{tag}", scale=scale,
                      source_height=args.source_height, target_height=target_height or (avatar.height_m() if avatar else None),
                      notes=notes + [f"limbs: {', '.join(report.limbs_written)}"])
        written.append(p)
    return written, notes, report


def _convert_seq_to_sl(src: Path, args, avatar, out_dir: Path):
    from .retarget import retarget_reverse, rest_pose_from_avatar, scale_factor
    from .seq_binary import binary_to_text, read_binary_seq
    from .seq_text import read_text_seq
    from .sl_anim import unknown_joints, upload_problems, write_anim
    from .sl_bvh import write_bvh
    from . import aw_names, ground

    from .seq_text import parse_text_seq
    kind = _sniff(src)
    if kind == "seq_text":
        anim = parse_text_seq(_read_file(src).decode("utf-8-sig", errors="replace"))
    elif kind == "seq_binary":
        anim = binary_to_text(read_binary_seq(_read_file(src)))
    else:
        raise ValueError(f"{src.name}: DirectX-text .seq input is not supported yet")
    limbs = [aw_names.to_classic(lb.name) or lb.name for lb in anim.limbs]
    rest = rest_pose_from_avatar(avatar, limbs) if (avatar is not None and not args.no_rest_fix) else None
    if args.scale is not None:
        scale = args.scale
    elif avatar is not None:
        hip = ground.model_from_rwx(avatar).pelvis_height()
        scale = scale_factor(avatar.height_m(), args.source_height, hip, by=args.scale_by or "hip")
    else:
        scale = 1.0
    clip, rep = retarget_reverse(anim, limbs, rest=rest, scale=scale, name=src.stem)
    problems = upload_problems(clip)
    if problems:
        raise ValueError(f"{src.name}: {problems[0]}")
    fmts = {"both": {"anim", "bvh"}, "all": {"anim", "bvh"}}.get(args.format, {args.format})
    if not fmts & {"anim", "bvh"}:
        fmts = {"anim"}
    written = []
    for fmt in sorted(fmts & {"anim", "bvh"}):
        p = out_dir / f"{src.stem}.{fmt}"
        p.write_bytes(write_anim(clip) if fmt == "anim" else write_bvh(clip).encode("ascii"))
        written.append(p)
    notes = [f"to Second Life: translation scale 1/{scale:.3f}" + (", rest pose compensation removed" if rest else "")]
    if rep.dropped_joints:
        notes.append("limbs Second Life has no joint for: " + ", ".join(rep.dropped_joints)
                     + (" (kept in the .bvh, left out of the .anim: with them the upload is refused)" if "anim" in fmts else " (kept in the .bvh)"))
    return written, notes, rep


def cmd_convert(args) -> int:
    from .retarget import height_series

    out_dir = Path(args.out or ".")
    out_dir.mkdir(parents=True, exist_ok=True)
    try:
        avatar = _load_avatar(args.avatar)
    except ValueError as e:
        print(e, file=sys.stderr)
        return 1
    heights: list[float | None]
    if args.heights:
        heights = list(height_series(args.heights))
    elif args.height:
        heights = [args.height]
    else:
        heights = [None]
    rc = 0
    for f in args.files:
        src = Path(f)
        if _sniff(src) in ("seq_text", "seq_binary", "x"):
            try:
                written, notes, report = _convert_seq_to_sl(src, args, avatar, out_dir)
                print(f"{src.name}: {report.duration_ms} ms, {len(report.limbs_written)} limbs -> " + ", ".join(str(p) for p in written))
                for n in notes:
                    print(f"    {n}")
            except ValueError as e:
                print(f"{src.name}: {e}", file=sys.stderr)
                rc = 1
            continue
        for h in heights:
            tag = f"_h{int(round(h * 100)):03d}" if (h is not None and len(heights) > 1) else ""
            try:
                written, notes, report = _convert_one(src, args, avatar, h, out_dir, tag)
            except ValueError as e:
                print(f"{src.name}: {e}", file=sys.stderr)
                rc = 1
                continue
            print(f"{src.name}{tag}: {report.duration_ms} ms, {len(report.limbs_written)} limbs -> " + ", ".join(str(p) for p in written))
            for n in notes:
                print(f"    {n}")
    return rc


def cmd_preview(args) -> int:
    args.format = "text"
    args.preview = True
    return cmd_convert(args)


def _add_convert_args(p, preview_only=False):
    p.add_argument("files", nargs="+", help=".anim or .bvh files")
    p.add_argument("-o", "--out", help="output folder (default: current)")
    p.add_argument("--avatar", help=".rwx avatar: limb set, size and ground test come from it")
    p.add_argument("--limbs", help="limb set: classic17 (default without avatar), classic22, all, or a comma list of classic names")
    p.add_argument("--names", default="auto", choices=["auto", "classic", "aw_classic", "cav", "dx"],
                   help="limb name style; auto = classic for .rwx avatars, cav (aw_shoulderl) otherwise")
    if not preview_only:
        p.add_argument("--format", default="text", choices=["text", "binary", "dx", "both", "all", "anim", "bvh"],
                       help="to AW: text = AWSQ (default, plays on every browser since 3.3), dx = DirectX-text (5.1+ skinned avatars), binary = legacy LifeForms, both = text+binary, all = every format. "
                            "to SL (.seq input): anim (default), bvh, both")
        p.add_argument("--dx-conjugate", action="store_true", help="write DirectX rotation keys as inverse quaternions (if in-world rotations come out mirrored)")
        p.add_argument("--preview", action="store_true", help="also write an HTML preview next to the output")
    p.add_argument("--height", type=float, help="target avatar height in metres (scales translation)")
    p.add_argument("--heights", help="series start:stop:step in metres, one file per height, e.g. 1.4:2.2:0.1")
    p.add_argument("--source-height", type=float, default=1.76, help="height the SL animation was made for (default 1.76, the default SL skeleton)")
    p.add_argument("--scale", type=float, help="explicit translation scale factor (overrides heights)")
    p.add_argument("--scale-by", choices=["height", "hip"], help="derive the scale from total height or from pelvis height (default: hip when an avatar is given, else height)")
    p.add_argument("--ground", default="none", choices=["none", "offset", "flat", "plant", "contact", "fit"],
                   help="offset: lift the pelvis so the lowest point just touches the floor; flat: constant lift taken at the moment a foot is flattest (what touches per --floor-ref); plant: glue the lowest point to the floor at every key; "
                        "contact: plant only while the SL figure has a foot down, flight phases keep their arc (recommended); "
                        "fit: find the vertical-motion scale that keeps the feet steadiest, then lift")
    p.add_argument("--bob", type=float, default=1.0, help="extra scale on the pelvis's up/down motion (taste; 1.0 = as scaled by height)")
    p.add_argument("--guess-source", action="store_true", help="estimate the leg length the animation was made for (walks/idles)")
    p.add_argument("--pelvis-offset", type=float, default=0.0, help="extra vertical pelvis offset in metres, applied before --ground")
    p.add_argument("--floor-ref", default="all", choices=["all", "stance", "flat"],
                   help="what touches the floor: all = lowest point of anything (default); stance = body plus the standing foot (lower ankle); flat = body plus the flatter foot (a rigid swing foot's toe may dip)")
    p.add_argument("--neutral-first", action=argparse.BooleanOptionalAction, default=True,
                   help="identity key at 0 ms and the first pose at 1 ms (5.1+ convention; --no-neutral-first for old browsers)")
    p.add_argument("--child-translation", action="store_true", help="also write translations of non-pelvis limbs")
    p.add_argument("--no-loop-trim", action="store_true", help="keep frames outside the SL loop in/out points")
    p.add_argument("--invert-xz", help="comma list of classic limbs to apply the LifeForms X/Z sign flip to (calibration aid)")
    p.add_argument("--drop-static", action="store_true", help="leave out limbs that never move")
    p.add_argument("--no-rest-fix", action="store_true", help="do not compensate for the avatar's rest pose differing from SL's T-pose")



def cmd_calib(args) -> int:
    """Write calibration clips: a pelvis hop and one-limb sweeps about each AW axis."""
    from .aw_names import style_name
    from .seq_text import SeqAnimation, SeqKey, SeqLimb, format_text_seq, IDENTITY_AXIS

    out_dir = Path(args.out or "calib")
    out_dir.mkdir(parents=True, exist_ok=True)
    try:
        avatar = _load_avatar(args.avatar)
    except ValueError as e:
        print(e, file=sys.stderr)
        return 1
    limbs = _limbs_for(args, avatar)
    style = args.names
    if style == "auto":
        style = "classic" if (avatar is not None and Path(args.avatar).suffix.lower() == ".rwx") else "cav"
    dur = int(args.duration * 1000)

    def ident(t_end):
        return [SeqKey(0, IDENTITY_AXIS, 0.0), SeqKey(t_end, IDENTITY_AXIS, 0.0)]

    def write(name, special, keys):
        anim = SeqAnimation(duration_ms=dur)
        anim.comments.append(f"# limbo calibration clip: {name}")
        for limb in limbs:
            anim.limbs.append(SeqLimb(style_name(limb, style), keys if limb == special else ident(dur)))
        p = out_dir / f"{name}.seq"
        p.write_bytes(format_text_seq(anim).encode("ascii"))
        print(p)
        if args.preview:
            from .clip import Clip
            from .preview import build_preview
            build_preview(Clip(name=name, duration=args.duration), anim, avatar, out_dir / f"{name}.preview.html",
                          title=name, notes=[f"calibration clip {name}: only the Active Worlds figure moves"])

    h = args.hop
    write("hop_pelvis_up", "pelvis", [
        SeqKey(0, IDENTITY_AXIS, 0.0), SeqKey(dur // 2, IDENTITY_AXIS, 0.0, (0.0, h, 0.0)), SeqKey(dur, IDENTITY_AXIS, 0.0)])
    write("hop_pelvis_fwd", "pelvis", [
        SeqKey(0, IDENTITY_AXIS, 0.0), SeqKey(dur // 2, IDENTITY_AXIS, 0.0, (0.0, 0.0, h)), SeqKey(dur, IDENTITY_AXIS, 0.0)])
    for limb in args.limb.split(","):
        limb = limb.strip()
        for axis_name, axis in (("x", (1.0, 0.0, 0.0)), ("y", (0.0, 1.0, 0.0)), ("z", (0.0, 0.0, 1.0))):
            write(f"sweep_{limb}_{axis_name}", limb, [
                SeqKey(0, axis, 0.0), SeqKey(dur // 3, axis, args.angle), SeqKey(dur, axis, args.angle)])
    print()
    print("Expected if the axis mapping is right (AW: +X = avatar's left, +Y = up, +Z = forward):")
    print(f"  hop_pelvis_up   : the whole avatar rises {h:.2f} m and comes back")
    print(f"  hop_pelvis_fwd  : the avatar moves {h:.2f} m forward and back")
    print(f"  sweep_<limb>_x  : rotation about the left-right axis (an arm swings forward/back, pitches)")
    print(f"  sweep_<limb>_y  : rotation about the vertical axis (twist about the body's up axis)")
    print(f"  sweep_<limb>_z  : rotation about the forward axis (an arm swings out sideways)")
    print("  positive angles follow the right-hand rule about the axis; note which ones go the other way")
    return 0


def cmd_serve(args) -> int:
    """Serve the browser app from this machine only (the app runs fully in the browser)."""
    import functools
    import http.server
    import threading
    import webbrowser

    app_dir = Path(args.dir) if args.dir else Path(__file__).resolve().parent.parent / "app"
    if not (app_dir / "index.html").exists():
        print(f"app folder not found: {app_dir}", file=sys.stderr)
        return 1
    if not (app_dir / "vendor" / "pyodide" / "pyodide.js").exists():
        print("app/vendor is missing: run `python tools/fetch_vendor.py` once (downloads the offline runtime)", file=sys.stderr)
        return 1
    if not (app_dir / "limbo.zip").exists():
        print("app/limbo.zip is missing: run `python tools/build_app.py`", file=sys.stderr)
        return 1
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(app_dir))
    http.server.SimpleHTTPRequestHandler.log_message = lambda *a, **k: None
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    url = f"http://127.0.0.1:{srv.server_address[1]}/"
    print(f"limbo app at {url}  (local only; Ctrl+C to stop)")
    if not args.no_browser:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="limbo", description="Second Life animations -> Active Worlds .seq")
    ap.add_argument("--version", action="version", version=f"limbo {__version__}")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("inspect", help="dump the structure of .anim, .bvh, .seq (text or binary) or .rwx files")
    p.add_argument("files", nargs="+")
    p.add_argument("-v", "--verbose", action="store_true")
    p.set_defaults(func=cmd_inspect)

    p = sub.add_parser("convert", help="convert .anim/.bvh to .seq")
    _add_convert_args(p)
    p.set_defaults(func=cmd_convert)

    p = sub.add_parser("calib", help="write calibration .seq clips (pelvis hop, one-limb axis sweeps) for an in-world test")
    p.add_argument("-o", "--out", help="output folder (default: calib)")
    p.add_argument("--avatar", help=".rwx avatar: limb set and name style come from it")
    p.add_argument("--limbs", help="limb set as for convert")
    p.add_argument("--names", default="auto", choices=["auto", "classic", "aw_classic", "cav", "dx"])
    p.add_argument("--limb", default="lfshoulder,lfhip", help="comma list of limbs to sweep (default lfshoulder,lfhip)")
    p.add_argument("--angle", type=float, default=45.0, help="sweep angle in degrees")
    p.add_argument("--hop", type=float, default=0.5, help="hop distance in metres")
    p.add_argument("--duration", type=float, default=3.0, help="clip length in seconds")
    p.add_argument("--preview", action="store_true", help="also write an HTML preview per clip")
    p.set_defaults(func=cmd_calib)

    p = sub.add_parser("serve", help="open the browser app (runs entirely on this machine, no network needed)")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--dir", help="app folder (default: the repo's app/)")
    p.add_argument("--no-browser", action="store_true")
    p.set_defaults(func=cmd_serve)

    p = sub.add_parser("preview", help="write only an HTML preview of the conversion")
    _add_convert_args(p, preview_only=True)
    p.set_defaults(func=cmd_preview)
    return ap


def main(argv=None) -> int:
    ap = build_parser()
    args = ap.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
