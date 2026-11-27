"""Quaternion and small-vector math, Hamilton convention.

Quaternions are tuples (w, x, y, z). ``mul(a, b)`` is the Hamilton product a⊗b:
rotating a vector by ``mul(a, b)`` applies b first, then a.

Note for anyone comparing with the Second Life viewer: LL's ``a * b`` is the
opposite order (apply a, then b), i.e. LL ``a*b`` == ``mul(b, a)`` here.
"""
from __future__ import annotations

import math

Quat = tuple[float, float, float, float]
Vec3 = tuple[float, float, float]

IDENTITY: Quat = (1.0, 0.0, 0.0, 0.0)
ZERO3: Vec3 = (0.0, 0.0, 0.0)


def mul(a: Quat, b: Quat) -> Quat:
    aw, ax, ay, az = a
    bw, bx, by, bz = b
    return (
        aw * bw - ax * bx - ay * by - az * bz,
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
    )


def conj(q: Quat) -> Quat:
    return (q[0], -q[1], -q[2], -q[3])


def dot(a: Quat, b: Quat) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]


def normalize(q: Quat) -> Quat:
    n = math.sqrt(dot(q, q))
    if n < 1e-12:
        return IDENTITY
    return (q[0] / n, q[1] / n, q[2] / n, q[3] / n)


def canonical(q: Quat) -> Quat:
    """Same rotation with w >= 0 (shortest-arc representative)."""
    return q if q[0] >= 0.0 else (-q[0], -q[1], -q[2], -q[3])


def from_vector_part(x: float, y: float, z: float) -> Quat:
    """Rebuild a unit quaternion from its (x, y, z); w is taken non-negative."""
    w2 = 1.0 - (x * x + y * y + z * z)
    w = math.sqrt(w2) if w2 > 0.0 else 0.0
    return normalize((w, x, y, z))


def from_axis_angle(axis: Vec3, angle_rad: float) -> Quat:
    n = vlen(axis)
    if n < 1e-12 or abs(angle_rad) < 1e-15:
        return IDENTITY
    s = math.sin(angle_rad / 2.0) / n
    return (math.cos(angle_rad / 2.0), axis[0] * s, axis[1] * s, axis[2] * s)


def to_axis_angle(q: Quat) -> tuple[Vec3, float]:
    """Return (unit axis, angle in radians within [0, pi]). Identity -> ((0,0,1), 0)."""
    q = canonical(normalize(q))
    w = max(-1.0, min(1.0, q[0]))
    s = math.sqrt(max(0.0, 1.0 - w * w))
    if s < 1e-9:
        return (0.0, 0.0, 1.0), 0.0
    return (q[1] / s, q[2] / s, q[3] / s), 2.0 * math.acos(w)


def rotate(q: Quat, v: Vec3) -> Vec3:
    """Rotate vector v by unit quaternion q."""
    w, x, y, z = q
    vx, vy, vz = v
    # t = 2 * cross(q.xyz, v)
    tx = 2.0 * (y * vz - z * vy)
    ty = 2.0 * (z * vx - x * vz)
    tz = 2.0 * (x * vy - y * vx)
    # v' = v + w*t + cross(q.xyz, t)
    return (
        vx + w * tx + (y * tz - z * ty),
        vy + w * ty + (z * tx - x * tz),
        vz + w * tz + (x * ty - y * tx),
    )


def slerp(a: Quat, b: Quat, t: float) -> Quat:
    d = dot(a, b)
    if d < 0.0:
        b = (-b[0], -b[1], -b[2], -b[3])
        d = -d
    if d > 0.9995:
        return normalize(tuple(a[i] + (b[i] - a[i]) * t for i in range(4)))  # type: ignore[return-value]
    theta0 = math.acos(max(-1.0, min(1.0, d)))
    theta = theta0 * t
    sin0 = math.sin(theta0)
    s0 = math.cos(theta) - d * math.sin(theta) / sin0
    s1 = math.sin(theta) / sin0
    return (s0 * a[0] + s1 * b[0], s0 * a[1] + s1 * b[1], s0 * a[2] + s1 * b[2], s0 * a[3] + s1 * b[3])


def angle_between(a: Quat, b: Quat) -> float:
    """Rotation angle (radians) needed to go from a to b."""
    d = abs(dot(normalize(a), normalize(b)))
    return 2.0 * math.acos(min(1.0, d))


_AXES = {"X": (1.0, 0.0, 0.0), "Y": (0.0, 1.0, 0.0), "Z": (0.0, 0.0, 1.0)}


def from_euler_deg(rx: float, ry: float, rz: float, apply_order: str) -> Quat:
    """Compose rotations about the fixed body axes.

    ``apply_order`` lists the axes in the order they are applied, e.g. "YXZ"
    means rotate about Y first, then X, then Z (the BVH channel order
    "Zrotation Xrotation Yrotation" reversed).
    """
    angles = {"X": rx, "Y": ry, "Z": rz}
    q = IDENTITY
    for letter in apply_order.upper():
        step = from_axis_angle(_AXES[letter], math.radians(angles[letter]))
        q = mul(step, q)
    return q


def to_matrix(q: Quat) -> list[list[float]]:
    w, x, y, z = normalize(q)
    return [
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ]


def to_euler_zxy_deg(q: Quat) -> tuple[float, float, float]:
    """Angles (rx, ry, rz) such that from_euler_deg(rx, ry, rz, "ZXY") == q,
    i.e. R = Ry(ry) Rx(rx) Rz(rz): the BVH channel order 'Zrotation Xrotation Yrotation'."""
    m = to_matrix(q)
    sx = max(-1.0, min(1.0, -m[1][2]))
    rx = math.asin(sx)
    if abs(sx) < 0.999999:
        ry = math.atan2(m[0][2], m[2][2])
        rz = math.atan2(m[1][0], m[1][1])
    else:  # gimbal lock: put everything on Y
        ry = math.atan2(-m[2][0], m[0][0])
        rz = 0.0
    return math.degrees(rx), math.degrees(ry), math.degrees(rz)


def permute_vector(v: Vec3, perm: tuple[int, int, int]) -> Vec3:
    """Return (v[perm[0]], v[perm[1]], v[perm[2]])."""
    return (v[perm[0]], v[perm[1]], v[perm[2]])


def permute_quat(q: Quat, perm: tuple[int, int, int]) -> Quat:
    """Re-express a rotation in axes permuted by ``perm`` (must be an even permutation)."""
    v = permute_vector((q[1], q[2], q[3]), perm)
    return (q[0], v[0], v[1], v[2])


# --- vectors -----------------------------------------------------------------

def vadd(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def vsub(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def vscale(a: Vec3, s: float) -> Vec3:
    return (a[0] * s, a[1] * s, a[2] * s)


def vlen(a: Vec3) -> float:
    return math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2])


def vlerp(a: Vec3, b: Vec3, t: float) -> Vec3:
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t)
