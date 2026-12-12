"""Bake two original, metre-scale Nordmann fir sprays from needles and twigs.
Run Blender --background --python tools/build_christmas_fir.py to rebuild the campus atlas.
The base of each spray is at the bottom, the terminal bud at the top.
"""
import math
import random
from pathlib import Path

import bpy
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
verts, faces, colors = [], [], []
rng = random.Random(1856)


def face(points, shades):
    start = len(verts)
    verts.extend(points)
    faces.append(tuple(range(start, len(verts))))
    colors.extend(shades)


def stem(start, end, radius):
    axis = (end - start).normalized()
    side = axis.cross(Vector((0, 0, 1))).normalized()
    upper = axis.cross(side).normalized()
    for i in range(5):
        a, b = i*math.tau/5, (i+1)*math.tau/5
        a = radius*(math.cos(a)*side + math.sin(a)*upper)
        b = radius*(math.cos(b)*side + math.sin(b)*upper)
        shade = (.071,.043,.018,1)
        face((start+a,start+b,end+.60*b,end+.60*a),[shade]*4)


def needle(start, direction, length, halfwidth, green):
    axis = direction.normalized()
    side = axis.cross(Vector((0,0,1))).normalized()*halfwidth
    normal = side.cross(axis).normalized()
    middle = start+axis*(length*.54)+normal*length*.035
    end = start+axis*length-normal*length*.045
    left, right = middle-side, middle+side
    midrib = middle+normal*halfwidth*.50
    dark = (green*.27,green*.68,green*.42,1)
    lit = (green*.40,green,green*.52,1)
    tip = (green*.64,green*1.14,green*.53,1)
    face((start,left,midrib),(dark,lit,lit))
    face((left,end,midrib),(lit,tip,lit))
    face((start,midrib,right),(dark,lit,dark))
    face((midrib,end,right),(lit,tip,dark))


def shoot(start, end, adult):
    stem(start,end,.009 if adult else .0038)
    axis = (end-start).normalized()
    across = axis.cross(Vector((0,0,1))).normalized()
    count = max(9,round((end-start).length*93))
    for i in range(count):
        t = (i+rng.random()*.5)/count
        base = start.lerp(end,t)
        for sign in (-1,1):
            extension = .061+.045*math.sin(math.pi*(t*.78+.12))
            if adult: extension *= 1.06
            pitch = rng.uniform(.055,.48)
            direction = sign*across*rng.uniform(.8,1.10)+axis*rng.uniform(.35,.78)+Vector((0,0,pitch))
            shade = rng.uniform(.11,.24)*(1+.24*t)
            needle(base,direction,extension*rng.uniform(.81,1.2),rng.uniform(.0039,.0063),shade)
        if i%2==0:
            needle(base,axis*.70+across*rng.uniform(-.75,.75)+Vector((0,0,.82)),
                   extension*.72,.0048,rng.uniform(.14,.23))


for col in range(2):
    ox = (col-.5)*1.0
    length = .82 if col==0 else .76
    def leader(t):
        return Vector((ox+.023*math.sin(t*4+col)*t,-.46+length*t,.025*math.sin(t*2.5)))
    for j in range(7):
        shoot(leader(j/7),leader((j+1)/7),False)
    for i in range(10):
        t = .07+i*.083
        for sign in (-1,1):
            f=t+rng.uniform(-.025,.022)
            origin = leader(f)
            length_side = (.24 if col==0 else .27)*math.sin(math.pi*(f*.78+.16))*(1-.49*f)
            tip = origin+Vector((sign*length_side*rng.uniform(.88,1.13),length_side*rng.uniform(.66,1.04),rng.uniform(-.032,.048)))
            middle = origin.lerp(tip,.55);middle.y-=.019;middle.z+=.019
            shoot(origin,middle,True);shoot(middle,tip,True)
            if i<7:
                branch = origin.lerp(tip,.59)
                shoot(branch,branch+Vector((sign*length_side*.48,length_side*.15,.026)),False)

mesh=bpy.data.meshes.new("Needled fir sprays")
mesh.from_pydata(verts,[],faces);mesh.update()
obj=bpy.data.objects.new(mesh.name,mesh);bpy.context.scene.collection.objects.link(obj)
pigment=mesh.color_attributes.new("Needle","FLOAT_COLOR","POINT")
pigment.data.foreach_set("color",[v for c in colors for v in c])
mat=bpy.data.materials.new("Silver fir needles");mat.use_nodes=True
bsdf=mat.node_tree.nodes.get("Principled BSDF")
attr=mat.node_tree.nodes.new("ShaderNodeVertexColor");attr.layer_name="Needle"
mat.node_tree.links.new(attr.outputs["Color"],bsdf.inputs["Base Color"])
bsdf.inputs["Roughness"].default_value=.76
mesh.materials.append(mat)
scene=bpy.context.scene
scene.world=bpy.data.worlds.new("Diffuse sky");scene.world.use_nodes=True
scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value=.76
light=bpy.data.lights.new("Clouded sun","AREA");light.energy=47;light.shape="DISK";light.size=1.6
lamp=bpy.data.objects.new(light.name,light);scene.collection.objects.link(lamp)
lamp.location=(-.9,1.2,1.8);lamp.rotation_euler=(-lamp.location).to_track_quat("-Z","Y").to_euler()
camera=bpy.data.cameras.new("Sprigs");view=bpy.data.objects.new(camera.name,camera)
scene.collection.objects.link(view);scene.camera=view
view.location=(0,0,2.4);camera.type="ORTHO";camera.ortho_scale=2.0
scene.render.engine="CYCLES";scene.cycles.samples=16
scene.render.resolution_x=1024;scene.render.resolution_y=512;scene.render.resolution_percentage=100
scene.render.film_transparent=True;scene.render.image_settings.file_format="PNG";scene.render.image_settings.color_mode="RGBA"
scene.view_settings.view_transform="Standard"
out=Path(__file__).resolve().parents[1]/"web/assets/winter/fir-sprays.png"
out.parent.mkdir(exist_ok=True,parents=True);scene.render.filepath=str(out)
bpy.ops.render.render(write_still=True)
