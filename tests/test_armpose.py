import math
from pathlib import Path

from limbo import armpose, web
from limbo import quat as Q
from limbo.avatar import load_avatar

APP = Path(__file__).resolve().parent.parent / "app"


def _seq(name):
    info = web.load_source(name, (APP / "seqs" / name).read_bytes())
    return web._sources[info["id"]]["seq"]


def test_guess_classic_and_skinned_sequences():
    assert armpose.guess_made_for(_seq("helmut01.seq"))[0] == armpose.DOWN
    assert armpose.guess_made_for(_seq("fl_fforward.seq"))[0] == armpose.TPOSE
    assert armpose.guess_made_for(_seq("qblink.seq"))[0] is None          # no arms in it


def test_avatar_kinds():
    assert armpose.avatar_kind(load_avatar(APP / "avatars" / "helmut.rwx").limb_pivots()) == armpose.DOWN
    assert armpose.avatar_kind(load_avatar(APP / "avatars" / "sile_abby.zip").limb_pivots()) == armpose.TPOSE
    assert armpose.avatar_kind(load_avatar(APP / "avatars" / "bike.rwx").limb_pivots()) is None


def test_converted_t_pose_walk_hangs_the_arms_on_an_arms_down_avatar():
    seq = _seq("fl_fforward.seq")
    piv = load_avatar(APP / "avatars" / "helmut.rwx").limb_pivots()
    out, changed = armpose.convert(seq, armpose.TPOSE, piv)
    assert "lfshoulder" in [c.lower() for c in changed] or any("shoulder" in c.lower() for c in changed)
    # the converted shoulder rotation keeps Helmut's hanging upper arm roughly hanging
    lb = next(l for l in out.limbs if l.name.lower().endswith("lfshoulder"))
    k = lb.keys[len(lb.keys) // 2]
    q = Q.from_axis_angle(k.axis, math.radians(k.angle_deg))
    arm = Q.rotate(q, Q.vsub(piv["lfelbow"], piv["lfshoulder"]))
    assert arm[1] / Q.vlen(arm) < -0.6
    # legs untouched
    assert next(l for l in out.limbs if l.name.lower().endswith("lfknee")) is next(l for l in seq.limbs if l.name.lower().endswith("lfknee"))
