"""Save the lawn residents as editable Blender scenes, with the same weights and clips as the web meshes."""
import base64
import math
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector


# The campus engine uses Y-up. Blender pose channels additionally use each bone's rest axes.
WEB_TO_BLENDER = Quaternion((1, 0, 0), math.pi / 2)
LABELS = {"cat": "Cat", "tuxedo": "Tuxedo", "calico": "Calico", "shiba": "Shiba Inu", "husky": "Siberian Husky", "corgi": "Welsh Corgi"}


def coat_attribute(mesh, name, srgb):
    attr = mesh.color_attributes.new(name, "BYTE_COLOR", "POINT")
    rgba = np.ones((len(srgb), 4), np.float32)
    rgba[:, :3] = srgb / 255
    attr.data.foreach_set("color_srgb", rgba.ravel())
    return attr


def material(name, rgb=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    if rgb is None:
        color = mat.node_tree.nodes.new("ShaderNodeVertexColor")
        mat.node_tree.links.new(color.outputs["Color"], shader.inputs["Base Color"])
        shader.inputs["Sheen Weight"].default_value = 0.28
        shader.inputs["Roughness"].default_value = 0.82
    else:
        mat.diffuse_color = (*rgb, 1)
        shader.inputs["Base Color"].default_value = mat.diffuse_color
        shader.inputs["Roughness"].default_value = 0.33
    return mat


def blender_groom(groom):
    flow = np.array(groom[:, [0, 2, 1]], dtype=float) / 127
    flow[:, 1] *= -1
    return flow


def coat_coordinates(mesh, groom, scale, long_coat):
    """Store bind-pose, flow-aligned UVs. A skinned shoulder carries its pattern as it turns."""
    pos = np.array([v.co[:] for v in mesh.vertices])
    normals = np.array([v.normal[:] for v in mesh.vertices])
    flow = blender_groom(groom)
    flow -= normals * np.sum(flow*normals, axis=1, keepdims=True)
    corners = np.array([face.vertices[:] for face in mesh.polygons])
    weights = np.abs(normals[:, [2, 1, 0]])**6
    weights /= np.maximum(weights.sum(axis=1, keepdims=True), 1e-8)
    # Match the packed WebGL texture in metres, retaining finer lateral filament spacing.
    frequency = 1 / (.0013 * math.sqrt(scale) * (232 + 68*long_coat))
    blend = []
    for tag, axes in (("XY",(0,1)), ("XZ",(0,2)), ("YZ",(1,2))):
        guides = flow[corners][:,:,axes]
        mean = guides.mean(axis=1)
        sector = np.arctan2(mean[:,1], mean[:,0]) * 8/math.pi
        lower = np.floor(sector)
        angle = np.arctan2(guides[:,:,1],guides[:,:,0]) * 8/math.pi
        distance = (angle-lower[:,None]+4) % 8 - 4
        f = np.clip((distance-.10)/.80,0,1)
        blend.append(f*f*(3-2*f))
        planar = pos[corners][:,:,axes] * frequency
        for label, index in (("A", lower), ("B", lower+1)):
            angle = (index % 8)*math.pi/8
            c, q = np.cos(angle)[:,None], np.sin(angle)[:,None]
            u, v = planar[:,:,0], planar[:,:,1]
            coords = np.stack([.91*(c*u+q*v), -1.13*(-q*u+c*v)], axis=-1)
            layer = mesh.uv_layers.new(name=f"Nap {tag} {label}")
            layer.uv.foreach_set("vector", np.ascontiguousarray(coords,np.float32).ravel())
    for name, values in (("Coat projections", weights[corners]), ("Nap blend", np.stack(blend,axis=-1))):
        field = mesh.attributes.new(name, "FLOAT_VECTOR", "CORNER")
        field.data.foreach_set("vector", np.ascontiguousarray(values,np.float32).ravel())
    mesh.uv_layers.active = mesh.uv_layers["Nap XY A"]


def coat_material(mesh, groom, scale, length, kind):
    long_coat = min(1,max(0,(length-.006)/.010))
    long_coat = long_coat*long_coat*(3-2*long_coat)
    coat_coordinates(mesh, groom, scale, long_coat)
    filename = "coat-short.webp" if kind == "cat" else "coat-double.webp"
    path = Path(__file__).resolve().parents[1] / "web" / "assets" / "pets" / filename
    image = bpy.data.images.load(str(path), check_existing=True)
    image.colorspace_settings.name = "Non-Color"
    image.alpha_mode = "CHANNEL_PACKED"
    image.pack()

    # A reusable image node group exposes luminance, fine relief and lock height as RGB.
    atlas = bpy.data.node_groups.new("Packed coat • " + kind, "ShaderNodeTree")
    atlas.interface.new_socket(name="UV", in_out="INPUT", socket_type="NodeSocketVector")
    atlas.interface.new_socket(name="Fibre, relief, locks", in_out="OUTPUT", socket_type="NodeSocketColor")
    def node(tree, typ, x, y, label=""):
        n = tree.nodes.new(typ)
        n.location = (x,y)
        n.label = label
        return n
    group_in = node(atlas,"NodeGroupInput",0,0)
    tex = node(atlas,"ShaderNodeTexImage",180,0,"Packed neutral fur")
    tex.image = image
    tex.extension = "REPEAT"
    split = node(atlas,"ShaderNodeSeparateColor",450,60)
    combine = node(atlas,"ShaderNodeCombineColor",650,0)
    group_out = node(atlas,"NodeGroupOutput",850,0)
    link = atlas.links.new
    link(group_in.outputs[0],tex.inputs["Vector"])
    link(tex.outputs["Color"],split.inputs[0])
    link(split.outputs["Red"],combine.inputs["Red"])
    link(split.outputs["Green"],combine.inputs["Green"])
    link(tex.outputs["Alpha"],combine.inputs["Blue"])
    link(combine.outputs[0],group_out.inputs[0])

    mat = bpy.data.materials.new("Laid coat • " + kind)
    mat.use_nodes = True
    tree = mat.node_tree
    shader = tree.nodes.get("Principled BSDF")
    shader.location = (900,120)
    tree.nodes.get("Material Output").location = (1220,120)
    link = tree.links.new
    controls = []
    for i, name in enumerate(("Coat projections", "Nap blend")):
        attr = node(tree,"ShaderNodeAttribute",-1210,680-220*i,name)
        attr.attribute_name = name
        channels = node(tree,"ShaderNodeSeparateXYZ",-970,680-220*i)
        link(attr.outputs["Vector"],channels.inputs[0])
        controls.append(channels.outputs)
    contributions = []
    for i, tag in enumerate(("XY","XZ","YZ")):
        y = 90 - 370*i
        mix = node(tree,"ShaderNodeMixRGB",-520,y,"Follow the groom on " + tag)
        link(controls[1][i], mix.inputs[0])
        for j, label in enumerate(("A","B")):
            uv = node(tree,"ShaderNodeUVMap",-1200,y-j*140)
            uv.uv_map = f"Nap {tag} {label}"
            sample = node(tree,"ShaderNodeGroup",-950,y-j*140)
            sample.node_tree = atlas
            link(uv.outputs["UV"],sample.inputs["UV"])
            link(sample.outputs[0],mix.inputs[j+1])
        part = node(tree,"ShaderNodeVectorMath",-310,y,"Surface weight")
        part.operation = "SCALE"
        link(mix.outputs["Color"],part.inputs[0])
        link(controls[0][i],part.inputs["Scale"])
        contributions.append(part.outputs[0])
    total = contributions[0]
    for i, part in enumerate(contributions[1:]):
        add = node(tree,"ShaderNodeVectorMath",-100+185*i,70-210*i)
        add.operation = "ADD"
        link(total,add.inputs[0]); link(part,add.inputs[1])
        total = add.outputs[0]
    def dot(label,y,weights):
        dot_node = node(tree,"ShaderNodeVectorMath",300,y,label)
        dot_node.operation = "DOT_PRODUCT"
        dot_node.inputs[1].default_value = weights
        link(total,dot_node.inputs[0])
        return dot_node.outputs["Value"]
    fibre = .84 + .14*long_coat
    lock = .32 + .17*long_coat - .69*fibre
    bright = dot("Fine hair and resting locks",225,(fibre,0,lock))
    bias = node(tree,"ShaderNodeMath",510,215,"Neutral midpoint")
    bias.operation = "ADD"
    bias.inputs[1].default_value = 1-.49*fibre-.48*lock
    link(bright,bias.inputs[0])
    color = node(tree,"ShaderNodeVertexColor",485,470,"Active Blender coat colours")
    tint = node(tree,"ShaderNodeVectorMath",700,350,"Preserve the coat markings")
    tint.operation = "SCALE"
    link(color.outputs["Color"],tint.inputs[0]); link(bias.outputs[0],tint.inputs["Scale"])
    link(tint.outputs[0],shader.inputs["Base Color"])
    bump = node(tree,"ShaderNodeBump",650,-110,"Fine resting pile")
    bump.inputs["Strength"].default_value=.65
    bump.inputs["Distance"].default_value=.0013*math.sqrt(scale)
    link(dot("Shaft and lock relief",-130,(0,.22,.13+.10*long_coat)),bump.inputs["Height"])
    link(bump.outputs["Normal"],shader.inputs["Normal"])
    shader.inputs["Sheen Weight"].default_value = .48
    shader.inputs["Sheen Roughness"].default_value = .66
    shader.inputs["Roughness"].default_value = .67
    anisotropy = shader.inputs.get("Anisotropic") or shader.inputs.get("Anisotropic IOR Level")
    anisotropy.default_value = .32
    tangent = node(tree,"ShaderNodeTangent",660,-370,"Longitudinal coat sheen")
    tangent.direction_type = "UV_MAP"
    tangent.uv_map = "Nap XY A"
    link(tangent.outputs["Tangent"],shader.inputs["Tangent"])
    return mat


def dorsal_material(body, kind, centre, radius):
    """Wrap the untiled shoulder-to-rump optical map onto the original rigged hide."""
    mesh = body.data
    tree = mesh.materials[0].node_tree
    shader = tree.nodes.get("Principled BSDF")
    micro = shader.inputs["Base Color"].links[0].from_socket
    pigment = next(node for node in tree.nodes if node.bl_idname == "ShaderNodeVertexColor").outputs["Color"]
    # Web +Z is Blender -Y. Web images sample their first row at V=0.
    xyz = np.array([(v.co.x,v.co.z,-v.co.y) for v in mesh.vertices])
    rib = (xyz-np.asarray(centre))/np.asarray(radius)
    angle = np.arctan2(rib[:,2],rib[:,1])
    uv = np.stack((.50-.43*rib[:,0], .50+.30*angle),axis=1)
    corners = np.array([loop.vertex_index for loop in mesh.loops])
    layer = mesh.uv_layers.new(name="Dorsal coat")
    layer.uv.foreach_set("vector",np.ascontiguousarray(uv[corners],np.float32).ravel())
    def fade(lo,hi,x):
        t = np.clip((x-lo)/(hi-lo),0,1)
        return 1.-t*t*(3.-2.*t)
    groups = {g.index:{"hips":1.,"spine":1.,"chest":1.,"neck":.46}.get(g.name,0.) for g in body.vertex_groups}
    torso = np.array([sum(g.weight*groups[g.group] for g in v.groups) for v in mesh.vertices])
    mask = torso*fade(.95,1.27,np.abs(rib[:,0]))*fade(1.36,1.72,np.abs(angle))
    field = mesh.attributes.new("Dorsal coverage","FLOAT","POINT")
    field.data.foreach_set("value", np.ascontiguousarray(mask,np.float32))

    def node(kind, xy, label):
        n = tree.nodes.new(kind)
        n.location = xy
        n.label = label
        return n
    link = tree.links.new
    uvnode = node("ShaderNodeUVMap",(-180,1160),"Shoulder to hip")
    uvnode.uv_map = layer.name
    tex = node("ShaderNodeTexImage",(20,1160),"Broad sheen and fine pile")
    path = Path(__file__).resolve().parents[1]/"web"/"assets"/"pets"/("saddle-cat.webp" if kind=="cat" else "saddle-dog.webp")
    image = bpy.data.images.load(str(path),check_existing=True)
    image.colorspace_settings.name = "Non-Color"
    image.pack()
    tex.image = image
    tex.extension = "EXTEND"
    link(uvnode.outputs[0],tex.inputs[0])
    contrast = node("ShaderNodeVectorMath",(250,1160),"Centre optical channels")
    contrast.operation = "SUBTRACT"
    contrast.inputs[1].default_value = (.5,.5,0)
    link(tex.outputs[0],contrast.inputs[0])
    weights = node("ShaderNodeMapRange",(210,735),"Dark and light coat response")
    weights.inputs["From Min"].default_value = .045
    weights.inputs["From Max"].default_value = .16
    weights.inputs["To Min"].default_value = 1.
    weights.inputs["To Max"].default_value = 0.
    weights.interpolation_type = "SMOOTHSTEP"
    link(pigment,weights.inputs["Value"])
    slope = node("ShaderNodeMixRGB",(440,840),"Broad and fine contrast")
    # Keep the optical contrast coefficients in their full floating-point range.
    slope.blend_type = "MIX"
    slope.inputs[1].default_value = (2.7,1.85,0,1)
    slope.inputs[2].default_value = (7.8,4.5,0,1)
    link(weights.outputs[0],slope.inputs[0])
    product = node("ShaderNodeVectorMath",(665,1120),"Photographic reflectance")
    product.operation = "DOT_PRODUCT"
    link(contrast.outputs[0],product.inputs[0]); link(slope.outputs[0],product.inputs[1])
    gain = node("ShaderNodeMath",(875,1110),"Restore linear reflectance")
    gain.operation = "POWER"
    gain.inputs[0].default_value = 2.
    link(product.outputs["Value"],gain.inputs[1])
    coat = node("ShaderNodeMixRGB",(1080,1010),"Tint the intact dorsal patch")
    coat.blend_type = "MULTIPLY"
    coat.inputs[0].default_value = 1.
    link(pigment,coat.inputs[1]); link(gain.outputs[0],coat.inputs[2])
    coverage = node("ShaderNodeAttribute",(850,750),"Torso mask")
    coverage.attribute_name = field.name
    merge = node("ShaderNodeMixRGB",(1300,850),"Blend into neck, limbs and tail")
    link(coverage.outputs["Fac"],merge.inputs[0]); link(micro,merge.inputs[1]); link(coat.outputs[0],merge.inputs[2])
    link(merge.outputs[0],shader.inputs["Base Color"])
    shader.inputs["Sheen Weight"].default_value = .20


def face(arm, anchors, coat, cat):
    def attach(obj, bone):
        # Input coordinates are relative to the bone head in the undeformed model frame.
        rest = arm.data.bones[bone]
        obj.location += rest.head_local
        matrix = obj.matrix_basis.copy()
        matrix.translation = obj.location
        obj.parent, obj.parent_type, obj.parent_bone = arm, "BONE", bone
        obj.matrix_parent_inverse = (rest.matrix_local @ Matrix.Translation((0, rest.length, 0))).inverted()
        obj.matrix_basis = matrix

    def linear(hex_value):
        cs = (int(hex_value[i:i + 2], 16) / 255 for i in (1, 3, 5))
        return tuple(c / 12.92 if c < 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in cs)

    def finish(name, rgb, rough):
        mat = material(name, rgb)
        mat.node_tree.nodes.get("Principled BSDF").inputs["Roughness"].default_value = rough
        return mat

    # Use the exact per-coat UV samples from the web rig, including each
    # eye's distinct highlights and the pigment at the edge of the lids.
    def image(key,w,h):
        encoded = anchors[key][coat["name"]]
        pixels = np.frombuffer(base64.b64decode(encoded), dtype=np.uint8).reshape((h,w,3))/255
        rgba = np.ones((h,w,4),np.float32)
        rgba[:,:,:3] = np.where(pixels<=.04045,pixels/12.92,((pixels+.055)/1.055)**2.4)
        im = bpy.data.images.new(key + " • " + coat["name"], width=w, height=h, alpha=True)
        im.pixels.foreach_set(rgba.ravel())
        im.pack()
        return im
    optics = image("optics",64,128)

    def textured(name, rough, im=optics):
        mat = finish(name,(1,1,1),rough)
        tree = mat.node_tree
        tex = tree.nodes.new("ShaderNodeTexImage")
        tex.image = im
        shade = tree.nodes.new("ShaderNodeVertexColor")
        shade.layer_name = "Occlusion"
        mix = tree.nodes.new("ShaderNodeMixRGB")
        mix.blend_type = "MULTIPLY"
        mix.inputs[0].default_value = 1
        tree.links.new(tex.outputs["Color"],mix.inputs[1])
        tree.links.new(shade.outputs["Color"],mix.inputs[2])
        tree.links.new(mix.outputs[0],tree.nodes.get("Principled BSDF").inputs["Base Color"])
        return mat

    iris = textured("Cornea",.39,image("irises",128,80))
    node = iris.node_tree.nodes.get("Principled BSDF")
    node.inputs["Specular IOR Level"].default_value = .065
    node.inputs["Coat Weight"].default_value = .04
    node.inputs["Coat Roughness"].default_value = .31
    lip = finish("Lip margin",linear("#705145" if cat else "#48352f"),.89)
    fade = lip.node_tree.nodes.new("ShaderNodeVertexColor")
    fade.layer_name = "Lip fade"
    lip.node_tree.links.new(fade.outputs["Alpha"],lip.node_tree.nodes.get("Principled BSDF").inputs["Alpha"])
    materials = dict(iris=iris,lid=textured("Lid margin",.79),nose=textured("Nose leather",.66),lip=lip)
    for piece in anchors["sculpt"]:
        verts = np.asarray(piece["position"]).reshape(-1,3)
        tris = np.asarray(piece["index"]).reshape(-1,3)
        mesh = bpy.data.meshes.new(piece["name"])
        mesh.from_pydata([WEB_TO_BLENDER @ Vector(v) for v in verts], [], tris.tolist())
        mesh.update()
        obj = bpy.data.objects.new(piece["name"],mesh)
        bpy.context.scene.collection.objects.link(obj)
        mesh.materials.append(materials[piece["material"]])
        for poly in mesh.polygons:
            poly.use_smooth = True
        if "uv" in piece:
            layer = mesh.uv_layers.new(name="Face atlas")
            uv = np.array(piece["uv"]).reshape(-1,2)
            layer.uv.foreach_set("vector", np.ascontiguousarray(uv[tris.ravel()], np.float32).ravel())
        if "shade" in piece:
            field = mesh.color_attributes.new("Occlusion", "FLOAT_COLOR", "POINT")
            rgba = np.ones((len(verts),4),np.float32)
            rgba[:,:3] = np.asarray(piece["shade"])[:,None]
            field.data.foreach_set("color", rgba.ravel())
        if "opacity" in piece:
            field = mesh.color_attributes.new("Lip fade", "FLOAT_COLOR", "POINT")
            rgba = np.ones((len(verts),4),np.float32)
            rgba[:,3] = piece["opacity"]
            field.data.foreach_set("color", rgba.ravel())
        obj.location = WEB_TO_BLENDER @ Vector(piece["at"])
        attach(obj,"head")
    if anchors.get("whiskers"):
        curve = bpy.data.curves.new("Whiskers", "CURVE")
        curve.dimensions = "3D"
        curve.bevel_depth = 0.00036
        for line in anchors["whiskers"]:
            line = [p for i, p in enumerate(line) if not i or p != line[i-1]]
            spline = curve.splines.new("POLY")
            spline.points.add(len(line)-1)
            for i, p in enumerate(line):
                spline.points[i].co = (*(WEB_TO_BLENDER @ Vector(p)), 1)
                spline.points[i].radius = 1 - 0.8*i/(len(line)-1)
        obj = bpy.data.objects.new("Whiskers", curve)
        bpy.context.scene.collection.objects.link(obj)
        curve.materials.append(material("Whiskers", (0.82, 0.79, 0.72)))
        attach(obj, "head")


def action_library(scene, arm, rig, clips):
    anim = arm.animation_data_create()
    track = anim.nla_tracks.new()
    track.name = "Campus animations"
    axes = {b.name: b.matrix_local.to_quaternion().inverted() @ WEB_TO_BLENDER for b in arm.data.bones}
    scene.render.fps = 24
    actions = {}
    for name, clip in clips.items():
        samples = clip["samples"]
        length = clip["duration"] * scene.render.fps
        act = bpy.data.actions.new(scene.name + " • " + name)
        anim.action = act
        for i, pose in enumerate(samples):
            frame = 1 + length*i/(len(samples)-1)
            for bone, rotation in pose.q.items():
                pb = arm.pose.bones[bone]
                local = axes[bone] @ rotation @ axes[bone].inverted()
                local.make_compatible(pb.rotation_quaternion)
                pb.rotation_quaternion = local
                pb.keyframe_insert("rotation_quaternion", frame=frame, group=bone)
            hips = arm.pose.bones["hips"]
            hips.location = axes["hips"] @ (pose.hips * rig.an.sp["scale"])
            hips.keyframe_insert("location", frame=frame, group="hips")
        slot = anim.action_slot
        for layer in act.layers:
            for strip in layer.strips:
                for channel in strip.channelbag(slot).fcurves:
                    for key in channel.keyframe_points:
                        key.interpolation = "LINEAR"
        anim.action = None
        actions[name] = (act, slot)
    sequence = [(c, c, False) for c in ("stand", "walk", "trot", "stand") if c in actions]
    for rest in ("sit", "loaf", "lie", "sleep"):
        if rest in actions:
            rise = "rise_" + rest
            sequence.extend([("settle_" + rest, rise, True), (rest, rest, False), (rise, rise, False)])
    first = 1
    for label, name, reverse in sequence:
        act, slot = actions[name]
        strip = track.strips.new(label, first, act)
        strip.action_slot = slot
        strip.repeat = 3 if name in ("walk", "trot") else 1
        strip.use_reverse = reverse
        strip.extrapolation = "NOTHING"
        scene.timeline_markers.new(label, frame=first)
        first = math.ceil(strip.frame_end)
    scene.frame_start, scene.frame_end = 1, first - 1
    scene.frame_set(1)


def guard_hairs(body, arm, coats, amount, groom, length):
    """Scatter tapered guard hairs on the coat. Barycentric weights keep the roots on the moving skin."""
    mesh = body.data
    verts = np.array([v.co[:] for v in mesh.vertices])
    normals = np.array([v.normal[:] for v in mesh.vertices])
    groom = blender_groom(groom)
    triangles = np.array([p.vertices[:] for p in mesh.polygons])
    a, b, c = verts[triangles].transpose(1, 0, 2)
    area = np.linalg.norm(np.cross(b-a, c-a), axis=1) / 2
    rng = np.random.default_rng(42)
    n = min(32500, int(area.sum() * 185000))
    ids = triangles[rng.choice(len(area), n, p=area / area.sum())]
    u, v = rng.random((2, n))
    u = np.sqrt(u)
    bary = np.stack([1-u, u*(1-v), u*v], axis=1)
    strength = (bary * amount[ids]).sum(axis=1)
    keep = strength > 0.1
    ids, bary, strength = ids[keep], bary[keep], strength[keep, None]
    def at_root(values):
        return np.einsum("ij,ijk->ik", bary, values[ids])
    def unit(vectors):
        return vectors / np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-9)
    root, normal, flow = at_root(verts), unit(at_root(normals)), at_root(groom)
    flow = unit(flow - normal*np.sum(normal*flow,axis=1,keepdims=True))
    spread = unit(np.cross(normal, flow))
    size = length * strength * rng.uniform(0.7, 1.2, size=(len(ids), 1))
    long_coat = min(1,max(0,(length-.006)/.010))
    lift = .42+.17*long_coat
    down = np.array((0.,0.,-1.))
    lay = flow + .20*long_coat*(down-normal*np.sum(normal*down,axis=1,keepdims=True))
    # Softly staggered primary hairs with a finer secondary layer.
    lay += spread * rng.normal(0,.10,(len(ids),1))
    size *= .91 + .33 * (rng.random((len(ids),1))>.71)
    spread *= np.minimum(size*.020,.00024)
    mid = root + (normal*.46*lift + lay*.50)*size
    tip = root + (normal*.67*lift + lay*1.52)*size
    points = np.stack([root-spread, root+spread, mid+spread*0.65, mid-spread*0.65, tip], axis=1)
    # Cross(normal, flow) points across the lock. Wind the ribbons towards
    # the outside so their front faces receive the same light as the skin.
    faces = np.arange(len(ids))[:, None, None]*5 + np.array([[0,2,1],[0,3,2],[3,4,2]])
    hair_mesh = bpy.data.meshes.new("Guard hairs")
    hair_mesh.from_pydata(points.reshape(-1,3).tolist(), [], faces.reshape(-1,3).tolist())
    hair_mesh.update()
    hair = bpy.data.objects.new("Guard hairs", hair_mesh)
    bpy.context.scene.collection.objects.link(hair)
    hair.parent = arm
    # The thin ribbons keep the colour of their root; the underlying skin supplies the dense optical pile.
    hair_mesh.materials.append(material("Fine guard hairs"))
    hair_mesh.normals_split_custom_set_from_vertices(np.repeat(normal,5,axis=0).tolist())
    hair_mesh.polygons.foreach_set("use_smooth", np.ones(len(hair_mesh.polygons),dtype=bool))
    for coat, rgb in coats.items():
        coat_attribute(hair_mesh, coat, np.repeat(at_root(rgb), 5, axis=0))
    hair_mesh.color_attributes.active_color = hair_mesh.color_attributes[next(iter(coats))]
    bone_weights = np.zeros((len(verts),len(body.vertex_groups)))
    for vertex in mesh.vertices:
        for item in vertex.groups:
            bone_weights[vertex.index, item.group] = item.weight
    weights = np.rint(at_root(bone_weights)*255).astype(np.uint8)
    for group in body.vertex_groups:
        mapped = hair.vertex_groups.new(name=group.name)
        column = weights[:,group.index]
        for level in np.unique(column):
            if level:
                indices = np.flatnonzero(column == level)[:,None]*5 + np.arange(5)
                mapped.add(indices.ravel().tolist(), level / 255, "REPLACE")
    mod = hair.modifiers.new("Follow the coat", "ARMATURE")
    mod.object = arm


def studio_lighting(scene, body):
    studio = bpy.data.collections.new("Preview studio")
    scene.collection.children.link(studio)
    # Frame the evaluated (posed) tail and ears. In particular, the husky
    # lifts its plume much higher in the first action than in the bind pose.
    bpy.context.view_layer.update()
    posed = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
    corners = [Vector(p) for p in posed.bound_box]
    target = sum(corners, Vector()) / 8
    width = max(p.x for p in corners) - min(p.x for p in corners)
    height = max(p.z for p in corners) - min(p.z for p in corners)
    camera_data = bpy.data.cameras.new("Portrait")
    camera_data.type = "ORTHO"
    camera_data.ortho_scale = max(1.15 * width, 1.92 * height)
    camera = bpy.data.objects.new("Portrait camera", camera_data)
    studio.objects.link(camera)
    camera.location = target + Vector((.75, -1.2, .23)) * width * 2
    camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = camera
    key = bpy.data.lights.new("Softbox", "AREA")
    key.energy = 81 * width ** 2
    key.shape, key.size = "DISK", width * 1.9
    lamp = bpy.data.objects.new("Softbox", key)
    studio.objects.link(lamp)
    lamp.location = target + Vector((1.4, -1.5, 2.4)) * width
    lamp.rotation_euler = (target - lamp.location).to_track_quat("-Z", "Y").to_euler()
    rim = bpy.data.lights.new("Fur edge light", "AREA")
    rim.shape, rim.size = "DISK", 1.33 * width
    rim.energy = 41 * width ** 2
    rim.color = (1.,.88,.72)
    fill = bpy.data.objects.new("Fur edge light", rim)
    studio.objects.link(fill)
    fill.location = target + Vector((-.67,1.8,1.4)) * width
    fill.rotation_euler = (target - fill.location).to_track_quat("-Z", "Y").to_euler()
    scene.world = bpy.data.worlds.new("Daylight studio")
    scene.world.use_nodes = True
    env = scene.world.node_tree.nodes.get("Background")
    env.inputs["Color"].default_value = (0.82, 0.86, 0.88, 1)
    env.inputs["Strength"].default_value = .55
    scene.view_settings.look = "AgX - Medium High Contrast"
    bpy.ops.mesh.primitive_plane_add(size=width * 200)
    plane = bpy.context.object
    plane.name = "Studio floor"
    plane.location.z = -0.001
    plane.data.materials.append(material("Warm grey floor", (0.41, 0.44, 0.39)))
    for col in list(plane.users_collection):
        col.objects.unlink(plane)
    studio.objects.link(plane)
    studio.hide_select = True
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 20
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 1000, 680
    scene.render.resolution_percentage = 100


def pigment_material(mesh, registration, path):
    # This eighth UV channel is independent of the six anisotropic hair
    # projections and the dorsal relief, so all three survive skinning.
    uv = mesh.uv_layers.new(name="Coat markings")
    corners = np.array([loop.vertex_index for loop in mesh.loops])
    coords = registration[corners,:2].copy()
    coords[:,1] = 1 - coords[:,1]
    uv.uv.foreach_set("vector",np.ascontiguousarray(coords,np.float32).ravel())
    mask = mesh.attributes.new("Marking coverage","FLOAT","POINT")
    mask.data.foreach_set("value", np.ascontiguousarray(registration[:,2]*.91,np.float32))
    tree = mesh.materials[0].node_tree
    pigment = next(n for n in tree.nodes if n.bl_idname=="ShaderNodeVertexColor").outputs["Color"]
    links = [l.to_socket for l in pigment.links]
    def node(kind, x, y, label):
        n = tree.nodes.new(kind)
        n.location = (x,y)
        n.label = label
        return n
    source = node("ShaderNodeUVMap",-850,1260,"Painted coat projections")
    source.uv_map = uv.name
    tex = node("ShaderNodeTexImage",-625,1260,"Face and flank markings")
    tex.image = bpy.data.images.load(str(path),check_existing=True)
    if not tex.image.packed_file:
        tex.image.pack()
    tex.extension = "EXTEND"
    blend = node("ShaderNodeAttribute",-640,1500,"Hide seams at nape and ears")
    blend.attribute_name = mask.name
    mix = node("ShaderNodeMixRGB",-282,1350,"Preserve root tint around the eyes")
    tree.links.new(source.outputs[0],tex.inputs[0])
    tree.links.new(blend.outputs["Fac"],mix.inputs[0])
    tree.links.new(pigment,mix.inputs[1])
    tree.links.new(tex.outputs[0],mix.inputs[2])
    for dst in links:
        tree.links.new(mix.outputs[0],dst)


def save_species(directory, name, arm, body, coats, rig, clips, anchors, palette, fur, groom, body_center, body_radius, markings, path):
    # The three cats share a rest skeleton but not their faces or markings.
    # Give each look its own editable scene and animation track.
    master = bpy.context.scene
    for i, (coat, colors) in enumerate(coats.items()):
        scene = bpy.data.scenes.new(LABELS[coat if i else name])
        scene.world = master.world.copy() if master.world else None
        skeleton, skin = arm.copy(), body.copy()
        skeleton.data, skin.data = arm.data.copy(), body.data.copy()
        skin.parent = skeleton
        skin.modifiers["Skin"].object = skeleton
        for obj in (skeleton, skin):
            scene.collection.objects.link(obj)
        bpy.context.window.scene = scene
        save_resident(directory, coat if i else name, skeleton, skin, {coat:colors}, rig, clips,
                      anchors, palette, fur, groom, body_center, body_radius, markings[coat], path)
        bpy.context.window.scene = master


def save_resident(directory, name, arm, body, coats, rig, clips, anchors, palette, fur, groom, body_center, body_radius, registration, path):
    scene = bpy.context.scene
    body.name = scene.name + " • coat"
    arm.name = scene.name + " • armature"
    coat = next(iter(coats))
    body.data.materials.append(coat_material(body.data,groom,rig.an.sp["scale"],rig.an.sp["fur"],rig.an.sp["kind"]))
    dorsal_material(body,rig.an.sp["kind"],body_center,body_radius)
    pigment_material(body.data, registration, path)
    for color, values in coats.items():
        coat_attribute(body.data, color, values)
    body.data.color_attributes.active_color = body.data.color_attributes[coat]
    body.data.color_attributes.render_color_index = body.data.color_attributes.find(coat)
    guard_hairs(body, arm, coats, fur, groom, rig.an.sp["fur"])
    face(arm, anchors, palette[coat], rig.an.sp["kind"] == "cat")
    action_library(scene, arm, rig, clips)
    studio_lighting(scene, body)
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.data.libraries.write(str(Path(directory) / (name + ".blend")), {scene}, compress=True)


def assemble(directory, path, species):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    blank = bpy.context.scene
    scenes = []
    residents = [resident for name in species for resident in ((name,"tuxedo","calico") if name=="cat" else (name,))]
    for name in residents:
        with bpy.data.libraries.load(str(Path(directory) / (name + ".blend")), link=False) as (_, dst):
            dst.scenes = [LABELS[name]]
        scenes.extend(dst.scenes)
    # Share identical packed images across all six scenes.
    coat_images = {}
    for image in list(bpy.data.images):
        filename = Path(image.filepath).name
        if filename not in ("coat-short.webp","coat-double.webp","saddle-cat.webp","saddle-dog.webp","resident-coats.webp"):
            continue
        if filename in coat_images:
            image.user_remap(coat_images[filename])
            bpy.data.images.remove(image)
        else:
            coat_images[filename] = image
    bpy.context.window.scene = scenes[0]
    bpy.data.scenes.remove(blank)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type != "VIEW_3D":
                continue
            space = area.spaces.active
            space.overlay.show_overlays = False
            space.shading.type = "MATERIAL"
            space.shading.color_type = "VERTEX"
            space.shading.show_shadows = True
            space.region_3d.view_rotation = Vector((-0.43, 1, -0.21)).to_track_quat("-Z", "Y")
            space.region_3d.view_distance = 1.46
            space.region_3d.view_location = (0.09, 0, 0.24)
            space.region_3d.view_perspective = "CAMERA"
    # Keep the coats visible on opening, even in Solid mode. Face pieces use the same viewport colour mode.
    for scene in scenes:
        for obj in scene.objects:
            if obj.type == "MESH" and not obj.data.color_attributes and obj.active_material:
                c = np.array(obj.active_material.diffuse_color[:3])
                s = np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)
                coat_attribute(obj.data, "Tint", np.tile(s*255, (len(obj.data.vertices),1)))
    bpy.context.preferences.filepaths.save_version = 0
    destination = Path(path).resolve()
    destination.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(destination), compress=True)
