import re

from animtool.retarget import RetargetOptions, retarget
from animtool.seq_dx import format_dx_seq, looks_like_dx_seq
from animtool.sl_anim import read_anim
from conftest import sample


def test_dx_seq_structure():
    clip, _ = read_anim(sample("angry_walk.anim").read_bytes())
    anim, _ = retarget(clip, RetargetOptions(name_style="cav", neutral_first=True))
    text = format_dx_seq(anim)
    assert text.startswith("xof 0303txt 0032\r\n")
    assert looks_like_dx_seq(text.encode())
    assert "AnimTicksPerSecond {\r\n 30;" in text
    assert text.count(" Animation {") == len(anim.limbs)
    assert "{aw_pelvis}" in text and "{aw_shoulderl}" in text
    assert max(len(l) for l in text.split("\r\n")) <= 250
    # first rotation key of every limb is the neutral pose (w=1)
    for m in re.finditer(r"AnimationKey \{\r\n   0;\r\n   (\d+);\r\n   0;4;([-0-9.]+),", text):
        assert float(m.group(2)) == 1.0
    # pelvis has a position block, others not
    assert text.count("   2;\r\n") == 1
    # last tick equals the duration on the 30 fps grid
    assert re.search(r"\r\n   42;4;[^\r]*;;\r\n", text)
