import re

from limbo import aw_names
from limbo.retarget import RetargetOptions, retarget
from limbo.seq_dx import format_dx_seq, looks_like_dx_seq
from limbo.sl_anim import read_anim
from sampleutil import sample


def test_dx_seq_structure():
    clip, _ = read_anim(sample("angry_walk.anim").read_bytes())
    anim, _ = retarget(clip, RetargetOptions(name_style="cav", neutral_first=True))
    text = format_dx_seq(anim)
    assert text.startswith("xof 0303txt 0032\r\n")
    assert looks_like_dx_seq(text.encode())
    assert "AnimTicksPerSecond {\r\n 30;" in text
    # the joints Active Worlds does not know have a name, so that it passes over them
    known = sum(aw_names.client_knows(lb.name) for lb in anim.limbs)
    assert text.count(" Animation {") == known and text.count(" Animation carried {") == len(anim.limbs) - known
    assert "{aw_pelvis}" in text and "{aw_shoulderl}" in text
    assert max(len(l) for l in text.split("\r\n")) <= 250
    # first rotation key of every limb is the neutral pose (w=1)
    for m in re.finditer(r"AnimationKey \{\r\n   0;\r\n   (\d+);\r\n   0;4;([-0-9.]+),", text):
        assert float(m.group(2)) == 1.0
    # pelvis has a position block, others not
    assert text.count("   2;\r\n") == 1
    # last tick equals the duration on the 30 fps grid
    assert re.search(r"\r\n   42;4;[^\r]*;;\r\n", text)
