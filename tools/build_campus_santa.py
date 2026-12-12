"""Make the seated campus Father Christmas from the approved costume & portrait sheet.

Blender -b --factory-startup --python tools/build_campus_santa.py [-- --preview /tmp/santa.png]

Measurements use sleigh coordinates in metres: +X forward, +Y up, +Z to the waving hand.
The baked costume atlas stays packed in the .blend. All pieces have editable geometry and
UVs. Only the four animated groups and one shared texture are needed in the browser.
"""
import argparse
import base64
import json
from math import cos, sin, pi, tau
from pathlib import Path
from random import Random
import struct
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[1]
REFERENCE = ROOT / "assets/concepts/campus-characters-v1/santa.png"
SOURCE = ROOT / "assets/models/campus-santa.blend"
WEB = ROOT / "web/src/campus/campusSantaMesh.js"
ATLAS = ROOT / "web/assets/winter/campus-santa.webp"
TO_BLENDER = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0)))
ORIGINS = {
    "body": (0, 0, 0), "head": (.002, 1.152, 0),
    "shoulder": (-.035, 1.017, .244), "elbow": (.079, .987, .537)
}
# Small repeatable swatches on the painting, specified in portrait pixels.
# Curved garments and hair use their own UV flow along each seam or lock.
PATCHES = {
    "Velvet": (788,497,881,632), "Velour": (119,708,337,849),
    "Scarlet": (44,243,94,415), "Satin": (741,481,793,652),
    "Shearling": (149,500,285,570), "Fleece": (331,98,456,145),
    "Gold": (140,559,166,572), "Brass": (458,532,464,538),
    "Belt": (1252,390,1304,397), "Hide": (1427,610,1471,637),
    "Leather": (1201,134,1222,169), "Sole": (870,802,902,811),
    "Blush": (344,329,393,365), "Skin": (376,179,415,205),
    "Ear": (210,376,246,403), "Shadow": (377,269,381,273),
    "Ivory": (457,453,551,558), "Silver": (413,455,477,541),
    "Strands": (489,460,511,532), "Pearl": (276,208,288,213),
    "Glint": (12,12,15,15), "Brow": (370,231,401,244),
    "Beard": (501,470,553,608), "Curls": (201,294,254,335),
    "Lip": (493,391,513,402), "Portrait": (0,0,0,0), "Moustache": (445,357,490,381)
}
JOINTS, PIECES, MATERIALS = {}, [], {}
RNG = Random(1225)
SHEET = None


def swatch(name, u, v):
    x0, y0, x1, y1 = PATCHES[name]
    return (x0 + (x1-x0)*u, y0 + (y1-y0)*v)


def material(name):
    if name not in MATERIALS:
        mat = bpy.data.materials.new(name)
        if mat.node_tree is None:
            mat.use_nodes = True
        node = mat.node_tree.nodes.get("Principled BSDF")
        metal = name in ("Brass","Gold")
        node.inputs["Roughness"].default_value = .28 if metal else .67
        node.inputs["Metallic"].default_value = .68 if metal else 0
        lookup = mat.node_tree.nodes.new("ShaderNodeTexImage")
        lookup.image = SHEET
        lookup.location = (-490,250)
        mat.node_tree.links.new(lookup.outputs["Color"], node.inputs["Base Color"])
        MATERIALS[name] = mat
    return MATERIALS[name]


def part(joint, name, color, positions, faces, pixels):
    mesh = bpy.data.meshes.new(name)
    origin = Vector(ORIGINS[joint])
    mesh.from_pydata([TO_BLENDER @ (Vector(p) - origin) for p in positions], [], faces)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(mesh)
    bm.free()
    uv = [(x / SHEET.size[0],1 - y / SHEET.size[1]) for x,y in pixels]
    layer = mesh.uv_layers.new(name="Costume")
    for i, loop in enumerate(mesh.loops):
        layer.data[i].uv = uv[loop.vertex_index]
    mesh.materials.append(material(color))
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    obj.parent = JOINTS[joint]
    bpy.context.collection.objects.link(obj)
    PIECES.append((joint, obj, uv))


def surface(joint, name, color, rows, closed=False, pixels=None, repeats=1, tiles=1):
    count = len(rows[0])
    faces = []
    for i in range(len(rows) if closed else len(rows) - 1):
        a, b = i * count, (i + 1) % len(rows) * count
        for j in range(count):
            k = (j + 1) % count
            faces.append((a + j, a + k, b + k, b + j))
    if not closed:
        faces += [list(reversed(range(count))), list(range((len(rows) - 1) * count, len(rows) * count))]
    if pixels is None:
        pixels = [swatch(color, .5+.5*sin(a*repeats+.04*i), 1-abs(1-tiles*i/(len(rows)-1)%2))
                  for i in range(len(rows)) for a in angles(count)]
    part(joint, name, color, [v for row in rows for v in row], faces, pixels)


def angles(n):
    return [i * tau / n for i in range(n)]


def smooth(path, steps):
    points = [Vector(p) for p in path]
    samples = []
    for i in range(len(path) - 1):
        a, b, c, d = (points[max(0, min(len(path) - 1, k))] for k in (i - 1, i, i + 1, i + 2))
        for j in range(steps):
            t = j / steps
            samples.append(b + .5*t*((c-a) + t*((2*a - 5*b + 4*c - d) + t*(-a + 3*b - 3*c + d))))
    return samples + [points[-1]]


def oval(joint, name, color, center, radii, tilt=0, n=12, rings=8, tuft=0):
    rows = []
    rotate = Matrix.Rotation(tilt, 3, "X")
    for i in range(rings):
        lat = pi * (.5-(i + .24) / (rings - .52))
        row = []
        for a in angles(n):
            r = 1 + tuft*(cos(10*lat) + cos(8*a + 7*lat)*cos(lat)**2 + .5*sin(13*a-5*lat))
            row.append(Vector(center) + rotate @ Vector((r*radii[0]*cos(lat)*cos(a),
                       r*radii[1]*sin(lat), r*radii[2]*cos(lat)*sin(a))))
        rows.append(row)
    surface(joint, name, color, rows)


def loft(joint, name, color, profile, n=26, folds=0, repeats=1):
    """Horizontal cross-sections from the neck to the hem: up, forward, depth, width."""
    rows = []
    for i,(y, x, depth, width) in enumerate(profile):
        row = []
        for a in angles(n):
            f = folds if isinstance(folds,float) or not folds else folds[i]
            offset = f*(sin(8*a+y*4)+.69*sin(13*a-y*3)+.53*cos(17*a+13*y))
            row.append((x + depth*cos(a)*(1+offset), y, width*sin(a)*(1+offset)))
        rows.append(row)
    surface(joint,name,color,rows,repeats=repeats,tiles=2 if color=="Velour" else 1)


def sweep(joint, name, color, path, n=10, steps=2, axis=(1,0,0), flatten=1, flute=0,
          repeats=1, tuft=0, wrinkle=0, project=None):
    """A parallel-transport frame keeps the cuff and hair cross-sections from flipping."""
    samples = smooth(path, steps)
    rows, pixels, normal = [], [], Vector(axis)
    for i, point in enumerate(samples):
        tangent = (samples[min(len(samples) - 1, i + 1)].xyz - samples[max(0, i - 1)].xyz).normalized()
        normal = (normal - tangent * normal.dot(tangent)).normalized()
        side = normal.cross(tangent)
        row = []
        for a in angles(n):
            rib = flute*(cos(5*a+.32*i) + .6*sin(8*a-.13*i))
            pile = tuft*(sin(13*a+i*.74)+.67*cos(8*a-i*1.7)+.71*sin(1.41*i+3*a))
            fold = wrinkle*sin(.65*i)**2 * (sin(1.8*i+3*a)+.64*cos(2.1*i-2*a))
            r = max(.00038, point.w) * (1+rib+pile+fold)
            vertex = point.xyz + normal*(r*cos(a)*flatten) + side*(r*sin(a))
            row.append(vertex)
            if project:
                pixels.append(project(vertex))
        rows.append(row)
    length=sum((a.xyz-b.xyz).length for a,b in zip(samples,samples[1:]))
    tiles=max(1,round(length/(.34 if color in ("Velour","Velvet") else .185)))
    if color=="Scarlet":
        # Follow the actual stocking from its crown to the point so that a
        # fold on the velvet continues down the cap rather than repeating.
        guides=smooth([(362,26,247,59),(325,22,192,87),(279,34,153,113),
                       (196,89,108,151),(163,144,79,188),(146,204,43,248),
                       (126,298,28,338),(98,391,18,428),(62,507,23,523)],steps)
        for i,(x0,y0,x1,y1) in enumerate(guides):
            for a in angles(n):
                t=.5+.47*sin(a+.5)
                pixels.append((x0+(x1-x0)*t,y0+(y1-y0)*t))
    surface(joint,name,color,rows,pixels=pixels or None,repeats=repeats,tiles=tiles)
    if name=="Beard tress":
        nap(joint,name,rows,9,5,.0013)
    elif name in ("Cheek tuft","Windswept sideburns","Nape waves"):
        nap(joint,name,rows,5,4,.0014)
    elif name in ("Walrus moustache","Brow tuft"):
        nap(joint,name,rows,12,4,.00089)
    elif name in ("Shawl lapel","Turned cuff","Rein cuff"):
        nap(joint,name,rows,20,2,.0017,True)


def nap(joint, name, rings, count, length, radius, wool=False):
    """Tapered, lifted guards follow the direction of each tress or shearling seam."""
    rng = Random(len(PIECES)*1327)
    verts, indices, uv = [], [], []
    centers = [sum((Vector(p) for p in ring),Vector())/len(ring) for ring in rings]
    for _ in range(count):
        first = rng.randrange(len(rings)-2)
        last = min(first+length,len(rings)-1)
        j = rng.randrange(len(rings[0]))
        strand = []
        offset,shade=rng.random(),rng.uniform(.02,.98)
        for row in range(first,last+1):
            section=rings[row]
            point=Vector(section[j])
            tangent=Vector(section[(j+1)%len(section)])-point
            strand.append((point+offset*tangent,tangent.normalized(),(point-centers[row]).normalized()))
        width = radius*rng.uniform(.55,1.45)
        sway = rng.uniform(-1,1)
        for k,(p,across,normal) in enumerate(strand):
            t=k/(len(strand)-1)
            root = len(verts)
            r=width*(.9+.25*sin(pi*t)-.87*t*t)
            p += normal*width*(-.35+2.45*sin(t*2.6)+t*.41)
            p += across*width*sway*(1.81*sin(t*5.1)+t*3.25)
            verts.extend([p-r*across,p+r*across])
            uv.extend([swatch("Fleece" if wool else "Ivory",shade+.02*side,t) for side in (-1,1)])
            if k:
                quad=(root-2,root-1,root+1,root)
                if across.cross(p-verts[root-1]).dot(normal)<0:
                    quad=quad[::-1]
                indices.append(quad)
    part(joint,name+" • nap","Fleece" if wool else "Ivory",verts,indices,uv)


def trim(joint, name, color, center, radii, thread, n=32, tuft=0, tilt=0, sides=8, height=1):
    x,y,z = center
    rows, pixels = [], []
    for a in angles(n):
        row = []
        for b in angles(sides):
            r = thread*(1+tuft*(sin(9*a)+.64*cos(13*a+2*b)+.58*sin(21*a-3*b)+.67*sin(17*a+5*b)))
            row.append((x + (radii[0]+r*cos(b))*cos(a),
                        y + height*r*sin(b)+tilt*cos(a), z + (radii[1]+r*cos(b))*sin(a)))
            pixels.append(swatch(color,.5+.5*sin(a*5),.5-.5*sin(b)))
        rows.append(row)
    surface(joint,name,color,rows,closed=True,pixels=pixels)
    if name in ("Sheepskin brim","Folded fleece collar"):
        nap(joint,name,rows,62,2,.00144,True)


# Positions in portrait units. Each station defines depths across half the face from
# the nose out to the ear and UV landmarks following the tilted perspective drawing.
def portrait():
    widths = [0,10,20,30,40,52,64,77,90,106,121,133,141,145]
    def face(x,y,z):
        return (.016+x*.00123, 1.393+y*.00123, z*.00123)

    sections = [
      (141,.78,[96,96,96,95,95,93,91,88,82,73,60,45,28,3],
       [405,395,387,377,367,357,348,338,329,316,302,291,273,258],
       [110,111,114,118,123,128,131,135,139,146,153,158,174,186]),
      (99,.94,[131,131,131,130,129,127,124,120,114,104,90,70,45,9],
       [419,409,400,392,381,370,359,346,334,318,301,286,272,260],
       [149,151,154,157,159,164,169,177,187,197,205,211,222,229]),
      (65,.98,[146,146,146,146,146,145,143,140,133,120,104,83,54,6],
       [426,418,409,399,388,376,366,353,340,324,306,292,281,264],
       [188,190,192,194,197,200,203,208,214,221,229,235,243,254]),
      (43,.99,[150,151,153,155,155,155,152,149,143,128,105,83,53,8],
       [436,426,418,408,398,386,375,360,346,328,313,299,284,260],
       [212,214,215,218,221,223,227,231,238,246,254,258,265,274]),
      (29,1,[151,151,150,148,146,146,145,144,138,126,106,82,48,5],
       [439,429,418,409,398,388,376,363,348,333,316,301,288,264],
       [226,230,231,233,236,239,244,248,253,262,268,276,282,289]),
      (15,1,[152,149,143,139,138,139,140,137,132,122,103,81,47,3],
       [442,432,419,410,400,389,377,364,350,334,316,298,282,261],
       [242,243,244,245,247,250,254,261,268,275,280,286,292,300]),
      (7,1,[155,149,142,136,137,141,143,140,135,123,104,80,44,2],
       [444,432,421,411,401,390,378,365,351,335,316,299,286,264],
       [250,252,255,258,260,262,264,268,276,283,289,294,299,310]),
      (0,1,[158,152,143,138,139,143,145,142,136,125,106,80,43,1],
       [446,434,422,412,402,390,379,365,351,335,317,301,287,265],
       [258,260,262,265,267,269,272,276,282,288,294,300,307,317]),
      (-9,1,[161,154,144,138,139,142,144,141,136,128,110,80,41,0],
       [449,438,425,413,404,390,379,366,351,336,318,303,289,267],
       [268,269,271,273,276,278,280,285,291,297,302,310,317,325]),
      (-19,1,[166,157,147,140,138,139,139,139,138,132,113,81,42,0],
       [456,444,431,417,404,390,379,364,352,337,319,304,288,268],
       [278,280,283,285,287,288,291,296,302,307,312,320,328,333]),
      (-36,1,[179,167,153,148,146,146,147,148,146,138,120,85,43,0],
       [468,454,438,422,410,395,382,368,352,336,319,306,290,270],
       [292,294,298,300,300,304,307,313,317,324,332,336,342,350]),
      (-53,.995,[196,188,166,154,151,151,153,154,151,141,120,82,38,-3],
       [478,465,449,433,417,403,387,371,353,337,317,302,287,267],
       [305,310,311,315,318,319,324,330,335,341,348,354,362,371]),
      (-66,.99,[203,200,184,166,155,153,155,154,151,138,114,79,35,-5],
       [486,475,462,445,428,413,397,380,360,340,319,301,282,266],
       [321,323,326,328,331,335,338,342,349,356,363,373,381,385]),
      (-78,.98,[195,189,178,171,156,149,151,150,145,133,108,76,34,-7],
       [490,479,465,448,431,415,399,382,363,341,317,301,282,266],
       [334,337,339,342,346,348,351,355,361,368,376,385,397,403]),
      (-87,.965,[174,167,163,162,151,146,145,143,139,126,102,70,31,-8],
       [490,480,465,449,431,414,397,382,362,340,318,301,281,265],
       [344,347,349,352,355,359,361,366,373,380,390,398,406,412]),
      (-103,.94,[161,161,160,156,150,145,140,135,130,117,94,61,27,-9],
       [494,483,473,462,447,429,408,389,366,343,318,299,281,264],
       [361,363,366,370,373,379,385,391,397,402,407,415,420,427]),
      (-125,.88,[163,161,158,152,147,142,137,132,124,110,85,57,25,-11],
       [498,487,478,466,454,440,422,402,377,349,320,302,282,265],
       [384,387,389,392,396,400,404,412,418,426,433,438,444,451]),
      (-150,.82,[163,162,158,152,146,140,133,126,119,103,81,54,23,-12],
       [502,490,478,467,455,442,424,406,381,354,324,305,285,265],
       [410,411,413,418,425,431,435,441,448,454,462,470,477,484]),
      (-194,.72,[139,139,138,137,133,129,122,116,108,97,72,48,21,-13],
       [513,502,490,478,463,448,428,409,388,363,337,315,289,269],
       [451,453,456,463,468,473,477,484,493,503,510,514,519,526])
    ]
    rows, pixels = [], []
    for h, width, depth, us, vs in sections:
        front = [face(x,h,z*width) for x,z in zip(depth,widths)]
        # The rear half closes under the hair and is modelled in the round.
        rear = [face(depth[-1]-141*width*sin(a), h, 145*width*cos(a))
                for a in (pi*k/20 for k in range(1,10))]
        back = [face(depth[-1]-141*width,h,0)]
        half = front[1:]+rear
        row = [front[0], *half, *back, *((x,y,-z) for x,y,z in reversed(half))]
        tex = list(zip(us,vs)) + [(us[-1]-.7*k,vs[-1]) for k in range(1,11)]
        rows.append(row)
        pixels.extend([*tex,*tex[-2:0:-1]])
    surface("head","Portrait • temples, lids, cheekbones, alae and chin","Portrait",rows,pixels=pixels)
    for s in (-1,1):
        oval("head","Catchlight","Glint",face(145,2,s*64+3),(.0015,.00165,.00165),n=7,rings=4)
        oval("head","Pinna","Blush", face(9,-58,s*146),(.039,.061,.027),-.21*s)
        oval("head","Concha","Ear", face(12,-54,s*158),(.023,.04,.016),-.21*s,n=10)
        oval("head","Nostril","Shadow",face(178,-79,s*20),(.005,.0022,.007),-.12*s,n=9,rings=5)
        # The glasses hang low on the nose as in the portrait.
        rows = []
        for a in angles(32):
            row = []
            for b in angles(6):
                r = 32+1.8*cos(b)
                row.append(face(179-10*sin(a)-4*cos(a)+1.8*sin(b),
                                -43+r*.88*cos(a), s*(61+r*1.135*sin(a))))
            rows.append(row)
        surface("head","Wire spectacles","Gold",rows,closed=True)
        arm = [(169,-43,97),(166,-44,108),(134,-40,127),(48,-21,150),(9,-28,151),(-7,-42,149)]
        sweep("head","Spectacle temple","Brass",[(*face(x,y,s*z),.002) for x,y,z in arm],axis=(0,1,0),n=6)
        oval("head","Hinge","Gold",face(168,-44,106*s),(.0038,.0035,.0055),n=8,rings=5)
    sweep("head","Bridge","Gold",[(*face(x,y,z),.002) for x,y,z in [
        (187,-38,-24),(187,-30,-16),(189,-25,0),(187,-30,16),(187,-38,24)]],n=7)


def hair():
    # A continuous undercoat fills the silhouette. Off-axis S curls break its edge.
    oval("head","Silver hair","Curls",(-.047,1.338,0),(.174,.202,.184),n=26,rings=14)
    loft("head","Curling beard","Beard",[
        (1.273,.098,.095,.144),(1.236,.137,.086,.163),(1.193,.152,.106,.174),
        (1.15,.168,.11,.168),(1.087,.202,.104,.159),(1.041,.238,.097,.141),
        (.987,.266,.072,.111),(.947,.284,.051,.076),(.909,.308,.027,.038)
    ],n=32,folds=.025)
    oval("head","Philtrum","Blush",(.206,1.249,0),(.023,.029,.065),n=16)
    sweep("head","Lower lip","Lip",[(.216,1.244,-.046,.002),(.221,1.232,0,.01),
          (.216,1.245,.046,.002)],steps=4,n=9)
    sweep("head","Smile","Shadow",[(.217,1.251,-.062,.001),(.225,1.24,-.033,.002),
          (.231,1.236,0,.0018),(.225,1.241,.033,.002),(.217,1.254,.062,.001)],steps=3,n=7)
    for side in (-1,1):
        def lock(name, mat, points, **kwargs):
            sweep("head",name,mat,[(x,y,z*side,r) for x,y,z,r in points],**kwargs)

        for i in range(6):
            a = .15+i*.42
            x,z = -.035-.159*cos(a), .173*sin(a)
            off = RNG.uniform(-.02,.025)
            lock("Nape waves","Curls" if i%3 else "Silver",[
                 (x*.73,1.504,z*.84,.032),(x,1.394,z,.056),
                 (x-.048,1.314,z+.01,.048),(x-.013,1.254+off,z+.016,.044),
                 (x-.052,1.196+off,z+.007,.024),(x-.084,1.22+off,z-.002,.002)],
                 flatten=.73,flute=.1)
        lock("Windswept sideburns","Curls",[(.119,1.474,.129,.018),(.115,1.419,.165,.029),
             (.064,1.367,.189,.028),(-.021,1.365,.206,.018),(-.09,1.32,.208,.005)],
             axis=(0,0,1),n=12,steps=3,flatten=.6,flute=.05)
        lock("Cheek tuft","Silver",[(.138,1.385,.144,.024),(.132,1.323,.166,.033),
             (.162,1.259,.168,.041),(.202,1.216,.164,.034),(.233,1.173,.166,.014),
             (.265,1.113,.187,.001)],n=11,flute=.09)
        # Splitting and rejoining locks follow the jaw, away from the mouth.
        for i in range(5):
            f = i/4
            y = .874+.146*f+RNG.uniform(-.021,.023)
            dx = .084*f**2
            z = .02+.144*f
            lock("Beard tress","Ivory" if i%3 else "Silver",[
                (.202-.046*f,1.205+.082*f,z*.77,.02),
                (.247-dx,1.167+.063*f,z,.041),
                (.276-dx,1.13+.022*f,z+.017,.039),
                (.304-dx,1.082+.03*f,z-.01,.043),
                (.316-dx,.975+.115*f,z-.019,.039),
                (.325-dx,y+.058,z-.003,.031),
                (.319-dx,y+.018,z-.025,.016),
                (.346-dx,y,z-.047,.001)],n=12,steps=2,flatten=.76,flute=.079)
        lock("Walrus moustache","Moustache",[(.225,1.264,.0004,.019),(.232,1.261,.031,.023),
             (.229,1.261,.068,.022),(.217,1.246,.101,.015),
             (.201,1.242,.126,.008),(.193,1.254,.142,.001)],steps=3,n=12,flatten=.64,flute=.1,
             project=lambda v:(492-abs(v.z)*675,min(384,380-(v.y-1.25)*805)))
        lock("Brow tuft","Brow",[(.198,1.442,.019,.001),(.201,1.444,.045,.006),
             (.193,1.441,.081,.009),(.182,1.426,.112,.005),(.171,1.417,.129,.002)],
             n=9,steps=2,flatten=.67,flute=.1)


def cap():
    sweep("head","Draped velvet stocking","Scarlet",[
        (.007,1.482,0,.158),(-.031,1.568,.009,.191),(-.093,1.635,.043,.154),
        (-.167,1.639,.113,.125),(-.249,1.554,.191,.096),(-.297,1.47,.248,.073),
        (-.348,1.362,.306,.054),(-.387,1.275,.341,.032),(-.41,1.217,.367,.016)
    ],n=30,steps=3,axis=(0,0,1),flute=.065,wrinkle=.054,repeats=3)
    trim("head","Sheepskin brim","Fleece",(.001,1.511,0),(.181,.183),.042,
         76,.057,.058,14,1.52)
    oval("head","Wool pom","Shearling",(-.409,1.193,.363),(.074,.078,.072),n=23,rings=15,tuft=.046)


def tailor():
    oval("body","Lambswool scarf","Shearling",(-.03,1.131,0),(.21,.128,.213),n=22)
    loft("body","Gathered velvet coat","Velour",[
        (1.154,-.036,.144,.173),(1.101,-.035,.221,.278),(1.02,-.031,.247,.311),
        (.923,-.006,.276,.319),(.855,.007,.306,.331),(.786,.018,.33,.339),
        (.727,.024,.335,.341),(.682,.032,.333,.339),(.639,.035,.32,.327),
        (.569,.042,.333,.334),(.521,.028,.359,.352),(.462,.043,.339,.362),
        (.391,.043,.354,.358),(.302,.027,.337,.353),(.222,.017,.306,.324),
        (.155,-.006,.255,.28)
    ],n=44,folds=[.017,.029,.029,.031,.04,.039,.049,.018,.014,.012,.041,.039,.041,.043,.035,.025],repeats=2)
    # Broad turned-back collar and a continuous fleece placket.
    trim("body","Folded fleece collar","Shearling",(-.032,1.109,0),(.201,.229),.072,
         58,.076,-.072,12,1.21)
    for side in (-1,1):
        # Blanket stitching alongside the turned collar.
        for i in range(9):
            t=i/9
            x=.129+.217*t
            z=side*(.313-.184*t)
            y=1.048-.245*t
            sweep("body","Saddle stitch","Gold",[(x,y,z,.0022),
                  (x+.013,y-.004,z-.006*side,.0027),(x+.02,y-.014,z-.015*side,.0022)],
                  n=4,steps=1,axis=(0,1,0))
        sweep("body","Shawl lapel","Shearling",[
            (-.13,1.161,.19*side,.071),(.041,1.096,.235*side,.077),(.176,1.012,.184*side,.067),
            (.275,.92,.101*side,.061),(.325,.839,.026*side,.041)
        ],n=17,steps=4,tuft=.081,repeats=2)
    sweep("body","Shearling placket","Fleece",[(.31,.874,0,.05),(.353,.768,0,.044),
          (.362,.687,0,.041),(.336,.643,0,.038),(.34,.581,0,.042),(.385,.512,0,.048),
          (.395,.406,0,.045),(.371,.293,0,.052),(.31,.196,0,.058)],steps=4,n=14,flatten=.53,tuft=.067)
    loft("body","Chestnut belt","Belt",[
        (.681,.032,.344,.356),(.67,.033,.351,.361),(.646,.034,.348,.358),
        (.602,.04,.35,.36),(.58,.041,.354,.364),(.573,.039,.351,.36)
    ],n=40,repeats=4)
    for y, width in ((.58,.365),(.675,.359)):
        trim("body","Leather welting","Sole",(.094-.09*y,y,0),(width-.009,width),.004)
    for s in (-1,1):
        sweep("body","Brass frame","Brass",[(.396,.557,s*.063,.009),
             (.401,.624,s*.073,.009),(.387,.691,s*.063,.009)],n=8)
        y = .624+.067*s
        x=.401-.004*s
        sweep("body","Brass frame","Brass",[(x-.01,y,-.064,.009),(x,y,0,.009),
             (x-.01,y,.064,.009)],n=8)
    sweep("body","Buckle tongue","Gold",[(.403,.624,-.072,.006),(.407,.624,.014,.006)],n=6)
    for s in (-1,1):
        z=.159*s
        sweep("body","Robe over knee","Velour",[
             (-.122,.276,z,.14),(.113,.303,z,.186),(.266,.307,z,.182),
             (.374,.289,z,.164),(.431,.231,z,.14),(.453,.157,z,.117)
        ],n=21,steps=4,axis=(0,0,1),flute=.046,wrinkle=.069,repeats=2)
        trim("body","Robe hem","Shearling",(.434,.202,z),(.132,.13),.032,34,.081,-.035,9,1.32)
        oval("body","Riding boot","Hide",(.505,.094,z),(.177,.104,.111),n=16)
        oval("body","Sole","Sole",(.515,.034,z),(.179,.033,.111),n=16,rings=6)
    sweep("body","Velvet sleeve","Velour",[
        (-.084,1.049,-.21,.085),(-.059,1.005,-.281,.139),(-.001,.882,-.345,.131),
        (.066,.782,-.376,.132),(.165,.756,-.389,.131),(.291,.782,-.366,.111),(.366,.804,-.342,.083)
    ],n=19,steps=4,axis=(0,1,0),flute=.053,wrinkle=.079,repeats=2)
    sweep("body","Rein cuff","Shearling",[(.27,.777,-.366,.103),(.291,.781,-.36,.127),
        (.351,.801,-.35,.124),(.379,.808,-.344,.093)],n=20,steps=3,axis=(0,1,0),tuft=.082,repeats=2)
    oval("body","Rein glove","Leather",(.414,.812,-.33),(.091,.078,.081))
    for i in range(4):
        y=.854-i*.029
        sweep("body","Gripping finger","Hide",[(.435,y,-.383,.017),(.488,y+.004,-.369,.021),
             (.507,y-.005,-.33,.018),(.483,y-.009,-.293,.017),(.467,y-.001,-.287,.012)],
             axis=(0,1,0),n=8)
    sweep("body","Rein thumb","Leather",[(.389,.835,-.28,.035),(.413,.866,-.285,.029),
         (.456,.861,-.306,.025),(.473,.845,-.331,.021),(.472,.834,-.34,.011)],axis=(0,1,0))
    for offset in (-.045,.045):
        sweep("body","Leather reins","Belt",[(.457,.827,-.319,.011),(.647,.741,-.325+offset,.011),
             (.92,.601,-.32+1.7*offset,.011),(1.18,.482,-.28+2*offset,.011)],n=6,steps=3,axis=(0,0,1),flatten=.44)


def wave():
    sweep("shoulder","Raised sleeve","Velour",[
        (-.059,1.012,.171,.082),(-.04,1.032,.264,.138),(-.005,1.02,.369,.142),
        (.045,.987,.463,.135),(.079,.987,.537,.121),(.091,1.006,.611,.083),(.102,1.009,.649,.019)
    ],n=20,steps=4,axis=(0,1,0),flute=.034,wrinkle=.06,repeats=2)
    sweep("elbow","Puffed sleeve","Velvet",[
        (.074,.922,.527,.081),(.078,.979,.539,.118),(.083,1.056,.549,.133),(.099,1.135,.566,.126),
        (.117,1.218,.575,.114),(.127,1.294,.576,.085)
    ],n=21,steps=4,flute=.051,wrinkle=.089,repeats=2)
    sweep("elbow","Turned cuff","Shearling",[(.111,1.213,.573,.105),(.114,1.23,.574,.124),
         (.128,1.295,.577,.123),(.129,1.313,.578,.096)],n=24,steps=3,tuft=.055,repeats=2)
    sweep("elbow","Waving glove","Leather",[(.127,1.274,.575,.059),(.135,1.338,.579,.061),
          (.135,1.382,.575,.069),(.14,1.446,.576,.081),(.14,1.469,.579,.068),(.14,1.479,.579,.047)],
          n=16,steps=2,flatten=.63,flute=.036)
    trim("elbow","Gusset","Hide",(.134,1.337,.578),(.034,.062),.008,n=16)
    for i in range(4):
        z=.524+i*.036
        top=[1.566,1.585,1.571,1.539][i]
        dz=(i-1.5)*.01
        sweep("elbow","Waving finger","Leather",[(.13,1.439,z,.017),(.139,1.474,z,.021),
              (.138,1.504,z+dz*.4,.018),(.152,top-.029,z+dz,.018),(.157,top-.01,z+dz,.016),
              (.158,top,z+dz,.007)],n=9,steps=2,flute=.03)
    sweep("elbow","Waving thumb","Leather",[(.14,1.369,.547,.036),(.16,1.403,.522,.031),
          (.174,1.425,.487,.023),(.183,1.442,.461,.021),(.183,1.458,.456,.009)])


def bake_costume():
    """Project the painting to the shared model atlas with Cycles.

    Spectacles are modelled as real wire. Under those wires project the two
    neighbouring skin samples instead, so the reflection doesn't follow his cheek.
    The original sheet remains unchanged.
    """
    art = bpy.data.images.load(str(REFERENCE))
    w,h=art.size
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 2
    scene.render.bake.margin=0
    width=1024
    atlas=bpy.data.images.new("Campus Santa • albedo",width,h,alpha=False)
    mesh=bpy.data.meshes.new("Projection")
    # Fine grid across the portrait, wide quads for unaffected areas and swatches.
    xs = [0,*range(245,520),*range(565,666,4),width]
    ys = [0,*range(40,222,4),*range(249,363),h]
    positions=np.array([(x,y) for y in ys for x in xs],float)
    n=len(xs)
    faces=[(i,i+n,i+n+1,i+1) for i in range(len(positions)-n) if i%n!=n-1]
    mesh.from_pydata([(x,-y,0) for x,y in positions],[],faces)
    obj=bpy.data.objects.new("Projection",mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active=obj
    obj.select_set(True)
    # Nearest point on each wire in source coordinates.
    guides=[
        [(269,296),(307,300),(349,305),(382,311),(401,311)],
        [(402,309),(403,300),(409,290),(420,282),(434,277),(447,277),
         (458,281),(463,290),(462,302),(456,315),(446,325),
         (431,333),(417,333),(407,328),(403,320),(402,309)],
        [(463,293),(469,285),(478,280),(489,278),(499,285)],
        [(456,291),(457,302)]
    ]
    distance=np.full(len(positions),2000.)
    uv_a=positions.copy()
    uv_b=positions.copy()
    weights=np.zeros(len(positions))
    for line in guides:
        for a,b in zip(line,line[1:]):
            direction=np.subtract(b,a)
            normal=np.array([-direction[1],direction[0]])/np.linalg.norm(direction)
            closest=a+np.outer(np.clip((positions-a)@direction/(direction@direction),0,1),direction)
            delta=positions-closest
            d=np.linalg.norm(delta,axis=1)
            use=(d<distance)&(d<14)
            distance[use]=d[use]
            sign=np.where((delta[use]@normal)<0,-1.,1.)
            signed=d[use]*sign
            direction=delta[use]*np.outer(sign/np.maximum(d[use],.01),np.ones(2))
            direction[d[use]<.01]=normal
            uv_a[use]=closest[use]+direction*np.maximum(7,signed)[:,None]
            uv_b[use]=closest[use]+direction*np.minimum(-7,signed)[:,None]
            weights[use]=np.clip(.5-signed/14,0,1)
    # Move small leather swatches into the gap beside the large portrait.
    for k in ("Belt","Hide","Leather"):
        x,y,ex,ey=PATCHES[k]
        ox,oy={"Belt":(583,55),"Hide":(583,104),"Leather":(583,162)}[k]
        PATCHES[k]=(ox,oy,ox+ex-x,oy+ey-y)
        # Add a guard band for the minified texture.
        mask=(positions[:,0]>=ox-8)&(positions[:,0]<ox+ex-x+8)&(positions[:,1]>=oy-8)&(positions[:,1]<oy+ey-y+8)
        uv_a[mask]+=np.array([x-ox,y-oy])
        uv_b[mask]+=np.array([x-ox,y-oy])
    mat=bpy.data.materials.new("UV projection")
    mesh.materials.append(mat)
    if mat.node_tree is None:
        mat.use_nodes=True
    nodes=mat.node_tree.nodes
    wire=mat.node_tree.links.new
    mux=nodes.new("ShaderNodeMixRGB")
    for i,coords in enumerate([uv_a,uv_b],1):
        uv=mesh.uv_layers.new(name=f"Paint {i}")
        for j,loop in enumerate(mesh.loops):
            x,y=coords[loop.vertex_index]
            uv.data[j].uv=(x/w,1-y/h)
        vector=nodes.new("ShaderNodeUVMap")
        vector.uv_map=uv.name
        texture=nodes.new("ShaderNodeTexImage")
        texture.image=art
        wire(vector.outputs[0],texture.inputs[0])
        wire(texture.outputs[0],mux.inputs[i])
    uv=mesh.uv_layers.new(name="Atlas")
    for j,loop in enumerate(mesh.loops):
        x,y=positions[loop.vertex_index]
        uv.data[j].uv=(x/width,1-y/h)
    mesh.uv_layers.active=uv
    uv.active_render=True
    mask=mesh.attributes.new("Blend","FLOAT","POINT")
    mask.data.foreach_set("value",weights.astype(np.float32))
    attribute=nodes.new("ShaderNodeAttribute")
    attribute.attribute_name=mask.name
    wire(attribute.outputs["Fac"],mux.inputs[0])
    emission=nodes.new("ShaderNodeEmission")
    wire(mux.outputs[0],emission.inputs["Color"])
    wire(emission.outputs[0],nodes["Material Output"].inputs["Surface"])
    target=nodes.new("ShaderNodeTexImage")
    target.image=atlas
    nodes.active=target
    bpy.ops.object.bake(type="EMIT",margin=0)
    bpy.data.objects.remove(obj,do_unlink=True)
    bpy.data.meshes.remove(mesh)
    bpy.data.materials.remove(mat)
    bpy.data.images.remove(art)
    return atlas


def assemble():
    global SHEET
    bpy.ops.wm.read_factory_settings(use_empty=True)
    SHEET = bake_costume()
    scene = bpy.context.scene
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.quality = 92
    scene.view_settings.view_transform = "Standard"
    SHEET.save_render(str(ATLAS))
    scene.render.image_settings.file_format = "PNG"
    SHEET.pack()
    for name, origin in ORIGINS.items():
        parent = "shoulder" if name == "elbow" else "body"
        joint = bpy.data.objects.new("Santa • "+name,None)
        bpy.context.collection.objects.link(joint)
        joint.empty_display_size=.053
        if name != "body":
            joint.parent=JOINTS[parent]
            joint.location=TO_BLENDER @ (Vector(origin)-Vector(ORIGINS[parent]))
        JOINTS[name]=joint
    tailor()
    wave()
    portrait()
    hair()
    cap()
    bpy.context.view_layer.update()


def encode(values):
    return base64.b64encode(values).decode("ascii")


def export():
    # Bake soft occlusion into sRGB vertex colours for depth even in the winter overcast.
    verts, tris = [], []
    for _, obj, _ in PIECES:
        start = len(verts)
        verts.extend([obj.matrix_world @ v.co for v in obj.data.vertices])
        tris.extend([[start+k for k in face.vertices] for face in obj.data.loop_triangles])
    tree = BVHTree.FromPolygons(verts,tris,all_triangles=True)
    result = {}
    width,height=SHEET.size
    image = np.empty(width*height*4, dtype=np.float32)
    SHEET.pixels.foreach_get(image)
    image = image.reshape(height,width,4)
    image = np.clip(np.where(image<.0031308,12.92*image,1.055*image**(1/2.4)-.055)*255,0,255)

    for name, origin in ORIGINS.items():
        parent = "shoulder" if name == "elbow" else "body"
        pivot = [round(v, 4) for v in Vector(origin) - Vector(ORIGINS[parent])]
        positions, indices, colors = bytearray(), bytearray(), bytearray()
        uvs, occlusion = bytearray(), bytearray()
        for joint, obj, texture in PIECES:
            if name != joint:
                continue
            start = len(positions)//6
            for v in obj.data.vertices:
                positions.extend(struct.pack("<3h", *(round(q*10000) for q in TO_BLENDER.transposed() @ v.co)))
                normal = v.normal
                point = obj.matrix_world @ v.co + normal*.002
                u = normal.orthogonal().normalized()
                tangent = normal.cross(u)
                shadow = 0
                for a in angles(6):
                    direction = normal*.65 + (u*cos(a) + tangent*sin(a))*.76
                    distance = tree.ray_cast(point, direction, .092)[3]
                    if distance is not None:
                        shadow += (1 - distance/.092)/6
                factor = 1 - .34*shadow
                a,b=texture[v.index]
                uvs.extend(struct.pack("<2H",round(a*65535),round(b*65535)))
                occlusion.append(round(255*factor**2.2))
                colors.extend(round(c*factor) for c in image[int(b*height),int(a*width),:3])
            for tri in obj.data.loop_triangles:
                indices.extend(struct.pack("<3H",*(start+v for v in tri.vertices)))
        result[name] = dict(pivot=pivot, positions=encode(positions), colors=encode(colors), indices=encode(indices),
                            uv=encode(uvs), ao=encode(occlusion))
    WEB.write_text("// Blender export, generated by tools/build_campus_santa.py. Positions in 0.1 mm units.\n"
                   "export const SANTA_MESH = " + json.dumps(result,indent=2) + ";\n")
    print(len(verts),"vertices",len(tris),"triangles",WEB.stat().st_size,"bytes")


def studio(preview):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 8
    scene.cycles.use_denoising = True
    scene.render.resolution_x = scene.render.resolution_y = 840
    scene.render.resolution_percentage = 100
    scene.world = bpy.data.worlds.new("Blue hour")
    scene.world.color = (.12,.195,.295)
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    look = Vector((0,0,.961))
    def aim(obj, location):
        obj.location = TO_BLENDER @ Vector(location)
        obj.rotation_euler = (look-obj.location).to_track_quat("-Z","Y").to_euler()
        bpy.context.collection.objects.link(obj)
    for name, pos, watts, rgb in [
        ("Warm key",(3.3,4.2,-2.6),390,(1,.862,.74)),
        ("Sky fill",(1.4,2.8,3.3),245,(.77,.87,1)),
        ("Rim",(-2.9,3.8,.4),460,(1,.92,.81))
    ]:
        light = bpy.data.lights.new(name,"AREA")
        light.energy = watts
        light.color = rgb
        light.shape = "DISK"
        light.size = 2.8
        aim(bpy.data.objects.new(name,light),pos)
    cam = bpy.data.cameras.new("Portrait")
    cam.type="ORTHO"
    cam.ortho_scale=2.14
    scene.camera = bpy.data.objects.new("Portrait",cam)
    aim(scene.camera,(4.1,1.684,2.6))
    scene.render.filepath = "//santa.png"
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(SOURCE),compress=True)
    if preview:
        scene.render.filepath = str(Path(preview).resolve())
        bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--preview")
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    assemble()
    export()
    studio(args.preview)
