"""Fit eyelids, nose leather and mouth creases directly on the remeshed Blender skull."""
import base64
import math
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


# Landmarks on the approved 1536 x 1024 model sheets, measured from the top
# left. Each eye has its own sample so both reflections face the same window.
# The two eyes are listed in rig order (-Z, +Z), then the nasal planum.
LANDMARKS = {
    "tabby": ("tabby-shiba", (283,197,22), (164,198,23), (227,270,19,13)),
    "tuxedo": ("tuxedo-calico", (292,202,22), (173,203,22), (238,280,19,13)),
    "calico": ("tuxedo-calico", (287,708,22), (168,712,22), (237,783,19,13)),
    "shiba": ("tabby-shiba", (286,691,15), (165,693,15), (231,787,27,22)),
    "husky": ("husky-corgi", (274,211,13), (169,211,13), (228,318,25,21)),
    "corgi": ("husky-corgi", (285,710,13), (181,712,13), (242,798,25,21)),
}


def face_samples(name):
    """Sample the concept sheet in Blender, storing only a 64 x 128 RGB atlas.

    The first two 40-row strips include the lash line and a margin of fur.
    The last 48 rows are for the nose. Rows start at the lower texture edge.
    """
    sheet, right, left, nose = LANDMARKS[name]
    path = Path(__file__).resolve().parents[1]/"assets"/"concepts"/"campus-characters-v1"/(sheet+".png")
    im = bpy.data.images.load(str(path), check_existing=False)
    try:
        # Work in the source sRGB byte values. The texture is decoded once at
        # shading time in both renderers. Never save changes to the sheet.
        im.colorspace_settings.name = "Non-Color"
        if tuple(im.size) != (1536, 1024):
            raise ValueError(f"Unexpected sheet dimensions for {sheet}")
        pixels = np.empty(1536*1024*4, dtype=np.float32)
        im.pixels.foreach_get(pixels)
        rgb = pixels.reshape((1024,1536,4))[::-1,:,:3]
    finally:
        bpy.data.images.remove(im)

    def sample(x, y):
        u, v = x.astype(int), y.astype(int)
        du, dv = (x-u)[...,None], (y-v)[...,None]
        bottom = rgb[v,u]*(1-du) + rgb[v,u+1]*du
        top = rgb[v+1,u]*(1-du) + rgb[v+1,u+1]*du
        return bottom*(1-dv) + top*dv

    tiles = []
    x, y = np.meshgrid(np.linspace(-1.45,1.45,64),np.linspace(-1.06,1.06,40))
    for side, (cx, cy, radius) in ((-1,right),(1,left)):
        tiles.append(sample(cx-side*x*radius, cy-y*radius))
    cx, cy, rx, ry = nose
    x, y = np.meshgrid(np.linspace(-1.10,1.10,64),np.linspace(-1.15,1.15,48))
    tiles.append(sample(cx-x*rx,cy-y*ry*.94))
    atlas = np.rint(np.vstack(tiles)*255).clip(0,255).astype(np.uint8)
    return base64.b64encode(atlas.tobytes()).decode("ascii")


def iris_sample(name):
    """Resolve the stroma, pupil and tear-film highlights at close range.

    The sheets have only 12–20 pixels across the iris. Reconstruct its
    fine radial structure on a separate UV plane so an almond-shaped lid
    never stretches the pupil. Work at twice the target sample rate.
    """
    pigment, radius, pupil = {
        "tabby": ((149,128,80),.88,.195),
        "tuxedo": ((152,118,67),.88,.202),
        "calico": ((142,128,76),.88,.194),
        "husky": ((105,124,141),.74,.374),
        "shiba": ((89,57,39),.76,.45),
        "corgi": ((103,69,45),.79,.47),
    }[name]
    cat = name in ("tabby","tuxedo","calico")
    x,y = np.meshgrid(np.linspace(-1.35,1.35,256),np.linspace(-.84,.84,160))
    distance = np.hypot(x,y)
    angle = np.arctan2(y,x)
    # Layer fine fibres over branching darker sectors. A warm inner ring
    # breaks up the flat colour immediately around the pupil.
    phase = angle + .021*np.sin(angle*21+distance*3) + .017*np.cos(angle*8-distance*5)
    strands = .105*np.cos(phase*97) + .062*np.sin(phase*157 + 14*distance)
    strands += .047*np.sin(46*angle + 9*distance)
    gain = .86 + .16*np.exp(-((distance-.54)/.19)**2) + strands
    gain *= .34+.66*np.clip((.43-y)*1.88,0,1)
    rgb = (gain[...,None]*np.array(pigment))
    ring = np.exp(-((distance-pupil-.087)/.049)**2)
    rgb += ring[...,None]*np.array((17,8,1))
    limbus = np.clip((radius-distance)/.105,0,1)[...,None]
    rgb = rgb*limbus + np.array((32,25,23))*(1-limbus)
    aperture = np.hypot(x/pupil,(y-.132)/.46) if cat else distance/pupil
    edge = np.clip((aperture-.96)*12,0,1)[...,None]
    rgb = rgb*edge + np.array((19,15,14))*(1-edge)
    # A broad reflection of the sky and a pair of small off-axis glints.
    reflection = .21*np.exp(-((y-.225+.34*x*x)/.11)**2-(x/.58)**4)
    for cx,cy,size,power in ((-.155,.152,.072,.94),(-.032,.195,.031,.70)):
        d = np.hypot(x-cx,y-cy)/size
        reflection += power*np.exp(-d**3)
    reflection = np.clip(reflection,0,1)[...,None]
    rgb += reflection*(np.array((240,248,255))-rgb)
    rgb = rgb.reshape(80,2,128,2,3).mean(axis=(1,3))
    return base64.b64encode(np.rint(rgb).clip(0,255).astype(np.uint8).tobytes()).decode("ascii")


def sculpt_face(an, body, anchors, head_origin):
    cat = an.sp["kind"] == "cat"
    origin = Vector(head_origin)
    verts = [Vector((v.co.x, v.co.z, -v.co.y)) - origin for v in body.data.vertices]
    skull = BVHTree.FromPolygons(verts, [list(p.vertices) for p in body.data.polygons], all_triangles=True)
    hs = an.sp["scale"] * an.head_size
    up = Vector((0, 1, 0))
    forward = Vector((1, 0, 0))
    pieces = []
    anchors["optics"] = {name: face_samples(name) for name in an.sp["coats"]}
    anchors["irises"] = {name: iris_sample(name) for name in an.sp["coats"]}

    def surface(p, n):
        # Voxel remeshing and decimation make the cheeks slightly asymmetric.
        # Share the outermost depth of each mirrored ray pair to keep both
        # details flush without clipping an eyelid into the skin on one side.
        start = p + n * (.11 * hs)
        other = Vector((start.x, start.y, -start.z))
        depths = (skull.ray_cast(start, -n, .21*hs)[3],
                  skull.ray_cast(other, Vector((-n.x,-n.y,n.z)), .21*hs)[3])
        return start - n * min((d for d in depths if d is not None), default=.11*hs)

    def grid(name, material, nx, ny, sample, facing, *, eye=None, base=None):
        positions, uv, shades, indices = [], [], [], []
        for j in range(ny + 1):
            for i in range(nx + 1):
                point, tex, tone = sample(i / nx, j / ny)
                positions.append(point)
                uv.extend(round(c, 5) for c in tex)
                shades.append(round(tone, 4))
        for j in range(ny):
            for i in range(nx):
                a = j * (nx + 1) + i
                b, c = a + 1, a + nx + 1
                indices.extend((a, b, c, b, c + 1, c))
        flip = facing is None
        if facing is not None:
            i = (ny // 2) * (nx + 1) + nx // 2
            test = (positions[i + 1] - positions[i]).cross(positions[i + nx + 1] - positions[i])
            flip = test.dot(facing) < 0
        if flip:
            for k in range(0, len(indices), 3):
                indices[k + 1], indices[k + 2] = indices[k + 2], indices[k + 1]
        pivot = base if base is not None else Vector((0, 0, 0))
        piece = dict(name=name, material=material, at=list(pivot),
                     position=[round(c, 6) for p in positions for c in p - pivot], index=indices)
        if uv:
            piece["uv"] = uv
        if min(shades) != 1 or max(shades) != 1:
            piece["shade"] = shades
        if eye is not None:
            piece["eye"] = eye
        pieces.append(piece)

    def lip_crease(name, points, thickness, outward):
        def sample(t, v):
            i = round(t * (len(points) - 1))
            along = (points[min(i + 1, len(points) - 1)] - points[max(0, i - 1)]).normalized()
            across = outward.cross(along).normalized()
            normal = along.cross(across).normalized()
            phi = v * math.tau
            radius = thickness * (.19 + .81 * max(0, math.sin(t * math.pi)) ** .56)
            return points[i] + radius * (across * math.cos(phi) + normal * math.sin(phi)), (), 1
        grid(name, "lip", len(points)-1, 7, sample, None)
        # Short hairs cover the outer corners and the top of the cleft.
        # Fade the seam into the diffuse muzzle shadow in both renderers.
        fade = []
        for i in range(len(points)):
            t = i/(len(points)-1)
            if name == "Philtrum":
                density = .24+.32*math.sin(math.pi*t)**.7
            else:
                density = .72*(1-t*t*(3-2*t))
            fade.append(round(density,4))
        pieces[-1]["opacity"] = fade*8

    # Height above / below the visual axis and canthal tilt, in units of
    # half the aperture width. The cat's lateral canthus is much higher,
    # while the corgi's rounder opening has a flatter inner corner.
    top, bottom, tilt, photo_tilt = {
        "cat": (.43,.47,.195,.46), "corgi": (.54,.51,.015,.08),
        "shiba": (.42,.40,.145,.30), "husky": (.39,.395,.156,.30),
    }[an.sp["head"]]
    for i, eye in enumerate(anchors["eyes"]):
        side = -1 if i == 0 else 1
        r = eye["radius"]
        aim = Vector((math.cos(eye["yaw"]), .18, -math.sin(eye["yaw"]))).normalized()
        pivot = surface(Vector(eye["at"]), forward)
        eye["surface"] = [round(c,6) for c in pivot]
        across = Vector((-abs(aim.z), 0, side*aim.x)).normalized()
        height = (up - aim*up.dot(aim)).normalized()

        def margin(u, upper):
            bow = max(.001,1-u*u)**.72
            arc = top*(1-.08*u) if upper else -bottom*(1+.12*u)
            return tilt*u + arc*bow

        def sample_eye(u, y, depth):
            # Trace the eye socket along its own optical axis. The curved
            # cornea and both lid folds are measured off that same surface.
            base = pivot + (across*u + height*y)*r
            return surface(base,aim) + aim*(depth*r)

        def lens(t, v):
            u = 2*t - 1
            y = margin(u,False)*(1-v) + margin(u,True)*v
            center = (1-u*u)*(1-(2*v-1)**2)
            point = sample_eye(u,y,.045+.20*center)
            d = (point-pivot)/r
            tex = (.5+(d.z-side*.095)/(2.70*aim.x), .5+(d.y-.17*d.x)/1.68)
            return point, tex, 1.12-.26*v**4

        grid("Cornea", "iris", 24, 12, lens, aim, eye=i, base=pivot)

        # A raised waterline, damp lash margin and outer lid fold form one
        # continuous strip. Sink its outermost row into the facial skin.
        for upper in (False,True):
            def fold(t, v):
                u = 2*t - 1
                width = (.22 if upper else .18)
                spread = (.15 + .85*math.sqrt(max(0,1-u*u)))
                y = margin(u,upper) + (1 if upper else -1)*width*spread*v
                x = u*(1+.16*v)
                depth = (.045*(1-v) + .068*math.sin(math.pi*v)*spread - .045*v**4)
                point = sample_eye(x,y,depth)
                # Separate the photographed angle of the lids from the
                # canthal tilt of the three-dimensional socket.
                fy = photo_tilt*x + (y-tilt*x)*1.26
                tex = ((32 + 31.5*x/1.45)/64, (40*i + 20 + 19.5*fy/1.06)/128)
                return point, tex, .47+(.29 if upper else .53)*v
            grid("Upper lid" if upper else "Lower lid", "lid", 24, 5, fold, aim, eye=i, base=pivot)

    center = Vector(anchors["nose"]["at"])
    rx, ry, rz = anchors["nose"]["radii"]

    def nose(t, v):
        # Flatten the top of the canine planum. Turn the alae forward over
        # the recessed nares, whose lower edge curls toward the philtrum.
        phi = (t-.5)*math.tau
        lat = (v-.5)*math.pi
        def shaped(value, power):
            return math.copysign(abs(value)**power,value)
        z = shaped(math.sin(phi)*math.cos(lat), .92 if cat else .80)
        y = shaped(math.sin(lat), .92 if cat else .80)
        front = math.cos(phi)*math.cos(lat)
        width = (.91+.36*y) if cat else (.94+.22*y)
        z *= width
        dz = abs(z)-(.54 if cat else .51)
        dy = y+.16-.27*dz-.9*dz*dz
        aft = max(0,front)
        nare = math.exp(-(dz/.22)**2-(dy/.245)**2)*aft
        ala = math.exp(-(dz/.33)**2-((dy-.26)/.16)**2)*aft
        groove = math.exp(-(z/.051)**2)*max(0,.25-y)*aft
        x = rx*(front-.32*y+.12*ala-.78*nare-.18*groove)
        point = center+Vector((x,ry*y,rz*z))
        tex = ((32+31.5*z/1.10)/64, (104+23.5*y/1.15)/128)
        return point, tex, 1-.62*nare-.28*groove
    grid("Nose leather","nose",56,30,nose,forward)

    # The philtrum and both lip edges share a single point under the nose.
    # Cast rays around the front half of the muzzle to wrap the creases
    # around the pads without jumping to the far cheek.
    level, hinge, sweep, chin_x = an.head["lip"]
    split, pivot = level*hs, hinge*hs
    rise = {"cat": -.0008, "shiba": .001, "husky": 0, "corgi": .001}[an.sp["head"]]
    cleft = []
    for j in range(9):
        y = split + (center.y - .86*ry - split) * j/8
        cleft.append(surface(Vector((pivot, y, 0)), forward) + forward*.00027*hs)
    lip_crease("Philtrum", cleft, .00063*hs, forward)
    for side in (-1, 1):
        points = []
        for i in range(21):
            t = i/20
            angle = t*math.pi*sweep
            # The canine lip turns back along the cheek. Ease its final
            # approach to the corner to avoid an upturned hook in front view.
            rise_t = t*t if cat else t*t*(3-2*t)
            bow = math.sin(math.pi*t)**(1 if cat else 1.45)
            y = split + hs*(rise*rise_t - (.00086 if cat else .00115)*bow)
            n = Vector((math.cos(angle), 0, side*math.sin(angle)))
            p = surface(Vector((pivot, y, 0)), n)
            points.append(p + n*.00027*hs)
        # Only the central lip seam is exposed at rest. Retain the complete
        # edge for the opening of the articulated lower jaw.
        lip_crease("Lip margin", points[:9 if cat else 7],
                   (.00072 if cat else .00085)*hs, Vector((.66, 0, side)).normalized())
        if side > 0:
            anchors["mouth"]["rim"] = [[round(c, 6) for c in p] for p in points]

    # The moving jaw and tongue can follow these same landmarks. Their
    # local coordinates are already in metres, like the other anchors.
    chin = surface(Vector((chin_x*hs, split, 0)), -up)
    anchors["mouth"].update(split=list(cleft[0]), corner=list(points[-1]), chin=list(chin))

    if cat:
        # Store the gently arched whiskers in consecutive line-segment pairs.
        anchors["whiskers"] = []
        for side in (-1, 1):
            normal = Vector((.66, 0, .75*side)).normalized()
            for row in (-1.5, -.5, .5, 1.5):
                root = surface(Vector((.077-.001*row, -.013+.0034*row, .016*side))*hs, normal)
                arc = []
                for i in range(7):
                    t = i/6
                    p = root + hs*t*Vector((.036-.031*t, .012*row+.009-.016*t,
                                             side*(.083-.005*row*row)))
                    arc.append([round(c, 6) for c in p])
                anchors["whiskers"].append([p for pair in zip(arc, arc[1:]) for p in pair])
    return pieces
