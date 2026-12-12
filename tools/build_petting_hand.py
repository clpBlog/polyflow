"""Sculpt the campus petting hand with independently blendable Press and TailCup poses.

Run Blender with --background --factory-startup --python tools/build_petting_hand.py.
Append -- --blend assets/models/petting-hand.blend to save the editable master and
--preview /tmp/hand to render the three poses for inspection.
The GLB uses metres, +Y towards the fingers, +X across the hand and +Z dorsally.
"""
import argparse
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

DEFAULT_OUT = Path(__file__).resolve().parents[1] / "web/assets/pets/petting-hand.glb"
X, Z = Vector((1, 0, 0)), Vector((0, 0, 1))
TAU = math.tau


def smooth(lo, hi, t):
    u = min(1, max(0, (t-lo)/(hi-lo)))
    return u*u*(3-2*u)


def spline(points, t):
    t = float(t)
    i = max(0, min(len(points)-2, math.floor(t)))
    u = min(1, max(0, t-i))
    a, b = points[i:i+2]
    p = points[i-1] if i else 2*a-b
    q = points[i+2] if i+2 < len(points) else 2*b-a
    return (2*u**3-3*u*u+1)*a + (u**3-2*u*u+u)*(b-p)*.5 + (-2*u**3+3*u*u)*b + (u**3-u*u)*(q-a)*.5


def rings_faces(count, sides):
    faces = []
    for i in range(count-1):
        for j in range(sides):
            a, b = i*sides+j, i*sides+(j+1)%sides
            faces.extend(((a,a+sides,b+sides),(a,b+sides,b)))
    for j in range(1,sides-1):
        faces.extend(((0,j,j+1),((count-1)*sides,(count-1)*sides+j+1,(count-1)*sides+j)))
    return faces


class Surface:
    def __init__(self, name, rest, press, faces, colors, mat=0):
        self.name, self.rest, self.press = name, np.array(rest), np.array(press)
        self.faces, self.colors, self.mat = faces, np.array(colors), mat


# Millimetres from the wrist. The hand cups the coat from the thenar heel to
# the transverse metacarpal pad. All four fingers extend forward from this palm.
DIGITS = {
    "Index": (9.0,
              [(-20,61,20),(-24,85,20.8),(-28,119,23.0),(-30,139,17.6),(-31,154,11.8)],
              [(-20,61,12.8),(-24,85,12.0),(-29,120,12.5),(-31.3,142,8.1),(-33,159,3.9)]),
    "Middle": (9.4,
               [(-6,66,20.9),(-5,90,21.3),(-5.2,127,24.0),(-5.9,150,18.6),(-7.0,167,12.6)],
               [(-6,66,13.1),(-5,90,12.8),(-5.1,129,13.0),(-5.6,153,8.9),(-6.6,171,4.2)]),
    "Ring": (8.45,
             [(10,63,20.5),(13,86,21.0),(13.8,119,22.4),(14.2,140,16.9),(14.0,155,11.8)],
             [(10,63,12.8),(13,86,12.4),(15.1,120,12.2),(16.3,143,7.6),(17.7,160,3.8)]),
    "Little": (6.9,
               [(23,55,19.8),(28,76,19.6),(30,101,20.0),(31.5,116.3,15.5),(31.9,129,11.0)],
               [(23,55,12.8),(28,76,12.1),(31.4,103,11.5),(33.9,119,6.8),(35.9,133,3.4)]),
    "Thumb": (9.0,
              [(-13,14,21.7),(-23,30,20.5),(-38,47,17.8),(-46,64,14.7),(-48,79,10.8)],
              [(-13,14,15),(-23,30,13.9),(-39,47,11.2),(-49,65,8.8),(-52,81,4.9)])
}

# Width and depth are independent. Broad middle knuckles give way to slender shafts
# and the distal pulp swells again under a slightly flatter nail bed.
PROFILE = np.array([(0,.40,.40),(.30,.78,.70),(.70,1.03,.90),(1,1.02,.89),
                    (1.22,.90,.79),(1.62,.80,.73),(1.84,.89,.76),(2,1.02,.81),
                    (2.15,.84,.70),(2.58,.73,.64),(2.82,.72,.61),(3,.77,.64),
                    (3.18,.72,.60),(3.44,.75,.60),(3.67,.73,.59),(3.83,.65,.51),
                    (3.93,.45,.36),(3.985,.18,.16),(4,.055,.06)])


def finger_frame(joints, t):
    center = spline(joints, t)
    axis = (spline(joints, min(4,t+.012))-spline(joints,max(0,t-.012))).normalized()
    side = (X-axis*axis.dot(X)).normalized()
    dorsal = side.cross(axis).normalized()
    return center, side, dorsal


def finger_skin(name, radius, joints, t, angle, pressed):
    c, side, dorsal = finger_frame(joints, t)
    w, h = [float(np.interp(t, PROFILE[:,0], PROFILE[:,k]))*radius for k in (1,2)]
    sa, ca = math.sin(angle), math.cos(angle)
    if name == "Thumb":
        w *= 1 + .35*(1-smooth(.55,1.6,t))
    # Paired transverse dorsal folds flex across each knuckle. Pigmentation follows
    # the folds as well as the softer, vascular skin of the distal pulp.
    shift = .027*ca*ca
    creases = sum(math.exp(-((t-k-shift)/.026)**2) + .45*math.exp(-((t-k-.07-shift)/.024)**2)
                  for k in (1.98,2.99))
    creases *= max(0, sa)**2
    bulge = 1+.18*max(0,-sa)*smooth(3.0,3.45,t)
    p = c + side*(math.copysign(abs(ca)**.94,ca)*w) + dorsal*(math.copysign(abs(sa)**.86,sa)*h*bulge-.33*creases)
    if pressed and t>3.1:
        # Slight bulge at the edge of a loaded pad and a plane across its contact patch.
        load = smooth(3.10,3.48,t)*(1-smooth(3.85,4,t))*max(0,-sa)
        p += side * (.52 * ca * load)
        floor = .58 - min(1.0, (p.x/42)**2)
        if p.z < floor+.72:
            p.z = floor + .72*math.exp((p.z-floor-.72)/.72)
    # Proximal and distal joint heads arc above the shaft; the hollow just past
    # each joint catches a soft shadow when viewed down the back of the hand.
    ridge = 1.15*math.exp(-((t-1.91)/.14)**2)+.68*math.exp(-((t-2.94)/.14)**2)
    p += dorsal*(ridge*max(0,sa)**2)
    return p, creases


def skin_rgb(dorsal, blush):
    base = np.array([.527,.293,.192]) + (1-dorsal)*np.array([.048,.015,.013])
    return np.clip(base + blush*np.array([.040,-.039,-.020]),0,1)


def finger_surfaces(name, spec):
    r, rest_points, pressed_points = spec
    poses = [list(map(Vector,pts)) for pts in (rest_points,pressed_points)]
    samples = sorted(set(np.linspace(0,4,73)) | set(PROFILE[:,0]) | {1.95,2.04,2.97,3.06})
    sides = 26
    states, colors = [], []
    for pressed, joints in enumerate(poses):
        verts = []
        for t in samples:
            for j in range(sides):
                a = TAU*j/sides
                p, crease = finger_skin(name,r,joints,t,a,pressed)
                verts.append(p)
                if not pressed:
                    blush = .38*math.exp(-((t-2)/.24)**2)+.33*math.exp(-((t-3)/.19)**2)+.42*smooth(3.4,4,t)
                    sa=math.sin(a)
                    # An intrinsic value difference along each lateral fold makes the
                    # phalanges legible even beneath the campus hemisphere light.
                    shaft=1-.10*math.cos(a)**2
                    crease_tone=1-.19*min(1,crease)-.036*math.exp(-((t-2.14)/.12)**2)*max(0,sa)
                    nail_fold=math.exp(-((t-3.19)/.090)**2)*max(0,sa)**4
                    colors.append(skin_rgb((sa+1)*.5,blush+.53*crease)*shaft*crease_tone*(1-.18*nail_fold))
        states.append(verts)
    skin = Surface(name,*states,rings_faces(len(samples),sides),colors)
    nails, polish, faces = [], [], []
    half_angles = [(3.095,.11), (3.13,.52), (3.24,.82), (3.56,.91),
                   (3.72,.89), (3.80,.81), (3.84,.64), (3.88,.16)]
    # Nails are flush curved patches on the last phalanx, including a thin free edge.
    tilt = {"Index":.05,"Middle":0,"Ring":-.12,"Little":-.23,"Thumb":.91}[name]
    for pressed, joints in enumerate(poses):
        verts = []
        for i,(t,half) in enumerate(half_angles):
            c,side,dorsal = finger_frame(joints,t)
            for j in range(15):
                a = math.pi/2 + tilt + (j/7-1)*half
                p,_ = finger_skin(name,r,joints,t,a,pressed)
                normal = side*math.cos(a)+dorsal*math.sin(a)
                verts.append(p+normal*(.36+.14*(1-abs(j/7-1))))
                if not pressed:
                    edge=abs(j/7-1)
                    # A short translucent nail bed warms at its centre, with a
                    # desaturated crescent at the root and a narrow free edge.
                    color=np.array([.536,.245,.209])
                    color+=np.array([.058,.085,.064])*(1-edge**2)*max(0,1-abs(i-1)/1.55)
                    color+=np.array([.135,.182,.151])*smooth(5.70,6.65,i+.18*edge**2)
                    polish.append(color*(1-.12*edge**3))
                    if j and i:
                        n=i*15+j
                        faces.extend(((n-16,n,n-15),(n-16,n-1,n)))
        nails.append(verts)
    return skin,Surface(name+" nail",*nails,faces,polish,1)


PALM = [(-27,.5,19.8,25.0,12.1),(-18,.9,18.9,24.8,12.2),(-7,1.0,17.3,23.8,11.7),
        (0,.8,16.2,23.3,11.4),(8,-.1,15.1,23.6,11.8),(18,-1.3,14.5,25.9,13.4),
        (31,-1.7,14.2,29.8,14.1),(47,-1,14,33.2,14.4),(63,-.2,13.8,36.1,13.8),
        (74,.1,13.3,36.0,12.5),(82,-1.3,12.5,32.7,10.8),(88,-3.7,11.9,25.4,8.7),
        (94,-6.0,11.8,14.6,6.5),(97,-6.1,11.6,4.8,3.1)]


def palm_surface():
    path = [np.array(row) for row in PALM]
    samples = [spline(path,t) for t in np.linspace(0,len(path)-1,52)]
    states, colors = [], []
    for pressed in (0,1):
        verts=[]
        for y,cx,cz,width,depth in samples:
            for j in range(52):
                a=TAU*j/52
                sa,ca=math.sin(a),math.cos(a)
                insert=1-.11*smooth(-11,-22,y)
                x=cx+width*insert*math.copysign(abs(ca)**.83,ca)
                # Spread the thenar, hypothenar and metacarpal pads across the coat.
                # The middle of the palm remains very slightly vaulted between them.
                sole=max(0,-sa)
                thenar=math.exp(-((x+15)/13)**2-((y-32)/22)**2)
                hypothenar=math.exp(-((x-16)/11)**2-((y-35)/23)**2)
                knuckles=math.exp(-((y-76)/13)**2)
                z=cz+depth*insert*math.copysign(abs(sa)**.72,sa)+.039*(x-cx)
                bottom=1.3-.0010*x*x-.96*thenar-.80*hypothenar-.76*knuckles
                contact=smooth(-9,20,y)*(1-smooth(82,95,y))*smooth(.34,.89,sole)
                z=z*(1-contact)+(bottom+1.4*(1-sole))*contact
                if pressed:
                    x+=math.copysign(.85*contact*(thenar+hypothenar),x)
                else:
                    z+=3.5+4.6*smooth(-9,67,y)+1.10*math.exp(-((y-47)/33)**2)
                    z+=1.45*sole*(1-.74*thenar-.70*hypothenar)*smooth(12,50,y)
                blush=0
                dorsal_shadow=0
                for i,(base,knuckle) in enumerate([(-6,-24),(-2,-5),(3,13),(8,27)]):
                    tip_y=DIGITS[list(DIGITS)[i]][1][1][1]
                    u=max(0,min(1,(y+2)/(tip_y+2)))
                    tendon_x=base*(1-u)+knuckle*u+1.2*math.sin(math.pi*u)
                    ridge=math.exp(-((x-tendon_x)/(4.0+.8*u))**2)*math.sin(math.pi*u)**1.25
                    z+=max(0,sa)*(.66,.94,1.08,.68)[i]*ridge
                    bump=math.exp(-((x-knuckle)/7.4)**2-((y-tip_y+2.5)/8.5)**2)
                    z+=max(0,sa)*(2.35,2.68,2.40,2.25)[i]*bump
                    blush+=1.12*bump
                    hollow=math.exp(-((x-knuckle+3.5)/4.2)**2-((y-tip_y+8)/6.5)**2)
                    dorsal_shadow+=.185*hollow+.033*ridge
                wrist_crease = math.exp(-((y+3-.005*x*x)/1.25)**2)+.5*math.exp(-((y-1-.006*x*x)/1.15)**2)
                z-=.40*wrist_crease*max(0,-sa)
                blush+=.22*wrist_crease*max(0,-sa)
                verts.append((x,y-.65*pressed*smooth(35,84,y),z))
                if not pressed:
                    # The lower sides are warmer and the dorsal ridges slightly more
                    # exposed. Keep this modulation in skin coordinates through Press.
                    side_value=1-.18*abs(ca)**2
                    veins=math.exp(-((x-(4+.16*y+2.2*math.sin(y*.07)))/1.5)**2)
                    veins*=math.exp(-((y-38)/27)**2)*max(0,sa)
                    warm_thumb=math.exp(-((x+21)/16)**2-((y-37)/24)**2)
                    rgb=skin_rgb((sa+1)*.5,blush+.12*math.cos(x*.13+y*.044)+.13*warm_thumb)*side_value
                    colors.append((rgb - veins*np.array([.026,.005,-.003]))*(1-max(0,sa)*dorsal_shadow))
        states.append(verts)
    return Surface("Palm",*states,rings_faces(len(samples),52),colors)


def relax_digits(surface):
    # Shape each finger past its knuckle. The ulnar fingers flex more, whereas
    # the index and middle glide. Each distal pad stays on the same contact plane.
    flex = (("Index", 3.8, 2.1, -1.2, 1.8, 3.5),
            ("Middle", 2.5, 1.1, .9, .4, 1.2),
            ("Ring", 6.0, 3.7, 1.5, -2.0, 5.1),
            ("Little", 7.9, 4.6, 1.6, -2.8, 6.3),
            ("Thumb", 3.1, 1.5, -.8, 4.4, 1.4))
    for pressed,verts in enumerate((surface.rest,surface.press)):
        x,y,z=verts.T.copy()
        delta=np.zeros_like(verts)
        for name,rest_rise,loaded_rise,knuckle_swing,tip_swing,curl in flex:
            radius,*poses=DIGITS[name]
            line=np.array(poses[pressed])
            axis_x=np.interp(y,line[:,1],line[:,0])
            across=np.clip((1.42-np.abs(x-axis_x)/radius)/.38,0,1)
            across=across*across*(3-2*across)
            u=np.clip((y-line[1,1])/(line[-1,1]-line[1,1]),0,1)
            end=u*u*(3-2*u)
            arch=np.sin(np.pi*np.minimum(1,u/.85))**1.5
            arch=np.where(u>=.85,0,arch)
            arch*=across
            delta[:,0]+=knuckle_swing*arch+tip_swing*end*across
            delta[:,1]-=curl*(.70 if pressed else 1)*end*across
            delta[:,2]+=(loaded_rise if pressed else rest_rise)*arch
        verts+=delta


def sleeve(cuff):
    # A separate, fine circular-knit band gathers the coarser tube, which continues
    # behind the wrist and clears the bottom of the camera throughout a long stroke.
    if cuff:
        rows=[(-33,27.2,15.0,.0),(-32.5,27.4,15.4,.0),(-31.5,27.7,15.7,0),
              (-29.5,27.1,15.4,0),(-23,26.3,14.5,0),(-17.7,25.6,14.1,0),
              (-16.7,25.6,14.2,0),(-16,25.7,14.7,0),(-15.7,24.7,14.1,0),(-17.0,23.1,12.4,0)]
        sides=128
    else:
        rows=[(-2000,50,41,.25),(-1993,50,41,.25),(-1510,50.1,40.7,.31),
              (-1120,49.6,40.1,.33),(-820,48.5,39,.39),(-655,47.2,38,.42),
              (-525,46,37,.45),(-519,46.2,37.1,.45),(-430,45,35,.45),(-316,43,32,.55),
              (-247,41.8,31,.55),(-191,39.0,27,.6),(-151,36.0,24,.8),(-116,34.5,21.5,.8),
              (-91,32.6,20.3,.55),(-74,31,18.7,.74),(-58,31,17.1,.8),
              (-49,30.2,17.8,.72),(-43,30,17.1,.75),(-39,29.6,17.4,1),
              (-36,30.2,18,1),(-34,29.2,16.4,.6),(-32,26.8,15.1,.1),(-31,26,14.5,.1)]
        # Add fabric samples around the wrist where the excess sleeve gathers.
        dims=np.array(rows)
        levels=sorted({row[0] for row in rows} | set(range(-168,-32,2)) | set(range(-298,-165,7)))
        rows=[(y,*(np.interp(y,dims[:,0],dims[:,k]) for k in (1,2,3))) for y in levels]
        sides=80
    states,colors=[],[]
    for pressed in (0,1):
        verts=[]
        for y,w,h,drape in rows:
            for j in range(sides):
                a=TAU*j/sides
                rib=math.cos(40*a+.05*(y+25))
                fold=drape*(1.24*math.cos(6*a-.045*y)+.55*math.sin(9*a+.062*y))
                # A long shallow side channel runs along the forearm. Short,
                # uneven diagonal rolls bunch up against the tighter cuff.
                channel=.75*math.cos(5*a-.008*y)+.41*math.cos(3*a+.035*y)
                seam=0
                if not cuff and y > -242:
                    for center,skew,phase,width,depth in (
                            (-44,4.1,-.4,3.0,2.4),(-58,7.4,1.1,3.8,2.9),
                            (-78,10.4,-.9,4.9,3.8),(-104,9.0,1.0,5.8,3.4),
                            (-141,12.0,-.3,7.3,3.0),(-189,14.0,1.5,8.9,2.1)):
                        roll=(y-center-skew*math.sin(a+.38+phase)-2.2*math.sin(2*a-phase))/width
                        gathering=.30+.70*(.5+.5*math.cos(a-1.20-phase))**.85
                        seam+=gathering*depth*(math.exp(-roll**2)-.67*math.exp(-((roll-.99)/.79)**2))
                amp=.44*rib+.90 if cuff else (fold+channel+seam)*smooth(-31,-38,y)
                x=.9+(w+amp)*math.cos(a)+15*smooth(-35,-525,y)
                z=19.3+(-y-19)*.055+(1-pressed)*(1.35+2.15*smooth(-425,-38,y))+(h+.70*amp)*math.sin(a)+.039*x
                verts.append((x,y+.26*math.cos(3*a),z))
                if not pressed:
                    if cuff:
                        pigment=np.array([.208,.240,.263])*(1+.13*rib+.018*math.sin(23*a-.72*y))
                    else:
                        # Heather yarn with offset paired stitches. Its fine value
                        # variation sits underneath the larger cast fabric folds.
                        wale=math.cos(22*a+.86*math.sin(1.06*y))
                        marl=.049*wale+.022*math.cos(31*a+.37*y)+.019*math.sin(7*a-.14*y)
                        pigment=np.array([.199,.234,.266])*(1+marl+.053*seam)
                    colors.append(pigment)
        states.append(verts)
    return Surface("Cuff" if cuff else "Sleeve",*states,rings_faces(len(rows),sides),colors,2)


def object_mesh(name,vertices,faces):
    me=bpy.data.meshes.new(name)
    me.from_pydata(vertices,[],faces)
    me.update()
    ob=bpy.data.objects.new(name,me)
    bpy.context.collection.objects.link(ob)
    return ob


def fused_skin(pieces):
    rest=np.concatenate([p.rest for p in pieces]); press=np.concatenate([p.press for p in pieces])
    colors=np.concatenate([p.colors for p in pieces]); faces=[];offset=0
    for p in pieces:
        faces.extend(np.array(p.faces)+offset)
        offset+=len(p.rest)
    obj=object_mesh("Skin volumes",rest,faces)
    union=obj.modifiers.new("Webbing between the metacarpals","REMESH")
    union.mode="VOXEL";union.voxel_size=.64;union.use_smooth_shade=True
    soften=obj.modifiers.new("Soften skin joins","SMOOTH")
    soften.factor=.68;soften.iterations=5
    context=bpy.context
    deps=context.evaluated_depsgraph_get()
    dense=bpy.data.meshes.new_from_object(obj.evaluated_get(deps),depsgraph=deps)
    bpy.data.objects.remove(obj,do_unlink=True)
    reduced=bpy.data.objects.new("Retopology",dense);context.collection.objects.link(reduced)
    dec=reduced.modifiers.new("Preserve joint silhouettes","DECIMATE")
    dec.ratio=min(1,6800/(2*len(dense.polygons)))
    reduced.modifiers.new("Triangles","TRIANGULATE")
    deps=context.evaluated_depsgraph_get()
    me=bpy.data.meshes.new_from_object(reduced.evaluated_get(deps),depsgraph=deps)
    me.calc_loop_triangles()
    bpy.data.objects.remove(reduced,do_unlink=True)
    # Transfer the pressed sculpt through the same topology, including skin webbing.
    # The barycentric attachment also keeps the pigmentation on the same piece of skin.
    tree=BVHTree.FromPolygons(rest,faces,all_triangles=True)
    positions=np.array([tuple(v.co) for v in me.vertices])
    delta=np.empty_like(positions);pigment=np.empty_like(positions)
    for i,v in enumerate(positions):
        closest,_,tri,_=tree.find_nearest(v)
        ids=faces[tri];a,b,c=rest[ids]
        ab,ac,ap=b-a,c-a,np.array(closest)-a
        d00,d01,d11=ab@ab,ab@ac,ac@ac
        denom=max(d00*d11-d01*d01,1e-12)
        u=(d11*(ab@ap)-d01*(ac@ap))/denom
        w=(d00*(ac@ap)-d01*(ab@ap))/denom
        bary=np.array([1-u-w,u,w])
        delta[i]=bary@(press[ids]-rest[ids])
        pigment[i]=bary@colors[ids]
    edges=np.array([edge.vertices[:] for edge in me.edges])
    a,b=np.r_[edges[:,0],edges[:,1]],np.r_[edges[:,1],edges[:,0]]
    count=np.bincount(a,minlength=len(positions))[:,None]
    for _ in range(2):
        neighbor=np.zeros_like(delta);np.add.at(neighbor,a,delta[b])
        delta=.7*delta+.3*neighbor/count
    # Boolean unions can leave isolated sub-voxel chips inside the webbing.
    neighbors=[[] for _ in positions]
    for first,last in edges:
        neighbors[first].append(last);neighbors[last].append(first)
    remaining=set(range(len(positions)));skin=[]
    while remaining:
        stack=[remaining.pop()];component=[]
        while stack:
            v=stack.pop();component.append(v)
            for n in neighbors[v]:
                if n in remaining:remaining.remove(n);stack.append(n)
        if len(component)>len(skin):skin=component
    skin.sort();remap=np.full(len(positions),-1,dtype=int);remap[skin]=np.arange(len(skin))
    triangles=remap[np.array([tri.vertices[:] for tri in me.loop_triangles])]
    triangles=triangles[np.all(triangles>=0,axis=1)]
    return Surface("Hand skin",positions[skin],(positions+delta)[skin],triangles,pigment[skin])


def cavity_pigment(body):
    # Bake short-range occlusion into the albedo. These broad creases remain legible
    # when the hand moves from direct sun into the shadow of a tree or campus tower.
    xyz,tri=body.rest,body.faces
    normals=np.zeros_like(xyz)
    fn=np.cross(xyz[tri[:,1]]-xyz[tri[:,0]],xyz[tri[:,2]]-xyz[tri[:,0]])
    for k in range(3):np.add.at(normals,tri[:,k],fn)
    normals/=np.maximum(1e-9,np.linalg.norm(normals,axis=1))[:,None]
    tree=BVHTree.FromPolygons(xyz,tri,all_triangles=True)
    count=24
    for i,(p,n) in enumerate(zip(xyz,normals)):
        n=Vector(n);start=Vector(p)+n*.30
        right=n.cross(X if abs(n.x)<.90 else Z).normalized();ahead=n.cross(right)
        blocked=0
        for k in range(count):
            u=(k+.5)/count;angle=k*2.39996323
            ray=right*(math.cos(angle)*math.sqrt(u))+ahead*(math.sin(angle)*math.sqrt(u))+n*math.sqrt(1-u)
            contact,_,_,dist=tree.ray_cast(start,ray,24.)
            if contact is not None:blocked+=1-smooth(2,24,dist)
        body.colors[i]*=1-.72*blocked/count


def tail_cup(piece):
    """Flex the phalanges around a crosswise tail and oppose the thumb."""
    if piece.mat == 2:
        return piece.rest
    xyz=piece.rest
    x,y,_=xyz.T
    def ease(q):
        q=np.clip(q,0,1)
        return q*q*(3-2*q)
    def turn(points,pivot,axis,degrees):
        v=points-pivot
        axis=np.asarray(axis,dtype=float)
        axis/=np.linalg.norm(axis)
        angle=np.deg2rad(degrees)[:,None]
        return pivot + v*np.cos(angle)+np.cross(axis,v)*np.sin(angle)+np.outer(v@axis,axis)*(1-np.cos(angle))
    # The middle fingers arc more deeply; the shorter little finger keeps a
    # looser distal joint. Soft weights span the skin webbing between fingers.
    settings={"Index":(-23,-49,-19,-5),"Middle":(-27,-51,-18,-1),
              "Ring":(-25,-47,-21,2),"Little":(-18,-37,-17,5)}
    names=list(settings)
    scores=[]
    for name in names:
        radius,joints,_=DIGITS[name]
        line=np.asarray(joints)
        center=np.interp(y,line[:,1],line[:,0])
        scores.append(-2.8*((x-center)/radius)**2)
    scores=np.array(scores)
    influence=np.exp(scores-scores.max(axis=0))
    influence/=influence.sum(axis=0)
    thumb_line=np.asarray(DIGITS["Thumb"][1])
    thumb_x=np.interp(y,thumb_line[:,1],thumb_line[:,0])
    thumb=(1-ease((np.abs(x-thumb_x)-8.4)/6.2))*(1-ease((y-82)/6))
    if piece.mat==1:
        digit=piece.name.split()[0]
        thumb=np.full(len(xyz),float(digit=="Thumb"))
        influence[:]=0
        if digit in names: influence[names.index(digit)]=1
    result=xyz.copy()
    for slot,name in enumerate(names):
        line=np.asarray(DIGITS[name][1])
        mcp,pip,dip,splay=settings[name]
        posed=xyz.copy()
        for j,angle,blend in ((3,dip,9),(2,pip,11),(1,mcp,16)):
            w=ease(.5+(y-line[j,1])/blend)
            posed=turn(posed,line[j],(1,0,0),angle*w)
        posed=turn(posed,line[1],(0,0,1),splay*ease((y-line[1,1]+8)/18))
        result+=(posed-xyz)*((1-thumb)*influence[slot])[:,None]
    line=np.asarray(DIGITS["Thumb"][1])
    posed=turn(xyz,line[3],(.95,.32,0),-21*ease((y-57)/12))
    w=ease((y-22)/26)
    posed=turn(posed,line[1],(.87,.49,0),-29*w)
    posed=turn(posed,line[1],(0,0,1),-19*w)
    result+=(posed-xyz)*thumb[:,None]
    return result


def contact_anchor(body, neutral, pressed, x, y):
    # Track the same underside triangle, in both pressure states.
    tree=BVHTree.FromPolygons(neutral,body.faces,all_triangles=True)
    hit,_,index,_=tree.ray_cast(Vector((x,y,-100)),Z)
    ids=body.faces[index]
    a,b,c=neutral[ids]
    uv=np.linalg.lstsq(np.column_stack((b-a,c-a)),np.asarray(hit)-a,rcond=None)[0]
    bary=np.array([1-uv.sum(),*uv])
    return np.asarray(hit),bary@pressed[ids]


def assemble():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    skin=[palm_surface()];nails=[]
    for name,spec in DIGITS.items():
        digit,nail=finger_surfaces(name,spec);skin.append(digit);nails.append(nail)
    body=fused_skin(skin)
    cavity_pigment(body)
    for piece in (body,*nails):
        relax_digits(piece)
    palm_neutral,origin=contact_anchor(body,body.rest,body.press,-1,53)
    pieces=[body,*nails,sleeve(False),sleeve(True)]
    curled=[tail_cup(piece) for piece in pieces]
    tail_neutral,tail_pressed=contact_anchor(body,curled[0],curled[0]+body.press-body.rest,-5,94)
    neutral=(np.concatenate([p.rest for p in pieces])-origin)*.001
    pressed=(np.concatenate([p.press for p in pieces])-origin)*.001
    faces=[];offset=0
    for p in pieces:
        faces.extend(np.array(p.faces)+offset);offset+=len(p.rest)
    hand=object_mesh("PettingHand",neutral,faces)
    for name,rough in (("Skin",.59),("Natural nail",.44),("Heather knit",.94)):
        mat=bpy.data.materials.new(name);mat.use_nodes=True
        bsdf=mat.node_tree.nodes.get("Principled BSDF")
        col=mat.node_tree.nodes.new("ShaderNodeVertexColor");col.layer_name="Pigment"
        mat.node_tree.links.new(col.outputs["Color"],bsdf.inputs["Base Color"])
        bsdf.inputs["Roughness"].default_value=rough
        hand.data.materials.append(mat)
    for poly in hand.data.polygons:poly.use_smooth=True
    ids=np.concatenate([np.full(len(p.faces),p.mat,dtype=np.int32) for p in pieces])
    hand.data.polygons.foreach_set("material_index",ids)
    rgba=np.ones((len(neutral),4),np.float32);rgba[:,:3]=np.concatenate([p.colors for p in pieces])
    pigment=hand.data.color_attributes.new("Pigment","BYTE_COLOR","POINT")
    pigment.data.foreach_set("color",rgba.ravel())
    hand.shape_key_add(name="Neutral")
    key=hand.shape_key_add(name="Press");key.data.foreach_set("co",pressed.astype(np.float32).ravel())
    key=hand.shape_key_add(name="TailCup")
    key.data.foreach_set("co",((np.concatenate(curled)-origin)*.001).astype(np.float32).ravel())
    hand["palmCenterNeutral"]=((palm_neutral-origin)*.001).astype(float).tolist()
    hand["palmCenterPressed"]=[0.,0.,0.]
    hand["palmWidth"]=float(2*max(row[3] for row in PALM))*.001
    hand["palmLength"]=.090
    hand["tailContactNeutral"]=((tail_neutral-origin)*.001).tolist()
    hand["tailContactPressed"]=((tail_pressed-origin)*.001).tolist()
    bpy.context.view_layer.objects.active=hand;hand.select_set(True)
    return hand


def save_blend(hand, path):
    path.parent.mkdir(parents=True,exist_ok=True)
    bpy.data.orphans_purge(do_recursive=True)
    hand.active_shape_key_index=1
    scene=bpy.context.scene
    scene.unit_settings.system="METRIC"
    # Frame the fingers and wrist when an artist opens the editable master.
    look=Vector((.0,-.012,.016))
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type!="VIEW_3D":continue
            view=area.spaces.active
            view.region_3d.view_distance=.34
            view.region_3d.view_location=look
            view.region_3d.view_rotation=Vector((-.11,.18,-.64)).to_track_quat("-Z","Y")
            view.region_3d.view_perspective="ORTHO"
            view.overlay.show_floor=False;view.overlay.show_axis_x=False;view.overlay.show_axis_y=False
            view.shading.color_type="VERTEX"
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(path),compress=True)


def preview(hand,folder):
    folder.mkdir(parents=True,exist_ok=True);scene=bpy.context.scene
    cam=bpy.data.cameras.new("Anatomy camera");ob=bpy.data.objects.new(cam.name,cam)
    scene.collection.objects.link(ob);scene.camera=ob
    cam.type="ORTHO";cam.ortho_scale=.255;cam.clip_start=.001
    scene.world=bpy.data.worlds.new("Sky");scene.world.use_nodes=True
    bg=scene.world.node_tree.nodes["Background"];bg.inputs["Color"].default_value=(.82,.87,1,1);bg.inputs["Strength"].default_value=.33
    light=bpy.data.lights.new("Window","AREA");light.energy=2.15;light.size=.17
    lamp=bpy.data.objects.new(light.name,light);scene.collection.objects.link(lamp)
    lamp.location=(-.16,-.02,.21);lamp.rotation_euler=(-lamp.location).to_track_quat("-Z","Y").to_euler()
    scene.render.engine="CYCLES";scene.cycles.samples=20;scene.render.film_transparent=True
    scene.render.resolution_x=500;scene.render.resolution_y=470;scene.render.resolution_percentage=100
    scene.render.image_settings.file_format="PNG";scene.render.image_settings.color_mode="RGBA"
    for tilt,view in (("back",(-.105,-.16,.46)),("side",(-.33,.07,.16))):
        look=Vector((.0,-.003,.014));ob.location=look+Vector(view)
        ob.rotation_euler=(look-ob.location).to_track_quat("-Z","Y").to_euler()
        for label,pressure,cup in (("neutral",0,0),("press",1,0),("tail-cup",.32,1)):
            hand.data.shape_keys.key_blocks["Press"].value=pressure
            hand.data.shape_keys.key_blocks["TailCup"].value=cup
            scene.render.filepath=str(folder/f"{tilt}-{label}.png")
            bpy.ops.render.render(write_still=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser();parser.add_argument("--output",type=Path,default=DEFAULT_OUT)
    parser.add_argument("--preview",type=Path)
    parser.add_argument("--blend",type=Path,help="also save the editable Blender master")
    args=parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    hand=assemble()
    args.output.parent.mkdir(parents=True,exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(args.output),export_format="GLB",use_selection=True,
                              export_yup=False,export_extras=True,export_animations=False,export_morph=True,
                              export_morph_normal=True,export_cameras=False,export_lights=False)
    print("Hand:",len(hand.data.vertices),"vertices,",len(hand.data.polygons),"triangles",list(hand.items()))
    if args.blend:save_blend(hand,args.blend)
    if args.preview:preview(hand,args.preview)
