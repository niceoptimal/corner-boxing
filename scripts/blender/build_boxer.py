# Builds the fighter used by the 3D demos and the pad holder (one model, two looks).
#
#   node scripts/blender/build.mjs            (runs this, then compresses: see that file)
#
# or by hand:
#   blender --background --python scripts/blender/build_boxer.py -- raw.glb
#
# Needs Blender 5.x with the MPFB (MakeHuman) extension and the CC0 "MakeHuman system assets"
# pack installed. Everything it uses is CC0, so the exported model is free to ship.
#
# What it makes, all skinned to one Mixamo-style rig:
#   body     the fighter (hands, feet and hips are cut away: they are always inside the gloves,
#            boots and shorts, so they can never poke through). Morphs: blink, effort, partner.
#   eyes / brows / lashes
#   kit      cloth-simulated boxing shorts + laced boots. UVs point into a colour palette that is
#            drawn at runtime, so one mesh serves every kit colour in one draw call.
#   glove_L/R, mitt_L/R, mittface_L/R   boxing gloves and curved focus mitts with cuffs
#   skin_partner          a placeholder triangle that only carries the pad holder's skin texture
# Ambient occlusion is baked into vertex colours.
import bpy, bmesh, os, sys, math
import numpy as np
from mathutils import Vector, Matrix
from mathutils.kdtree import KDTree
from mathutils.bvhtree import BVHTree
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from muscles import Relief
from bl_ext.user_default.mpfb.services import HumanService, LocationService, TargetService

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = os.path.abspath(argv[0] if argv else 'boxer_raw.glb')
TEX = 2048
MPFB_TARGETS = LocationService.get_mpfb_data('targets')

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
scene = bpy.context.scene

# --------------------------------------------------------------------------------------------
# The human
# --------------------------------------------------------------------------------------------
info = HumanService._create_default_human_info_dict()
info['phenotype'].update({
    'gender': 1.0, 'age': 0.5, 'muscle': 1.0, 'weight': 0.55,
    'proportions': 0.85, 'height': 0.55,
    'race': {'african': 0.5, 'caucasian': 0.35, 'asian': 0.15},
})
BUILD = [
    ('torso-muscle-pectoral-incr', 0.6), ('torso-muscle-dorsi-incr', 0.55),
    ('torso-scale-horiz-incr', 0.15), ('torso-vshape-incr', 0.3), ('torso-scale-depth-incr', 0.15),
    ('neck-scale-depth-incr', 0.35), ('neck-scale-horiz-incr', 0.3), ('measure-neck-circ-incr', 0.35),
    ('stomach-pregnant-decr', 0.35), ('stomach-tone-incr', 1.0),
    # face: square jaw, strong cheekbones and brow, a nose that has been hit before
    ('head-oval', 0.35), ('head-scale-horiz-incr', 0.10), ('head-scale-depth-incr', 0.15), ('forehead-scale-vert-decr', 0.55), ('forehead-temple-decr', 0.2),
    ('chin-width-incr', 0.35), ('chin-bones-incr', 0.4), ('chin-prominent-incr', 0.25),
    ('nose-width2-incr', 0.35), ('nose-hump-incr', 0.15), ('forehead-nubian-incr', 0.2),
    ('mouth-scale-horiz-incr', 0.15),
]
for side in ('l', 'r'):
    BUILD += [
        (side + '-upperarm-muscle-incr', 0.7), (side + '-upperarm-shoulder-muscle-incr', 0.7),
        (side + '-upperarm-scale-horiz-incr', 0.1), (side + '-upperarm-scale-depth-incr', 0.1),
        (side + '-lowerarm-muscle-incr', 0.6), (side + '-lowerarm-scale-horiz-incr', 0.1),
        (side + '-upperleg-muscle-incr', 0.5), (side + '-lowerleg-muscle-incr', 0.6),
        (side + '-cheek-bones-incr', 0.2), (side + '-eye-scale-incr', 0.12),
    ]
info['targets'] = [{'target': t, 'value': v} for t, v in BUILD]
info['rig'] = 'mixamo'
info['skin_mhmat'] = 'skins/young_african_male/young_african_male.mhmat'
info['skin_material_type'] = 'GAMEENGINE'
info['proxy'] = 'proxymeshes/male_muscle_13290/male_muscle_13290.proxy'
info['eyes'] = 'eyes/low-poly/low-poly.mhclo'
info['eyes_material_type'] = 'MAKESKIN'
info['eyebrows'] = 'eyebrows/eyebrow001/eyebrow001.mhclo'
info['eyelashes'] = 'eyelashes/eyelashes01/eyelashes01.mhclo'
settings = HumanService.get_default_deserialization_settings()
settings['subdiv_levels'] = 0
base = HumanService.deserialize_from_dict(info, settings)
bpy.context.view_layer.update()
rig = base.parent
find = lambda k: next(o for o in bpy.data.objects if o.type == 'MESH' and o is not base and k in o.name)
body, brows, lashes, eyes = find('male_muscle'), find('eyebrow'), find('eyelash'), find('low-poly')


def co(ob):
    a = np.empty(len(ob.data.vertices) * 3, np.float32)
    ob.data.vertices.foreach_get('co', a)
    a = a.reshape(-1, 3)
    m = np.array(ob.matrix_world)
    return a @ m[:3, :3].T + m[:3, 3]


# Expressions and the pad holder's different face, captured as offsets. MPFB refits every part
# (brows, lashes, eyes) to the changed head, so they all stay glued together.
def capture(targets):
    keys = []
    for path, w in targets:
        n = 'tmp_' + os.path.basename(path)
        TargetService.load_target(base, os.path.join(MPFB_TARGETS, *(path + '.target.gz').split('/')), weight=w, name=n)
        keys.append(n)
    HumanService.refit(base)
    bpy.context.view_layer.update()
    r = {o.name: co(o) for o in (body, brows, lashes, eyes)}
    for k in keys:
        base.data.shape_keys.key_blocks[k].value = 0.0
    HumanService.refit(base)
    bpy.context.view_layer.update()
    return r


EX = 'expression/units/caucasian/'
REST = {o.name: co(o) for o in (body, brows, lashes, eyes)}
BLINK = capture([(EX + 'eye-left-closure', 1.0), (EX + 'eye-right-closure', 1.0)])
EFFORT = capture([(EX + 'eyebrows-left-down', 0.8), (EX + 'eyebrows-right-down', 0.8), (EX + 'mouth-compression', 0.6),
                  (EX + 'eye-left-slit', 0.35), (EX + 'eye-right-slit', 0.35), (EX + 'nose-compression', 0.5)])
PARTNER = capture([('head/head-age-incr', 0.5), ('head/head-fat-incr', 0.45), (EX + 'mouth-corner-puller', 0.22), (EX + 'eyebrows-left-up', 0.12), ('head/head-round', 0.3), ('nose/nose-width1-incr', 0.5),
                   ('nose/nose-scale-vert-incr', 0.35), ('chin/chin-height-incr', 0.3), ('chin/chin-cleft-incr', 0.4),
                   ('forehead/forehead-scale-vert-incr', 0.4), ('mouth/mouth-lowerlip-volume-incr', 0.3),
                   ('eyes/l-eye-bag-incr', 0.4), ('eyes/r-eye-bag-incr', 0.4), ('neck/neck-scale-horiz-incr', 0.3)])



# One smooth subdivision of the body, applied to every captured shape alike, so limbs have round
# outlines in close-up. (The shorts and boots stay light: the triangles go where the form is.)
def subdivide_body(shapes):
    if body.data.shape_keys:
        body.shape_key_clear()
    mw = np.array(body.matrix_world.inverted())
    for mod in list(body.modifiers):
        body.modifiers.remove(mod)
    body.modifiers.new('s', 'SUBSURF').levels = 1
    res, mesh = [], None
    for a in shapes:
        body.data.vertices.foreach_set('co', (a @ mw[:3, :3].T + mw[:3, 3]).astype(np.float32).ravel())
        body.data.update()
        bpy.context.view_layer.update()
        dg = bpy.context.evaluated_depsgraph_get()
        me = bpy.data.meshes.new_from_object(body.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
        c = np.empty(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get('co', c)
        w_ = np.array(body.matrix_world)
        res.append(c.reshape(-1, 3) @ w_[:3, :3].T + w_[:3, 3])
        mesh = mesh or me
    body.modifiers.clear()
    body.data = mesh
    return res


SHAPES = (REST, BLINK, EFFORT, PARTNER)
for d, a in zip(SHAPES, subdivide_body([d[body.name] for d in SHAPES])):
    d[body.name] = a

P = {b.name.replace('mixamorig:', ''): np.array(rig.matrix_world @ b.head_local) for b in rig.data.bones}
V = REST[body.name].copy()
print('HEIGHT', V[:, 2].max() - V[:, 2].min())


def unit(a):
    a = np.asarray(a, float)
    return a / (np.linalg.norm(a) or 1)


def smoothstep(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def edges_of(me):
    e = np.empty(len(me.edges) * 2, np.int64)
    me.edges.foreach_get('vertices', e)
    return e.reshape(-1, 2)


def face_edges(faces):
    e = np.array([(f[i], f[(i + 1) % len(f)]) for f in faces for i in range(len(f))])
    return np.unique(np.sort(e, axis=1), axis=0)


def lap_smooth(x, e, it, lam=0.5, mask=None):
    """Laplacian smoothing of any per-vertex array over edges e."""
    n = len(x)
    deg = np.bincount(e.ravel(), minlength=n).astype(float)
    deg[deg == 0] = 1
    x = x.astype(float).copy()
    for _ in range(it):
        s = np.zeros_like(x)
        np.add.at(s, e[:, 0], x[e[:, 1]])
        np.add.at(s, e[:, 1], x[e[:, 0]])
        d = s / (deg[:, None] if x.ndim > 1 else deg) - x
        if mask is not None:
            d *= mask[:, None] if x.ndim > 1 else mask
        x += lam * d
    return x


# Muscle definition: push detail away from its own smoothed surface (an unsharp mask on the
# geometry), on the torso and limbs only.
E = edges_of(body.data)
low = lap_smooth(V, E, 90)
fine = lap_smooth(V, E, 6)
z = V[:, 2]
neck_z = P['Neck'][2]
keep = (1 - smoothstep(neck_z - 0.03, neck_z + 0.04, z)) * smoothstep(0.16, 0.24, z)
keep *= 1 - smoothstep(0.0, 0.06, np.maximum(0, np.abs(V[:, 0]) - 0.57))
V += (fine - low) * (0.55 * keep)[:, None]
NRM = np.empty(len(V) * 3, np.float32)
body.data.vertices.foreach_get('normal', NRM)
NRM = NRM.reshape(-1, 3)
POLYS = [tuple(p.vertices) for p in body.data.polygons]

# --------------------------------------------------------------------------------------------
# Skeleton: drop fingers, add eyes, twist helpers and marker bones
# --------------------------------------------------------------------------------------------
HAND = {}
for s, sx in (('Left', 1), ('Right', -1)):
    f = unit(P[s + 'Hand'] - P[s + 'ForeArm'])
    a = P[s + 'HandThumb1'] - P[s + 'HandPinky1']
    palm = unit(np.cross(f, a) * sx)
    across = unit(np.cross(palm, f))
    if across @ a < 0:
        across = -across
    HAND[s] = dict(w=P[s + 'Hand'], f=f, palm=palm, thumb=across)

bpy.context.view_layer.objects.active = rig
rig.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
eb = rig.data.edit_bones
rinv = rig.matrix_world.inverted()
FINGERS = ('Thumb', 'Index', 'Middle', 'Ring', 'Pinky')
for b in list(eb):
    if any(k in b.name for k in FINGERS):
        eb.remove(b)


def add_bone(name, parent, head, tail):
    b = eb.new('mixamorig:' + name)
    b.head, b.tail = rinv @ Vector(head), rinv @ Vector(tail)
    b.parent = eb['mixamorig:' + parent]
    b.use_deform = True


eye_v = REST[eyes.name]
EYE = {'Left': eye_v[eye_v[:, 0] > 0].mean(0), 'Right': eye_v[eye_v[:, 0] < 0].mean(0)}
for s in ('Left', 'Right'):
    add_bone(s + 'Eye', 'Head', EYE[s], EYE[s] + np.array([0, -0.03, 0]))
    for seg, nxt in (('Arm', 'ForeArm'), ('ForeArm', 'Hand')):
        for i in (1, 2):
            add_bone(f'{s}{seg}Twist{i}', s + seg, P[s + seg], P[s + seg] * 0.7 + P[s + nxt] * 0.3)
    h = HAND[s]
    add_bone(s + 'Palm', s + 'Hand', h['w'] + h['palm'] * 0.1, h['w'] + h['palm'] * 0.12)
    add_bone(s + 'Grip', s + 'Hand', h['w'] + h['f'] * 0.1, h['w'] + h['f'] * 0.12)
bpy.ops.object.mode_set(mode='OBJECT')
BONES = [b.name.replace('mixamorig:', '') for b in rig.data.bones]
BI = {n: i for i, n in enumerate(BONES)}


# --------------------------------------------------------------------------------------------
# Weights as arrays
# --------------------------------------------------------------------------------------------
def read_weights(ob, n):
    W = np.zeros((n, len(BONES)))
    names = {}
    for g in ob.vertex_groups:
        k = g.name.replace('mixamorig:', '')
        if any(f in k for f in FINGERS):
            k = k.split('Hand')[0] + 'Hand'
        names[g.index] = BI.get(k)
    for v in ob.data.vertices:
        for g in v.groups:
            b = names.get(g.group)
            if b is not None:
                W[v.index, b] += g.weight
    s = W.sum(1, keepdims=True)
    s[s == 0] = 1
    return W / s


def split_twist(W, pos):
    """Spread each arm bone's weight over its twist helpers along its length."""
    W = W.copy()
    for s in ('Left', 'Right'):
        for seg, nxt in (('Arm', 'ForeArm'), ('ForeArm', 'Hand')):
            a, b = P[s + seg], P[s + nxt]
            t = np.clip(((pos - a) @ (b - a)) / ((b - a) @ (b - a)), 0, 1)
            t = smoothstep(0.02, 0.9, t) if seg == 'Arm' else smoothstep(0.1, 0.95, t)
            w = W[:, BI[s + seg]].copy()
            W[:, BI[s + seg]] = w * np.clip(1 - 2 * t, 0, 1)
            W[:, BI[f'{s}{seg}Twist1']] = w * (1 - np.abs(2 * t - 1))
            W[:, BI[f'{s}{seg}Twist2']] = w * np.clip(2 * t - 1, 0, 1)
    return W


W_BODY = read_weights(body, len(V))
kd = KDTree(len(V))
for i, p in enumerate(V):
    kd.insert(p, i)
kd.balance()


def weights_from_body(pos, k=10):
    W = np.zeros((len(pos), len(BONES)))
    for i, p in enumerate(pos):
        for _, j, d in kd.find_n(p, k):
            W[i] += W_BODY[j] / (d + 0.004)
    return W / W.sum(1, keepdims=True)


# Anatomical relief on the game mesh, plus a four-times-finer copy carrying everything for the bakes.
def vertex_normals(pos, polys):
    n = np.zeros_like(pos)
    for f in polys:
        a = np.cross(pos[f[1]] - pos[f[0]], pos[f[2]] - pos[f[0]]) + (np.cross(pos[f[2]] - pos[f[0]], pos[f[3]] - pos[f[0]]) if len(f) > 3 else 0)
        for i in f:
            n[i] += a
    return n / np.maximum(1e-12, np.linalg.norm(n, axis=1, keepdims=True))


W_ARM = W_BODY[:, [BI[a + b] for a in ('Left', 'Right') for b in ('Arm', 'ForeArm', 'Hand')]].sum(1)
relief = Relief(V, POLYS, W_ARM, P, HAND['Left']['palm'], HAND['Left']['thumb'], EYE['Left'])
hi = bpy.data.objects.new('hi', body.data.copy())
scene.collection.objects.link(hi)
if hi.data.shape_keys:
    hi.shape_key_clear()
hi.data.vertices.foreach_set('co', V.astype(np.float32).ravel())
sub = hi.modifiers.new('s', 'SUBSURF')
sub.levels = sub.render_levels = 1
bpy.context.view_layer.update()
hm = bpy.data.meshes.new_from_object(hi.evaluated_get(bpy.context.evaluated_depsgraph_get()))
hi.modifiers.clear()
hi.data = hm


def relax(d, e, n, keep_):
    """Soften the field a little and take out part of its average, so limbs gain form, not girth."""
    d = lap_smooth(d, e, n, 0.5)
    return d - keep_ * lap_smooth(d, e, 40 * max(1, n), 0.5)


HV = np.empty(len(hm.vertices) * 3, np.float32)
hm.vertices.foreach_get('co', HV)
HV = HV.reshape(-1, 3).astype(float)
HN = np.empty(len(HV) * 3, np.float32)
hm.vertices.foreach_get('normal', HN)
HN = HN.reshape(-1, 3)
HE = edges_of(hm)
GAIN = 1.0
hd_ = lap_smooth(relief.field(HV, HN, True), HE, 3, 0.5) * GAIN
HV = HV + HN * hd_[:, None]
hm.vertices.foreach_set('co', HV.astype(np.float32).ravel())
hm.update()
NRM = vertex_normals(V, POLYS)
V = V + NRM * (lap_smooth(relief.field(V, NRM), E, 2, 0.4) * GAIN)[:, None]
NRM = vertex_normals(V, POLYS)


def finish_object(ob, W):
    """Write weights (best 4), parent to the rig."""
    ob.vertex_groups.clear()
    order = np.argsort(-W, axis=1)[:, :4]
    groups = {}
    for i in range(len(W)):
        tot = W[i, order[i]].sum()
        for b in order[i]:
            w = W[i, b] / tot
            if w > 0.004:
                if b not in groups:
                    groups[b] = ob.vertex_groups.new(name='mixamorig:' + BONES[b])
                groups[b].add([i], float(w), 'REPLACE')
    for m in list(ob.modifiers):
        ob.modifiers.remove(m)
    ob.parent = rig
    ob.matrix_parent_inverse = rig.matrix_world.inverted()
    ob.matrix_basis = Matrix.Identity(4)
    m = ob.modifiers.new('Armature', 'ARMATURE')
    m.object = rig


def new_object(name, verts, faces, uvs=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(map(int, f)) for f in faces])
    if uvs is not None:
        lay = me.uv_layers.new(name='UVMap')
        li = np.empty(len(me.loops), np.int64)
        me.loops.foreach_get('vertex_index', li)
        lay.data.foreach_set('uv', np.asarray(uvs, np.float32)[li].ravel())
    for p in me.polygons:
        p.use_smooth = True
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    return ob


def mesh_arrays(ob):
    bpy.context.view_layer.update()
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
    me = ev.to_mesh()
    v = np.array([(ob.matrix_world @ x.co)[:] for x in me.vertices])
    f = [tuple(p.vertices) for p in me.polygons]
    ev.to_mesh_clear()
    return v, f


def cleaned(v, faces):
    """Drop unused vertices."""
    used = np.unique(np.concatenate([np.array(f) for f in faces]))
    remap = -np.ones(len(v), np.int64)
    remap[used] = np.arange(len(used))
    return np.asarray(v)[used], [tuple(remap[list(f)]) for f in faces]


def outward(v, faces):
    """Consistent outward-facing winding (vertex order is kept)."""
    bm = bmesh.new()
    add_faces(bm, v, faces)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.verts.index_update()
    r = np.array([x.co[:] for x in bm.verts]), [tuple(x.index for x in f.verts) for f in bm.faces]
    bm.free()
    return r


def add_faces(bm, v, faces):
    xs = [bm.verts.new(p) for p in v]
    for f in faces:
        try:
            bm.faces.new([xs[i] for i in f])
        except ValueError:  # duplicate or collapsed
            pass


def decimated(v, faces, ratio):
    ob = new_object('tmp_dec', v, faces)
    ob.modifiers.new('d', 'DECIMATE').ratio = ratio
    r = mesh_arrays(ob)
    bpy.data.objects.remove(ob, do_unlink=True)
    return r


def voxel(v, faces, size, smooth=0):
    """Fuse overlapping shapes into one clean surface."""
    ob = new_object('tmp_vox', v, faces)
    m = ob.modifiers.new('r', 'REMESH')
    m.mode = 'VOXEL'
    m.voxel_size = size
    v, f = mesh_arrays(ob)
    bpy.data.objects.remove(ob, do_unlink=True)
    if smooth:  # Taubin: smooth without shrinking
        e = face_edges(f)
        for _ in range(smooth):
            v = lap_smooth(v, e, 1, 0.6)
            v = lap_smooth(v, e, 1, -0.62)
    return v, f


def ellipsoid(c, axes, r, segs=32, rings=20):
    v, f = [], []
    for i in range(rings + 1):
        t = math.pi * i / rings
        for j in range(segs):
            p = 2 * math.pi * j / segs
            q = (math.sin(t) * math.cos(p) * r[0], math.sin(t) * math.sin(p) * r[1], math.cos(t) * r[2])
            v.append(np.asarray(c, float) + q[0] * axes[0] + q[1] * axes[1] + q[2] * axes[2])
    for i in range(rings):
        for j in range(segs):
            a, b = i * segs + j, i * segs + (j + 1) % segs
            f.append((a, a + segs, b + segs, b))
    return np.array(v), f


def merge(parts):
    vs, fs, n = [], [], 0
    for v, f in parts:
        vs.append(v)
        fs += [tuple(i + n for i in x) for x in f]
        n += len(v)
    return np.concatenate(vs), fs


# Kit atlas (drawn by kitTexture() in src/three/textures.ts): the lower half holds 16 palette
# cells, the upper half the waistband lettering.
PAL = {n: i for i, n in enumerate(['shorts', 'trim', 'boots', 'bootTrim', 'sole', 'lace', 'glove', 'gloveTrim', 'mittBack', 'mittTrim', 'strap'])}


def pal(name):
    return ((PAL[name] + 0.5) / 16, 0.25)


if "--look" in argv:
    body.data.vertices.foreach_set("co", V.astype(np.float32).ravel()) if not body.data.shape_keys else None
    bpy.ops.wm.save_as_mainfile(filepath=OUT + ".blend")
    sys.exit()

# --------------------------------------------------------------------------------------------
# Shorts: a lofted garment, then a real cloth simulation for the folds
# --------------------------------------------------------------------------------------------
hips_z, knee_z = P['Hips'][2], P['LeftLeg'][2]
WAIST, HEM, BAND = hips_z + 0.085, knee_z + 0.115, 0.046
torso = np.abs(V[:, 0]) < 0.34
ctr = V[(np.abs(z - hips_z) < 0.03) & torso].mean(0)


def slice_radius(zz, c, sel, n, half=0.014):
    """Largest body radius per direction around c at height zz (0 = front, 90 deg = +x)."""
    q = V[sel & (np.abs(V[:, 2] - zz) < half)]
    th = np.degrees(np.arctan2(q[:, 0] - c[0], -(q[:, 1] - c[1])))
    r = np.hypot(q[:, 0] - c[0], q[:, 1] - c[1])
    out = np.zeros(n)
    for i in range(n):
        m = np.abs((th - 360 * i / n + 180) % 360 - 180) < 14
        out[i] = r[m].max() if m.any() else 0
    good = np.where(out > 0)[0]
    out = np.interp(np.arange(n), good, out[good], period=n)
    return np.convolve(np.concatenate([out[-2:], out, out[:2]]), np.ones(5) / 5, 'valid')


NC = 88  # columns round the hips
HALF = NC // 2
INS = 20  # extra inseam columns per leg
crotch_z = hips_z - 0.155
rows_up = np.concatenate([np.linspace(WAIST, WAIST - BAND, 5), np.linspace(WAIST - BAND, crotch_z, 17)[1:]])
rows_dn = np.linspace(crotch_z, HEM, 24)[1:]
last = len(rows_up) - 1
NR = last + len(rows_dn)
sv, sid, col_of, row_of = [], {}, [], []


def put(key, p, col, row):
    sid[key] = len(sv)
    sv.append(p)
    col_of.append(col)
    row_of.append(row)


for r, zz in enumerate(rows_up):
    R = slice_radius(max(zz, hips_z - 0.11), ctr, torso, NC)
    ease_ = 0.005 + 0.024 * smoothstep(WAIST - BAND, WAIST - BAND - 0.12, zz)
    for j in range(NC):
        t = 2 * math.pi * j / NC
        put(('p', r, j), np.array([ctr[0] + math.sin(t) * (R[j] + ease_), ctr[1] - math.cos(t) * (R[j] + ease_), zz]), j, r)
fr, bk = sv[sid[('p', last, 0)]], sv[sid[('p', last, HALF)]]
for k in range(1, INS + 1):  # crotch seam, back centre -> front centre
    t = k / (INS + 1)
    q = bk * (1 - t) + fr * t
    put(('c', k), np.array([0, q[1], crotch_z - 0.012 * math.sin(math.pi * t)]), NC, last)
n2 = HALF + 1 + INS


def top_id(s, k):
    if k > HALF:
        return sid[('c', k - HALF)]
    return sid[('p', last, k if s == 'L' else (NC - k) % NC)]


for s, sx in (('L', 1), ('R', -1)):
    hip, kn = P['LeftUpLeg'], P['LeftLeg']
    leg_sel = (V[:, 0] * sx > 0.005) & torso
    for r, zz in enumerate(rows_dn):
        t_leg = (hip[2] - zz) / (hip[2] - kn[2])
        c = hip * (1 - t_leg) + kn * t_leg
        c = np.array([c[0] * sx, c[1], zz])
        R = slice_radius(zz, c, leg_sel, 96, 0.016)
        R = np.append(R, R[0])
        down = (crotch_z - zz) / (crotch_z - HEM)
        loose = 0.02 + 0.028 * down
        bl = smoothstep(0, 0.35, down)
        for k in range(n2):
            # 0..HALF go round the outside (front -> back), the rest return along the inseam
            ang = math.pi * k / HALF if k <= HALF else math.pi + math.pi * (k - HALF) / (INS + 1)
            deg = math.degrees(ang) if sx > 0 else (360 - math.degrees(ang)) % 360
            rr = np.interp(deg / 360 * 96, np.arange(97), R) + loose
            leg = np.array([c[0] + sx * math.sin(ang) * rr, c[1] - math.cos(ang) * rr, zz])
            top = sv[top_id(s, k)]
            q = np.array([top[0], top[1], zz]) * (1 - bl) + leg * bl
            q[0] = sx * max(0.006 + 0.01 * down, q[0] * sx)
            put((s, r, k), q, (k if s == 'L' else (NC - k) % NC) if k <= HALF else NC, last + 1 + r)
sf = []
for r in range(last):
    for j in range(NC):
        j2 = (j + 1) % NC
        sf.append((sid[('p', r, j)], sid[('p', r, j2)], sid[('p', r + 1, j2)], sid[('p', r + 1, j)]))
for s in ('L', 'R'):
    for r in range(len(rows_dn)):
        for k in range(n2):
            k2 = (k + 1) % n2
            a, b = (top_id(s, k), top_id(s, k2)) if r == 0 else (sid[(s, r - 1, k)], sid[(s, r - 1, k2)])
            sf.append((a, b, sid[(s, r, k2)], sid[(s, r, k)]))
sv, sf = outward(np.array(sv), sf)
f0 = sf[0]  # front face must look to -y
if np.cross(sv[f0[1]] - sv[f0[0]], sv[f0[2]] - sv[f0[0]])[1] > 0:
    sf = [tuple(reversed(f)) for f in sf]

col = new_object('collider', V, POLYS)
col.modifiers.new('c', 'COLLISION')
col.collision.thickness_outer = 0.006
col.collision.cloth_friction = 6
sim = new_object('shorts_sim', sv, sf)
pin = sim.vertex_groups.new(name='pin')
pin.add([i for i in range(len(sv)) if row_of[i] <= 4], 1.0, 'REPLACE')
cl = sim.modifiers.new('cloth', 'CLOTH')
st = cl.settings
st.quality = 10
st.mass = 0.22
st.tension_stiffness = st.compression_stiffness = 18
st.shear_stiffness = 6
st.bending_stiffness = 0.35
st.tension_damping = st.compression_damping = 8
st.air_damping = 2
st.vertex_group_mass = 'pin'
st.shrink_min = -0.07  # a little more cloth than body: this is where the folds come from
cl.collision_settings.distance_min = 0.004
cl.collision_settings.collision_quality = 4
cl.collision_settings.use_self_collision = True
cl.collision_settings.self_distance_min = 0.003
cl.point_cache.frame_start, cl.point_cache.frame_end = 1, 70
scene.frame_start, scene.frame_end = 1, 70
for n in range(1, 71):
    scene.frame_set(n)
sv, _ = mesh_arrays(sim)
bpy.data.objects.remove(sim, do_unlink=True)
bpy.data.objects.remove(col, do_unlink=True)
print('SHORTS', sv.min(0), sv.max(0), len(sv), len(sf))
es = face_edges(sf)
sv = lap_smooth(sv, es, 2, 0.4)
# gathers under the elastic, and slow waves running down to the hem (outwards only, so the cloth
# never cuts into the legs)
for i in range(len(sv)):
    if col_of[i] >= NC or row_of[i] <= 4:
        continue
    th = 2 * math.pi * col_of[i] / NC
    dn = (row_of[i] - 4) / (NR - 4)
    gather = (math.sin(13 * th + 1.1) + 0.7 * math.sin(19 * th + .4) + 1.2) * .0026 * smoothstep(0, .06, dn) * (1 - smoothstep(.12, .42, dn))
    wave = (math.sin(7 * th + 2.0 * dn) + 0.6 * math.sin(11 * th - 1.5 * dn + 2) + 1.2) * .0050 * smoothstep(.2, .9, dn)
    sv[i] += np.array([math.sin(th), -math.cos(th), 0]) * (gather + wave)
W_s = lap_smooth(weights_from_body(sv, 24), es, 14, 0.5)
for s in ('Left', 'Right'):  # cloth never follows the shin
    W_s[:, BI[s + 'UpLeg']] += W_s[:, BI[s + 'Leg']]
    W_s[:, BI[s + 'Leg']] = 0

# Colours: waistband with lettering, side stripes, hem trim. Each colour gets its own vertices so
# palette coordinates never blend.
so, sof, suv, sw = [], [], [], []


def emit_shorts(faces, uv_of):
    for f in faces:
        uv = uv_of(f)
        g = []
        for i, q in zip(f, uv):
            key = (i, round(q[0], 4), round(q[1], 4))
            if key not in emit_shorts.seen:
                emit_shorts.seen[key] = len(so)
                so.append(sv[i])
                suv.append(q)
                sw.append(W_s[i])
            g.append(emit_shorts.seen[key])
        sof.append(tuple(g))


emit_shorts.seen = {}


def band_uv(f):  # wraps once round the waist, front centre at u = .5
    us = [((col_of[i] / NC) + 0.5) % 1.0 for i in f]
    if max(us) - min(us) > 0.5:
        us = [u + 1 if u < 0.5 else u for u in us]
    return [(u, 0.5 + 0.5 * (1 - row_of[i] / 4)) for u, i in zip(us, f)]


def flat(name):
    return lambda f: [pal(name)] * len(f)


groups_ = {'band': [], 'trim': [], 'shorts': []}
for f in sf:
    rs, cs = [row_of[i] for i in f], [col_of[i] for i in f]
    if max(rs) <= 4:
        groups_['band'].append(f)
    elif min(rs) >= NR - 2 or (max(cs) < NC and any(all(abs(c - q) <= 4 for c in cs) for q in (NC // 4, 3 * NC // 4))):
        groups_['trim'].append(f)
    else:
        groups_['shorts'].append(f)
emit_shorts(groups_['band'], band_uv)
emit_shorts(groups_['trim'], flat('trim'))
emit_shorts(groups_['shorts'], flat('shorts'))
# turned-in hems, so the cloth has an edge and an inside
hem_c = {q: np.mean([sv[i] for i in range(len(sv)) if row_of[i] == NR and np.sign(sv[i][0]) == q], axis=0) for q in (-1, 1)}
E2 = {}
for f in sf:
    for i in range(len(f)):
        a, b = f[i], f[(i + 1) % len(f)]
        E2.setdefault((min(a, b), max(a, b)), []).append((a, b))
for lst in E2.values():
    if len(lst) != 1:
        continue
    a, b = lst[0]
    top_edge = row_of[a] == 0
    ca = ctr if top_edge else hem_c[1 if sv[a][0] > 0 else -1]
    ins = []
    for i in (b, a):
        d = sv[i] - ca
        d[2] = 0
        ins.append(sv[i] - unit(d) * 0.006 + np.array([0, 0, -0.012 if top_edge else 0.02]))
    n = len(so)
    so += [sv[b], sv[a], ins[1], ins[0]]
    suv += [pal('trim')] * 4
    sw += [W_s[b], W_s[a], W_s[a], W_s[b]]
    sof.append((n, n + 1, n + 2, n + 3))
kit_parts = [(np.array(so), sof, np.array(suv), np.array(sw))]

# --------------------------------------------------------------------------------------------
# Boots
# --------------------------------------------------------------------------------------------
ankle_z = P['LeftFoot'][2]
BOOT_TOP = ankle_z + 0.40 * (knee_z - ankle_z)
UP = np.array([0, 0, 1.0])


def hull2d(points):
    pts = sorted(set(map(tuple, points)))

    def half(ps):
        h = []
        for p in ps:
            while len(h) > 1 and (h[-1][0] - h[-2][0]) * (p[1] - h[-2][1]) - (h[-1][1] - h[-2][1]) * (p[0] - h[-2][0]) <= 0:
                h.pop()
            h.append(p)
        return h[:-1]
    return np.array(half(pts) + half(pts[::-1]))


for s, sx in (('Left', 1), ('Right', -1)):
    sel = (V[:, 2] < BOOT_TOP + 0.07) & (V[:, 0] * sx > 0)
    lv, lf = cleaned(V + NRM * 0.0075, [f for f in POLYS if all(sel[i] for i in f)])
    bm = bmesh.new()  # cap the open top so it can be fused as a solid
    add_faces(bm, lv, lf)
    bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.verts.index_update()
    lv, lf = np.array([v.co[:] for v in bm.verts]), [tuple(v.index for v in f.verts) for f in bm.faces]
    bm.free()
    toe, ank = P[s + 'ToeBase'], P[s + 'Foot']
    fwd = unit(np.array([toe[0] - ank[0], toe[1] - ank[1], 0]))
    side_v = np.array([-fwd[1], fwd[0], 0])
    foot_v = V[(V[:, 2] < 0.05) & (V[:, 0] * sx > 0)]
    along = (foot_v - toe) @ fwd
    mid = foot_v[along > 0.0].mean(0)
    # a toe box over the toes, so it reads as leather and not as a bare foot
    box = ellipsoid(np.array([mid[0], mid[1], 0.021]) + fwd * 0.002, (fwd, side_v, UP), (along.max() * 0.70, 0.049, 0.026))
    bv, bf = voxel(*merge([(lv, lf), box]), 0.0048, smooth=4)
    m_toe = smoothstep(-0.05, 0.01, (bv - toe) @ fwd) * (bv[:, 2] < 0.12)
    bv = lap_smooth(bv, face_edges(bf), 22, 0.5, 0.12 + 0.88 * m_toe)
    bv[:, 2] = np.maximum(bv[:, 2], 0.006)
    bv, bf = decimated(bv, bf, 0.22)
    bm = bmesh.new()  # clean collar edges
    add_faces(bm, bv, bf)
    for cut, clear in ((BOOT_TOP, True), (BOOT_TOP - 0.02, False)):
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, cut), plane_no=(0, 0, 1), clear_outer=clear)
    bm.verts.index_update()
    bv, bf = np.array([v.co[:] for v in bm.verts]), [tuple(v.index for v in f.verts) for f in bm.faces]
    bm.free()
    cz = [bv[list(f)][:, 2].mean() for f in bf]
    bo, fo, uo = [], [], []

    def emit(v, fl, name):
        v, fl = cleaned(v, fl)
        n = len(bo)
        bo.extend(v)
        uo.extend([pal(name)] * len(v))
        fo.extend([tuple(i + n for i in f) for f in fl])
    emit(bv, [f for f, c in zip(bf, cz) if c > BOOT_TOP - 0.02], 'bootTrim')
    emit(bv, [f for f, c in zip(bf, cz) if c <= BOOT_TOP - 0.02], 'boots')
    rim = bv[np.abs(bv[:, 2] - BOOT_TOP) < 1e-4]  # inside of the collar
    cc = rim.mean(0)
    rim = rim[np.argsort(np.arctan2(rim[:, 1] - cc[1], rim[:, 0] - cc[0]))]
    n = len(rim)
    emit(np.concatenate([rim, cc + (rim - cc) * 0.9 - UP * 0.02]), [((i + 1) % n, i, n + i, n + (i + 1) % n) for i in range(n)], 'bootTrim')
    # sole: the outline of the foot, a little proud of the leather
    hull = hull2d(bv[bv[:, 2] < 0.055][:, :2])
    hp = np.vstack([hull, hull[:1]])
    dist = np.r_[0, np.cumsum(np.linalg.norm(np.diff(hp, axis=0), axis=1))]
    tt = np.linspace(0, dist[-1], 45)[:-1]
    ring = np.stack([np.interp(tt, dist, hp[:, 0]), np.interp(tt, dist, hp[:, 1])], 1)
    ring = (ring + np.roll(ring, 1, 0) + np.roll(ring, -1, 0)) / 3
    c2, n = ring.mean(0), len(ring)
    prof = [(0.97, -0.004), (1.015, -0.001), (1.02, 0.008), (0.975, 0.013)]
    so_v = np.concatenate([np.column_stack([c2 + (ring - c2) * k, np.full(n, zz)]) for k, zz in prof] + [np.array([[*c2, -0.004]])])
    so_f = [(i + r * n, (i + 1) % n + r * n, (i + 1) % n + (r + 1) * n, i + (r + 1) * n) for r in range(len(prof) - 1) for i in range(n)]
    so_f += [((i + 1) % n, i, n * len(prof)) for i in range(n)]
    emit(*outward(so_v, so_f), 'sole')
    # laces: criss-cross ribbons projected on the front of the boot
    tree = BVHTree.FromPolygons([tuple(p) for p in bv], bf)
    stn = []
    for k in range(10):
        t = k / 9
        if t < 0.35:  # over the instep
            q = ank + fwd * (0.115 - 0.075 * t / 0.35)
            stn.append((np.array([q[0], q[1], 0.3]), -UP))
        else:
            zz = 0.115 + (BOOT_TOP - 0.035 - 0.115) * (t - 0.35) / 0.65
            u = (zz - ankle_z) / (knee_z - ankle_z)
            c = ank * (1 - u) + P[s + 'Leg'] * u
            stn.append((np.array([c[0], c[1], zz]) + fwd * 0.3, -fwd))

    def on(k, off):
        k0 = min(8, int(k))
        u = k - k0
        o_ = stn[k0][0] * (1 - u) + stn[k0 + 1][0] * u + side_v * off
        hit, no, _, _ = tree.ray_cast(Vector(o_), Vector(unit(stn[k0][1] * (1 - u) + stn[k0 + 1][1] * u)), 1.0)
        return (np.array(hit) + np.array(no) * 0.0022, np.array(no)) if hit else None
    for k in range(9):
        for sg in (-1, 1):
            strip = [on(k + 0.15 + q / 5 * 0.7, sg * (-0.017 + 0.034 * q / 5)) for q in range(6)]
            strip = [h for h in strip if h]
            if len(strip) < 3:
                continue
            lv_, lf_ = [], []
            for q, (p, no) in enumerate(strip):
                tan = unit(strip[min(q + 1, len(strip) - 1)][0] - strip[max(0, q - 1)][0])
                w_ = np.cross(no, tan) * 0.0028
                lv_ += [p + w_ + no * (0.0008 * sg), p - w_ + no * (0.0008 * sg)]
                if q:
                    lf_.append((2 * q - 2, 2 * q - 1, 2 * q + 1, 2 * q))
            lv_ = np.array(lv_)
            if np.cross(lv_[lf_[0][1]] - lv_[lf_[0][0]], lv_[lf_[0][3]] - lv_[lf_[0][0]]) @ strip[0][1] < 0:
                lf_ = [tuple(reversed(f)) for f in lf_]
            emit(lv_, lf_, 'lace')
    bo = np.array(bo)
    Wb = weights_from_body(bo, 16)
    t = smoothstep(-0.02, 0.025, (bo - toe) @ fwd)  # bend at the ball of the foot
    lowb = bo[:, 2] < 0.06
    Wb[lowb] = 0
    Wb[lowb, BI[s + 'ToeBase']] = t[lowb]
    Wb[lowb, BI[s + 'Foot']] = 1 - t[lowb]
    kit_parts.append((bo, fo, np.array(uo), Wb))

# --------------------------------------------------------------------------------------------
# Gloves and focus mitts (modelled in the hand's frame: x fingers, y thumb side, z back of the hand)
# --------------------------------------------------------------------------------------------
I3 = np.eye(3)


def tube(path, segs=40, cap=True):
    """Loft along +x. path = [(x, (ry, rz), z offset)]."""
    v, f = [], []
    for x, (ry, rz), off in path:
        for j in range(segs):
            t = 2 * math.pi * j / segs
            v.append((x, ry * math.cos(t), rz * math.sin(t) + off))
    n = len(path)
    for i in range(n - 1):
        for j in range(segs):
            a, b = i * segs + j, i * segs + (j + 1) % segs
            f.append((a, b, b + segs, a + segs))
    if cap:
        f.append(tuple(reversed(range(segs))))
        f.append(tuple((n - 1) * segs + j for j in range(segs)))
    return np.array(v), f


def glove():
    fist = [
        ellipsoid((0.098, -0.002, 0.004), I3, (0.062, 0.058, 0.050)),   # knuckles
        ellipsoid((0.060, -0.004, 0.010), I3, (0.078, 0.052, 0.043)),   # back of the hand
        ellipsoid((0.104, -0.004, -0.026), I3, (0.047, 0.055, 0.036)),  # curled fingers
        ellipsoid((0.052, -0.004, -0.024), I3, (0.050, 0.047, 0.030)),  # palm
        tube([(-0.030, (0.036, 0.033), 0), (0.0, (0.037, 0.034), 0), (0.04, (0.044, 0.038), 0)]),
    ]
    thumb = [ellipsoid((0.018 + 0.078 * t, 0.050 + 0.012 * math.sin(t * 2.2), -0.020 - 0.012 * t), I3, (0.024, 0.0215, 0.0225), 20, 14)
             for t in (k / 8 for k in range(9))]
    a, b = voxel(*merge(fist), 0.0036, smooth=12), voxel(*merge(thumb), 0.0034, smooth=8)
    v, f = voxel(*merge([a, b]), 0.0032, smooth=3)
    v, f = decimated(v, f, 0.17)
    cuff = tube([(-0.088, (0.0405, 0.0385), 0), (-0.092, (0.044, 0.042), 0), (-0.086, (0.0475, 0.0455), 0), (-0.05, (0.0455, 0.0435), 0),
                 (-0.015, (0.0425, 0.040), 0), (-0.010, (0.040, 0.037), 0)], 36, False)
    strap = tube([(-0.064, (0.0470, 0.0450), 0), (-0.063, (0.0490, 0.0470), 0), (-0.026, (0.0465, 0.0442), 0), (-0.025, (0.0440, 0.0415), 0)], 36, False)
    pipe = tube([(-0.014, (0.040, 0.037), 0), (-0.015, (0.0435, 0.0408), 0), (-0.010, (0.0455, 0.0428), 0), (-0.005, (0.0435, 0.0408), 0), (-0.004, (0.039, 0.036), 0)], 36, False)
    tab = ellipsoid((-0.0445, -0.016, 0.0455), I3, (0.015, 0.022, 0.0042), 16, 8)
    return [(v, f, 'glove'), (*cuff, 'gloveTrim'), (*strap, 'glove'), (*pipe, 'gloveTrim'), (*tab, 'gloveTrim')]


def mitt():
    """Curved focus mitt; the strike face looks to -z (the palm side)."""
    CX, CZ, L, WD = 0.088, -0.034, 0.118, 0.094  # centre, half length, half width
    N, M, K = 56, 12, 2.6

    def outline(t):
        c, s_ = math.cos(t), math.sin(t)
        r = (abs(c) ** K + abs(s_) ** K) ** (-1 / K)
        y = r * s_ * WD * (1 - 0.13 * smoothstep(0.2, -1, c) + 0.03 * smoothstep(0.2, 1, c))  # narrower at the wrist
        return r * c * L, y

    def bend(x, y):  # curls round the palm like a catcher's hand
        return 0.016 * (x / L) ** 2 + 0.007 * (y / WD) ** 2
    fv, fuv = [], []
    for i in range(M + 1):
        q = (i / M) ** 0.9
        for j in range(N if i else 1):
            x, y = outline(2 * math.pi * j / N)
            x, y = x * q * 0.955, y * q * 0.955
            dish = -0.007 * (1 - q * q) + 0.002 * smoothstep(0.8, 1.0, q)
            fv.append((CX + x, y, CZ - bend(x, y) + dish))
            fuv.append((0.5 + 0.49 * y / WD, 0.5 + 0.49 * x / L))
    ff = [(0, 1 + (j + 1) % N, 1 + j) for j in range(N)]
    for i in range(1, M):
        for j in range(N):
            a, b = 1 + (i - 1) * N + j, 1 + (i - 1) * N + (j + 1) % N
            ff.append((a, b, b + N, a + N))
    fv = np.array(fv)
    ff = [f if np.cross(fv[f[1]] - fv[f[0]], fv[f[2]] - fv[f[0]])[2] < 0 else tuple(reversed(f)) for f in ff]
    face = [(fv, ff, np.array(fuv))]
    # rim, side wall and back as one rounded shell
    prof = [(0.955, 0.000), (0.985, 0.0015), (1.0, 0.007), (1.012, 0.016), (1.004, 0.027), (0.97, 0.035), (0.88, 0.0385), (0.6, 0.040), (0.02, 0.041)]
    sv_, sf_ = [], []
    for i, (q, h) in enumerate(prof):
        for j in range(N):
            x, y = outline(2 * math.pi * j / N)
            sv_.append((CX + x * q, y * q, CZ - bend(x * q, y * q) + h + (0.002 if i == 0 else -0.002 if i == 1 else 0)))
    for i in range(len(prof) - 1):
        for j in range(N):
            a, b = i * N + j, i * N + (j + 1) % N
            sf_.append((a, b, b + N, a + N))
    sv_ = np.array(sv_)

    def out_of(f):  # away from the middle of the pad
        c = sv_[list(f)].mean(0)
        x, y = c[0] - CX, c[1]
        n_ = np.cross(sv_[f[1]] - sv_[f[0]], sv_[f[2]] - sv_[f[0]])
        return n_ @ (c - np.array([CX + x * 0.8, y * 0.8, CZ - bend(x, y) + 0.016]))
    sf_ = [f if out_of(f) > 0 else tuple(reversed(f)) for f in sf_]
    trim = [f for f in sf_ if min(f) >= N and max(f) < 4 * N]
    rest = [f for f in sf_ if not (min(f) >= N and max(f) < 4 * N)]
    parts = [(*cleaned(sv_, trim), 'mittTrim'), (*cleaned(sv_, rest), 'mittBack')]
    # padded hand pocket and thumb loop on the back
    pk = [ellipsoid((0.075, 0.0, 0.014), I3, (0.078, 0.052, 0.030)), ellipsoid((0.105, 0, 0.006), I3, (0.055, 0.058, 0.026)),
          tube([(-0.03, (0.034, 0.030), 0.002), (0.02, (0.040, 0.030), 0.006), (0.05, (0.046, 0.026), 0.008)]),
          ellipsoid((0.045, 0.054, -0.002), I3, (0.042, 0.021, 0.020)), ellipsoid((0.075, 0.062, -0.006), I3, (0.030, 0.018, 0.018))]
    v, f = voxel(*merge(pk), 0.0038, smooth=8)
    parts.append((*decimated(v, f, 0.16), 'mittBack'))
    cuff = tube([(-0.072, (0.040, 0.038), 0), (-0.076, (0.0435, 0.0415), 0), (-0.070, (0.0465, 0.0445), 0), (-0.03, (0.0435, 0.0415), 0.001), (0.005, (0.041, 0.037), 0.003)], 32, False)
    strap = tube([(-0.058, (0.0458, 0.0438), 0), (-0.057, (0.0482, 0.0462), 0), (-0.028, (0.0462, 0.0442), 0.001), (-0.027, (0.043, 0.041), 0.001)], 32, False)
    tab = ellipsoid((-0.0425, -0.012, 0.0455), I3, (0.0125, 0.020, 0.004), 16, 8)
    return parts + [(*cuff, 'mittBack'), (*strap, 'strap'), (*tab, 'mittTrim')], face


def axis_out(v, f):
    """Faces of a tube around x look away from the axis (or along x at the rims)."""
    v = np.asarray(v)
    r = []
    for q in f:
        c = v[list(q)].mean(0)
        n_ = np.cross(v[q[1]] - v[q[0]], v[q[2]] - v[q[0]])
        r.append(q if n_[1] * c[1] + n_[2] * c[2] > 0 else tuple(reversed(q)))
    return v, r


def place_hand(parts, s, name):
    """Hand frame -> model space (mirrored for the right hand), weights blended over the wrist."""
    h = HAND[s]
    R = np.column_stack([h['f'], h['thumb'], -h['palm']])
    flip = np.linalg.det(R) < 0
    av, af, au, n = [], [], [], 0
    for v, f, uv in parts:
        if isinstance(uv, str):
            if uv in ('gloveTrim', 'strap') or (uv in ('glove', 'mittBack') and len(v) < 200):
                v, f = axis_out(v, f)
            uv = np.tile(pal(uv), (len(v), 1))
        av.append(np.asarray(v) @ R.T + h['w'])
        af += [tuple(i + n for i in (reversed(q) if flip else q)) for q in f]
        au.append(uv)
        n += len(v)
    av, au = np.concatenate(av), np.concatenate(au)
    t = smoothstep(-0.078, 0.004, (av - h['w']) @ h['f'])
    W = np.zeros((len(av), len(BONES)))
    W[:, BI[s + 'Hand']] = t
    W[:, BI[s + 'ForeArmTwist2']] = 1 - t
    ob = new_object(name, av, af, uvs=au)
    finish_object(ob, W)
    return ob


GL, (MT, MF) = glove(), mitt()
gloves = [place_hand(GL, s, 'glove_' + s[0]) for s in ('Left', 'Right')]
mitts = [place_hand(MT, s, 'mitt_' + s[0]) for s in ('Left', 'Right')] + [place_hand(MF, s, 'mittface_' + s[0]) for s in ('Left', 'Right')]
extras = gloves + mitts

# --------------------------------------------------------------------------------------------
# Kit object (shorts + boots), with normals that ignore the palette seams
# --------------------------------------------------------------------------------------------
kv, kf = merge([(p[0], p[1]) for p in kit_parts])
kit = new_object('kit', kv, kf, uvs=np.concatenate([p[2] for p in kit_parts]))
finish_object(kit, np.concatenate([p[3] for p in kit_parts]))


def weld_normals(ob):
    me = ob.data
    pos = np.array([v.co[:] for v in me.vertices])
    _, ix = np.unique(np.round(pos / 1e-5).astype(np.int64), axis=0, return_inverse=True)
    ix = ix.ravel()
    acc = np.zeros((ix.max() + 1, 3))
    for p in me.polygons:
        a = np.array(p.normal) * p.area
        for i in p.vertices:
            acc[ix[i]] += a
    acc /= np.maximum(1e-12, np.linalg.norm(acc, axis=1, keepdims=True))
    me.normals_split_custom_set_from_vertices([tuple(x) for x in acc[ix]])


weld_normals(kit)

# --------------------------------------------------------------------------------------------
# Body: trim what is hidden, add morphs
# --------------------------------------------------------------------------------------------
hand_cut = np.zeros(len(V), bool)
for s, sx in (('Left', 1), ('Right', -1)):
    hand_cut |= ((V - HAND[s]['w']) @ HAND[s]['f'] > 0.012) & (V[:, 0] * sx > 0.45)
hidden = hand_cut | (V[:, 2] < BOOT_TOP - 0.05) | ((V[:, 2] < WAIST - 0.035) & (V[:, 2] > HEM + 0.10) & torso)
drop = [i for i, f in enumerate(POLYS) if all(hidden[j] for j in f)]


def with_morphs(ob, rest, morphs, W):
    if ob.data.shape_keys:
        ob.shape_key_clear()
    ob.parent = None
    ob.matrix_world = Matrix.Identity(4)
    ob.data.vertices.foreach_set('co', rest.astype(np.float32).ravel())
    ob.shape_key_add(name='Basis', from_mix=False)
    for name, pos in morphs.items():
        k = ob.shape_key_add(name=name, from_mix=False)
        k.data.foreach_set('co', pos.astype(np.float32).ravel())
        k.value = 0
    finish_object(ob, W)
    for p in ob.data.polygons:
        p.use_smooth = True


dv, bn = V - REST[body.name], body.name
with_morphs(body, V, {'blink': BLINK[bn] + dv, 'effort': EFFORT[bn] + dv, 'partner': PARTNER[bn] + dv}, split_twist(W_BODY, V))
for ob in (brows, lashes):
    k = ob.name
    W = np.zeros((len(REST[k]), len(BONES)))
    W[:, BI['Head']] = 1
    with_morphs(ob, REST[k], {'blink': BLINK[k], 'effort': EFFORT[k], 'partner': PARTNER[k]}, W)
W = np.zeros((len(eye_v), len(BONES)))
W[eye_v[:, 0] > 0, BI['LeftEye']] = 1
W[eye_v[:, 0] <= 0, BI['RightEye']] = 1
with_morphs(eyes, REST[eyes.name], {'partner': PARTNER[eyes.name]}, W)
bm = bmesh.new()
bm.from_mesh(body.data)
bm.faces.ensure_lookup_table()
bmesh.ops.delete(bm, geom=[bm.faces[i] for i in drop], context='FACES')
bm.to_mesh(body.data)
bm.free()
bpy.data.objects.remove(base, do_unlink=True)

# --------------------------------------------------------------------------------------------
# Skin textures: the CC0 MakeHuman photo skin, plus cropped hair / beard painted on in 3D
# --------------------------------------------------------------------------------------------
BV = np.empty(len(body.data.vertices) * 3, np.float32)
body.data.vertices.foreach_get('co', BV)
BV = BV.reshape(-1, 3)
top_z, eyeC = BV[:, 2].max(), (EYE['Left'] + EYE['Right']) / 2
# head coordinates: x sideways, y back from the eyes, z up from the eyes, in units of eye->crown
H = (BV - np.array([0, eyeC[1], eyeC[2]])) / (top_z - eyeC[2])
at = body.data.attributes.new('hp', 'FLOAT_VECTOR', 'POINT')
at.data.foreach_set('vector', H.astype(np.float32).ravel())
hd = H[(H[:, 2] > -1.1)]
print('HEAD unit', top_z - eyeC[2], 'min', hd.min(0), 'max', hd.max(0))
skin_img = next(i for i in bpy.data.images if 'darkskinned' in i.name)


MASK = None


def pixels(im):
    a = np.empty(im.size[0] * im.size[1] * 4, np.float32)
    im.pixels.foreach_get(a)
    return a.reshape(im.size[1], im.size[0], 4)


def gauss(a, sig):
    """Gaussian blur of a 2D array (FFT)."""
    fy, fx = np.fft.fftfreq(a.shape[0])[:, None], np.fft.rfftfreq(a.shape[1])[None]
    return np.fft.irfft2(np.fft.rfft2(a) * np.exp(-2 * (math.pi * sig) ** 2 * (fx ** 2 + fy ** 2)), a.shape)


def select_only(ob, *more):
    for o in bpy.data.objects:
        o.select_set(o is ob or o in more)
    bpy.context.view_layer.objects.active = ob


def emit_attribute(attr, size, margin, non_color=True):
    """Bake a point attribute of the body into a texture."""
    im = bpy.data.images.new('tmp_' + attr, size, size, float_buffer=True)
    im.colorspace_settings.name = 'Non-Color'
    m = bpy.data.materials.new('tmp')
    m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    o_, e_, a_, i_ = (t.nodes.new(k) for k in ('ShaderNodeOutputMaterial', 'ShaderNodeEmission', 'ShaderNodeAttribute', 'ShaderNodeTexImage'))
    a_.attribute_name = attr
    i_.image = im
    t.nodes.active = i_
    t.links.new(a_.outputs['Color'], e_.inputs[0])
    t.links.new(e_.outputs[0], o_.inputs[0])
    body.data.materials.clear()
    body.data.materials.append(m)
    select_only(body)
    scene.cycles.samples = 4
    scene.render.bake.margin = margin
    bpy.ops.object.bake(type='EMIT')
    return pixels(im)


# How oily / wet the skin is, as a roughness per vertex: forehead, nose, shoulders and chest shine most.
def ball(c, r):
    return np.exp(-((np.linalg.norm(BV * [1, 1, 1] - c, axis=1) / r) ** 2)) + np.exp(-((np.linalg.norm(BV * [-1, 1, 1] - c, axis=1) / r) ** 2))


ex, ey, ez = EYE['Left']
oil = 0.9 * ball([0, ey - .01, ez + .045], .035) + 0.9 * ball([0, ey - .03, ez - .03], .018) + 0.5 * ball([.04, ey, ez - .025], .02)
oil += 0.8 * ball(P['LeftArm'] + [0.03, 0, .04], .09) + 0.6 * ball([.09, -.15, 1.40], .10) + 0.5 * ball([0, -.12, 1.2], .10) + 0.5 * ball([.12, .12, 1.45], .12)
rough = 0.66 - 0.19 * np.clip(oil, 0, 1)
rough -= 0.16 * np.clip(ball([0.008, ey - .025, ez - .066], .014), 0, 1)  # lips
crown = np.clip((BV[:, 2] - (ez + .075)) / .02, 0, 1) + np.clip((BV[:, 1] - (ey + .095)) / .03, 0, 1) * (BV[:, 2] > ez - .05)
rough = rough + (0.85 - rough) * np.clip(crown, 0, 1)
a = body.data.attributes.new('one', 'FLOAT_VECTOR', 'POINT')
a.data.foreach_set('vector', np.ones(len(BV) * 3, np.float32))
a = body.data.attributes.new('rgh', 'FLOAT_VECTOR', 'POINT')
a.data.foreach_set('vector', np.column_stack([rough, np.clip((BV[:, 2] - (ez - .12)) / .04, 0, 1), np.zeros(len(BV))]).astype(np.float32).ravel())

scene.render.engine = 'CYCLES'
scene.cycles.use_denoising = False
rig.data.pose_position = 'REST'
for p in body.data.polygons:
    p.material_index = 0
MASK = emit_attribute('one', TEX, 0)[:, :, 0] > 0.5
RGH = emit_attribute('rgh', TEX, 16)

# The photo skin has light and shade painted into it. Take the broad part out, so the only light on
# the body is the light in the ring (the relief is real now and does not need paint).
if skin_img.size[0] != TEX:
    skin_img.scale(TEX, TEX)
sk = pixels(skin_img)
lum = sk[:, :, :3] @ np.array([.3, .59, .11], np.float32)
w = MASK.astype(float)
low_ = gauss(lum * w, 22) / np.maximum(gauss(w, 22), 0.02)
target = np.median(lum[MASK])
headm = RGH[:, :, 1]
gain = np.clip(target / np.maximum(low_, 1e-3), 0.6, 1.8) ** (0.85 - 0.45 * headm)
detail = lum - gauss(lum, 3.0)
sk[:, :, :3] = np.clip(sk[:, :, :3] * gain[:, :, None], 0, 1)
flat_img = bpy.data.images.new('skin_flat', TEX, TEX)
flat_img.pixels.foreach_set(sk.astype(np.float32).ravel())
flat_img.update()
flat_img.pack()
print('FLATTEN', target, gain.min(), gain.max())


def bake_hi(kind, size, samples):
    """Bake the dense sculpt onto the game mesh."""
    im = bpy.data.images.new('hi_' + kind, size, size, float_buffer=True)
    im.colorspace_settings.name = 'Non-Color'
    m = bpy.data.materials.new('tmp')
    m.use_nodes = True
    t = m.node_tree.nodes.new('ShaderNodeTexImage')
    t.image = im
    m.node_tree.nodes.active = t
    body.data.materials.clear()
    body.data.materials.append(m)
    hi.data.materials.clear()
    hi.data.materials.append(bpy.data.materials.new('tmp_hi'))
    for o in bpy.data.objects:
        o.hide_render = o not in (body, hi, kit)
    select_only(body, hi)
    scene.cycles.samples = samples
    b = scene.render.bake
    b.margin, b.use_selected_to_active, b.cage_extrusion, b.max_ray_distance = 16, True, 0.010, 0.03
    bpy.ops.object.bake(type=kind)
    b.use_selected_to_active = False
    for o in bpy.data.objects:
        o.hide_render = False
    return pixels(im)


NRM_T = bake_hi('NORMAL', TEX, 8)[:, :, :3] * 2 - 1
scene.world = scene.world or bpy.data.worlds.new('w')
scene.world.light_settings.distance = 0.18
AO_T = np.clip(bake_hi('AO', 1024, 160)[:, :, 0], 0, 1)
hi.hide_render = True
# skin texture: pores and fine lines from the photo, as tiny slopes only
dx = (np.roll(detail, -1, 1) - np.roll(detail, 1, 1)) * w
dy = (np.roll(detail, -1, 0) - np.roll(detail, 1, 0)) * w
NRM_T[:, :, 0] -= np.clip(dx * 1.6, -.12, .12)
NRM_T[:, :, 1] -= np.clip(dy * 1.6, -.12, .12)
NRM_T /= np.maximum(1e-6, np.linalg.norm(NRM_T, axis=2, keepdims=True))
print('NORMAL mean', NRM_T[MASK].mean(0), 'AO', AO_T.mean())


def save_image(name, rgb, fmt):
    h_, w_ = rgb.shape[:2]
    im = bpy.data.images.new(name, w_, h_)
    im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(np.dstack([rgb, np.ones((h_, w_))]).astype(np.float32).ravel())
    im.filepath_raw = OUT + '.' + name + ('.jpg' if fmt == 'JPEG' else '.png')
    im.file_format = fmt
    im.save(quality=96) if fmt == 'JPEG' else im.save()
    r = bpy.data.images.load(im.filepath_raw)
    r.colorspace_settings.name = 'Non-Color'
    r.name = name + '_tex'
    r.pack()
    return r


IMG_N = save_image('skin_normal', NRM_T * 0.5 + 0.5, 'JPEG')
half_ = lambda a: (a[::2, ::2] + a[1::2, ::2] + a[::2, 1::2] + a[1::2, 1::2]) / 4
fine_r = half_(np.clip(RGH[:, :, 0] - detail * 1.5 * w, .25, .9))
face_ = half_(RGH[:, :, 1])
AO_T = AO_T + (1 - AO_T) * 0.45 * face_
IMG_ORM = save_image('skin_orm', np.dstack([AO_T, fine_r, np.zeros_like(AO_T)]), 'PNG')


def skin_material(name, hair_top, fade, beard, tint):
    """Emission-only: skin photo x tint, with hair painted by position on the head."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    N, L = t.nodes.new, t.links.new
    out, em, img, at, sep = N('ShaderNodeOutputMaterial'), N('ShaderNodeEmission'), N('ShaderNodeTexImage'), N('ShaderNodeAttribute'), N('ShaderNodeSeparateXYZ')
    L(em.outputs[0], out.inputs[0])
    img.image = flat_img
    at.attribute_name = 'hp'
    L(at.outputs['Vector'], sep.inputs[0])

    def op(kind, a, b=None, clamp=False):
        n_ = N('ShaderNodeMath')
        n_.operation = kind
        n_.use_clamp = clamp
        for i, q in enumerate((a, b)):
            if isinstance(q, (int, float)):
                n_.inputs[i].default_value = q
            elif q is not None:
                L(q, n_.inputs[i])
        return n_.outputs[0]

    def ss(a, b, x):
        n_ = N('ShaderNodeMapRange')
        n_.interpolation_type = 'SMOOTHSTEP'
        n_.inputs['From Min'].default_value, n_.inputs['From Max'].default_value = min(a, b), max(a, b)
        n_.inputs['To Min'].default_value, n_.inputs['To Max'].default_value = (0, 1) if a < b else (1, 0)
        L(x, n_.inputs['Value'])
        return n_.outputs[0]

    def noise(scale, detail):
        n_ = N('ShaderNodeTexNoise')
        n_.inputs['Scale'].default_value = scale
        n_.inputs['Detail'].default_value = detail
        L(at.outputs['Vector'], n_.inputs['Vector'])
        return n_.outputs[0]
    hx, hy, hz = op('ABSOLUTE', sep.outputs[0]), sep.outputs[1], sep.outputs[2]
    grain = noise(160, 3)
    wob = op('MULTIPLY', op('SUBTRACT', noise(22, 2), 0.5), 0.09)
    # hairline height by depth: forehead -> temple -> sideburn -> round the ear -> nape
    cr = N('ShaderNodeFloatCurve')
    cv = cr.mapping.curves[0]
    pts = [(0.0, 0.83), (0.12, 0.80), (0.30, 0.74), (0.40, 0.52), (0.50, 0.46), (0.62, 0.44), (0.80, 0.34), (1.0, 0.28)]
    cv.points[0].location, cv.points[1].location = pts[0], pts[-1]
    for q in pts[1:-1]:
        cv.points.new(*q)
    cr.mapping.update()
    L(op('DIVIDE', op('ADD', hy, 0.15), 1.9), cr.inputs['Value'])
    limit = op('SUBTRACT', op('MULTIPLY', cr.outputs[0], 2.0), 1.0)
    hair = ss(-0.07, 0.10, op('SUBTRACT', op('ADD', hz, wob), limit))
    dens = op('ADD', op('MULTIPLY', ss(0.10, 0.62, hz), hair_top - fade), fade)  # skin fade at the sides
    hair = op('MULTIPLY', op('MULTIPLY', hair, dens), op('ADD', 0.80, op('MULTIPLY', grain, 0.42)), True)
    # stubble: soft-edged shadow on jaw and chin, a thin moustache, lips left free (measured in metres
    # from the pupils: nose base -.046, mouth -.066, under the lip -.079, chin -.095)
    mz = op('MULTIPLY', hz, float(top_z - eyeC[2]))
    mz = op('ADD', mz, op('MULTIPLY', op('SUBTRACT', noise(14, 2), 0.5), 0.012))
    jaw = op('MULTIPLY', ss(-0.038, -0.078, op('SUBTRACT', mz, op('MULTIPLY', hy, 0.020))), ss(-1.42, -1.15, hz))
    jaw = op('MULTIPLY', jaw, ss(1.0, 0.72, hy))
    mouth = op('MULTIPLY', op('MULTIPLY', ss(-0.050, -0.057, mz), ss(-0.084, -0.077, mz)), ss(0.30, 0.17, hx))
    lip = op('MULTIPLY', op('MULTIPLY', ss(-0.044, -0.049, mz), ss(-0.060, -0.054, mz)), ss(0.28, 0.14, hx))
    b_ = op('MULTIPLY', op('MAXIMUM', op('MULTIPLY', jaw, op('SUBTRACT', 1.0, mouth)), op('MULTIPLY', lip, ss(0.25, 0.0, hy))), beard)
    b_ = op('MULTIPLY', b_, op('ADD', 0.65, op('MULTIPLY', grain, 0.6)), True)
    hsv, gam, mix = N('ShaderNodeHueSaturation'), N('ShaderNodeGamma'), N('ShaderNodeMix')
    hsv.inputs['Saturation'].default_value, hsv.inputs['Value'].default_value = tint[0], tint[1]
    gam.inputs[1].default_value = tint[2]
    L(img.outputs[0], hsv.inputs['Color'])
    L(hsv.outputs[0], gam.inputs[0])
    mix.data_type = 'RGBA'
    L(op('MAXIMUM', hair, b_, True), mix.inputs['Factor'])
    L(gam.outputs[0], mix.inputs[6])
    mix.inputs[7].default_value = (0.0065, 0.0055, 0.005, 1)
    L(mix.outputs[2], em.inputs[0])
    return m


scene.render.bake.margin = 16


def bake_skin(name, *a):
    im = bpy.data.images.new(name, TEX, TEX)
    m = skin_material(name, *a)
    nt = m.node_tree.nodes.new('ShaderNodeTexImage')
    nt.image = im
    m.node_tree.nodes.active = nt
    body.data.materials.clear()
    body.data.materials.append(m)
    for o in bpy.data.objects:
        o.select_set(o is body)
    bpy.context.view_layer.objects.active = body
    scene.cycles.samples = 4
    bpy.ops.object.bake(type='EMIT')
    im.filepath_raw = OUT + '.' + name + '.png'
    im.file_format = 'PNG'
    im.save()
    im.pack()
    return im


IMG_A = bake_skin('skin_boxer', 0.97, 0.45, 0.0, (1.0, 1.12, 0.94))
IMG_B = bake_skin('skin_partner', 0.84, 0.35, 0.50, (1.0, 1.06, 0.97))

# --------------------------------------------------------------------------------------------
# Ambient occlusion into vertex colours
# --------------------------------------------------------------------------------------------
scene.cycles.samples = 96
scene.world = scene.world or bpy.data.worlds.new('w')
scene.world.light_settings.distance = 0.35
for o in [kit] + extras:
    a = o.data.color_attributes.new('AO', 'FLOAT_COLOR', 'POINT')
    o.data.color_attributes.active_color = a
    if not o.data.materials:
        o.data.materials.append(bpy.data.materials.new('tmp'))
scene.render.bake.target = 'VERTEX_COLORS'


def bake_ao(objs, hide):
    for o in bpy.data.objects:
        o.hide_render = o in hide
        o.select_set(False)
    for o in objs:
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.bake(type='AO')
        o.select_set(False)


bake_ao([kit], extras)
bake_ao(gloves, mitts)
bake_ao(mitts, gloves)
for o in [kit] + extras:
    o.hide_render = False
    a = o.data.color_attributes['AO']
    n = len(a.data)
    c = np.empty(n * 4, np.float32)
    a.data.foreach_get('color', c)
    g = np.clip(lap_smooth(c.reshape(-1, 4)[:, 0], edges_of(o.data), 1, 0.5), 0, 1)
    print('AO', o.name, g.min(), g.mean(), g.max())
    g = 0.30 + 0.70 * np.clip(g * 1.05, 0, 1) ** 1.15
    a.data.foreach_set('color', np.column_stack([g, g, g, np.ones(n)]).astype(np.float32).ravel())


# --------------------------------------------------------------------------------------------
# Final materials (the app replaces them by object name) and export
# --------------------------------------------------------------------------------------------
def simple(name, img=None, ao=True):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t = m.node_tree
    p = t.nodes.get('Principled BSDF')
    src = None
    if img:
        n_ = t.nodes.new('ShaderNodeTexImage')
        n_.image = img
        src = n_.outputs[0]
    if ao:
        va, mx = t.nodes.new('ShaderNodeVertexColor'), t.nodes.new('ShaderNodeMix')
        va.layer_name = 'AO'
        mx.data_type, mx.blend_type = 'RGBA', 'MULTIPLY'
        mx.inputs['Factor'].default_value = 1
        mx.inputs[6].default_value = (1, 1, 1, 1)
        if src:
            t.links.new(src, mx.inputs[6])
        t.links.new(va.outputs[0], mx.inputs[7])
        src = mx.outputs[2]
    if src:
        t.links.new(src, p.inputs['Base Color'])
    return m


def only_material(o, m):
    o.data.materials.clear()
    o.data.materials.append(m)
    for p in o.data.polygons:
        p.material_index = 0


ms = simple('skin', IMG_A, ao=False)
t = ms.node_tree
bsdf = t.nodes.get('Principled BSDF')
n_, nm, r_, sp = (t.nodes.new(k) for k in ('ShaderNodeTexImage', 'ShaderNodeNormalMap', 'ShaderNodeTexImage', 'ShaderNodeSeparateColor'))
n_.image, r_.image = IMG_N, IMG_ORM  # ORM: red = ambient occlusion (the app reads it), green = roughness
t.links.new(n_.outputs[0], nm.inputs['Color'])
t.links.new(nm.outputs[0], bsdf.inputs['Normal'])
t.links.new(r_.outputs[0], sp.inputs[0])
t.links.new(sp.outputs[1], bsdf.inputs['Roughness'])
t.links.new(sp.outputs[2], bsdf.inputs['Metallic'])
only_material(body, ms)
bpy.data.objects.remove(hi, do_unlink=True)
mk = simple('kit')
for o in [kit] + extras:
    only_material(o, mk)
body.name, kit.name, eyes.name, brows.name, lashes.name = 'body', 'kit', 'eyes', 'brows', 'lashes'
for o in (eyes, brows, lashes):
    for m in o.data.materials:
        m.name = o.name
ref = new_object('skin_partner', [(0, 0, 0), (0.001, 0, 0), (0, 0, 0.001)], [(0, 1, 2)], uvs=[(0, 0), (1, 0), (0, 1)])
only_material(ref, simple('skin_partner', IMG_B, ao=False))
for img in bpy.data.images:
    if img.size[0] > 1024 and img not in (IMG_A, IMG_B, IMG_N, IMG_ORM):
        img.scale(1024, int(1024 * img.size[1] / img.size[0]))

tot = 0
for o in bpy.data.objects:
    o.select_set(o is rig or o.type == 'MESH')
    if o.type == 'MESH':
        o.data.calc_loop_triangles()
        tot += len(o.data.loop_triangles)
        print('MESH', o.name, 'verts', len(o.data.vertices), 'tris', len(o.data.loop_triangles))
print('MESH TOTAL tris', tot)
bpy.context.view_layer.objects.active = rig
if '--blend' in argv:
    bpy.ops.wm.save_as_mainfile(filepath=OUT + '.blend')
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', use_selection=True,
    export_apply=False, export_skins=True, export_animations=False,
    export_morph=True, export_morph_normal=True, export_tangents=True, export_image_format='AUTO', export_yup=True,
    export_vertex_color='ACTIVE',
)
print('EXPORTED', OUT, os.path.getsize(OUT))
