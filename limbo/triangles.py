"""Cutting a polygon into triangles the way the original program does.

Corners are cut off one at a time ("ears") from a start that moves along the ring, so a hollow
polygon keeps its hollow, and a bent one folds along the same lines as in Active Worlds.
"""
from __future__ import annotations

from math import sqrt

from .quat import Vec3

_NONE: Vec3 = (0.0, 0.0, 0.0)
_STRAIGHT = 1e-6      # two sides together at most this much longer than the third: a straight corner
_NUDGE = 0.0001       # a corner with x = y = z is moved this far in x


def _normal(a: Vec3, b: Vec3, c: Vec3) -> Vec3:
    """The unit normal of a triangle, or _NONE when it is straight or nearly so."""
    ux, uy, uz = a[0] - b[0], a[1] - b[1], a[2] - b[2]
    vx, vy, vz = b[0] - c[0], b[1] - c[1], b[2] - c[2]
    wx, wy, wz = a[0] - c[0], a[1] - c[1], a[2] - c[2]
    p, q, r = sqrt(ux * ux + uy * uy + uz * uz), sqrt(vx * vx + vy * vy + vz * vz), sqrt(wx * wx + wy * wy + wz * wz)
    if p + q + r - 2.0 * max(p, q, r) < _STRAIGHT:
        return _NONE
    x, y, z = uy * vz - vy * uz, vx * uz - ux * vz, ux * vy - vx * uy
    n = sqrt(x * x + y * y + z * z)
    return (x / n, y / n, z / n) if n else _NONE


def _dot(a: Vec3, b: Vec3) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _between(a: Vec3, b: Vec3, c: Vec3) -> bool:
    """b lies between a and c on any one axis."""
    return any((b[i] - a[i]) * (b[i] - c[i]) < 0 for i in range(3))


def _cross(a: Vec3, b: Vec3, c: Vec3, d: Vec3) -> bool:
    """The edges ab and cd cross."""
    def parted(p, q, r, s):
        m, n = _normal(p, q, r), _normal(p, q, s)
        return m != _NONE and n != _NONE and _dot(m, n) <= 0
    return parted(a, b, c, d) and parted(c, d, a, b)


def _facing(ring: list[Vec3]) -> Vec3:
    """Which way the polygon faces: the normal at the corner farthest from the first one (or, when that
    corner is straight, from the second one, and so on)."""
    n = len(ring)
    for p in ring:
        far, best = 0, 0.0
        for j, q in enumerate(ring):
            d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2
            if d > best:
                far, best = j, d
        a, b = ring[far - 1], ring[(far + 1) % n]
        r = _normal(a, ring[far], ((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5))
        if r != _NONE:
            return r
    return _NONE


def _is_ear(ring: list[Vec3], before: int, at: int, after: int) -> bool:
    """No other corner lies in the triangle, and no edge that touches one of its sides crosses the others."""
    a, b, c = ring[before], ring[at], ring[after]
    n = len(ring)
    for k in range(n):
        if k in (before, at, after):
            continue
        p = ring[k]
        n1, n2, n3 = _normal(a, p, b), _normal(c, p, a), _normal(b, p, c)
        z1, z2, z3 = n1 == _NONE, n2 == _NONE, n3 == _NONE
        if (z1 and _between(a, p, b)) or (z2 and _between(c, p, a)) or (z3 and _between(b, p, c)):
            return False
        if _dot(n1, n2) > 0 and _dot(n1, n3) > 0:
            return False
        if z1 + z2 + z3 == 1:
            sides = ((b, c), (c, a)) if z1 else ((b, c), (a, b)) if z2 else ((c, a), (a, b))
            if any(_cross(p, ring[o], *s) for o in ((k + 1) % n, k - 1) for s in sides):
                return False
    return True


def triangulate(corners: list[Vec3]) -> list[tuple[int, int, int]]:
    """Triangles as places in `corners`. Straight corners give none, so there may be fewer than corners - 2."""
    if len(corners) <= 3:
        return [(0, 1, 2)] if len(corners) == 3 else []
    ring = [(p[0] + _NUDGE, p[1], p[2]) if p[0] == p[1] == p[2] else p for p in corners]
    place = list(range(len(ring)))
    face = _facing(ring)
    start, out = 0, []
    while True:
        i = 0
        while True:
            n = len(ring)
            if n < 3:
                return out
            at = (start + n + i) % n
            before, after = at - 1 if at else n - 1, (at + 1) % n
            cut = (place[before], place[at], place[after])
            if n == 3:
                break
            m = _normal(ring[before], ring[at], ring[after])
            if m == _NONE or ring[before] == ring[at]:
                del ring[at], place[at]        # a straight corner; the same count again in the shorter ring
                continue
            if _dot(m, face) > 0:
                if _is_ear(ring, before, at, after):
                    break
            elif i == n - 1:
                break                          # the last one faces the wrong way: cut without counting it
            i += 1
            if i >= n:
                break
        n = len(ring)
        before, after = at - 1 if at else n - 1, (at + 1) % n
        start = 0
        if n > 4:
            turn = _dot(_normal(ring[before - 1], ring[before], ring[at]), _normal(ring[before], ring[at], ring[after]))
            start = i - 1 if turn > 0 else i
        out.append(cut)
        del ring[at], place[at]
