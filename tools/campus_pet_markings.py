"""Fit the approved colour studies to the sculpt and bake the shared coat atlas.

The anatomy is authored in the rest frame. The portrait controls the face and
the standing study controls the flanks, with a neutral transition at the nape.
Colour at the root also supplies the hair ribbons and the low-detail material.
"""
import math
from pathlib import Path

import bpy
import numpy as np

SOURCE = Path(__file__).resolve().parents[1] / "assets" / "concepts" / "campus-characters-v1"
ATLAS = "resident-coats.webp"
# Each 1024 x 512 island contains the frontal study and the flank. Landmarks
# are in pixels of the original drawings, before packing the material.
# (source, row origin, midline x, eye offset x, eye height, nose height,
#    transverse scale, side view sample stations (x, back y, underbelly y)).
STUDIES = {
    "tabby": ("tabby-shiba", 0, 224, 60, 198, 268, 2280,
              [(580,167,223),(622,141,262),(662,125,278),(716,129,275),(807,134,287),(856,124,295),(910,91,235)]),
    "shiba": ("tabby-shiba",512,226, 61, 693, 790, 2350,
              [(516,710,796),(561,676,818),(623,664,783),(697,636,778),(769,639,798),(856,625,803),(924,576,712)]),
    "husky": ("husky-corgi",0,220, 54, 211, 322, 2200,
              [(512,162,233),(558,151,278),(608,155,268),(681,156,266),(752,151,289),(824,144,307),(924,91,239)]),
    "corgi": ("husky-corgi",512,233, 51, 712, 807, 2180,
              [(484,745,838),(515,724,873),(567,713,870),(633,718,879),(737,724,889),(849,724,895),(965,657,849)]),
    "tuxedo": ("tuxedo-calico",0,232, 60, 202, 280, 2240,
               [(567,146,232),(614,134,263),(660,134,255),(704,139,267),(775,141,277),(856,126,289),(923,97,229)]),
    "calico": ("tuxedo-calico",512,228, 60, 711, 781, 2220,
               [(572,669,761),(613,645,795),(660,638,790),(706,644,796),(775,648,803),(854,640,816),(922,603,750)]),
}
SIZE = (2048,1536)


def smooth(a, b, x):
    k = min(1., max(0., (x-a)/(b-a)))
    return k*k*(3-2*k)


def new_atlas(output):
    """Bake a compact colour atlas using Blender's texture buffers, in sRGB."""
    atlas = np.ones((SIZE[1], SIZE[0], 4), dtype=np.float32)
    for sheet in sorted({data[0] for data in STUDIES.values()}):
        ref = bpy.data.images.load(str(SOURCE / (sheet + ".png")))
        ref.colorspace_settings.name = "Non-Color"
        source = np.empty((ref.size[1], ref.size[0], 4), dtype=np.float32)
        ref.pixels.foreach_get(source.ravel())
        source = source[::-1]
        for k, study in enumerate(STUDIES.values()):
            if study[0] != sheet:
                continue
            x0, y0 = k%2*1024, k//2*512
            atlas[y0:y0+512, x0:x0+1024] = source[study[1]:study[1]+512,:1024]
        bpy.data.images.remove(ref)
    packed = bpy.data.images.new("Resident coat albedo", width=SIZE[0], height=SIZE[1], alpha=False)
    packed.colorspace_settings.name = 'Non-Color'
    packed.pixels.foreach_set(np.ascontiguousarray(atlas[::-1]).ravel())
    packed.file_format = 'WEBP'
    packed.filepath_raw = str(Path(output).resolve().parent / ATLAS)
    Path(packed.filepath_raw).parent.mkdir(parents=True,exist_ok=True)
    packed.save(quality=94)
    bpy.data.images.remove(packed)
    return atlas


class Markings:
    def __init__(self, an, atlas, count):
        self.an, self.atlas = an, atlas
        self.fields = {coat: np.zeros((count, 3), np.float32) for coat in an.sp["coats"]}
        self.stations = np.array(an.sections)
        self.profiles = {coat: np.array(STUDIES[coat][-1]) for coat in self.fields}

    def sample(self, i, coat, part, p, head, normal, base, occlusion):
        an = self.an
        _, row, cx, offset, eyes, nose, sy, _ = STUDIES[coat]
        hx, hy, hz = head
        u = p.x / an.sp["long"]
        if part.kind == "torso" and u > .197 and hy < -.041:
            # Continue the front study under the chin. The bib fans out
            # over the sternum before it melts into the flank and forelegs.
            x = cx - hz * (2080 if an.sp["kind"] == "cat" else 1920)
            start = max(nose + 42, row + 317)
            y = start + (row + 466 - start)*smooth(-.041,-.199,hy)
            mask = smooth(.197,.263,u)*smooth(-.041,-.079,hy)*smooth(-.248,-.146,hy)
            mask *= smooth(.089,.061,abs(hz)) * smooth(-.18,.6,normal.x)
            mask *= .88 if coat == "husky" else .73
        elif hx > -.040 and part.kind in ("head","torso","ear"):
            # Portrait registration. The muzzle projects down beneath the
            # brow, with less foreshortening for the cat's short bridge.
            ex, ey, ez, er, _ = an.head["eye"]
            nx, ny = an.head["nose"][:2]
            sx = offset / ez
            bridge = smooth(ex - .006, nx, hx)
            slope = nose - eyes - (ey - ny) * sy
            x = cx - hz * sx * (1 - .07 * bridge)
            y = eyes + (ey-hy)*sy + slope*bridge
            # Ears use a separate local frame: front edge, helix and cup.
            # Keep the folded back of each ear in the breed's guard colour.
            if part.kind == "ear":
                ear = part.info
                local = ear["rot"].transposed() @ (p-ear["base"])
                t = local.y / ear["height"]
                side = ear["side"]
                a = local.z / ear["width"]
                cat = an.sp["kind"] == "cat"
                spread, peak = {
                    "husky": (1.42,1.55), "shiba": (1.60,1.82), "corgi": (2.06,3.04)
                }.get(coat, (1.55,2.25))
                x = cx - offset * (side * (spread + (peak-spread)*t) + (.81 if cat else .69)*a)
                y = row + 137 - 105*t
                mask = .92 * smooth(-.12,.26,t) * smooth(1.,.79,t) * smooth(.06,.68,normal.x)
            else:
                reach = smooth(-.024,.04,hx)
                mask = reach * smooth(.076,.056,abs(hz)) * smooth(.076,.057,hy)
                mask *= smooth(-.63,.25,normal.x)
                # Only fur up to the lid margin is part of this material.
                # The eye, nose leather and moving lips have their own meshes.
                socket = math.hypot((abs(hz)-ez)/(1.22*er), (hy-ey)/(.82*er))
                mask *= smooth(.85,1.56,socket)
                # Keep the short fibres on the whisker pads and bridge,
                # masking just the nose leather in the source painting.
                rx = an.head["nose"][5] * sx
                leather = math.hypot((x-cx)/(1.15*rx), (y-nose)/rx)
                mask *= smooth(.88,1.46,leather)
                mask *= smooth(an.head["lip"][0]-.012,an.head["lip"][0]+.004,hy) if hx > ex else 1
                mask *= smooth(-.056,-.032,hy)
                mask *= .98
        elif part.kind not in ("ear","tail") and hx <= -.040:
            # Project along actual transverse sections. Ribs and flank keep
            # the same vertical pattern at every point around the back.
            profile = self.profiles[coat]
            along = (-.098,-.064,-.018,.05,.123,.184,.248)
            x, high, low = (np.interp(u, along, values) for values in profile.T)
            top, bottom = (np.interp(p.x,self.stations[:,0],line) for line in self.stations.T[1:3])
            level = (top-p.y)/max(.018,top-bottom)
            y = high + (low-high)*min(1.,max(0.,level))
            mask = smooth(-.105,-.074,u)*smooth(-.041,-.080,hx)*smooth(1.12,.80,level)
            # One side of a calico is not a mirror copy of the other.
            if p.z < 0:
                x += (48 if coat == "calico" else 9)*math.sin(16*u+2.3)*smooth(0,.054,-p.z)
            mask *= .81 if coat in ("tabby","calico","husky") else .69
        else:
            return base
        x = max(3., min(1020., x))
        y = max(3., min(508., y-row))
        slot = list(STUDIES).index(coat)
        ax, ay = x + slot%2*1024, y + slot//2*512
        self.fields[coat][i] = (ax/SIZE[0], ay/SIZE[1], mask)
        if mask <= .001:
            return base
        # Bake a lower-frequency approximation for guard hair roots and LOD.
        ix, iy = round(ax), round(ay)
        sampled = self.atlas[iy-2:iy+3,ix-2:ix+3,:3].mean(axis=(0,1))
        return base * (1-mask) + sampled * mask * occlusion

    def finish(self, mesh):
        # The islands meet along the nape and ear roots. Suppress any
        # interpolated UV that would span the gap between projections.
        edges = np.array([e.vertices[:] for e in mesh.edges])
        for uv in self.fields.values():
            a,b = edges.T
            jump = np.max(np.abs(uv[a,:2]-uv[b,:2]) * SIZE,axis=1)
            uv[edges[jump>98].ravel(),2] = 0
