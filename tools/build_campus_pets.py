"""Model, rig and animate the lawn pets of the 3D campus in Blender, and export them for the web.

    /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \\
        --python tools/build_campus_pets.py -- web/assets/pets/campus-pets.json [--blend assets/models/campus-pets.blend] [--preview DIR]

The cat, Shiba Inu, Siberian Husky and corgi have lofted ribcages and skulls, cupped ears,
muscle sections around the limbs, four-toed paws and a breed-specific tail. These anatomical
volumes are fused into one surface with a voxel remesh, smoothed and decimated, then
bound to an armature with surface-smoothed anatomical weights. Clips are posed with leg IK so the paws
stay planted on the turf while walking and trotting, and resting poses sit their rump or belly on
the ground. The runtime reads the JSON mesh buffers and the adjacent resident-coats.webp atlas.

Coordinates in this script are the animal's frame: x ahead, y up, z to its right (as in three.js),
in "cat units" until scaled to metres by the species scale. Blender itself is z up.
"""
import argparse
import base64
import json
import math
import os
import sys
import tempfile

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from campus_pet_face import sculpt_face
from campus_pet_markings import ATLAS, Markings, new_atlas

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
parser = argparse.ArgumentParser()
parser.add_argument("output", nargs="?", default="web/assets/pets/campus-pets.json")
parser.add_argument("--preview", metavar="DIR")
parser.add_argument("--blend", metavar="FILE")
parser.add_argument("--only", help="comma-separated species")
parser.add_argument("--strip", action="store_true")
options = parser.parse_args(ARGS)
OUT, PREVIEW, STRIP = options.output, options.preview, options.strip
ONLY = options.only.split(",") if options.only else None
FPS = 24

# ---------------------------------------------------------------- anatomy

SPECIES = {
    "cat": dict(kind="cat", scale=1.04, legs=.96, long=1.025, sturdy=.94, head="cat", head_size=1.085, neck_height=.082, neck_x=.277, ears="cat", tail="cat",
                fur=.006, coats=["tabby", "tuxedo", "calico"], faces=12300),
    "shiba": dict(kind="dog", scale=1.52, legs=1.01, long=.92, sturdy=1.05, head="shiba", head_size=1.105, neck_height=.113, neck_x=.271, ears="erect", tail="curl",
                  fur=.01, coats=["shiba"], faces=12500),
    "husky": dict(kind="dog", scale=2.05, legs=1.16, long=1.035, sturdy=1.08, head="husky", head_size=1.09, neck_height=.127, neck_x=.269, ears="erect", tail="sickle",
                  fur=.016, coats=["husky"], faces=13300),
    "corgi": dict(kind="dog", scale=1.5, legs=.57, long=1.045, sturdy=1.09, head="corgi", head_size=1.09, neck_height=.096, neck_x=.262, ears="big", tail="stub",
                  fur=.01, coats=["corgi"], faces=12500),
}

# Sagittal silhouettes in millimetres before scaling. Each triple gives the
# back, underline and half breadth at one station. The waist of a spitz tucks
# higher than that of a cat, while the corgi keeps a long, low rib cage.
TRUNK_X = (-100,-90,-72,-42,0,42,80,116,151,182,207,229,247,265,285,302)
TRUNKS = {
    "cat": [(27,4,16),(54,-24,42),(75,-47,59),(86,-56,65),(89,-56,63),
            (86,-58,57),(82,-64,59),(81,-71,64),(83,-76,67),(87,-78,65),
            (94,-74,63),(104,-58,59),(110,-37,55),(114,-12,49),(110,24,41),(99,60,25)],
    "shiba": [(26,-2,19),(55,-30,44),(76,-50,63),(84,-55,72),(82,-48,69),
              (79,-43,62),(79,-53,63),(81,-73,69),(86,-88,75),(93,-94,77),
              (115,-91,77),(132,-79,74),(144,-55,71),(149,-21,67),(147,24,56),(132,67,38)],
    "husky": [(36,-2,21),(60,-28,46),(78,-47,62),(89,-58,71),(91,-53,69),
              (89,-51,64),(89,-62,69),(91,-74,74),(101,-95,82),(124,-109,88),
              (146,-106,87),(163,-94,82),(172,-78,78),(175,-50,73),(166,-2,60),(147,62,42)],
    "corgi": [(35,-6,34),(64,-47,65),(79,-70,81),(83,-80,86),(81,-74,80),
              (80,-70,74),(78,-72,73),(80,-79,75),(86,-87,80),(97,-94,82),
              (116,-88,80),(131,-77,77),(140,-59,74),(142,-30,70),(138,8,63),(121,56,41)],
}


# Transverse sections (x, crown, underside, half width) from the occiput to the nose.
# The eye lies at the transition from the broad zygomatic arch to the narrow bridge.
HEADS = {
    # Short bridge and an almost circular cranium, with the width carried low
    # through the cheeks. The nose sits between two independent whisker pads.
    "cat": dict(sections=[(-.042,.022,-.015,.021),(-.030,.046,-.030,.041),(-.008,.064,-.042,.054),
                          (.014,.068,-.045,.058),(.031,.064,-.045,.058),(.044,.056,-.043,.055),
                          (.055,.044,-.040,.050),(.061,.034,-.038,.042),(.066,.026,-.036,.034),
                          (.071,.019,-.034,.027),(.078,.010,-.031,.018),(.084,.003,-.024,.013),
                          (.086,-.004,-.014,.009)],
                nose=(.086,-.004,0,.0048,.0055,.0078), eye=(.063,.021,.025,.0104,.39),
                lip=(-.0165,.067,.39,.075),
                ear=(.016,.041,.037,.054,.028,.40), jaw=(.033,-.017,.032,-.007,.020,.008,.016)),
    # A Shiba's maximum width is at the cheek ruff. The short wedge from
    # the stop to the nose is wider and deeper at its base than a corgi's.
    "shiba": dict(sections=[(-.049,.024,-.018,.028),(-.032,.051,-.037,.051),(-.009,.064,-.048,.064),
                            (.013,.071,-.052,.069),(.029,.067,-.051,.069),(.043,.060,-.049,.065),
                            (.055,.050,-.046,.055),(.064,.035,-.043,.044),(.072,.024,-.040,.036),
                            (.081,.019,-.039,.031),(.095,.014,-.037,.025),(.104,.008,-.033,.022),
                            (.110,.001,-.025,.016),(.112,-.005,-.017,.012)],
                  nose=(.110,-.0045,0,.0087,.0104,.0143), eye=(.066,.021,.029,.0084,.44),
                  lip=(-.023,.079,.54,.098),
                  ear=(.014,.048,.041,.049,.0285,.27), jaw=(.042,-.016,.035,-.007,.030,.010,.021)),
    # The sled dog's longer, squared muzzle descends from a clear stop.
    # Carry the lower jaw forward under the nose so the bridge never turns up.
    "husky": dict(sections=[(-.047,.027,-.019,.030),(-.029,.052,-.041,.053),(-.004,.064,-.050,.065),
                            (.018,.071,-.057,.066),(.036,.067,-.055,.064),(.051,.058,-.053,.059),
                            (.063,.046,-.050,.051),(.072,.030,-.048,.042),(.082,.021,-.046,.036),
                            (.097,.017,-.046,.031),(.110,.012,-.045,.027),(.119,.008,-.043,.024),
                            (.129,.002,-.037,.021),(.134,-.004,-.029,.016),(.136,-.009,-.019,.011)],
                  nose=(.134,-.009,0,.0090,.0107,.0141), eye=(.071,.021,.028,.0080,.43),
                  lip=(-.028,.089,.54,.117),
                  ear=(.012,.048,.037,.056,.030,.18), jaw=(.046,-.018,.045,-.007,.037,.011,.021)),
    # A broad, shallow cranium narrows rapidly into the corgi's fox-like snout.
    "corgi": dict(sections=[(-.041,.028,-.016,.026),(-.023,.050,-.033,.049),(.000,.062,-.041,.061),
                            (.019,.068,-.049,.064),(.036,.064,-.048,.064),(.051,.054,-.046,.058),
                            (.062,.039,-.043,.045),(.070,.026,-.040,.037),(.081,.018,-.038,.031),
                            (.094,.013,-.036,.025),(.106,.007,-.033,.021),(.112,.001,-.025,.016),
                            (.115,-.005,-.016,.011)],
                  nose=(.113,-.005,0,.0083,.010,.0139), eye=(.066,.020,.028,.0085,.44),
                  lip=(-.023,.081,.55,.100),
                  ear=(.007,.041,.044,.051,.0285,.50), jaw=(.041,-.016,.041,-.006,.030,.010,.019)),
}

TAILS = {
    "cat": dict(length=0.302, radius=(0.015, 0.0105), rest=0.35, up=0.95, down=-0.5, curl=2.0, tip=7, wrap=11, fluff=1.2),
    "curl": dict(length=0.2, radius=(0.025, 0.015), rest=1.0, up=1.26, down=0.95, curl=12, tip=2.5, wrap=3, fluff=1.5),
    "sickle": dict(length=0.250, radius=(0.035, 0.020), rest=0.7, up=.84, down=-.61, curl=9.9, tip=2.9, wrap=3, fluff=1.8),
    "stub": dict(length=0.049, radius=(.028, .019), rest=0.5, up=0.35, down=0.1, curl=0, tip=0, wrap=0, fluff=1.6),
}

# Three leg segments, with rest angles measured forward from vertical.
FRONT = dict(lengths=(0.08, 0.09, 0.03), stand=(-.408, .058, .196))
HIND = dict(lengths=(.086, .098, .052), stand=(.328, -.642, .014))
PAW = (0.022, 0.012, 0.017)


def smooth(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def catmull(points, t):
    """Centripetal Catmull–Rom through `points` (Vectors) at t in [0, 1]."""
    n = len(points)
    s = min(max(t, 0.0), 1.0) * (n - 1)
    i = min(int(s), n - 2)
    u = s - i
    p1, p2 = points[i], points[i + 1]
    p0 = points[i - 1] if i > 0 else p1 * 2 - p2
    p3 = points[i + 2] if i + 2 < n else p2 * 2 - p1

    def knot(t0, a, b):
        return t0 + max((b - a).length, 1e-6) ** 0.5
    t0 = 0.0
    t1 = knot(t0, p0, p1)
    t2 = knot(t1, p1, p2)
    t3 = knot(t2, p2, p3)
    tt = t1 + (t2 - t1) * u
    a1 = p0 * ((t1 - tt) / (t1 - t0)) + p1 * ((tt - t0) / (t1 - t0))
    a2 = p1 * ((t2 - tt) / (t2 - t1)) + p2 * ((tt - t1) / (t2 - t1))
    a3 = p2 * ((t3 - tt) / (t3 - t2)) + p3 * ((tt - t2) / (t3 - t2))
    b1 = a1 * ((t2 - tt) / (t2 - t0)) + a2 * ((tt - t0) / (t2 - t0))
    b2 = a2 * ((t3 - tt) / (t3 - t1)) + a3 * ((tt - t1) / (t3 - t1))
    return b1 * ((t2 - tt) / (t2 - t1)) + b2 * ((tt - t1) / (t2 - t1))


def down(angle):
    """Unit vector at `angle` from straight down, positive toward the front (x)."""
    return Vector((math.sin(angle), -math.cos(angle), 0.0))


class Anatomy:
    """Joint positions (body frame, cat units: origin at the hip pivot) and part shapes for one species."""

    def __init__(self, sp):
        self.sp = sp
        length, neck = sp["long"], sp["neck_height"]
        self.spine = [Vector((x * length, y, 0)) for x, y in
                      [(-.086,.016),(-.038,.024),(.053,.015),(.139,.013),(.199,.026),(.225,neck * .57),(sp["neck_x"],neck)]]
        self.sections = [(x * length / 1000, top / 1000, bottom / 1000, width / 1000)
                         for x, (top, bottom, width) in zip(TRUNK_X, TRUNKS[sp["head"]], strict=True)]
        legs = sp["legs"]
        self.front_len = [l * legs for l in FRONT["lengths"]]
        self.hind_len = [l * legs for l in HIND["lengths"]]
        reach = lambda lengths, angles: sum(l * math.cos(a) for l, a in zip(lengths, angles)) + PAW[1]
        self.hip_joint = Vector((-.027 * length, -.008, 0))
        self.hip_height = reach(self.hind_len, HIND["stand"]) - self.hip_joint.y
        self.shoulder = Vector((0.2 * length, reach(self.front_len, FRONT["stand"]) - self.hip_height, 0))
        self.head_size = sp["head_size"]
        self.neck_top = self.spine[-1].copy()
        self.head = HEADS[sp["head"]]

    def spine_at(self, t):
        # Sample the spine as a polyline in the same parametrisation as the curve keys.
        pts = self.spine
        return catmull(pts, t)

    def leg_joints(self, front, side, angles=None):
        """Rest joints of one leg: [joint, middle, lower, paw tip] in the body frame."""
        spec = FRONT if front else HIND
        lengths = self.front_len if front else self.hind_len
        angles = angles or spec["stand"]
        base = (self.shoulder if front else self.hip_joint).copy()
        base.z = side * (.043 if front else .046) * self.sp["sturdy"]
        points = [base]
        for length, angle in zip(lengths, angles):
            points.append(points[-1] + down(angle) * length)
        return points

    def ear(self, side):
        """Ear base, tip and the ear's frame (in the body frame)."""
        x, y, z, h, r, tilt = self.head["ear"]
        big = self.sp["ears"] == "big"
        h, r = (h * 1.35, r * 1.32) if big else (h, r)
        base = self.neck_top + Vector((x, y, side * z)) * self.head_size
        # Each ear opens a little to its own side. Tilting around the local
        # frame keeps the helix and the ear-bone tip aligned during a flick.
        yaw = .37 if self.sp["kind"] == "cat" else (.36 if big else .29)
        pitch = .065 if self.sp["kind"] == "cat" else -.10
        rot = Matrix.Rotation(side * tilt, 3, "X") @ Matrix.Rotation(-side * yaw, 3, "Y") @ Matrix.Rotation(pitch, 3, "Z")
        tip = base + rot @ Vector((0, h, 0)) * self.head_size
        return base, tip, rot, h * self.head_size, r * self.head_size

    def tail_points(self, lift, wrap=0.0, sway=0.0, n=6):
        spec = TAILS[self.sp["tail"]]
        ds = spec["length"] / (n - 1)
        pitch = spec["down"] + (spec["up"] - spec["down"]) * lift
        yaw = sway
        p = Vector((self.spine[0].x + 0.008, 0.042, 0))
        out = []
        for k in range(n):
            out.append(p.copy())
            u = k / (n - 1)
            pitch += (spec["curl"] * lift + spec["tip"] * u * u * lift) * ds
            yaw += spec["wrap"] * wrap * ds + sway * 0.3 * u
            p = p + Vector((-math.cos(pitch) * math.cos(yaw), math.sin(pitch), math.cos(pitch) * math.sin(yaw))) * ds
        return out


# ---------------------------------------------------------------- coats (sRGB)

def srgb(hexstr):
    return Vector((int(hexstr[1:3], 16) / 255, int(hexstr[3:5], 16) / 255, int(hexstr[5:7], 16) / 255))


COATS = {
    "tabby": dict(base="#cf7f3a", dark="#98562a", light="#f2d2a2", ear="#e6a296", nose="#d68486", iris="#a4b845", slit=True),
    "tuxedo": dict(base="#1d1c20", light="#f1eee7", ear="#d5939a", nose="#e09aa2", iris="#d3a334", slit=True),
    "calico": dict(base="#f3eee5", orange="#d57f37", black="#25201e", light="#faf6ee", ear="#e8a6a3", nose="#e9a2a7", iris="#c48f2e", slit=True),
    "shiba": dict(base="#c4733a", dark="#9c5625", light="#f3e1c6", ear="#e2bea0", nose="#1a1514", iris="#3a2316"),
    "husky": dict(base="#80848b", dark="#33363c", light="#f2f1ec", ear="#e8d4ce", nose="#1a1615", iris="#7fb8e8"),
    "corgi": dict(base="#c6702f", dark="#a55a22", light="#f4eee5", ear="#ecc1aa", nose="#1a1514", iris="#36200f"),
}
PALETTE = {name: {k: (srgb(v) if isinstance(v, str) and v.startswith("#") else v) for k, v in coat.items()} for name, coat in COATS.items()}


def mix(a, b, t):
    return a.lerp(b, min(1.0, max(0.0, t)))


def torso_color(name, k, p):
    x, y, z = p
    belly = smooth(-.022, -.065, y) * smooth(.065, .032, abs(z))
    chest = smooth(.17, .25, x + .22 * y) * smooth(.085, .012, y)
    if name == "tabby":
        # Curved mackerel stripes taper down the ribs and meet a narrow dorsal stripe.
        phase = 127 * x + 3.8 * math.sin(x * 13 + .8) + 22 * abs(z) - 21 * y + .48 * math.sin(82 * y + 11 * x)
        stripe = smooth(.55, .94, math.cos(phase)) * smooth(-.042, .030, y)
        dorsal = smooth(.041, .066, y) * smooth(.014, .003, abs(z))
        ground = mix(k["base"], k["dark"], .89 * max(stripe, dorsal))
        return mix(ground, k["light"], max(belly, chest))
    if name == "tuxedo":
        bib = smooth(.187, .232, x) * smooth(.066, .030, y) * smooth(.052, .029, abs(z))
        return mix(k["base"], k["light"], max(belly, bib))
    if name == "calico":
        n = math.sin(x * 21 + 1.3) * math.sin(z * 25 + 0.4) + 0.6 * math.sin(y * 29 + x * 11 + 2) + 0.35 * math.sin(z * 41 - x * 17)
        if belly > 0.5:
            return k["light"]
        patches = mix(k["base"], k["orange"], smooth(.38, .56, n))
        return mix(patches, k["black"], smooth(-.41, -.63, n))
    if name == "shiba":
        guard = mix(k["base"], k["dark"], smooth(.032, .083, y) * .50)
        urajiro = smooth(.012, -.024, y) * smooth(.076, .03, abs(z)) * smooth(.07, .14, x)
        return mix(guard, k["light"], max(belly, chest, urajiro))
    if name == "husky":
        # Dark guard hair over silver flanks, with a white ruff rising behind
        # the jaw. A broken edge at the shoulder follows the hair growth.
        line = y + .018 * math.cos(23 * x) + .006 * math.sin(64 * x + 76 * z)
        spine = smooth(.065, .026, abs(z)) * smooth(.012, .086, y)
        saddle = smooth(-.005, .063, line)
        guard = mix(k["base"], k["dark"], .78 * saddle + .28 * spine)
        ruff = smooth(.189, .268, x - .27 * y + .011 * math.sin(z * 65))
        cream = mix(k["light"],srgb("#ad9178"),smooth(.044,.079,abs(z))*.60)
        return mix(guard, cream, max(ruff, chest, belly, smooth(.002, -.053, line)))
    if name == "corgi":
        # Wrap the white collar around the nape and taper it down the bib.
        collar = smooth(.190, .209, x + .24*y + .009*math.sin(70*z+33*y))
        breeches = smooth(-.057, -.082, x) * smooth(.022, -.015, y)
        mantle = mix(k["base"], k["dark"], .36 * smooth(.039, .083, y))
        return mix(mantle, k["light"], max(belly, chest, collar, breeches))
    return k["base"]


def head_color(name, k, p):
    # The coat atlas fades out immediately around the eyes and the mouth.
    # Ground the waterline and the central lip in the shorter fur there.
    cat = name in ("tabby","tuxedo","calico")
    profile = HEADS["cat" if cat else name]
    ex,ey,ez,r,_ = profile["eye"]
    x,y,w = p.x,p.y,abs(p.z)
    socket = ((x-ex)/.018)**2 + ((w-ez)/(1.44*r))**2 + ((y-ey-.10*(w-ez))/(.98*r))**2
    nx,ny,_,_,_,nz = profile["nose"]
    level = profile["lip"][0]
    seam = ((x-nx)/.012)**2 + ((y-level)/.0043)**2 + (w/(1.18*nz))**2
    nose = ((x-nx)/.012)**2 + ((y-ny)/(.012 if cat else .018))**2 + (w/(1.2*nz))**2
    shade = .52*math.exp(-socket) + .34*math.exp(-seam) + .26*math.exp(-nose)
    return head_pigment(name,k,p)*(1-shade)


def head_pigment(name, k, p):
    x, y, z = p
    w = abs(z)
    # Whisker pads are pale underneath and at their corners; the bridge retains
    # the back's base colour. A soft boundary follows the curve of the cheeks.
    pad = smooth(.051, .074, x) * smooth(.016, -.004, y + .06*w)
    chin = smooth(-.010, -.027, y)
    if name == "tabby":
        # Paired forehead stripes meet at the centre of the M and fan back
        # around the eyes. Two narrow cheek lines end before the muzzle.
        forehead = smooth(.021,.039,y) * smooth(.069,.055,x)
        arc = w - .009 - .27*abs(x-.034)
        m = math.exp(-(arc/.0061)**2)
        temple = math.exp(-((w-.029-.24*(.042-x))/.0052)**2)
        cheek_line = y - (.017 + .26*(x-.044))
        bars = max(math.exp(-(cheek_line/.005)**2), .68*math.exp(-((cheek_line+.015)/.0048)**2))
        bars *= smooth(.023,.045,w)*smooth(.063,.052,x)*smooth(-.012,.018,x)
        ground = mix(k["base"], k["dark"]*.77, .95*max(forehead*m, .86*forehead*temple, bars))
        whisker_bed = max(.96*pad, .91*chin)
        return mix(ground,k["light"],whisker_bed)
    if name == "tuxedo":
        blaze = smooth(.014,-.001,abs(z+.002)+.28*(y-.013))*smooth(.045,.073,x)
        return mix(k["base"],k["light"],max(.96*pad,blaze,chin))
    if name == "calico":
        # Offset islands cross the ears and forehead, separated by a winding
        # ivory blaze that opens into the whisker pads.
        middle = .004 + .007*math.sin(42*x + 28*y) - .23*(x-.045)
        orange = smooth(.005,-.008,z-middle) * smooth(-.028,-.009,y+.13*x)
        black = smooth(-.005,.009,z-middle-.012+.005*math.sin(58*x-15*y)) * smooth(-.016,.008,y+.18*x)
        patches = mix(mix(k["base"],k["orange"],orange),k["black"],black)
        return mix(patches,k["light"],max(pad,chin))
    ex = .061 if name != "husky" else .065
    # The large cheek patch runs under the eye, rises toward the whisker
    # bed, and dips at the jaw hinge. Leave a warm midtone over its edge.
    cheek_edge = -.013 + .32*(x-.043) + .007*smooth(.035,.059,w)
    cheek = smooth(cheek_edge+.010,cheek_edge-.005,y)
    eye_shadow = math.exp(-((x-ex)/.015)**2 - ((y-.021)/.009)**2) * smooth(.018,.035,w)
    if name == "shiba":
        brow = math.exp(-((x-.059)/.016)**2-((w-.038)/.011)**2-((y-.036)/.007)**2)
        red = mix(k["base"],k["dark"], .49*eye_shadow + .19*smooth(.022,.057,y))
        return mix(red,k["light"],max(cheek,.94*chin,.82*brow))
    if name == "husky":
        # A dark cap dips between two white lobes. The charcoal lining of the
        # eyelids flows into the mask at the temples, above the snowy cheeks.
        brow_axis = y - .037 - .23*(w-.035)
        brow = ((x-.060)/.021)**2 + ((w-.035)/.0145)**2 + (brow_axis/.011)**2
        lobes = .97*math.exp(-.63*brow)
        white = smooth(.018,-.004,y-.34*(x-.050)) * smooth(.009,.053,x)
        bridge = smooth(.077,.086,x)
        blaze_width = .003 + .018*smooth(.069,.090,x)
        blaze = smooth(blaze_width+.008,blaze_width-.004,w) * smooth(.069,.083,x)
        mask = ((x-.068)/.022)**2 + ((w-.035)/.020)**2 + ((y-.020-.17*(w-.035))/.010)**2
        liner = smooth(2.5,.08,mask)
        crown = smooth(-.011,.037,y+.18*(x-.018))
        cap = mix(k["base"],k["dark"],.88*crown)
        ivory = max(white,cheek,chin,bridge,blaze,lobes)
        peak_width = .003 + .55*max(0,y-.018)
        peak = smooth(peak_width+.008,peak_width-.004,w)*smooth(.012,.025,y)
        cheek = mix(mix(cap,k["light"],ivory),k["dark"]*.65,.93*liner)
        return mix(cheek,k["dark"]*.82,peak)
    blaze_width = .006 + .011*smooth(.030,.080,x) + .002*math.sin(37*x)
    blaze = smooth(blaze_width+.008,blaze_width-.006,abs(z-.002)) * smooth(-.018,.016,x)
    lower = smooth(.004,-.008,y-.28*(x-.048))*smooth(.015,.068,x)
    brow = math.exp(-((x-.058)/.014)**2-((w-.036)/.012)**2-((y-.035)/.007)**2)
    tan = mix(k["base"],k["dark"],.56*eye_shadow+.23*smooth(.025,.056,y))
    return mix(tan,k["light"],max(.93*cheek,lower,chin,blaze,.50*brow))


def ear_color(name, k, part, p, normal):
    info = part.info
    local = info["rot"].transposed() @ (p - info["base"])
    height, transverse = local.y / info["height"], local.z / info["width"]
    front = normal.dot(info["rot"] @ Vector((1,0,0)))
    if name == "calico":
        outer = k["orange"] if info["side"] < 0 else k["black"]
    else:
        outer = k["dark"] if name == "husky" else k["base"]
    # The internal concha darkens near its folded root. The fur grows back over
    # the rim, forming a pale inner fringe without colouring the whole cup pink.
    inner = smooth(.06,.68,front)*smooth(-.08,.15,height)
    taper = .78 if name == "corgi" else .86
    border = abs(transverse)/max(.16,1.07-taper*max(0,height))
    inner *= smooth(1.03,.65,border) * smooth(1.0,.85,height)
    basal_fold = math.exp(-((height-.19)/.16)**2-((transverse+.19*info["side"])/.49)**2)
    skin = mix(k["ear"],outer,.12+.58*basal_fold)
    inner_fringe = smooth(.35,.76,border) * (1-.55*max(0,height))
    return mix(outer,mix(skin,k["light"],.42*inner_fringe),inner)


def leg_color(name, k, along, forward, front, p):
    """Carry the flank pattern over the haunch and shoulder before blending into stockings."""
    flank = torso_color(name, k, p)
    if name == "tabby":
        stripe = smooth(.52,.92,math.sin(along * 138 + p.x * 11)) * smooth(.003,-.01,forward)
        colour = mix(k["base"], k["dark"], stripe * .68)
        colour = mix(colour, k["light"], smooth(.137,.187,along) * .86)
    elif name == "tuxedo":
        colour = mix(k["base"], k["light"], smooth(.135,.169,along) * (1 if front else .85))
    elif name == "calico":
        colour = k["base"]
    elif name == "husky":
        colour = mix(k["base"], k["light"], smooth(.026,.094,along + .016*forward))
    elif name == "corgi":
        cuff = smooth(.039, .061, along + .008 * forward) if front else smooth(.058, .083, along)
        colour = mix(k["base"], k["light"], max(cuff, smooth(-.039, -.070, p.x)))
        return mix(flank, colour, smooth(.008, .04, along))
    else:
        stocking = smooth(.095,.165,along)
        colour = mix(k["base"], k["light"], stocking)
    return mix(flank, colour, smooth(.032, .106, along))


def tail_color(name, k, t, below):
    if name == "tabby":
        ring = smooth(-.12, .68, math.sin(t * 44 + below * .72))
        ground = mix(k["base"], k["light"], .46 * smooth(.15, .88, below))
        return mix(ground, k["dark"], .85 * max(ring,smooth(.9,.98,t)))
    if name == "calico":
        band = math.cos(18*t + .44*below)
        return mix(k["orange"], k["black"], smooth(-.45, .25, band))
    if name == "shiba":
        return mix(k["base"],k["light"],smooth(-.38,.55,below + .64*t))
    if name == "husky":
        guard = mix(srgb("#917b65"), k["dark"], .81 * smooth(.87, .1, t))
        feather = .84 * smooth(-.34, .55, below)
        return mix(guard, srgb("#f2dfc8"), max(smooth(.54, .91, t), feather))
    if name == "corgi":
        return mix(k["base"],k["light"],smooth(.2,.87,below))
    return k["base"]


# ---------------------------------------------------------------- parts

def ellipsoid(c, r, rot=None, seg=24, rings=16):
    verts, faces = [], []
    top, bottom = Vector((0, r[1], 0)), Vector((0, -r[1], 0))
    if rot:
        top, bottom = rot @ top, rot @ bottom
    verts.append(Vector(c) + top)
    for i in range(1, rings):
        th = math.pi * i / rings
        for j in range(seg):
            ph = 2 * math.pi * j / seg
            v = Vector((math.sin(th) * math.cos(ph) * r[0], math.cos(th) * r[1], math.sin(th) * math.sin(ph) * r[2]))
            verts.append(Vector(c) + (rot @ v if rot else v))
    verts.append(Vector(c) + bottom)
    last = len(verts) - 1
    for j in range(seg):
        faces.append([0, 1 + (j + 1) % seg, 1 + j])
    for i in range(rings - 2):
        for j in range(seg):
            a = 1 + i * seg + j
            b = 1 + i * seg + (j + 1) % seg
            faces.append([a, b, b + seg, a + seg])
    for j in range(seg):
        a = 1 + (rings - 2) * seg + j
        b = 1 + (rings - 2) * seg + (j + 1) % seg
        faces.append([a, b, last])
    return verts, faces


def tube(points, radii, seg=16, caps=True):
    """Closed tube through `points` with radius radii[i]."""
    verts, faces = [], []
    n = len(points)
    normal = Vector((0, 1, 0))
    for i, p in enumerate(points):
        tangent = (points[min(i + 1, n - 1)] - points[max(i - 1, 0)]).normalized()
        if abs(normal.dot(tangent)) > 0.95:
            normal = Vector((1, 0, 0)) if abs(tangent.x) < 0.9 else Vector((0, 0, 1))
        binormal = tangent.cross(normal).normalized()
        normal = binormal.cross(tangent).normalized()
        for j in range(seg):
            a = 2 * math.pi * j / seg
            verts.append(p + (normal * math.cos(a) + binormal * math.sin(a)) * radii[i])
    for i in range(n - 1):
        for j in range(seg):
            a = i * seg + j
            b = i * seg + (j + 1) % seg
            faces.append([a, b, b + seg, a + seg])
    if caps:
        start, end = len(verts), len(verts) + 1
        verts.append(points[0] - (points[1] - points[0]).normalized() * radii[0] * 0.6)
        verts.append(points[-1] + (points[-1] - points[-2]).normalized() * radii[-1] * 0.6)
        for j in range(seg):
            faces.append([start, (j + 1) % seg, j])
            faces.append([end, (n - 1) * seg + j, (n - 1) * seg + (j + 1) % seg])
    return verts, faces


def ring_mesh(rings):
    """Skin a set of ordered section rings, including closed ends for the voxel union."""
    sides = len(rings[0])
    verts = [v for ring in rings for v in ring]
    faces = []
    for k in range(len(rings) - 1):
        for a in range(sides):
            b = (a + 1) % sides
            faces.append([k * sides + a, k * sides + b, (k + 1) * sides + b, (k + 1) * sides + a])
    last = (len(rings) - 1) * sides
    faces += [list(reversed(range(sides))), list(range(last, last + sides))]
    return verts, faces


def axial_loft(sections, origin=Vector((0, 0, 0)), scale=1, cross_section=None):
    """Loft the silhouette and girth together so the chest, waist and skull stay continuous."""
    outlines = []
    sides = 32
    for j in range(sides):
        angle = math.tau * j / sides
        cs, sn = math.cos(angle), math.sin(angle)
        profile = []
        for x, top, bottom, width in sections:
            if cross_section:
                profile.append(cross_section(x, top, bottom, width, cs, sn))
            else:
                profile.append(Vector((x, (top + bottom + (top - bottom) * cs) / 2, width * sn)))
        outlines.append([origin + scale * catmull(profile, n / (3 * (len(sections) - 1)))
                         for n in range(3 * (len(sections) - 1) + 1)])
    return ring_mesh(list(zip(*outlines)))


def sculpted_skull(an):
    """Arch the forehead over forward-facing sockets, cheek pads and a defined nasal stop."""
    ex, ey, ez, radius, yaw = an.head["eye"]
    cheek_girth = {"cat": .0027, "husky": .0034, "shiba": .0044, "corgi": .0025}[an.sp["head"]]
    flat = {"cat": .065, "husky": .18, "shiba": .13, "corgi": .11}[an.sp["head"]]

    def section(x, crown, jaw, width, cosine, sine):
        muzzle = smooth(ex, ex + .023, x)
        power = .96 - flat * muzzle
        vertical = math.copysign(abs(cosine) ** power, cosine)
        lateral = math.copysign(abs(sine) ** power, sine)
        y = (crown + jaw + (crown - jaw) * vertical) * .5
        z = width * lateral
        side = -1 if z < 0 else 1
        # The orbital depression is carved in the direction of each eye's
        # optical axis. A paired brow pad projects above the upper eyelid.
        dx, dz = x - ex, abs(z) - ez
        ox = dx * math.cos(yaw) + dz * math.sin(yaw)
        oz = dz * math.cos(yaw) - dx * math.sin(yaw)
        local = math.exp(-(ox / .019)**2)
        orbit = local * math.exp(-(oz / (radius * 1.57))**2 - ((y-ey) / (radius * 1.10))**2)
        brow = local * math.exp(-((oz-.001) / .015)**2 - ((y-ey-radius*1.45-.15*oz) / .008)**2)
        ridge = local * math.exp(-((oz-.003)/.014)**2 - ((y-ey+radius*1.35)/.007)**2)
        relief = (.0027 if an.sp["kind"] == "cat" else .0034)*brow + .0014*ridge - .0049*orbit
        cheek = math.exp(-((x-ex+.032)/.027)**2 - ((y+.009)/.019)**2)
        x += relief * math.cos(yaw)
        y += .0024*brow
        z += side * (relief * math.sin(yaw) + cheek_girth * cheek * abs(sine)**1.3)
        return Vector((x, y, z))

    return axial_loft(an.head["sections"], an.neck_top, an.head_size, section)


def pinna(base, rot, height, width, rounded, side):
    """Loft a concave ear cup, a thick rolled helix and the ear's rounded back."""
    if rounded:
        contour = [(-.86,-.21),(-.98,.02),(-.91,.33),(-.69,.62),(-.43,.86),
                   (-.22,.97),(-.06,1.0),(.11,.98),(.30,.89),(.53,.73),
                   (.78,.51),(.96,.29),(1,.09),(.81,-.14),(.40,-.26),(-.26,-.28)]
    else:
        contour = [(-.87,-.21),(-.97,.02),(-.87,.30),(-.64,.57),(-.36,.81),
                   (-.18,.94),(-.075,.993),(.005,1.0),(.104,.958),(.35,.797),
                   (.68,.55),(.95,.29),(1,.09),(.85,-.14),(.36,-.26),(-.33,-.27)]
    # Use the same vertex winding on both ears, while mirroring the profile.
    if side < 0:
        contour = [(-z, y) for z, y in reversed(contour)]
    rings = []
    for size, depth in ((.14,-.53),(.54,-.48),(.91,-.27),(1,.015),(.95,.22),(.82,.31),(.70,.13),(.56,-.10),(.18,-.255)):
        ring = []
        for z, y in contour:
            cy, cz = .34 + size * (y - .34), size * z
            sweep = -.13 * cy*cy + .16 * abs(cz) + .095 * cz * side
            # Fold the inner margin forward and open the outer margin.
            fold = .16 * math.exp(-((cy-.29)/.22)**2 - ((cz*side+.55)/.22)**2)
            ring.append(base + rot @ Vector(((sweep + depth + fold) * width, cy * height, cz * width)))
        rings.append(ring)
    return ring_mesh(rings)


class Part:
    def __init__(self, kind, **info):
        self.kind, self.info, self.verts, self.faces = kind, info, [], []

    def add(self, mesh):
        verts, faces = mesh
        base = len(self.verts)
        self.verts.extend(verts)
        self.faces.extend([[i + base for i in f] for f in faces])
        return self


# Muscle sections along each bone: distance along, sagittal radius, lateral radius and
# offset toward the front. The broad thigh narrows to a stifle, with a separate calf and hock.
LIMB_SECTIONS = {
    (True, 0): [(-.68,.010,.010,-.017),(-.42,.029,.017,-.014),(0,.037,.023,-.005),
                (.31,.034,.022,-.003),(.67,.027,.018,-.005),(1,.019,.015,-.004),(1.12,.011,.009,0)],
    (True, 1): [(-.13,.013,.012,-.002),(0,.020,.016,-.003),(.24,.023,.017,.002),
                (.57,.017,.014,.003),(.82,.012,.011,.002),(1,.012,.011,0),(1.10,.008,.008,0)],
    (True, 2): [(-.12,.010,.010,0),(.12,.013,.012,0),(.64,.012,.011,0),(1.10,.013,.012,0)],
    # Overlapping sections follow the back of the thigh down to the hock.
    (False, 0): [(-.62,.021,.014,.000),(-.38,.044,.022,-.004),(-.07,.057,.030,-.001),
                 (.32,.058,.031,-.005),(.60,.053,.029,-.011),(.83,.046,.026,-.017),
                 (1,.039,.023,-.018),(1.12,.026,.018,-.018)],
    (False, 1): [(-.14,.026,.017,-.018),(0,.039,.023,-.018),(.20,.036,.022,-.014),
                 (.42,.032,.020,-.010),(.67,.025,.017,-.004),(.92,.018,.014,.000),
                 (1.02,.016,.013,.001),(1.12,.010,.008,.002)],
    (False, 2): [(-.19,.009,.009,-.003),(-.03,.014,.012,-.003),(.23,.013,.011,-.002),
                 (.64,.011,.010,0),(1.12,.012,.010,0)],
}


def sculpted_trunk(an):
    def section(x, top, bottom, width, cs, sn):
        # Let the scapula rise on either side of the spine. The lower ribs
        # curve in towards the sternum and the croup is broad and rounded.
        u = x / an.sp["long"]
        shoulder = math.exp(-((u - .174 - .035 * cs) / .046) ** 2)
        croup = math.exp(-((u + .036) / .062) ** 2)
        brisket = math.exp(-((u - .194) / .078) ** 2)
        y = (top + bottom + (top - bottom) * cs) / 2
        y += (.004 * shoulder + .003 * croup) * math.exp(-((abs(sn) - .55) / .27) ** 2) * max(0, cs)
        z = (width + .004 * shoulder + .003 * croup) * sn
        z *= 1 + .10 * croup * cs**2 - .21 * brisket * max(0, -cs)**2
        if an.sp["kind"]=="dog":
            # The ruff flares behind the cheeks. Its lower tufts follow
            # gravity, framing the lighter bib from either side of the neck.
            mantle = math.exp(-((u-.221)/.052)**2)
            fringe = math.exp(-((cs-.18)/.64)**2)
            fullness = .011 if an.sp["head"]=="husky" else .006
            z += sn*mantle*fringe*fullness
            y -= (1-abs(cs)) * mantle * fullness * .52
        return Vector((x, y, z))

    return axial_loft(an.sections, cross_section=section)


def limb_segment(an, front, segment, side, start, end):
    axis = end - start
    forward = Vector((-axis.y, axis.x, 0)).normalized()
    lateral = Vector((0, 0, 1))
    rings = []
    dog = an.sp["kind"] == "dog"
    for t, depth, width, offset in LIMB_SECTIONS[front, segment]:
        inset = 0
        if not front and segment < 2:
            # Horizontal rings avoid a notch where the femur meets the
            # tibia. Vary the depth continuously on both sides of the knee.
            forward = Vector((1, 0, 0))
            u = t + segment
            if an.sp["head"] == "corgi":
                depth += .006 * smooth(1.31,.52,u)
                width += .004 * smooth(1.19,.36,u)
            offset *= an.sp["legs"]
            inset = .010 * smooth(.85,-.32,u)
        elif segment == 0:
            inset = .010 * smooth(.77, -.35, t)
            depth *= 1.09 * min(1, an.sp["legs"] ** .32)
            width *= 1.18 - .08 * smooth(.4, .9, t)
        else:
            if segment == 1:
                bone = smooth(.27, .89, t)
                depth += .003 + .002 * bone
                width += .003 + .001 * bone
                offset += .002 * math.exp(-((t - .38) / .24)**2)
            else:
                # Narrowest just above the foot, then fan out into the knuckles.
                arch = smooth(.47, 1, t)
                depth += .004 + .003 * arch
                width += .003 + .003 * arch
                offset += .002 * arch
            if dog:
                width += .0015
                depth += .001
            if an.sp["head"] != "corgi":
                width *= .93 if dog else .86
                depth *= .91 if dog else .84
        center = start + t * axis + offset * forward - side * inset * lateral
        ring = []
        for j in range(20):
            a = math.tau * j / 20
            ring.append(center + an.sp["sturdy"] * (
                forward * (depth * math.cos(a)) + lateral * (width * math.sin(a))))
        rings.append(ring)
    return ring_mesh(rings)


def build_parts(an):
    """Closed anatomical volumes in the rest frame, ready to fuse into a single skin."""
    sp, hs = an.sp, an.head_size
    parts = [Part("torso").add(sculpted_trunk(an)),
             Part("head").add(sculpted_skull(an))]
    for side in (-1, 1):
        # Two lobes either side of the philtrum give the muzzle a shallow W
        # in front view. The canine flews taper back towards the cheek.
        if sp["kind"] == "cat":
            pad = Vector((.074,-.0145,side*.0115))
            extent = Vector((.013,.012,.0128))
        elif sp["head"] == "husky":
            pad = Vector((.119,-.022,side*.013))
            extent = Vector((.017,.013,.0125))
        elif sp["head"] == "corgi":
            pad = Vector((.098,-.017,side*.011))
            extent = Vector((.017,.012,.013))
        else:
            pad = Vector((.095,-.017,side*.012))
            extent = Vector((.017,.013,.014))
        rotation = Matrix.Rotation(side*.22, 3, "Y")
        parts[1].add(ellipsoid(an.neck_top + pad * hs, extent * hs, rotation))
        base, tip, rot, h, r = an.ear(side)
        parts.append(Part("ear", side=side, base=base, rot=rot, height=h, width=r)
                     .add(pinna(base, rot, h, r, sp["ears"] == "big", side)))
    for front in (True, False):
        for side in (-1, 1):
            joints = an.leg_joints(front, side)
            for k in range(3):
                parts.append(Part("leg", front=front, side=side, segment=k, top=joints[k], bottom=joints[k + 1])
                             .add(limb_segment(an, front, k, side, joints[k], joints[k + 1])))
            dog = sp["kind"] == "dog"
            girth = sp["sturdy"] * (1 if front else .92)
            spacing = (.012 if dog else .010) * girth
            paw = Part("leg", front=front, side=side, segment=2, top=joints[2], bottom=joints[3],
                       paw=True, digit_spacing=spacing)
            pad = joints[3]
            breadth = (.024 if dog else .020) * girth
            palm = Vector((.024 if dog else .021, PAW[1], breadth))
            paw.add(ellipsoid(pad + Vector((.004,0,0)), palm))
            # A little sloping bridge over the toes keeps the ankle from
            # ending abruptly in a flat pad. All four tips share the sole.
            paw.add(ellipsoid(pad + Vector((.006,.006,0)),
                              Vector((palm.x, .013, .89 * breadth)), Matrix.Rotation(-.28, 3, "Z")))
            for digit in (-1.5, -.5, .5, 1.5):
                outer = abs(digit) - .5
                reach = (.027 if dog else .022) - .006 * outer
                height = (.012 if dog else .011) - .0015 * outer
                toe = pad + Vector((reach, height - PAW[1], spacing * digit))
                radius = Vector((.0145 if dog else .012, height, .65 * spacing))
                spread = Matrix.Rotation(-.12 * digit, 3, "Y")
                paw.add(ellipsoid(toe, radius, spread, seg=20, rings=14))
            parts.append(paw)
    spec = TAILS[sp["tail"]]
    points = an.tail_points(spec["rest"])
    dense = [catmull(points, i / 24) for i in range(25)]
    root, end = spec["radius"]
    radii = []
    for i in range(len(dense)):
        t = i / (len(dense) - 1)
        plume = .36 if sp["tail"] in ("curl", "sickle") else .06
        shaft = root + (end - root) * smooth(.1, 1, t)
        radii.append(shaft * (1 + plume * math.sin(t * math.pi)))
    # Close the tail with a round brush of fur, not the point of a cone.
    tail = Part("tail", points=dense).add(tube(dense, radii, 20))
    tail.add(ellipsoid(dense[-1], Vector((end, end, end))))
    parts.append(tail)
    return parts


# ---------------------------------------------------------------- Blender helpers

def to_blender(p, an):
    """Body frame cat units → Blender metres (z up), with the ground at z = 0."""
    s = an.sp["scale"]
    return Vector((p.x * s, -p.z * s, (p.y + an.hip_height) * s))


def from_blender(v, an):
    s = an.sp["scale"]
    return Vector((v.x / s, v.z / s - an.hip_height, -v.y / s))


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def mesh_object(name, verts, faces):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    me.validate(clean_customdata=False)
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def fused_body(an, parts):
    """Join the parts, voxel-remesh them into one surface, smooth and decimate."""
    verts, faces = [], []
    for part in parts:
        base = len(verts)
        verts.extend(to_blender(v, an) for v in part.verts)
        faces.extend([[i + base for i in f] for f in part.faces])
    ob = mesh_object("parts", verts, faces)
    s = an.sp["scale"]
    remesh = ob.modifiers.new("remesh", "REMESH")
    remesh.mode = "VOXEL"
    remesh.voxel_size = 0.0019 * s
    remesh.use_smooth_shade = True
    sm = ob.modifiers.new("smooth", "SMOOTH")
    sm.factor = 0.5
    sm.iterations = 9
    deps = bpy.context.evaluated_depsgraph_get()
    dense = bpy.data.meshes.new_from_object(ob.evaluated_get(deps), depsgraph=deps)
    faces_now = len(dense.polygons) * 2
    body = bpy.data.objects.new("body", dense)
    bpy.context.scene.collection.objects.link(body)
    dec = body.modifiers.new("decimate", "DECIMATE")
    dec.ratio = min(1.0, an.sp["faces"] / max(1, faces_now))
    body.modifiers.new("tri", "TRIANGULATE")
    sm2 = body.modifiers.new("smooth2", "SMOOTH")
    sm2.factor = 0.35
    sm2.iterations = 1
    deps = bpy.context.evaluated_depsgraph_get()
    final = bpy.data.meshes.new_from_object(body.evaluated_get(deps), depsgraph=deps)
    bpy.data.objects.remove(body)
    bpy.data.objects.remove(ob)
    # Voxel union can leave an isolated pocket inside the folded ear rim.
    # Keep only the connected skin, before assigning any weights or colours.
    surface = bmesh.new()
    surface.from_mesh(final)
    surface.verts.ensure_lookup_table()
    seed = min(surface.verts, key=lambda v: v.co.z)
    pending, connected = [seed], {seed}
    while pending:
        v = pending.pop()
        for edge in v.link_edges:
            other = edge.other_vert(v)
            if other not in connected:
                connected.add(other)
                pending.append(other)
    if len(connected) < len(surface.verts):
        loose = [v for v in surface.verts if v not in connected]
        if len(loose) > .01 * len(surface.verts):
            raise ValueError("Detached anatomical volume in " + an.sp["head"])
        bmesh.ops.delete(surface, geom=loose, context="VERTS")
        surface.to_mesh(final)
        final.update()
    surface.free()
    out = bpy.data.objects.new("pet", final)
    bpy.context.scene.collection.objects.link(out)
    for poly in final.polygons:
        poly.use_smooth = True
    return out


# ---------------------------------------------------------------- rig

LEG_NAMES = {True: ("upperarm", "forearm", "hand"), False: ("thigh", "shin", "foot")}


def skeleton(an):
    """Bones as (name, parent, head, tail, deform) in the body frame."""
    sp, bones = an.sp, []
    s1, s2, n0 = an.spine_at(0.3), an.spine_at(0.62), an.spine_at(0.86)
    hips = Vector((0, 0, 0))
    bones.append(("root", None, Vector((0, -an.hip_height, 0)), Vector((0, -an.hip_height + 0.03, 0)), False))
    bones.append(("hips", "root", hips, s1, True))
    bones.append(("spine", "hips", s1, s2, True))
    bones.append(("chest", "spine", s2, n0, True))
    bones.append(("neck", "chest", n0, an.neck_top, True))
    bones.append(("head", "neck", an.neck_top, an.neck_top + Vector((0.1 * an.head_size, 0, 0)), True))
    jx, jy = an.head["jaw"][0], an.head["jaw"][1]
    hinge = an.neck_top + Vector((jx, jy, 0)) * an.head_size
    bones.append(("jaw", "head", hinge, hinge + Vector((0.04 * an.head_size, -0.004, 0)), True))
    for side, tag in ((-1, "L"), (1, "R")):
        base, tip, rot, h, r = an.ear(side)
        bones.append((f"ear.{tag}", "head", base, tip, sp["ears"] != "floppy"))
    tail = an.tail_points(TAILS[sp["tail"]]["rest"])
    for i in range(5):
        bones.append((f"tail.{i + 1}", "hips" if i == 0 else f"tail.{i}", tail[i], tail[i + 1], True))
    for front in (True, False):
        for side, tag in ((-1, "L"), (1, "R")):
            joints = an.leg_joints(front, side)
            names = LEG_NAMES[front]
            parent = "chest" if front else "hips"
            for k in range(3):
                bones.append((f"{names[k]}.{tag}", parent if k == 0 else f"{names[k - 1]}.{tag}", joints[k], joints[k + 1], True))
            paw = "forepaw" if front else "hindpaw"
            bones.append((f"{paw}.{tag}", f"{names[-1]}.{tag}", joints[-1],
                          joints[-1] + Vector((.028, 0, 0)), True))
    return bones


def armature(an, bones):
    data = bpy.data.armatures.new("rig")
    arm = bpy.data.objects.new("rig", data)
    bpy.context.scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    made = {}
    for name, parent, head, tail, deform in bones:
        eb = data.edit_bones.new(name)
        eb.head = to_blender(head, an)
        eb.tail = to_blender(tail, an)
        if (eb.tail - eb.head).length < 1e-5:
            eb.tail = eb.head + Vector((0, 0, 0.01))
        eb.use_deform = deform
        if parent:
            eb.parent = made[parent]
        made[name] = eb
    bpy.ops.object.mode_set(mode="OBJECT")
    return arm


def weights(body, arm, names, an, parts):
    """Bind the fused skin to its source anatomy, then soften the seams along the actual surface."""
    bone_index = {name: i for i, name in enumerate(names)}
    trees = [BVHTree.FromPolygons(part.verts, part.faces) for part in parts]
    fields = np.zeros((len(body.data.vertices), len(names)))
    tail = an.tail_points(TAILS[an.sp["tail"]]["rest"])

    def pair(row, a, b, blend):
        row[bone_index[a]] += 1 - blend
        row[bone_index[b]] += blend

    def along(p, start, end):
        ab = end - start
        return (p - start).dot(ab) / ab.length_squared

    for v in body.data.vertices:
        p = from_blender(v.co, an)
        idx = min(range(len(parts)), key=lambda k: trees[k].find_nearest(p)[3])
        part, row = parts[idx], fields[v.index]
        info = part.info
        if part.kind == "leg":
            tag = "L" if info["side"] < 0 else "R"
            front, k = info["front"], info["segment"]
            limb = [f"{n}.{tag}" for n in LEG_NAMES[front]]
            toe = ("forepaw." if front else "hindpaw.") + tag
            root = "chest" if front else "hips"
            u = along(p, info["top"], info["bottom"])
            if info.get("paw"):
                blend = smooth(.011, -.006, p.y - info["bottom"].y)
                blend = max(blend, smooth(.003, .014, p.x - info["bottom"].x))
                pair(row, limb[-1], toe, blend)
            elif k == 0 and u < .56:
                pair(row, root, limb[0], smooth(-.36, .56, u))
            elif u < .23 and k > 0:
                pair(row, limb[k - 1], limb[k], smooth(-.23, .23, u))
            elif u > .77:
                pair(row, limb[k], limb[k + 1] if k < 2 else toe, smooth(.77, 1.23, u))
            else:
                row[bone_index[limb[k]]] = 1
        elif part.kind == "tail":
            # Follow the centreline through a curled plume, even where it nearly touches the rump.
            closest = []
            for k, (a, b) in enumerate(zip(tail, tail[1:])):
                u = max(0, min(1, along(p, a, b)))
                closest.append(((p - a.lerp(b, u)).length_squared, k + u))
            t = min(closest)[1] - .5
            k = max(-1, min(3, math.floor(t)))
            pair(row, "hips" if k == -1 else f"tail.{k + 1}", f"tail.{k + 2}",
                 smooth(k, k + 1, t))
        elif part.kind == "ear":
            tag = "L" if info["side"] < 0 else "R"
            v_up = info["rot"] @ Vector((0, 1, 0))
            u = (p - info["base"]).dot(v_up) / info["height"]
            pair(row, "head", "ear." + tag, smooth(-.08, .44, u))
        elif part.kind == "head":
            pair(row, "neck", "head", smooth(-.034, .004, (p.x - an.neck_top.x) / an.head_size))
        else:
            x = p.x / an.sp["long"]
            if x < .09:
                pair(row, "hips", "spine", smooth(-.010, .088, x))
            elif x < .204:
                pair(row, "spine", "chest", smooth(.091, .190, x))
            elif x < an.sp["neck_x"]:
                pair(row, "chest", "neck", smooth(.192, an.sp["neck_x"], x))
            else:
                pair(row, "neck", "head", smooth(an.sp["neck_x"], .307, x))

    # Diffuse only between mesh neighbours. Opposing legs and overlapping tail/body
    # silhouettes cannot exchange weights across air as they can with distance-only envelopes.
    edges = np.array([edge.vertices[:] for edge in body.data.edges])
    a, b = np.r_[edges[:, 0], edges[:, 1]], np.r_[edges[:, 1], edges[:, 0]]
    counts = np.bincount(a, minlength=len(fields))[:, None]
    for _ in range(6):
        neighbors = np.zeros_like(fields)
        np.add.at(neighbors, a, fields[b])
        fields = .55 * fields + .45 * neighbors / counts

    # A real hinged mandible under the whisker pads. Fit it after smoothing
    # so its motion never bleeds across the upper lip to the nose leather.
    hinge = an.head["jaw"][0]
    level, corner, _, chin = an.head["lip"]
    head, jaw = bone_index["head"], bone_index["jaw"]
    for vertex in body.data.vertices:
        row = fields[vertex.index]
        if row[head] <= 0:
            continue
        x, y, z = (from_blender(vertex.co, an) - an.neck_top) / an.head_size
        lower = smooth(level - .001, level - .012, y)
        weight = lower * smooth(hinge, min(corner, chin), x) * smooth(.048, .024, abs(z))
        row[jaw] = row[head] * weight
        row[head] -= row[jaw]

    skin_i = np.argsort(-fields, axis=1, kind="stable")[:, :4].astype(np.uint8)
    skin_w = np.take_along_axis(fields, skin_i, axis=1)
    skin_w /= skin_w.sum(axis=1, keepdims=True)
    body.parent = arm
    body.modifiers.new("Skin", "ARMATURE").object = arm
    groups = [body.vertex_groups.new(name=name) for name in names]
    for i, (bones, values) in enumerate(zip(skin_i, skin_w)):
        for bone, value in zip(bones, values):
            if value > 0:
                groups[bone].add([i], float(value), "REPLACE")
    return skin_i, skin_w.astype(np.float32)


# ---------------------------------------------------------------- posing (body frame, cat units)

class Pose:
    """Local rotations per bone and the hips offset; FK gives world (model) matrices."""

    def __init__(self, rig):
        self.rig = rig
        self.q = {name: Quaternion() for name in rig.names}
        self.hips = Vector((0, 0, 0))  # offset of the hip pivot from its rest place

    def copy(self):
        twin = Pose(self.rig)
        twin.q = {name: q.copy() for name, q in self.q.items()}
        twin.hips = self.hips.copy()
        return twin

    def world(self):
        out = {}
        for name in self.rig.names:
            parent = self.rig.parent[name]
            head = self.rig.head[name]
            if parent is None:
                m = Matrix.Translation(head)
            else:
                offset = head - self.rig.head[parent]
                if name == "hips":
                    offset = offset + self.hips
                m = out[parent] @ Matrix.Translation(offset)
            out[name] = m @ self.q[name].to_matrix().to_4x4()
        return out


class Rig:
    def __init__(self, bones, an):
        self.an = an
        self.names = [b[0] for b in bones]
        self.parent = {b[0]: b[1] for b in bones}
        self.head = {b[0]: b[2] + Vector((0, an.hip_height, 0)) for b in bones}  # model space (ground at y = 0)
        self.tail = {b[0]: b[3] + Vector((0, an.hip_height, 0)) for b in bones}
        self.rest_dir = {name: (self.tail[name] - self.head[name]).normalized() for name in self.names}

    def chain(self, pose, names, points):
        """Aim a chain of bones (no twist) through model-space `points` (one more than the bones)."""
        world = pose.world()
        parent = self.parent[names[0]]
        m = world[parent]
        for k, name in enumerate(names):
            want = self.rest_dir[name].rotation_difference((points[k + 1] - points[k]).normalized())
            pose.q[name] = m.to_quaternion().inverted() @ want
            m = m @ Matrix.Translation(self.head[name] - self.head[self.parent[name]]) @ pose.q[name].to_matrix().to_4x4()


def solve_leg(joint, paw, lengths, distal, bend):
    """Two-bone IK to the wrist or hock, with the distal segment at `distal` from the vertical (x–y plane).
    If the paw is out of reach at that angle, the wrist or hock tilts (the nearest angle that reaches)."""
    l1, l2, l3 = lengths
    limit = 0.985 * (l1 + l2)

    def gap(angle):
        w = paw - down(angle) * l3
        return (w - joint).length
    if gap(distal) > limit:
        options = [distal + sign * k * 0.025 for k in range(1, 61) for sign in (1, -1)]
        reachable = [a for a in options if gap(a) <= limit]
        distal = min(reachable, key=lambda a: abs(a - distal)) if reachable else min(options, key=gap)
    wrist = paw - down(distal) * l3
    v = wrist - joint
    d = min(max(v.length, abs(l1 - l2) + 1e-4), l1 + l2 - 1e-4)
    axis = v.normalized()
    # Keep the stifle forward and the elbow back as the shoulder rotates over a planted foot.
    pole = Vector((bend, 0, 0))
    pole = (pole - axis * pole.dot(axis)).normalized()
    along = (l1 * l1 + d * d - l2 * l2) / (2 * d)
    middle = joint + axis * along + pole * math.sqrt(max(0, l1 * l1 - along * along))
    target = joint + axis * d
    reach = v.length / (l1 + l2)
    return [middle, target, target + down(distal) * l3], reach


def pose_body(rig, pose, hips_offset=(0, 0, 0), pitch=0.0, roll=0.0, yaw=0.0, spine=0.0, chest=0.0, neck=0.0, head=0.0, head_yaw=0.0, chest_yaw=0.0):
    pose.hips = Vector(hips_offset)
    pose.q["hips"] = Quaternion((0, 1, 0), yaw) @ Quaternion((0, 0, 1), pitch) @ Quaternion((1, 0, 0), roll)
    pose.q["spine"] = Quaternion((0, 0, 1), spine)
    pose.q["chest"] = Quaternion((0, 1, 0), chest_yaw) @ Quaternion((0, 0, 1), chest)
    pose.q["neck"] = Quaternion((0, 0, 1), neck)
    pose.q["head"] = Quaternion((0, 1, 0), head_yaw) @ Quaternion((0, 0, 1), head)


def pose_leg(rig, pose, front, tag, paw=None, angles=None, distal=None, bend=None, pad_pitch=0.0):
    """Place one leg: by IK to a paw position (model space) or by absolute segment angles."""
    names = [f"{n}.{tag}" for n in LEG_NAMES[front]]
    world = pose.world()
    joint = world[names[0]].to_translation()
    lengths = rig.an.front_len if front else rig.an.hind_len
    if angles is not None:
        pts, p = [], joint.copy()
        for length, angle in zip(lengths, angles):
            p = p + down(angle) * length
            pts.append(p)
        reach = 1.0
    else:
        pts, reach = solve_leg(joint, paw, lengths, distal, bend if bend is not None else (-1 if front else 1))
        pose.slip = max(getattr(pose, "slip", 0.0), (pts[-1] - paw).length)
    rig.chain(pose, names, [joint] + pts)
    pad = f"{'forepaw' if front else 'hindpaw'}.{tag}"
    if pad in pose.q:
        pose.q[pad] = pose.world()[names[-1]].to_quaternion().inverted() @ Quaternion((0, 0, 1), pad_pitch)
    return reach


# A cat's tail in each pose: (pitch above the horizontal, yaw round to its right) of each of the five
# segments from the rump to the tip, relative to the ground and the way the cat faces.
CAT_TAIL = {
    "walk": [(-0.12, 0.0), (-0.32, 0.0), (-0.26, 0.0), (0.12, 0.0), (0.8, 0.0)],      # relaxed, tip turned up
    "stand": [(-.75, 0.), (-1.23, .03), (-1.08, .11), (-.62, .22), (.18, .32)],      # hanging, tip curled up
    "sit": [(-0.7, 0.45), (-0.2, 1.35), (0.0, 2.25), (0.0, 2.85), (0.04, 3.1)],       # round the haunch to the paws
    "loaf": [(-0.6, 0.5), (-0.2, 1.3), (0.0, 2.1), (0.0, 2.7), (0.0, 3.0)],
    "sleep": [(-0.6, 0.5), (-0.2, 1.3), (0.0, 2.1), (0.0, 2.75), (0.0, 3.15)],
}


def pose_tail(rig, pose, lift, wrap=0.0, sway=0.0, shape=None, resting=False):
    """Lay the tail along its posture (or along `shape`, segment angles relative to the ground); where that
    would go into the ground, it lies along the grass."""
    an = rig.an
    spec = TAILS[an.sp["tail"]]
    hips_m = pose.world()["hips"] @ Matrix.Translation(-rig.head["hips"])
    pts = [hips_m @ (p + Vector((0, an.hip_height, 0))) for p in an.tail_points(lift, wrap, sway)]
    if shape:
        ds = spec["length"] / (len(pts) - 1)
        pts = pts[:1]
        for k, (pitch, yaw) in enumerate(shape):
            yaw += sway * (0.3 + 0.7 * k / (len(shape) - 1))
            pts.append(pts[-1] + Vector((-math.cos(pitch) * math.cos(yaw), math.sin(pitch), math.cos(pitch) * math.sin(yaw))) * ds)
    ds = spec["length"] / (len(pts) - 1)
    for i in range(1, len(pts)):
        floor = spec["radius"][0] + (spec["radius"][1] - spec["radius"][0]) * i / (len(pts) - 1) + (0.008 if resting else 0.003)
        last = pts[i - 1]
        direction = (pts[i] - last).normalized()
        dy = max(-ds, floor - last.y) if resting else max(direction.y * ds, floor - last.y)
        dy = min(ds, dy)
        along = Vector((direction.x, 0, direction.z)).normalized()
        pts[i] = last + along * math.sqrt(max(0.0, ds * ds - dy * dy)) + Vector((0, dy, 0))
    rig.chain(pose, [f"tail.{i + 1}" for i in range(5)], pts)


def rest_paw(rig, front, tag):
    return rig.tail[f"{LEG_NAMES[front][2]}.{tag}"].copy()


# ---------------------------------------------------------------- skinning (ground contact and previews)

class Skin:
    def __init__(self, rig, verts, skin_i, skin_w):
        self.rig, self.v = rig, np.c_[verts, np.ones(len(verts))]
        self.i, self.w = skin_i.astype(np.int64), skin_w

    def apply(self, pose):
        world = pose.world()
        mats = np.array([np.array(world[name] @ Matrix.Translation(-self.rig.head[name])) for name in self.rig.names])
        out = np.zeros((len(self.v), 4))
        for k in range(4):
            m = mats[self.i[:, k]]
            out += self.w[:, k:k + 1] * np.einsum("nij,nj->ni", m, self.v)
        return out[:, :3]


# ---------------------------------------------------------------- clips

def foot_cycle(phase, duty, stride, lift):
    """Paw offset (dx, dy) along a gait cycle: planted and sliding back, then swinging forward."""
    if phase < duty:
        return stride * (0.5 - phase / duty), 0.0, 0.0
    u = (phase - duty) / (1 - duty)
    # In the moving body frame the foot still moves backwards at both ends of swing.
    # Matching that speed avoids the hitch where the leg changes between contact and flight.
    x = smooth(0, 1, u) - ((1 - duty) / duty) * u * (1 - u) * (1 - 2 * u)
    return stride * (x - 0.5), lift * math.sin(math.pi * u) ** 1.45, u


GAITS = {
    "walk": dict(offsets={("hind", "L"): 0.0, ("front", "L"): 0.24, ("hind", "R"): 0.5, ("front", "R"): 0.74}, duty=0.64, stride=0.82, lift=0.17, bob=0.022, drop=0.061),
    "trot": dict(offsets={("hind", "L"): 0.0, ("front", "R"): 0.0, ("hind", "R"): 0.5, ("front", "L"): 0.5}, duty=0.48, stride=0.93, lift=0.23, bob=0.043, drop=0.067),
}
PERIODS = {"cat": (0.83, 0.55), "curl": (0.86, 0.56), "sickle": (0.94, 0.61), "stub": (0.69, 0.48)}


def distal_angle(front, phase, duty, swing, stand):
    heel, toe = stand + (0.23 if front else 0.14), stand - (0.31 if front else 0.21)
    if phase < duty:
        return heel + (toe - heel) * smooth(0, 1, phase / duty)
    return toe + (heel - toe) * smooth(0, 1, swing) - (0.78 if front else 0.58) * math.sin(math.pi * swing) ** 2


def stance_centres(rig, g, stride, lift):
    """Where each pair of paws should sweep, ahead of or behind where they stand, so the legs reach the
    whole stride: the shift (model units) with the smallest worst miss, front and hind."""
    an, best = rig.an, {}
    for front in (True, False):
        stand = (FRONT if front else HIND)["stand"][2]
        scores = []
        for shift in [stride * 0.05 * i for i in range(-8, 9)]:
            worst = 0.0
            for n in range(24):
                phase = n / 24
                pose = Pose(rig)
                pose_body(rig, pose, (0, -(g["drop"] + g["bob"] * 0.5) * an.hip_height, 0))
                dx, dy, swing = foot_cycle(phase, g["duty"], stride, lift)
                home = rest_paw(rig, front, "L")
                pose.slip = 0.0
                pose_leg(rig, pose, front, "L", paw=Vector((home.x + shift + dx, home.y + dy, home.z)),
                         distal=distal_angle(front, phase, g["duty"], swing, stand))
                worst = max(worst, pose.slip)
            scores.append((round(worst, 4), abs(shift), shift))
        best[front] = min(scores)[2]
    return best


def gait_clip(rig, skin, kind, name):
    an, g = rig.an, GAITS[name]
    period = PERIODS[an.sp["tail"]][name == "trot"]
    frames = max(24, int(round(period * FPS * 1.5)))
    stride, lift = g["stride"] * an.hip_height, g["lift"] * an.hip_height
    centre = stance_centres(rig, g, stride, lift)
    tail_lift = {"cat": 0.74, "curl": 1.0, "sickle": 0.85, "stub": 0.6}[an.sp["tail"]]
    samples = []
    for f in range(frames + 1):
        t = f / frames
        pose = Pose(rig)
        bob = (g["drop"] + g["bob"] * (0.5 + 0.5 * math.cos(4 * math.pi * t))) * an.hip_height
        beat = 2 * math.pi * t
        twist = math.sin(beat - 0.55) * (0.046 if name == "walk" else 0.017)
        nod = 0.018 * math.cos(2 * beat)
        pose_body(rig, pose, (0, -bob, 0), pitch=nod, yaw=twist, roll=0.018 * math.sin(beat),
                  spine=-nod * 0.55, chest_yaw=-twist * 1.65, neck=-0.012 - nod, head=-0.07 + nod * 0.4)
        for front in (True, False):
            for tag in ("L", "R"):
                phase = (t - g["offsets"][("front" if front else "hind", tag)]) % 1.0
                dx, dy, swing = foot_cycle(phase, g["duty"], stride, lift)
                home = rest_paw(rig, front, tag)
                paw = Vector((home.x + centre[front] + dx, home.y + dy, home.z))
                stand = (FRONT if front else HIND)["stand"][2]
                pad_pitch = -0.38 * math.sin(2 * math.pi * swing) * math.sin(math.pi * swing)
                pose_leg(rig, pose, front, tag, paw=paw, distal=distal_angle(front, phase, g["duty"], swing, stand), pad_pitch=pad_pitch)
        pose_tail(rig, pose, tail_lift, sway=0.12 * math.sin(2 * math.pi * t), shape=CAT_TAIL["walk"] if an.sp["tail"] == "cat" else None)
        samples.append(pose)
    # A paw is planted for `duty` of the cycle and sweeps `stride` back in that time, so the body
    # has to move at stride / (duty × period) for the planted paw to stay still on the ground.
    speed = stride / (g["duty"] * period) * an.sp["scale"]
    slip = max(getattr(p, "slip", 0.0) for p in samples) * an.sp["scale"]
    print(f"  {name}: {speed:.2f} m/s, worst paw miss {slip * 1000:.1f} mm, stride centres {centre[True] / an.hip_height:+.2f} / {centre[False] / an.hip_height:+.2f} hip heights")
    return dict(samples=samples, duration=period, loop=True, speed=speed)


def settle(skin, pose, floor=0.002, mask=None):
    """Lower or raise the hips so the lowest point of the posed body (or of `mask`) just meets the ground."""
    pts = skin.apply(pose)
    low = pts[mask, 1].min() if mask is not None else pts[:, 1].min()
    pose.hips = pose.hips + Vector((0, floor - low, 0))
    return pose


def fold_leg(rig, pose, front, tag, tucked=False, sitting=False):
    """Fold a resting leg from the shoulder or hip to its pad, keeping the elbow or stifle above the turf."""
    length = rig.an.front_len if front else rig.an.hind_len
    joint = pose.world()[f"{LEG_NAMES[front][0]}.{tag}"].to_translation()
    paw_y = rest_paw(rig, front, tag).y
    distal = (-1.27 if tucked else 1.36) if front else 1.30
    if front:
        middle_y = .023 * rig.an.sp["sturdy"]
    else:
        # Flex the hind knee upwards, keeping the hock on the ground and
        # letting the paw project in front of the folded leg.
        distal = 1.43
        middle_y = paw_y + length[1] * (.94 if sitting else .69)
    wrist_y = paw_y + math.cos(distal) * length[2]
    middle_y = min(max(middle_y, joint.y - length[0] * 0.96), joint.y + length[0] * 0.96)
    along = math.sqrt(max(0, length[0] ** 2 - (middle_y - joint.y) ** 2))
    next_along = math.sqrt(max(0, length[1] ** 2 - (middle_y - wrist_y) ** 2))
    wrist_x = joint.x + (-along + next_along if front else along - next_along)
    lateral = 0 if front else (.018 if sitting else .01) * (1 if tag == "R" else -1)
    target = Vector((wrist_x + math.sin(distal) * length[2], paw_y, joint.z + lateral))
    pose_leg(rig, pose, front, tag, paw=target, distal=distal)


def rest_clip(rig, skin, name):
    an = rig.an
    cat = an.sp["kind"] == "cat"
    tail = an.sp["tail"]
    pose = Pose(rig)
    if name == "stand":
        pose_body(rig, pose, (0, 0, 0), neck=0.015, head=-.082 if cat else -.041)
        for front in (True, False):
            for tag in ("L", "R"):
                pose_leg(rig, pose, front, tag, paw=rest_paw(rig, front, tag), distal=(FRONT if front else HIND)["stand"][2])
        # The two spitz breeds carry their plumes differently. Keep the
        # Siberian's broad sickle open, curled tightly for the Shiba.
        carriage = {"cat": CAT_TAIL["stand"],
                    "sickle": [(1.02,.14),(1.65,.24),(2.30,-.16),(3.06,-.21),(3.58,-.27)],
                    "curl": [(1.45,0.),(2.22,.06),(2.94,.18),(3.99,.28),(5.45,.16)]}
        pose_tail(rig, pose, .5, shape=carriage.get(tail))
    elif name == "sit":
        haunches = {"hips", "thigh"}
        rump = np.isin(skin.i[:, 0], [i for i, bone in enumerate(rig.names) if bone.split(".")[0] in haunches])
        best = None
        for pitch in [0.10 + 0.02 * i for i in range(48)]:
            trial = Pose(rig)
            pose_body(rig, trial, (0, 0, 0), pitch=pitch, spine=.14, chest=-.055, neck=-.17, head=.081 - pitch)
            # Refine the support height on the folded mesh. Measuring the
            # hock instead of the pelvis leaves daylight under the rump.
            trial.hips.y = .065 - an.hip_height
            for _ in range(3):
                for tag in ("L", "R"):
                    fold_leg(rig, trial, False, tag, sitting=True)
                settle(skin, trial, mask=rump)
            reaches = []
            for tag in ("L", "R"):
                fold_leg(rig, trial, False, tag, sitting=True)
                shoulder = trial.world()[f"upperarm.{tag}"].to_translation()
                reaches.append(pose_leg(rig, trial, True, tag, paw=Vector((shoulder.x + .018 * an.sp["legs"], PAW[1], shoulder.z)), distal=0.1))
            score = abs(sum(reaches) / 2 - .972)
            if best is None or score < best[0]:
                best = (score, trial)
        pose = best[1]
        pose_tail(rig, pose, 0.15 if cat else {"curl": 1.0, "sickle": 0.55, "stub": 0.5}[tail], shape=CAT_TAIL["sit"] if cat else None, resting=cat)
    else:  # lie (dogs, forelegs out), loaf (cat, paws tucked), sleep (cat, curled on its side)
        sleep = name == "sleep"
        chest = skin.i[:, 0] == rig.names.index("chest")
        haunch = np.isin(skin.i[:, 0], [rig.names.index(b) for b in ("hips", "thigh.L", "thigh.R")])
        # The broad sternum and haunch are load-bearing. Their relative depth differs by breed.
        # Choose the body pitch from the actual skin before laying the limbs around the ribcage.
        def supported(height, pitch):
            trial = Pose(rig)
            pose_body(rig, trial, (0, height, 0), pitch=pitch, roll=0.22 if sleep else 0, spine=-0.02,
                      chest_yaw=0.34 if sleep else 0, neck=-0.44 if sleep else -0.02,
                      head=-0.30 if sleep else -0.13, head_yaw=1.05 if sleep else 0)
            for front in (True, False):
                for tag in ("L", "R"):
                    fold_leg(rig, trial, front, tag, tucked=cat)
            surface = skin.apply(trial)[:, 1]
            return trial, np.array([surface[haunch].min(), surface[chest].min()])

        height, pitch = 0.06 - an.hip_height, 0.16
        for _ in range(6):
            pose, level = supported(height, pitch)
            if np.max(np.abs(level - 0.002)) < 0.0008:
                break
            dh = (supported(height + 0.002, pitch)[1] - level) / 0.002
            dp = (supported(height, pitch + 0.02)[1] - level) / 0.02
            step = np.linalg.lstsq(np.column_stack((dh, dp)), 0.002 - level, rcond=None)[0]
            height += np.clip(step[0], -0.025, 0.025)
            pitch += np.clip(step[1], -0.15, 0.15)
        tail_shape = CAT_TAIL[name] if cat else None
        if tail == "sickle":
            tail_shape = [(-0.65, 0.18), (-0.30, 0.44), (-0.08, 0.82), (0, 1.22), (0.02, 1.60)]
        pose_tail(rig, pose, 0.1 if cat else {"curl": 0.80, "sickle": 0.25, "stub": 0.4}[tail],
                  shape=tail_shape, resting=cat or tail == "sickle")
    keys = []
    for breath in (0.0, 0.38, 1.0, 0.78, 0.3, 0.0, 0.0):
        key = pose.copy()
        key.q["chest"] = key.q["chest"] @ Quaternion((0, 0, 1), 0.012 * breath)
        keys.append(key)
    return dict(samples=keys, duration=3.6 if name == "sleep" else 2.6, loop=True, speed=0.0)


def rise_clip(rig, rest, stand, name):
    """Push up from the resting pose, drawing each paw under the body with a separate step.
    The browser plays the same keys backwards to settle down."""
    duration = 0.82 if name == "sit" else 1.12
    start, end = rest["samples"][0], stand["samples"][0]
    bases = [start.world(), end.world()]
    samples = [start]
    frames = round(duration * FPS)
    for f in range(1, frames):
        t = f / frames
        u = smooth(0, 1, t)
        pose = Pose(rig)
        pose.hips = start.hips.lerp(end.hips, u)
        for bone in rig.names:
            pose.q[bone] = start.q[bone].slerp(end.q[bone], u)
        for front in (True, False):
            for tag in ("L", "R"):
                bone = f"{LEG_NAMES[front][-1]}.{tag}"
                tip = rig.tail[bone] - rig.head[bone]
                p0, p1 = (world[bone] @ tip for world in bases)
                # Move the rear paws first, while the forelimbs carry the load.
                delay = (0.23 if front else 0.0) + (0.12 if tag == "R" else 0.0)
                step = smooth(delay, delay + 0.57, t)
                paw = p0.lerp(p1, step)
                paw.y += min((p1 - p0).length * 0.38, rig.an.hip_height * 0.10) * math.sin(step * math.pi)
                distal_angles = []
                for world in bases:
                    direction = world[bone].to_quaternion() @ rig.rest_dir[bone]
                    distal_angles.append(math.atan2(direction.x, -direction.y))
                a, b = distal_angles
                pad = f"{'forepaw' if front else 'hindpaw'}.{tag}"
                pad_angle = 0.0
                if pad in rig.names:
                    forward = bases[0][pad].to_quaternion() @ Vector((1, 0, 0))
                    pad_angle = math.atan2(forward.y, forward.x) * (1 - u)
                pose_leg(rig, pose, front, tag, paw=paw, distal=a + (b - a) * u, pad_pitch=pad_angle)
        samples.append(pose)
    samples.append(end)
    return dict(samples=samples, duration=duration, loop=False, speed=0.0)


# ---------------------------------------------------------------- export

def b64(array):
    return base64.b64encode(np.ascontiguousarray(array).tobytes()).decode("ascii")


def clip_json(rig, clip):
    samples = clip["samples"]
    n = len(samples)
    times = np.linspace(0, clip["duration"], n).astype(np.float32)
    tracks = {}
    s = rig.an.sp["scale"]
    for name in rig.names:
        if name in ("root", "jaw") or name.startswith("ear."):
            continue
        q = np.array([[p.q[name].x, p.q[name].y, p.q[name].z, p.q[name].w] for p in samples], dtype=np.float32)
        for i in range(1, n):  # keep quaternions on one hemisphere for smooth slerps
            if np.dot(q[i], q[i - 1]) < 0:
                q[i] = -q[i]
        tracks[name + ".quaternion"] = b64(q)
    rest = rig.head["hips"] - rig.head["root"]
    hips = np.array([[(rest.x + p.hips.x) * s, (rest.y + p.hips.y) * s, (rest.z + p.hips.z) * s] for p in samples], dtype=np.float32)
    tracks["hips.position"] = b64(hips)
    return dict(duration=clip["duration"], loop=clip["loop"], speed=round(clip["speed"], 4), times=b64(times), tracks=tracks)


def anchors(an):
    """Small rigid parts the web scene builds itself, in metres in their bone's frame."""
    s, hs, h = an.sp["scale"], an.head_size, an.head
    m = lambda v: [round(float(c) * s * hs, 5) for c in v]
    ex, ey, ez, er, eyaw = h["eye"]
    jx, jy, cx, cy, rx, ry, rz = h["jaw"]
    out = {
        "eyes": [dict(at=m((ex, ey, side * ez)), radius=round(er * s * hs, 5), yaw=round(-side * eyaw, 4)) for side in (-1, 1)],
        "nose": dict(at=m(h["nose"][:3]), radii=m(h["nose"][3:])),
        "jaw": dict(chin=m((cx, cy, 0)), radii=m((rx, ry, rz))),
        "mouth": dict(at=m((jx + cx * 0.8, jy + 0.002, 0)), radii=m((rx * 0.85, ry * 0.7, rz * 0.8))),
        "tongue": dict(at=m((cx + rx * 0.45, cy + ry * 0.7, 0)), radii=m((rx * 0.55, ry * 0.32, rz * 0.62))),
    }
    return out


def coat_occlusion(vertices, normals, mesh, scale):
    """Bake soft, short-range shadows in the ruff, toes and leg folds.

    Use only nearby surfaces. A shadow from the tail across the back, for
    example, shouldn't stay painted on the coat when the tail moves away.
    """
    tree = BVHTree.FromPolygons(vertices, [tuple(p.vertices) for p in mesh.polygons], all_triangles=True)
    rays = []
    for i in range(40):
        r = math.sqrt((i + .5) / 40)
        a = i * 2.39996323
        rays.append(Vector((r * math.cos(a), r * math.sin(a), math.sqrt(1 - r*r))))
    shade = np.zeros(len(vertices))
    reach = .052 * scale
    for i, (v, n) in enumerate(zip(vertices, normals)):
        basis = n.to_track_quat("Z", "Y")
        origin = v + n * (.0012 * scale)
        for ray in rays:
            distance = tree.ray_cast(origin, basis @ ray, reach)[3]
            if distance is not None:
                shade[i] += (1 - distance / reach) / len(rays)
    a, b = np.array([edge.vertices[:] for edge in mesh.edges]).T
    a, b = np.r_[a, b], np.r_[b, a]
    shade = .6 * shade + .4 * np.bincount(a, weights=shade[b]) / np.bincount(a)
    return 1 - .53 * shade


def colors_and_fur(an, parts, final_verts, normals, mesh, atlas):
    """Paint the coat and comb the guard hairs in the rest pose (+x forward, +y up)."""
    trees = []
    for part in parts:
        verts = [to_blender(v, an) for v in part.verts]
        trees.append(BVHTree.FromPolygons(verts, part.faces, all_triangles=False))
    coats = {name: np.zeros((len(final_verts), 3), dtype=np.uint8) for name in an.sp["coats"]}
    markings = Markings(an, atlas, len(final_verts))
    occlusion = coat_occlusion(final_verts, normals, mesh, an.sp["scale"])
    fur = np.ones(len(final_verts), dtype=np.float32)
    groom = np.zeros((len(final_verts), 3), dtype=np.int8)
    h, hs = an.head, an.head_size
    eyes = [an.neck_top + Vector((h["eye"][0], h["eye"][1], side * h["eye"][2])) * hs for side in (-1, 1)]
    nose = an.neck_top + Vector(h["nose"][:3]) * hs
    for i, (bv, bn) in enumerate(zip(final_verts, normals)):
        best, part = 1e9, None
        for tree, candidate in zip(trees, parts):
            hit = tree.find_nearest(bv)
            if hit[0] is not None and hit[3] < best:
                best, part = hit[3], candidate
        p = from_blender(bv, an)
        n = Vector((bn.x, bn.z, -bn.y))
        head_p = (p - an.neck_top) / hs
        near_eye = min((p - e).length for e in eyes) / (h["eye"][3] * hs)
        near_nose = (p - nose).length / (h["nose"][3] * hs * 2.2)
        if part.kind == "tail":
            pts = part.info["points"]
            j = min(range(len(pts)), key=lambda q: (pts[q] - p).length)
        for coat in an.sp["coats"]:
            k = PALETTE[coat]
            if part.kind in ("head", "torso"):
                c = torso_color(coat, k, p)
                join = smooth(-.030,.008,head_p.x)
                if join > 0:
                    c = mix(c, head_color(coat,k,head_p),join)
            elif part.kind == "ear":
                c = ear_color(coat,k,part,p,n)
            elif part.kind == "leg":
                top = part.info["top"]
                along = sum((FRONT if part.info["front"] else HIND)["lengths"][:part.info["segment"]]) * an.sp["legs"] + (p - top).length
                c = leg_color(coat, k, along, n.x, part.info["front"], p)
                if part.info.get("paw"):
                    local = p - part.info["bottom"]
                    spacing = part.info["digit_spacing"]
                    crease = min(abs(local.z - crease_z * spacing) for crease_z in (-1, 0, 1))
                    between = smooth(.0036, .0007, crease) * smooth(.012,.025,local.x)
                    c = c * (1 - .22 * between * smooth(-.008,-.001,local.y))
            elif part.kind == "tail":
                c = tail_color(coat, k, j / (len(pts) - 1), -n.y)
            else:
                c = torso_color(coat, k, p)
            color = markings.sample(i, coat, part, p, head_p, n, np.array(c)*occlusion[i], occlusion[i])
            coats[coat][i] = np.clip(color * 255 + 0.5, 0, 255)
        flank = min(1.0, abs(p.z) / 0.055)
        chest = smooth(an.shoulder.x - 0.016, an.neck_top.x, p.x)
        # Guides part on the spine, sweep over the ribcage and turn
        # downwards in two fans over the sternum.
        flow = Vector((-1.0 + .93 * chest, -.11 - .62 * flank - .85 * chest, p.z * (8.5+3*chest)))
        flow.y -= .20 * math.cos(30*p.x-4*flank)*flank
        # Short uneven waves keep the pendant ruff from looking combed
        # into one flat, vertical curtain in a straight-on portrait.
        flow.z += chest * .22 * math.sin(125*p.z + 52*p.y)
        ruff = (1.0 if an.sp["tail"] == "sickle" else 0.55) * chest
        mane = smooth(.11,.219,p.x) * smooth(.12,.067,p.y)
        amount = .91 + .15*flank + ruff * .63 + mane * (.52 if an.sp["head"]=="husky" else .28)
        if an.sp["kind"] == "dog":
            apron = smooth(-.024,-.067,p.y)*smooth(-.05,.03,p.x)*smooth(.235,.19,p.x)
            amount += apron * .50
            flow.y -= apron * .48
        if part.kind == "head":
            # Hair grows from the nose bridge towards the brow and fans out along the cheeks.
            brow = smooth(-.007,.034,head_p.y)
            flow = Vector((-.76, -.64 + 1.46*brow - .48*flank, head_p.z * (22.0 - 9*brow)))
            cheek = smooth(0.01, 0.035, abs(head_p.z)) * smooth(0.02, -0.01, head_p.y)
            cheek_length = 1.39 if an.sp["head"] == "husky" else 1.02
            amount = (.62 + cheek_length*cheek + .16*brow) * min(smooth(.97, 1.73, near_eye), smooth(.55, 1.29, near_nose))
            amount *= 1 - .41 * smooth(.052,.09,head_p.x)
        elif part.kind == "ear":
            flow = part.info["rot"] @ Vector((-0.12, 1.0, 0))
            depth = n.dot(part.info["rot"] @ Vector((1, 0, 0)))
            margin = smooth(.33,.76,abs((part.info["rot"].transposed() @ (p-part.info["base"])).z) / part.info["width"])
            amount = (.40 if depth > .35 else .59) + .29*margin
        elif part.kind == "leg":
            flow = part.info["bottom"] - part.info["top"]
            amount = (1.05, .58, .32)[part.info["segment"]]
            if not part.info["front"] and part.info["segment"] == 0:
                amount += smooth(.0,-.065,p.x) * (.34 if an.sp["kind"]=="cat" else .78)
                flow.x -= .062
            if part.info.get("paw"):
                flow = Vector((1.0, -0.24, 0))
                amount = 0.25
        elif part.kind == "tail":
            flow = pts[min(j + 1, len(pts) - 1)] - pts[max(j - 1, 0)]
            amount = TAILS[an.sp["tail"]]["fluff"]
        fur[i] = amount
        groom[i] = np.rint(np.array(flow.normalized()) * 127).astype(np.int8)
    markings.finish(mesh)
    return coats, fur, groom, markings.fields


def hit_volume(verts, mask):
    pts = verts[mask]
    lo, hi = pts.min(axis=0), pts.max(axis=0)
    return (lo + hi) / 2, (hi - lo) / 2


def export_species(name, sp, atlas, studio_dir=None):
    print(f"building {name}")
    clear_scene()
    an = Anatomy(sp)
    parts = build_parts(an)
    body = fused_body(an, parts)
    bones = skeleton(an)
    arm = armature(an, bones)
    rig = Rig(bones, an)
    skin_i, skin_w = weights(body, arm, rig.names, an, parts)
    me = body.data
    bverts = [v.co.copy() for v in me.vertices]
    bnorms = [v.normal.copy() for v in me.vertices]
    coats, fur, groom, markings = colors_and_fur(an, parts, bverts, bnorms, me, atlas)
    s = sp["scale"]
    model = np.array([[v.x / s, v.z / s, -v.y / s] for v in bverts], dtype=np.float64)  # cat units, ground at y = 0
    skin = Skin(rig, model, skin_i, skin_w)
    clips = {"stand": rest_clip(rig, skin, "stand"), "walk": gait_clip(rig, skin, sp["kind"], "walk"), "sit": rest_clip(rig, skin, "sit")}
    if sp["kind"] == "cat":
        clips.update(loaf=rest_clip(rig, skin, "loaf"), sleep=rest_clip(rig, skin, "sleep"))
    else:
        clips.update(trot=gait_clip(rig, skin, sp["kind"], "trot"), lie=rest_clip(rig, skin, "lie"))
    for posture in ("sit", "loaf", "sleep", "lie"):
        if posture in clips:
            clips["rise_" + posture] = rise_clip(rig, clips[posture], clips["stand"], posture)
    position = (model * s).astype(np.float32)
    normal = np.array([[n.x, n.z, -n.y] for n in bnorms], dtype=np.float32)
    tris = np.array([list(p.vertices) for p in me.polygons], dtype=np.uint16 if len(bverts) < 65535 else np.uint32)
    names = rig.names
    major = skin_i[:, 0]
    body_bones = [names.index(b) for b in ("hips", "spine", "chest")]
    head_bone = names.index("head")
    body_c, body_r = hit_volume(position, np.isin(major, body_bones))
    head_c, head_r = hit_volume(position, major == head_bone)
    spine_head = (rig.head["spine"]) * s
    head_head = (rig.head["head"]) * s
    anchor_data = anchors(an)
    anchor_data["sculpt"] = sculpt_face(an, body, anchor_data, head_head)
    out = dict(
        kind=sp["kind"], scale=s, fur=sp["fur"],
        bones=[dict(name=b, parent=rig.parent[b], pos=[round(float(c) * s, 5) for c in (rig.head[b] - (rig.head[rig.parent[b]] if rig.parent[b] else Vector()))]) for b in names],
        mesh=dict(count=len(bverts), position=b64(position), normal=b64(normal), skinIndex=b64(skin_i), skinWeight=b64((skin_w * 255 + 0.5).clip(0, 255).astype(np.uint8)),
                  fur=b64((fur * 100).clip(0, 255).astype(np.uint8)), groom=b64(groom),
                  index=b64(tris.reshape(-1)), indexType=str(tris.dtype),
                  markings={coat: b64(np.rint(coords*65535).astype(np.uint16)) for coat, coords in markings.items()},
                  colors={coat: b64(c) for coat, c in coats.items()}),
        coats={coat: dict(name=coat, iris=COATS[coat]["iris"], nose=COATS[coat]["nose"], slit=COATS[coat].get("slit", False)) for coat in sp["coats"]},
        anchors=anchor_data,
        tips={b: [round(float(c) * s, 5) for c in (rig.tail[b] - rig.head[b])] for b in names if b.startswith(("hand.", "foot.")) or b == "tail.5"},
        hit=dict(body=dict(bone="spine", c=[round(float(v), 5) for v in body_c - np.array(spine_head)], r=[round(float(v), 5) for v in body_r]),
                 head=dict(bone="head", c=[round(float(v), 5) for v in head_c - np.array(head_head)], r=[round(float(v), 5) for v in head_r])),
        clips={clip: clip_json(rig, data) for clip, data in clips.items()},
    )
    print(f"  {len(bverts)} vertices, {len(tris)} triangles, clips: {', '.join(out['clips'])}")
    if studio_dir:
        import campus_pet_studio
        campus_pet_studio.save_species(studio_dir, name, arm, body, coats, rig, clips, out["anchors"], out["coats"], fur, groom, body_c, body_r,
                                       markings, os.path.join(os.path.dirname(os.path.abspath(OUT)), ATLAS))
    if PREVIEW:
        preview(name, an, rig, skin, me, coats, clips)
    return out


# ---------------------------------------------------------------- previews

def preview(name, an, rig, skin, me, coats, clips):
    os.makedirs(PREVIEW, exist_ok=True)
    scene = bpy.context.scene
    for ob in list(scene.objects):  # only the posed copies below are rendered
        ob.hide_render = True
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    try:
        scene.display.shading.color_type = "VERTEX"
    except TypeError:
        scene.display.shading.color_type = "ATTRIBUTE"
    scene.display.shading.show_shadows = True
    scene.render.resolution_x, scene.render.resolution_y = 720, 480
    scene.render.film_transparent = False
    world = bpy.data.worlds.new("w")
    world.color = (0.75, 0.82, 0.72)
    scene.world = world
    coat = an.sp["coats"][0]
    cam_data = bpy.data.cameras.new("cam")
    cam = bpy.data.objects.new("cam", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    s = an.sp["scale"]
    tris = [list(p.vertices) for p in me.polygons]
    shots = [("stand", 0.0, (1.1, 0.55, 0.9)), ("walk", 0.3, (0.0, 0.35, 1.3)), ("sit", 0.0, (1.0, 0.5, 1.0))]
    shots.append(("loaf" if an.sp["kind"] == "cat" else "lie", 0.0, (1.1, 0.6, 0.8)))
    if an.sp["kind"] == "dog":
        shots.append(("trot", 0.25, (0.0, 0.35, 1.3)))
    for clip, at, (cx, cy, cz) in shots:
        samples = clips[clip]["samples"]
        pose = samples[int(at * (len(samples) - 1))]
        pts = skin.apply(pose) * s
        ob = mesh_object(f"{name}-{clip}", [Vector((p[0], -p[2], p[1])) for p in pts], tris)
        col = ob.data.color_attributes.new("Col", "BYTE_COLOR", "POINT")
        for i, c in enumerate(coats[coat]):
            col.data[i].color_srgb = (c[0] / 255, c[1] / 255, c[2] / 255, 1)
        ob.data.color_attributes.active_color = col
        for poly in ob.data.polygons:
            poly.use_smooth = True
        ground = mesh_object("ground", [Vector((-3, -3, 0)), Vector((3, -3, 0)), Vector((3, 3, 0)), Vector((-3, 3, 0))], [[0, 1, 2, 3]])
        size = an.hip_height * s * 2.2
        target = Vector((0.05 * s, 0, an.hip_height * s * 0.8))
        cam.location = target + Vector((cx, -cz, cy)) * size * 1.6
        cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
        cam_data.lens = 50
        scene.render.filepath = os.path.join(PREVIEW, f"{name}-{clip}.png")
        bpy.ops.render.render(write_still=True)
        bpy.data.objects.remove(ob)
        bpy.data.objects.remove(ground)
    if STRIP:
        for clip in ("walk", "trot"):
            if clip in clips:
                filmstrip(name, an, skin, tris, coats[coat], clip, clips[clip], cam, cam_data)


def filmstrip(name, an, skin, tris, colors, clip_name, clip, cam, cam_data, frames=8, columns=4):
    """One gait cycle from the side as the body advances at the clip's speed, over a checkered floor:
    a planted paw keeps to its square from frame to frame."""
    scene = bpy.context.scene
    s = an.sp["scale"]
    samples, travel = clip["samples"], clip["speed"] * clip["duration"]
    pts0 = skin.apply(samples[0]) * s
    lo, hi = pts0.min(axis=0), pts0.max(axis=0)
    tile = 0.04 if an.sp["kind"] == "cat" else 0.05
    verts, faces = [], []
    x0, x1 = lo[0] - 0.2, hi[0] + travel + 0.2
    for i in range(int((x1 - x0) / tile) + 1):
        for j in range(-6, 6):
            a, b = x0 + i * tile, j * tile
            k = len(verts)
            verts += [Vector((a, b, 0)), Vector((a + tile, b, 0)), Vector((a + tile, b + tile, 0)), Vector((a, b + tile, 0))]
            faces.append([k, k + 1, k + 2, k + 3])
    floor = mesh_object("floor", verts, faces)
    fc = floor.data.color_attributes.new("Col", "BYTE_COLOR", "POINT")
    for f, poly in enumerate(floor.data.polygons):
        i, j = divmod(f, 12)
        shade = 0.62 if (i + j) % 2 else 0.4
        for v in poly.vertices:
            fc.data[v].color_srgb = (shade, shade * 1.05, shade, 1)
    floor.data.color_attributes.active_color = fc
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = (hi[0] - lo[0] + travel) * 1.1
    centre = Vector(((lo[0] + hi[0] + travel) / 2, 0, (hi[1] - lo[1]) * 0.4))
    look = Vector((0, 1, -0.5)).normalized()
    cam.location = centre - look * 3
    cam.rotation_euler = look.to_track_quat("-Z", "Y").to_euler()
    w, h = 480, 270
    scene.render.resolution_x, scene.render.resolution_y = w, h
    rows = (frames + columns - 1) // columns
    sheet = np.ones((rows * h, columns * w, 4), np.float32)
    for f in range(frames):
        t = f / frames
        pose = samples[int(round(t * (len(samples) - 1)))]
        pts = skin.apply(pose) * s
        ob = mesh_object("strip", [Vector((p[0] + travel * t, -p[2], p[1])) for p in pts], tris)
        col = ob.data.color_attributes.new("Col", "BYTE_COLOR", "POINT")
        for i, c in enumerate(colors):
            col.data[i].color_srgb = (c[0] / 255, c[1] / 255, c[2] / 255, 1)
        ob.data.color_attributes.active_color = col
        for poly in ob.data.polygons:
            poly.use_smooth = True
        path = os.path.join(PREVIEW, f"_frame.png")
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        image = bpy.data.images.load(path, check_existing=False)
        px = np.empty(w * h * 4, np.float32)
        image.pixels.foreach_get(px)
        r, c = divmod(f, columns)
        sheet[(rows - 1 - r) * h:(rows - r) * h, c * w:(c + 1) * w] = px.reshape(h, w, 4)
        bpy.data.images.remove(image)
        bpy.data.objects.remove(ob)
    bpy.data.objects.remove(floor)
    out = bpy.data.images.new(f"{name}-{clip_name}-strip", columns * w, rows * h)
    out.pixels.foreach_set(sheet.ravel())
    out.filepath_raw = os.path.join(PREVIEW, f"{name}-{clip_name}-strip.png")
    out.file_format = "PNG"
    out.save()
    cam_data.type = "PERSP"


def main():
    result = dict(version=1, generated_by="tools/build_campus_pets.py", species={})
    atlas = new_atlas(OUT)
    with tempfile.TemporaryDirectory() as staging:
        for name, sp in SPECIES.items():
            if ONLY and name not in ONLY:
                continue
            result["species"][name] = export_species(name, sp, atlas, staging if options.blend else None)
        if options.blend:
            import campus_pet_studio
            campus_pet_studio.assemble(staging, options.blend, result["species"])
    os.makedirs(os.path.dirname(OUT) or ".", exist_ok=True)
    with open(OUT, "w") as handle:
        json.dump(result, handle, separators=(",", ":"))
    print(f"wrote {OUT} ({os.path.getsize(OUT) / 1024:.0f} KB)")


main()
