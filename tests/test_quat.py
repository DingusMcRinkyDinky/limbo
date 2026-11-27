import math

from animtool import quat as Q


def close(a, b, eps=1e-9):
    return all(abs(x - y) < eps for x, y in zip(a, b))


def test_mul_applies_right_operand_first():
    rx = Q.from_axis_angle((1, 0, 0), math.pi / 2)
    rz = Q.from_axis_angle((0, 0, 1), math.pi / 2)
    v = (0.0, 1.0, 0.0)
    # rotate by rx first (y -> z), then rz (z stays z)
    assert close(Q.rotate(Q.mul(rz, rx), v), (0, 0, 1), 1e-9)
    # rotate by rz first (y -> -x), then rx (-x stays -x)
    assert close(Q.rotate(Q.mul(rx, rz), v), (-1, 0, 0), 1e-9)


def test_axis_angle_roundtrip():
    q = Q.from_axis_angle((1, 2, 3), 1.234)
    axis, ang = Q.to_axis_angle(q)
    q2 = Q.from_axis_angle(axis, ang)
    assert Q.angle_between(q, q2) < 1e-9
    assert abs(ang - 1.234) < 1e-9


def test_from_vector_part():
    q = Q.from_axis_angle((0, 1, 0), 0.7)
    q2 = Q.from_vector_part(q[1], q[2], q[3])
    assert close(q, q2, 1e-9)


def test_euler_apply_order_matches_sequential():
    q = Q.from_euler_deg(10, 20, 30, "YXZ")
    manual = Q.IDENTITY
    for axis, ang in (((0, 1, 0), 20), ((1, 0, 0), 10), ((0, 0, 1), 30)):
        manual = Q.mul(Q.from_axis_angle(axis, math.radians(ang)), manual)
    assert Q.angle_between(q, manual) < 1e-9


def test_permute_quat_is_change_of_basis():
    # BVH (x,y,z) -> SL (z,x,y) is the rotation taking x->y, y->z, z->x (120 deg about (1,1,1)).
    perm = (2, 0, 1)
    p = Q.from_axis_angle((1, 1, 1), 2 * math.pi / 3)
    assert close(Q.rotate(p, (1, 0, 0)), (0, 1, 0), 1e-9)
    q = Q.from_axis_angle((0.3, -0.5, 0.8), 1.1)
    conj = Q.mul(Q.mul(p, q), Q.conj(p))
    assert Q.angle_between(Q.permute_quat(q, perm), conj) < 1e-9
    v = (1.0, 2.0, 3.0)
    assert close(Q.permute_vector(v, perm), Q.rotate(p, v), 1e-9)


def test_slerp_endpoints():
    a = Q.from_axis_angle((1, 0, 0), 0.2)
    b = Q.from_axis_angle((1, 0, 0), 1.0)
    assert Q.angle_between(Q.slerp(a, b, 0.0), a) < 1e-9
    assert Q.angle_between(Q.slerp(a, b, 1.0), b) < 1e-9
    mid = Q.slerp(a, b, 0.5)
    _, ang = Q.to_axis_angle(mid)
    assert abs(ang - 0.6) < 1e-9
