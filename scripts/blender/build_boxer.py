# Builds the boxer character used by the 3D demos and the pad holder.
#
#   blender --background --python scripts/blender/build_boxer.py -- public/models/boxer.glb
#
# Needs Blender 4.2+ with the MPFB (MakeHuman) extension and the CC0 "MakeHuman system
# assets" pack installed. Everything it uses is CC0, so the exported model is free to ship.
# Body: muscular young male (MPFB macros) on a Mixamo-compatible rig, the "male_muscle"
# proxy mesh, a realistic skin, eyes, brows, lashes, short hair. Boxing shorts and boots
# are made here from the body's own surface (so they skin exactly like the body).
import bpy, bmesh, os, sys, math
from mathutils import Vector
from bl_ext.user_default.mpfb.services import HumanService, LocationService

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = os.path.abspath(argv[0] if argv else 'boxer.glb')
SKIN = argv[1] if len(argv) > 1 else 'young_african_male'
U = LocationService.get_user_data()
A = lambda kind, folder, f: folder + '/' + f  # MPFB finds assets by 'folder/file'

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)

info = HumanService._create_default_human_info_dict()
info['phenotype'].update({
    'gender': 1.0, 'age': 0.5, 'muscle': 1.0, 'weight': 0.6,
    'proportions': 0.9, 'height': 0.58,
    'race': {'african': 0.55, 'caucasian': 0.3, 'asian': 0.15},
})
# A fighter's build: big shoulders, chest, lats, arms and neck, lean waist.
BUILD = [
    ('torso-muscle-pectoral-incr', 0.8), ('torso-muscle-dorsi-incr', 0.9),
    ('torso-scale-horiz-incr', 0.25), ('torso-vshape-incr', 0.7),
    ('neck-scale-depth-incr', 0.5), ('neck-scale-horiz-incr', 0.45), ('measure-neck-circ-incr', 0.6),
    ('stomach-pregnant-decr', 0.5), ('stomach-tone-incr', 0.8),
]
for side in ('l', 'r'):
    BUILD += [
        (side + '-upperarm-muscle-incr', 0.9), (side + '-upperarm-shoulder-muscle-incr', 1.0),
        (side + '-upperarm-scale-horiz-incr', 0.3), (side + '-upperarm-scale-depth-incr', 0.3),
        (side + '-lowerarm-muscle-incr', 0.7), (side + '-lowerarm-scale-horiz-incr', 0.2),
        (side + '-upperleg-muscle-incr', 0.6), (side + '-lowerleg-muscle-incr', 0.6),
    ]
info['targets'] = [{'target': t, 'value': v} for t, v in BUILD]
info['rig'] = 'mixamo'
info['skin_mhmat'] = A('skins', SKIN, SKIN + '.mhmat')
info['skin_material_type'] = 'GAMEENGINE'
info['proxy'] = A('proxymeshes', 'male_muscle_13290', 'male_muscle_13290.proxy')
info['eyes'] = A('eyes', 'low-poly', 'low-poly.mhclo')
info['eyes_material_type'] = 'MAKESKIN'
info['eyebrows'] = A('eyebrows', 'eyebrow001', 'eyebrow001.mhclo')
info['eyelashes'] = A('eyelashes', 'eyelashes01', 'eyelashes01.mhclo')
info['hair'] = A('hair', 'short02', 'short02.mhclo')
settings = HumanService.get_default_deserialization_settings()
settings['subdiv_levels'] = 0
basemesh = HumanService.deserialize_from_dict(info, settings)
bpy.context.view_layer.update()

rig = basemesh.parent
objs = [o for o in bpy.data.objects if o.type == 'MESH' and o is not basemesh]
proxy = next(o for o in objs if 'male_muscle' in o.name)
print('OBJECTS', [(o.name, o.type, len(o.data.vertices)) for o in objs])

def bone_head(name):
    return rig.matrix_world @ rig.data.bones['mixamorig:' + name].head_local

knee, ankle = bone_head('LeftLeg').z, bone_head('LeftFoot').z
hips, spine1 = bone_head('Hips').z, bone_head('Spine1').z
crotch = hips - 0.09


def make_material(name, color, rough=0.5, sheen=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*color, 1.0)
    p.inputs['Roughness'].default_value = rough
    if sheen and 'Sheen Weight' in p.inputs:
        p.inputs['Sheen Weight'].default_value = sheen
    return m


def srgb(h):
    c = [((h >> s) & 255) / 255 for s in (16, 8, 0)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def shell(name, keep_face, push, mats, mat_of_face, cuts=()):
    """Copy the body, cut it along horizontal planes (clean hems), keep faces where
    keep_face(center), push out along normals."""
    ob = proxy.copy()
    ob.data = proxy.data.copy()
    ob.name = ob.data.name = name
    bpy.context.collection.objects.link(ob)
    for mod in list(ob.modifiers):
        if mod.type != 'ARMATURE':
            ob.modifiers.remove(mod)
    ob.data.materials.clear()
    for m in mats:
        ob.data.materials.append(m)
    mw = ob.matrix_world
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    inv = mw.inverted()
    for z in cuts:
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=inv @ Vector((0, 0, z)),
                               plane_no=(inv.to_3x3() @ Vector((0, 0, 1))).normalized(), dist=1e-5)
    bm.normal_update()
    dead = [f for f in bm.faces if not keep_face(mw @ f.calc_center_median())]
    bmesh.ops.delete(bm, geom=dead, context='FACES')
    bm.normal_update()
    for v in bm.verts:
        w = mw @ v.co
        v.co += v.normal * push(w)
    for f in bm.faces:
        f.material_index = mat_of_face(mw @ f.calc_center_median())
        f.smooth = True
    bm.to_mesh(ob.data)
    bm.free()
    sol = ob.modifiers.new('thickness', 'SOLIDIFY')
    sol.thickness = 0.004
    sol.offset = 1.0
    # keep the armature modifier last so the solidify is applied in rest pose on export
    arm = next(m for m in ob.modifiers if m.type == 'ARMATURE')
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_move_to_index(modifier=arm.name, index=len(ob.modifiers) - 1)
    return ob

# Boxing shorts: long and roomy, from just above the knee to above the navel; flare at the hem.
red = make_material('shorts', srgb(0xB00D24), rough=0.42)
band = make_material('waistband', srgb(0xF2F2F2), rough=0.4)
low = knee + 0.38 * (hips - knee)
waist = hips + 0.55 * (spine1 - hips)

def shorts_push(w):
    flare = max(0.0, min(1.0, (crotch - w.z) / max(0.01, crotch - low)))
    return 0.013 + 0.03 * flare

shell('shorts', lambda c: low < c.z < waist, shorts_push, [red, band],
      lambda c: 1 if c.z > waist - 0.055 else 0, cuts=(low, waist, waist - 0.055))

# High-top boxing boots up to mid-calf, white trim at the top.
black = make_material('boots', srgb(0x141416), rough=0.38)
trim = make_material('boot_trim', srgb(0xF2F2F2), rough=0.4)
top = ankle + 0.42 * (knee - ankle)
shell('boots', lambda c: c.z < top, lambda w: 0.007, [black, trim],
      lambda c: 1 if c.z > top - 0.018 else 0, cuts=(top, top - 0.018))

# Boxing gloves: padded fist + thumb + cuff, skinned 100% to the hand bone.
glove_red = make_material('glove', srgb(0xC8102E), rough=0.22)
glove_trim = make_material('glove_cuff', srgb(0xF2F2F2), rough=0.35)


def ellipsoid(bm, centre, axes, radii, segs=24, rings=16, mat=0):
    """Add an ellipsoid: axes = three orthonormal vectors, radii along each."""
    res = bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0)
    for v in res['verts']:
        p = v.co.copy()
        v.co = centre + axes[0] * (p.x * radii[0]) + axes[1] * (p.y * radii[1]) + axes[2] * (p.z * radii[2])
    for f in {f for v in res['verts'] for f in v.link_faces}:
        f.material_index = mat
        f.smooth = True


def cylinder(bm, a, b, r, segs=24, mat=0):
    d = b - a
    res = bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r, radius2=r * 1.05, depth=d.length)
    rot = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix()
    for v in res['verts']:
        v.co = (a + b) / 2 + rot @ v.co
    for f in {f for v in res['verts'] for f in v.link_faces}:
        f.material_index = mat
        f.smooth = True


for side in ('Left', 'Right'):
    wrist = bone_head(side + 'Hand')
    knuck = bone_head(side + 'HandMiddle1')
    elbow = bone_head(side + 'ForeArm')
    fwd_dir = (knuck - wrist).normalized()          # along the fist
    palm = Vector((0, 0, -1))                       # palm down in the rest pose
    across = fwd_dir.cross(palm).normalized()       # thumb side is roughly forward (-Y)
    if across.y > 0:
        across = -across
    bm = bmesh.new()
    ellipsoid(bm, wrist + fwd_dir * 0.075, (fwd_dir, across, palm), (0.088, 0.072, 0.07), mat=0)
    ellipsoid(bm, wrist + fwd_dir * 0.05 + across * 0.055 + palm * 0.012,
              (fwd_dir, across, palm), (0.055, 0.03, 0.03), segs=16, rings=10, mat=0)
    back = (wrist - elbow).normalized()
    cylinder(bm, wrist - back * 0.085, wrist + back * 0.005, 0.05, mat=1)
    me = bpy.data.meshes.new('glove_' + side[0])
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new('glove_' + side[0], me)
    bpy.context.collection.objects.link(ob)
    me.materials.append(glove_red)
    me.materials.append(glove_trim)
    vg = ob.vertex_groups.new(name='mixamorig:' + side + 'Hand')
    vg.add(list(range(len(me.vertices))), 1.0, 'REPLACE')
    ob.parent = rig
    ob.matrix_parent_inverse = rig.matrix_world.inverted()
    mod = ob.modifiers.new('Armature', 'ARMATURE')
    mod.object = rig

# Smooth the silhouette: one subdivision level on the body and kit (applied at export, before
# skinning, so the smooth mesh deforms with the rig). Eyes, brows, lashes and hair stay as they are.
for ob in bpy.data.objects:
    if ob.type != 'MESH' or ob is basemesh:
        continue
    if any(k in ob.name.lower() for k in ('eye', 'brow', 'lash', 'hair', 'teeth', 'tongue')):
        continue
    sub = ob.modifiers.new('Smooth', 'SUBSURF')
    sub.levels = 1
    sub.render_levels = 1
    sub.uv_smooth = 'PRESERVE_CORNERS'
    ob.modifiers.move(len(ob.modifiers) - 1, 0)

# Textures: 2048 keeps skin pores, lips and the face sharp on a 3x phone screen.
for img in bpy.data.images:
    if img.size[0] > 2048:
        img.scale(2048, int(2048 * img.size[1] / img.size[0]))

for o in bpy.data.objects:
    o.select_set(False)
for o in bpy.data.objects:
    if o is rig or (o.type == 'MESH' and o is not basemesh):
        o.select_set(True)
bpy.context.view_layer.objects.active = rig
rig.data.pose_position = 'REST'

bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', use_selection=True,
    export_apply=True, export_skins=True, export_animations=False,
    export_morph=False, export_image_format='AUTO', export_yup=True,
)
print('EXPORTED', OUT, os.path.getsize(OUT))
