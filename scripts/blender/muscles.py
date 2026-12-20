# Anatomical relief for the fighter: every visible muscle is a spindle-shaped belly laid along a
# path on the skin. Bellies are combined with max(), so a real crease forms wherever two of them
# meet, then veins, tendons, bone landmarks and separation grooves are added. The same field is used
# for the game mesh (large forms) and for the dense mesh the normal map is baked from.
import math
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def unit(a):
    a = np.asarray(a, float)
    return a / (np.linalg.norm(a) or 1)


class Relief:
    def __init__(self, V, polys, W_arm, P, palm_l, thumb_l, eye):
        """V, polys: the smooth body; W_arm: per-vertex arm weight; P: joint positions."""
        self.V = V
        tv = [tuple(p) for p in V]
        self.full = BVHTree.FromPolygons(tv, polys)
        self.torso = BVHTree.FromPolygons(tv, [f for f in polys if max(W_arm[i] for i in f) < 0.6])
        self.P = P
        self.items = []    # bellies (max-combined)
        self.grooves = []  # signed, added afterwards
        self.fine = []     # veins and tendons (dense mesh only)
        sh, el, wr = P['LeftArm'], P['LeftForeArm'], P['LeftHand']
        self.arm = (sh, el, *self.basis(el - sh, wr - el))          # phi 0 = front (biceps), 90 = outside
        self.fore = (el, wr, unit(palm_l), unit(thumb_l))           # phi 0 = palm side, 90 = thumb side
        kn, an = P['LeftLeg'], P['LeftFoot']
        self.shin = (kn, an, np.array([0, -1.0, 0]), np.array([1.0, 0, 0]))  # phi 0 = front, 90 = outside
        self.thigh = (P['LeftUpLeg'], kn, np.array([0, -1.0, 0]), np.array([1.0, 0, 0]))
        self.eye = eye
        self.define()
        self.face()

    @staticmethod
    def basis(u, towards):
        u = unit(u)
        f = unit(towards - u * (towards @ u))
        lat = unit(np.cross(u, f))
        if lat[0] < 0:
            lat = -lat
        return f, lat

    # --- points on the skin (left side of the body) ---
    def hit(self, tree, o, d):
        h = tree.ray_cast(Vector(o), Vector(unit(d)), 3.0)[0]
        if h is None:
            h = tree.find_nearest(Vector(o))[0]
        return np.array(h)

    def F(self, x, z):
        return self.hit(self.torso, (x, -1, z), (0, 1, 0))

    def B(self, x, z):
        return self.hit(self.torso, (x, 1, z), (0, -1, 0))

    def S(self, y, z):
        return self.hit(self.torso, (1, y, z), (-1, 0, 0))

    def T(self, x, y):
        return self.hit(self.full, (x, y, 2.2), (0, 0, -1))

    def D(self, p, d):
        """From direction d towards point p."""
        d = unit(d)
        return self.hit(self.full, np.array(p) + d * 0.5, -d)

    def limb(self, L, t, phi):
        a, b, f, lat = L
        u = unit(b - a)
        f = unit(f - u * (f @ u))
        lat = unit(lat - u * (lat @ u))
        r = math.radians(phi)
        d = f * math.cos(r) + lat * math.sin(r)
        c = a + (b - a) * t
        return self.hit(self.full, c + d * 0.16, -d) if np.linalg.norm(c + d * 0.16) else c

    def A(self, t, phi):
        return self.limb(self.arm, t, phi)

    def R(self, t, phi):
        return self.limb(self.fore, t, phi)

    def C(self, t, phi):
        return self.limb(self.shin, t, phi)

    def Q(self, t, phi):
        return self.limb(self.thigh, t, phi)

    def belly(self, pts, w, h, taper=0.75, sharp=0.75, fibre=0.0):
        self.items.append((np.array(pts), w, h, taper, sharp, fibre))

    def groove(self, pts, w, h):
        self.grooves.append((np.array(pts), w, h))

    def vein(self, pts, w=0.0030, h=0.0011):
        self.fine.append((np.array(pts), w, h))

    def define(self):
        F, B, S, T, A, R, C, Q, D = self.F, self.B, self.S, self.T, self.A, self.R, self.C, self.Q, self.D
        m, g = self.belly, self.groove
        # chest: clavicular head, then the fan of the sternal head, all running into the armpit
        m([F(.030, 1.475), F(.095, 1.470), F(.160, 1.445), A(.24, 12)], .038, .0062, .7, .85, .00008)
        m([F(.016, 1.440), F(.090, 1.432), F(.155, 1.415), A(.25, 2)], .041, .0068, .55, .85, .00008)
        m([F(.014, 1.400), F(.085, 1.392), F(.150, 1.390), A(.25, -8)], .042, .0075, .5, .85, .00008)
        m([F(.015, 1.360), F(.080, 1.350), F(.145, 1.365), A(.24, -16)], .041, .0080, .5, .85, .00008)
        m([F(.022, 1.322), F(.078, 1.314), F(.138, 1.335), F(.180, 1.385)], .029, .0088, .55, .5, .00007)
        # deltoid: front, side and rear heads meeting half way down the arm
        m([F(.150, 1.508), A(.06, 35), A(.28, 42), A(.50, 72)], .027, .0075, .8, .75, .00008)
        m([T(.225, -.005), A(.10, 88), A(.30, 92), A(.53, 88)], .027, .0085, .8, .75, .00008)
        m([B(.165, 1.500), A(.06, 150), A(.28, 142), A(.50, 106)], .028, .0075, .8, .75, .00008)
        # upper arm
        m([A(.26, -14), A(.55, -14), A(.74, -8), A(.92, 2)], .023, .0105, .85, .7)
        m([A(.28, 18), A(.55, 18), A(.74, 14), A(.92, 6)], .021, .0100, .85, .7)
        m([A(.50, 62), A(.72, 52), A(.95, 40)], .014, .0055, .8, .8)
        m([A(.24, 138), A(.48, 132), A(.68, 142), A(.80, 158)], .025, .0105, .85, .65)
        m([A(.18, 222), A(.46, 216), A(.66, 205), A(.80, 192)], .026, .0100, .85, .65)
        m([A(.62, 250), A(.80, 232), A(.93, 215)], .015, .0045, .8, .8)
        g([A(.66, 172), A(.82, 178), A(.95, 180)], .010, -.0020)
        g([A(.40, 112), A(.66, 98), A(.90, 80)], .008, -.0022)
        g([A(.30, -42), A(.60, -52), A(.88, -42)], .009, -.0026)
        # forearm
        m([A(.80, 72), A(.97, 72), R(.18, 78), R(.48, 66), R(.70, 60)], .021, .0075, .85, .75)
        m([A(.93, 100), R(.15, 108), R(.45, 104), R(.72, 100)], .014, .0060, .85, .75)
        m([R(.03, 140), R(.28, 142), R(.55, 150), R(.80, 165)], .016, .0060, .85, .75)
        m([R(.05, 176), R(.30, 180), R(.62, 188), R(.82, 190)], .013, .0050, .85, .75)
        m([R(.03, 235), R(.28, 240), R(.60, 255), R(.85, 270)], .018, .0060, .85, .75)
        m([R(.03, 300), R(.28, 305), R(.55, 325), R(.80, 345)], .018, .0065, .85, .75)
        m([R(.08, 345), R(.32, 350), R(.58, 358), R(.80, 5)], .014, .0050, .85, .75)
        self.vein([R(.62, 352), R(.80, 354), R(.99, 356)], .0035, .0016)
        self.vein([R(.60, 12), R(.80, 10), R(.99, 8)], .0030, .0014)
        # neck
        mast = D((.066, .012, 1.655), (1, -.1, 0))
        m([F(.012, 1.500), D((.030, -.03, 1.545), (.5, -1, .1)), D((.050, -.015, 1.600), (1, -.6, 0)), mast], .0125, .0065, .85, .7)
        g([D((.012, -.04, 1.515), (0.1, -1, .2)), D((.016, -.04, 1.56), (.1, -1, 0))], .010, -.0022)
        g([F(0, 1.488), F(0, 1.500)], .011, -.0050)
        m([B(.016, 1.655), D((.06, .02, 1.585), (.6, 1, .7)), T(.120, .015), T(.185, .010)], .030, .0070, .8, .8)
        # collar bone, with the hollow above it
        m([F(.018, 1.490), F(.070, 1.497), F(.125, 1.510), T(.185, -.030)], .0090, .0055, .4, .9)
        g([D((.065, -.02, 1.525), (.2, -.8, 1)), D((.115, -.02, 1.535), (.2, -.8, 1))], .016, -.0050)
        # breast bone and the crease under the chest
        g([F(0, 1.475), F(0, 1.40), F(0, 1.325)], .0150, -.0026)
        g([F(.030, 1.290), F(.085, 1.277), F(.140, 1.300), F(.178, 1.350)], .015, -.0032)
        # abdominals: three rows and the long lower pair
        for zc, hw, x1, hh in ((1.260, .029, .055, .0040), (1.197, .027, .050, .0047), (1.138, .025, .053, .0038)):
            m([F(.016, zc + .002), F(.034, zc), F(x1, zc + .009)], hw + .004, hh, .3, 1.0)
        m([F(.026, 1.098), F(.026, 1.060), F(.022, 1.010)], .026, .0036, .4, .7)
        g([F(0, 1.295), F(0, 1.20), F(0, 1.130)], .0120, -.0022)
        g([F(0, 1.10), F(0, 1.03)], .0070, -.0020)
        g([F(.078, 1.275), F(.081, 1.20), F(.084, 1.12), F(.074, 1.05)], .015, -.0034)
        # serratus: the interlocking fingers on the ribs
        for k in range(5):
            zc = 1.362 - .036 * k
            m([S(.030, zc + .030), S(-.025, zc + .012), F(.158 - .009 * k, zc - .010), F(.128 - .008 * k, zc - .026)], .0135, .0056, .8, .65)
        # external oblique, sweeping down and in to the waistband
        for k in range(4):
            zc = 1.250 - .042 * k
            m([S(.035, zc + .010), S(-.030, zc - .012), F(.118 - .002 * k, zc - .040), F(.096, zc - .066)], .025, .0036, .6, .7)
        m([S(.04, 1.115), S(-.03, 1.10), F(.10, 1.065)], .022, .0042, .6, .7)
        # back
        m([B(.012, 1.565), B(.065, 1.535), B(.130, 1.515), T(.19, .045)], .026, .0060, .6, .8, .00007)
        m([B(.012, 1.500), B(.060, 1.500), B(.115, 1.497)], .022, .0060, .5, .8, .00007)
        m([B(.012, 1.360), B(.035, 1.415), B(.080, 1.470)], .020, .0060, .7, .8, .00007)
        m([B(.075, 1.415), B(.120, 1.440), B(.175, 1.462), A(.10, 168)], .027, .0080, .7, .7)
        m([B(.100, 1.365), B(.150, 1.385), B(.195, 1.415)], .021, .0075, .75, .7)
        m([B(.045, 1.180), B(.100, 1.245), B(.150, 1.310), S(.060, 1.365), B(.200, 1.395)], .042, .0085, .75, .7, .00007)
        m([B(.028, 1.060), B(.032, 1.150), B(.032, 1.250), B(.028, 1.330)], .021, .0080, .7, .7)
        g([B(0, 1.60), B(0, 1.45), B(0, 1.25), B(0, 1.08)], .010, -.0060)
        g([B(.062, 1.360), B(.072, 1.420), B(.080, 1.470)], .010, -.0030)
        # legs: the part that shows between the shorts and the boots
        m([Q(.70, -42), Q(.84, -44), Q(.95, -35)], .024, .0085, .85, .65)
        m([Q(.62, 42), Q(.80, 40), Q(.93, 34)], .022, .0065, .85, .7)
        m([Q(.50, 2), Q(.75, 2), Q(.90, 0)], .020, .0050, .8, .8)
        m([Q(.975, 0), C(.015, 0)], .022, .0060, .2, .7)
        m([C(.045, 0), C(.10, 0)], .010, .0040, .5, .8)
        m([C(.06, 205), C(.22, 212), C(.40, 206)], .031, .0075, .85, .6)
        m([C(.06, 155), C(.20, 146), C(.36, 150)], .029, .0065, .85, .6)
        m([C(.16, 108), C(.36, 112), C(.56, 125)], .016, .0050, .85, .75)
        m([C(.10, 32), C(.30, 30), C(.55, 20)], .015, .0055, .85, .75)
        g([C(.10, -22), C(.35, -22), C(.60, -20)], .010, -.0022)
        # veins
        self.vein([A(.45, 40), A(.62, 30), A(.80, 26), A(.95, 20), R(.10, 20), R(.28, 35), R(.48, 48), R(.72, 72), R(.95, 92)])
        self.vein([R(.10, 20), R(.25, 355), R(.42, 340), R(.62, 338), R(.85, 350)], .0026, .0010)
        self.vein([R(.28, 35), R(.40, 22), R(.60, 24), R(.78, 30)], .0024, .0009)
        self.vein([F(.140, 1.475), A(.08, 22), A(.22, 34), A(.40, 40)], .0026, .0007)
        self.vein([F(.100, 1.075), F(.085, 1.050), F(.070, 1.025)], .0026, .0009)
        self.vein([C(.20, -60), C(.35, -70), C(.55, -55)], .0028, .0010)

    def face(self):
        """Planes of the face, measured from the pupil (metres)."""
        _, _, z = self.eye
        F = lambda x, dz: self.F(x, z + dz)
        side = lambda y, dz: self.hit(self.torso, (1, self.eye[1] + y, z + dz), (-1, 0, 0))
        m, g = self.belly, self.groove
        m([F(.010, .016), F(.030, .0215), F(.050, .017), F(.059, .006)], .0120, .0014, .6, 1.1)      # brow ridge
        g([F(.019, .0080), F(.033, .0105), F(.047, .0070)], .0058, -.0022)                           # under the brow
        g([F(.0135, .004), F(.0125, -.006)], .0060, -.0016)                                          # inner eye corner
        g([F(.020, -.0125), F(.033, -.0155), F(.046, -.0120)], .0060, -.0005)                        # lower lid
        m([F(.036, -.027), F(.052, -.022), side(.030, -.016), side(.055, -.010)], .0190, .0012, .6, 1.2)  # cheekbone
        g([F(.046, -.055), side(.030, -.050)], .0220, -.0007)                                        # hollow of the cheek
        g([F(.0175, -.036), F(.0265, -.050), F(.0300, -.064)], .0065, -.0008)                        # nose to mouth
        m([side(.048, -.036), side(.044, -.066), side(.040, -.084)], .0200, .0011, .7, 1.2)           # jaw muscle
        g([F(0, -.0525), F(0, -.0575)], .0034, -.0012)                                               # groove above the lip
        g([F(.004, -.079), F(.014, -.079)], .0060, -.0018)                                           # under the lower lip
        m([F(.004, -.092), F(.013, -.092)], .0100, .0016, .2, .8)                                    # chin
        pass

    @staticmethod
    def path(X, pts):
        """Distance to a smoothed polyline, position along it 0..1 and signed side offset."""
        # subdivide with Catmull-Rom for smooth paths
        p = np.vstack([2 * pts[0] - pts[1], pts, 2 * pts[-1] - pts[-2]])
        q = []
        for i in range(1, len(p) - 2):
            for u in np.linspace(0, 1, 7)[:-1]:
                a, b, c, d = p[i - 1], p[i], p[i + 1], p[i + 2]
                q.append(0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u ** 3))
        q.append(pts[-1])
        q = np.array(q)
        seg = np.linalg.norm(np.diff(q, axis=0), axis=1)
        acc = np.r_[0, np.cumsum(seg)]
        best, tt = np.full(len(X), 9.0), np.zeros(len(X))
        over = np.zeros(len(X))
        for i in range(len(q) - 1):
            d = q[i + 1] - q[i]
            u = ((X - q[i]) @ d) / (d @ d)
            uc = np.clip(u, 0, 1)
            e = np.linalg.norm(X - (q[i] + uc[:, None] * d), axis=1)
            m = e < best
            best[m] = e[m]
            tt[m] = (acc[i] + uc[m] * seg[i]) / acc[-1]
        return best, tt, over

    def field(self, X, N, fine=False):
        """Displacement along the normal (metres) for points X with normals N, both body sides."""
        # nobody is symmetric: the right side sits a little differently
        Xm = X * np.array([-1, 1, 1]) + np.stack([.0012 * np.sin(X[:, 2] * 31), 0 * X[:, 2], .0035 * np.sin(X[:, 2] * 23 + 1) * (X[:, 2] < 1.48)], 1)
        out = np.zeros(len(X))
        for pos in (X, Xm):
            side = pos[:, 0] > -0.03
            idx = np.where(side)[0]
            x = pos[idx]
            f = np.zeros(len(x))
            for pts, w, h, taper, sharp, fibre in self.items:
                lo, hi = pts.min(0) - w * 1.2, pts.max(0) + w * 1.2
                near = np.where(np.all((x > lo) & (x < hi), axis=1))[0]
                if not len(near):
                    continue
                d, t, _ = self.path(x[near], pts)
                wt = w * (1 - taper * np.abs(2 * t - 1) ** 2.2)
                r = np.clip(1 - (d / wt) ** 2, 0, None)
                b = h * r ** sharp * (1 - 0.45 * taper * np.abs(2 * t - 1) ** 2)
                if fine and fibre:
                    b += fibre * np.sin(d * 2 * math.pi / 0.0062) * np.clip(r * 2, 0, 1)
                f[near] = np.maximum(f[near], b)
            g = np.zeros(len(x))
            for pts, w, h in self.grooves + (self.fine if fine else []):
                lo, hi = pts.min(0) - w * 2.5, pts.max(0) + w * 2.5
                near = np.where(np.all((x > lo) & (x < hi), axis=1))[0]
                if not len(near):
                    continue
                d, t, _ = self.path(x[near], pts)
                e = np.clip(np.minimum(t, 1 - t) * 8, 0.0, 1)
                b = h * np.exp(-(d / w) ** 2 * 1.6) * (0.25 + 0.75 * e)
                # midline grooves are seen from both sides: keep the deeper one, never add twice
                g[near] = np.where(np.abs(b) > np.abs(g[near]), b, g[near])
            cur = f + g
            o = out[idx]
            out[idx] = np.where(np.abs(cur) > np.abs(o), cur, o)
        return out
