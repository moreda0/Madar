"""The 3D astronaut, modelled and animated in code (Blender as a Python module, Cycles on the CPU).
usage: python astro.py OUTDIR [--w 1120] [--s 40] t1 t2 ...   (times in seconds; one transparent PNG each)
1 unit is 86px on the screen glass (the plane y = 0); the camera looks along +y; x right, z up."""
import bpy, sys, math, random
from math import sin, cos, pi
from mathutils import Vector as V, Matrix, Euler

args = sys.argv[1:]; OUT = args.pop(0); W = 1120; SPP = 40
while args and args[0].startswith('--'):
    k, v = args.pop(0), args.pop(0)
    if k == '--w': W = int(v)
    if k == '--s': SPP = int(v)
TIMES = [float(a) for a in args]
bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene; C = S.collection

# ---------- materials ----------
def hexc(h, a=1):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return (*[x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c], a)
def mat(name, color, rough=.5, coat=0, sheen=0, sss=0, metal=0, emit=None, power=0, bump=None):
    m = bpy.data.materials.new(name); m.use_nodes = True; n = m.node_tree.nodes; l = m.node_tree.links
    b = next(x for x in n if x.type == 'BSDF_PRINCIPLED') if any(x.type == 'BSDF_PRINCIPLED' for x in n) else n.new('ShaderNodeBsdfPrincipled')
    def s(k, v):
        if k in b.inputs: b.inputs[k].default_value = v
    s('Base Color', hexc(color)); s('Roughness', rough); s('Metallic', metal); s('Coat Weight', coat); s('Coat Roughness', .06); s('Sheen Weight', sheen); s('Sheen Roughness', .4)
    if sss: s('Subsurface Weight', sss); s('Subsurface Radius', (.12, .08, .1)); s('Subsurface Scale', .5)
    if emit: s('Emission Color', hexc(emit)); s('Emission Strength', power)
    if bump:
        scale, strength = bump; t = n.new('ShaderNodeTexCoord'); no = n.new('ShaderNodeTexNoise'); no.inputs['Scale'].default_value = scale; no.inputs['Detail'].default_value = 4
        bu = n.new('ShaderNodeBump'); bu.inputs['Strength'].default_value = strength; bu.inputs['Distance'].default_value = .02
        l.new(t.outputs['Object'], no.inputs['Vector']); l.new(no.outputs[0], bu.inputs['Height']); l.new(bu.outputs['Normal'], b.inputs['Normal'])
    return m
SUIT = mat('suit', '#f3ecfa', .62, sheen=.5, sss=.12, bump=(9, .35)); SHELL = mat('shell', '#f8f4fd', .22, coat=1, sss=.05); VISOR = mat('visor', '#1c0a33', .07, coat=1)
RIM = mat('rim', '#8b4ca8', .28, coat=.8); PINK = mat('pink', '#ee4f97', .42, coat=.25, sheen=.3, sss=.1, bump=(14, .15)); AMBER = mat('amber', '#ffa61f', .3, coat=.7); VIOLET = mat('violet', '#6d3590', .38, coat=.5)
GLOW = mat('glow', '#ffd27a', .4, emit='#ffb63c', power=1.7); BLUSH = mat('blush', '#ff5fa2', .4, emit='#ff4f97', power=.5); LAMP = mat('lamp', '#ffb52e', .3, emit='#ff9d1c', power=2.6); DARK = mat('dark', '#2b1240', .4, coat=.4)

# ---------- building blocks ----------
def smooth(o):
    for p in o.data.polygons: p.use_smooth = True
def ob(name, data, m, parent=None):
    o = bpy.data.objects.new(name, data); C.objects.link(o); o.data.materials.append(m); o.parent = parent; return o
def empty(name, parent=None):
    o = bpy.data.objects.new(name, None); C.objects.link(o); o.parent = parent; o.rotation_mode = 'XYZ'; return o
import bmesh
def ball(name, m, loc, r, parent=None, seg=64):
    me = bpy.data.meshes.new(name); b = bmesh.new(); bmesh.ops.create_uvsphere(b, u_segments=seg, v_segments=seg // 2, radius=1); b.to_mesh(me); b.free()
    o = ob(name, me, m, parent); o.location = loc; o.scale = r if hasattr(r, '__len__') else (r, r, r); smooth(o); return o
def ring(name, m, loc, R, r, parent=None, rot=(0, 0, 0), sc=(1, 1, 1)):
    n, k = 72, 20; vs = []; fs = []
    for i in range(n):
        a = i / n * 2 * pi
        for j in range(k): q = j / k * 2 * pi; vs.append(((R + r * cos(q)) * cos(a), (R + r * cos(q)) * sin(a), r * sin(q))); fs.append((i * k + j, ((i + 1) % n) * k + j, ((i + 1) % n) * k + (j + 1) % k, i * k + (j + 1) % k))
    me = bpy.data.meshes.new(name); me.from_pydata(vs, [], fs); o = ob(name, me, m, parent); o.location = loc; o.rotation_euler = rot; o.scale = sc; smooth(o); return o
def lathe(name, m, prof, parent, sy=.86):
    n = 72; vs = []; fs = []; pts = []
    for i in range(len(prof) - 1): # catmull-rom through the profile
        p = [prof[max(0, i - 1)], prof[i], prof[i + 1], prof[min(len(prof) - 1, i + 2)]]
        for q in range(8):
            u = q / 8; pts.append([.5 * (2 * p[1][d] + (p[2][d] - p[0][d]) * u + (2 * p[0][d] - 5 * p[1][d] + 4 * p[2][d] - p[3][d]) * u * u + (3 * p[1][d] - p[0][d] - 3 * p[2][d] + p[3][d]) * u ** 3) for d in (0, 1)])
    pts.append(prof[-1])
    for z, r in pts:
        for i in range(n): a = i / n * 2 * pi; vs.append((max(.001, r) * cos(a), max(.001, r) * sin(a) * sy, z))
    for j in range(len(pts) - 1):
        for i in range(n): fs.append((j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i))
    me = bpy.data.meshes.new(name); me.from_pydata(vs, [], fs); o = ob(name, me, m, parent); smooth(o); return o
def block(name, m, loc, size, bev, parent, rot=(0, 0, 0)):
    me = bpy.data.meshes.new(name); b = bmesh.new(); bmesh.ops.create_cube(b, size=1); bmesh.ops.scale(b, vec=size, verts=b.verts); bmesh.ops.bevel(b, geom=b.edges[:] + b.verts[:], offset=bev, segments=8, profile=.5, affect='EDGES'); b.to_mesh(me); b.free()
    o = ob(name, me, m, parent); o.location = loc; o.rotation_euler = rot; smooth(o); return o
class Tube:
    """a soft tube through points, each with its own radius"""
    def __init__(s, name, m, n):
        s.c = bpy.data.curves.new(name, 'CURVE'); s.c.dimensions = '3D'; s.c.bevel_depth = 1; s.c.bevel_resolution = 10; s.c.resolution_u = 4; s.c.use_fill_caps = True
        s.p = s.c.splines.new('POLY'); s.p.points.add(n - 1); s.o = ob(name, s.c, m); s.p.use_smooth = True
    def set(s, pts, rad):
        for q, p, r in zip(s.p.points, pts, rad): q.co = (*p, 1); q.radius = r
def rounded(pts, r0, r1, n, both=True):
    """resample a polyline to n points whose radius closes in a half circle at the ends"""
    d = [0]
    for a, b in zip(pts, pts[1:]): d.append(d[-1] + (b - a).length)
    L = d[-1] or 1e-4; e = 5; R0 = min(r0, L * .49); R1 = min(r1, L * .49); at = []; rad = []
    for i in range(e): q = i / e * pi / 2; at.append(R0 * (1 - cos(q)) if both else R0 * i / e * .5); rad.append(r0 * max(.02, sin(q)) if both else r0)
    m = n - 2 * e
    for i in range(m): u = i / (m - 1); at.append(R0 + (L - R0 - R1) * u if both else R0 * .5 + (L - R0 * .5 - R1) * u); rad.append(r0 + (r1 - r0) * u)
    for i in range(e): q = (i + 1) / e * pi / 2; at.append(L - R1 * (1 - sin(q))); rad.append(r1 * max(.02, cos(q)))
    out = []; j = 0
    for x in at:
        while j < len(d) - 2 and d[j + 1] < x: j += 1
        out.append(pts[j].lerp(pts[j + 1], (x - d[j]) / ((d[j + 1] - d[j]) or 1)))
    return out, rad
def bez(a, b, c, u): return (1 - u) ** 2 * a + 2 * u * (1 - u) * b + u * u * c

# ---------- the astronaut ----------
root = empty('root'); body = empty('body', root); head = empty('head', body); head.location = (0, 0, .42)
lathe('torso', SUIT, [(-1.02, .0), (-1.0, .3), (-.86, .56), (-.6, .69), (-.25, .71), (.08, .64), (.32, .53), (.46, .42), (.5, .3)], body)
ring('belt', VIOLET, (0, 0, -.52), .685, .065, body, sc=(1.02, .88, 1.1)); block('buckle', AMBER, (0, -.655, -.52), (.27, .1, .2), .035, body)
ring('collar', AMBER, (0, 0, .43), .5, .1, body, sc=(1, .92, 1))
block('panel', RIM, (0, -.585, -.09), (.6, .14, .42), .06, body, (.1, 0, 0)); block('screen', DARK, (0, -.655, -.09), (.5, .05, .32), .024, body, (.1, 0, 0))
ball('planet', LAMP, (0, -.695, -.09), .07, body); ring('orbit', mat('orbit', '#ff7ab6', .3, emit='#ff5fa8', power=1.5), (0, -.7, -.09), .135, .014, body, (1.25, .5, 0)); 
for sx in (-1, 1): Tube('strap', VIOLET, 14).set([V((sx * (.3 + .18 * sin(u / 13 * pi)), -.52 + .1 * u / 13 - .16 * sin(u / 13 * pi) + .5 * (u / 13) ** 3, -.42 + .82 * u / 13)) for u in range(14)], [.045] * 14); C.objects[-1].parent = body
block('pack', VIOLET, (0, .72, -.12), (1.24, .56, 1.3), .2, body); 
for sx in (-1, 1): ball('tank', SHELL, (sx * .5, .86, -.1), (.24, .24, .62), body); ring('tankr', AMBER, (sx * .5, .86, .06), .235, .03, body); ball('jet', DARK, (sx * .5, .86, -.8), (.17, .17, .16), body)

hz = .84
ball('helmet', SHELL, (0, 0, hz), (1.06, .98, .96), head, 96)
ball('rim', RIM, (0, -.2, hz - .03), (.905, .88, .765), head, 96); ball('visor', VISOR, (0, -.265, hz - .03), (.835, .87, .695), head, 96)
for sx in (-1, 1):
    ring('ear', AMBER, (sx * 1.04, .04, hz), .2, .055, head, (0, pi / 2, 0)); ball('earc', PINK, (sx * 1.05, .04, hz), (.11, .2, .2), head)
Tube('ant', RIM, 8).set([V((.52 + .1 * u / 7 + .06 * (u / 7) ** 2, .1, hz + .78 + .44 * u / 7)) for u in range(8)], [.04 - .002 * u for u in range(8)]); C.objects[-1].parent = head
bulb = ball('bulb', LAMP, (.69, .1, hz + 1.27), .1, head)
def on_visor(x, z, lift=.012): # a point on the glass of the visor
    q = 1 - (x / .835) ** 2 - ((z) / .695) ** 2; return V((x, -.265 - .87 * math.sqrt(max(0, q)) - lift, hz - .03 + z))
eyes = [Tube('eyeL', GLOW, 25), Tube('eyeR', GLOW, 25)]; mouth = Tube('mouth', GLOW, 25); 
blush = [Tube('bl', BLUSH, 17), Tube('br', BLUSH, 17)]
for t in eyes + [mouth] + blush: t.o.parent = head
def lerp(a, b, k): return a + (b - a) * k
def face(look=(0, 0), happy=0, wide=0, blink=0, smile=1, oh=0, brow=0):
    """eyes are thick strokes on the glass: upright pills, arcs when happy, flat when blinking"""
    for t, sx in zip(eyes, (-1, 1)):
        cx, cz = sx * .285 + look[0] * .16, .06 + look[1] * .12; pts = []; h = (.15 + .05 * wide) * (1 - blink) + .03
        for i in range(13):
            u = i / 12 * 2 - 1; pill = (0, u * h); arc = (u * .14, .075 * (1 - u * u) - .02); flat = (u * .11, -.01)
            p = [lerp(pill[d], arc[d], happy) for d in (0, 1)]; p = [lerp(p[d], flat[d], blink * (1 - happy)) for d in (0, 1)]; pts.append(on_visor(cx + p[0], cz + p[1]))
        r = lerp(.08 + .014 * wide, .038, max(happy, blink)); t.set(*rounded(pts, r, r, 25))
    cx, cz = look[0] * .17, -.2 + look[1] * .1; pts = []
    for i in range(13):
        a = i / 12 * 2 * pi; u = i / 12 * 2 - 1; sm = (u * .135 * (.6 + .4 * smile), (u * u - 1) * .08 * smile + .03); o_ = (cos(a) * .062, sin(a) * .08)
        pts.append(on_visor(cx + lerp(sm[0], o_[0], oh), cz + lerp(sm[1], o_[1], oh)))
    mouth.set(*(rounded(pts, .034, .034, 25) if oh < .5 else ([pts[0].lerp(pts[0], 0) if i > 24 else pts[i // 2].lerp(pts[min(12, i // 2 + 1)], i % 2 / 2) for i in range(25)], [.036] * 25)))
    for t, sx in zip(blush, (-1, 1)): t.set(*rounded([on_visor(sx * .52 + look[0] * .15 + (i / 6 - .5) * .19, -.12 + look[1] * .1, .002) for i in range(7)], .05, .05, 17))

def folds(n, r0, r1, amp, k): # a padded sleeve: rolls that fade towards the ends
    return [lerp(r0, r1, i / (n - 1)) * (1 + amp * sin(i / (n - 1) * pi * k) ** 2 * sin(i / (n - 1) * pi) ** .5) for i in range(n)]
N = 49
def aim(d, back): # turn a hand so its fingers point along d and its back faces `back`
    z = V(d).normalized(); y = V(back) - V(back).dot(z) * z; y.normalize(); return Matrix((y.cross(z), y, z)).transposed().to_euler()
class Arm:
    def __init__(s, side):
        s.side = side; n = 'LR'[side > 0]; s.sleeve = Tube('arm' + n, SUIT, N); s.cuff = ring('cuff' + n, AMBER, (0, 0, 0), .2, .062); s.stripe = ring('stripe' + n, VIOLET, (0, 0, 0), .265, .035)
        s.hand = empty('hand' + n); s.palm = ball('palm' + n, PINK, (0, 0, .2), (.215, .135, .235), s.hand); s.back = ball('knob' + n, PINK, (0, 0, .02), (.17, .15, .14), s.hand)
        s.f = [Tube(f'f{n}{i}', PINK, 21) for i in range(5)]
        for t in s.f: t.o.parent = s.hand
        s.tips = [None] * 5
    def pose(s, shoulder, target, hint, hand_rot, curls, spread=.0):
        a, b = V(shoulder), V(target); d = b - a; L = max(.2, min(d.length, 1.93)); d = d.normalized(); l1 = l2 = .97
        h = V(hint) - V(hint).dot(d) * d; h.normalize(); x = L / 2; e = a + d * x + h * math.sqrt(max(0, l1 * l1 - x * x)); b = a + d * L
        pts = []
        for i in range(N): # round the elbow
            u = i / (N - 1); p1 = a.lerp(e, min(1, u * 2)); p2 = e.lerp(b, max(0, u * 2 - 1)); k = max(0, 1 - abs(u - .5) / .2); q = p1 if u < .5 else p2
            if k: q = bez(a.lerp(e, .6), e, e.lerp(b, .4), (u - .3) / .4)
            pts.append(q)
        s.sleeve.set(pts, folds(N, .285, .2, .16, 6)); f = (pts[-1] - pts[-4]).normalized()
        for r, i in ((s.cuff, N - 1), (s.stripe, 13)): r.location = pts[i]; r.rotation_euler = (pts[i] - pts[i - 2]).to_track_quat('Z', 'Y').to_euler()
        s.hand.location = pts[-1]; s.hand.rotation_euler = hand_rot
        for i, t in enumerate(s.f):
            if i < 4: base = V(((i - 1.5) * .108, 0, .36 - .02 * abs(i - 1.5))); dirx = (i - 1.5) * (.1 + spread * .16); ln = (.12, .138, .132, .108)[i]; r = .084
            else: base = V((-s.side * .13, -.03, .1)); dirx = 0; ln = .12; r = .088
            c = curls[i]; p = base; out = [p]; ang = 0
            for j in range(8):
                ang += c * (.36 if j else .1); w = (V((-s.side * cos(.75 + ang * .3), -sin(ang * .75) * .9, .62)) if i == 4 else V((dirx, -sin(ang), cos(ang)))).normalized(); p = p + w * ln * .42; out.append(p)
            t.set(*rounded(out, r, r * .95, 21, False)); s.tips[i] = out[-1]
class Leg:
    def __init__(s, side):
        n = 'LR'[side > 0]; s.t = Tube('leg' + n, SUIT, N); s.ring = ring('legr' + n, VIOLET, (0, 0, 0), .315, .04); s.b = empty('foot' + n)
        s.boot = ball('boot' + n, PINK, (0, -.14, -.12), (.27, .42, .25), s.b); s.shaft = ball('shaft' + n, PINK, (0, .02, .04), (.285, .3, .26), s.b); s.sole = ball('sole' + n, AMBER, (0, -.14, -.26), (.285, .44, .13), s.b); s.top = ring('bt' + n, AMBER, (0, 0, .2), .245, .06, s.b)
    def pose(s, hip, knee, foot, rot):
        a, e, b = V(hip), V(knee), V(foot); pts = []
        for i in range(N):
            u = i / (N - 1); q = a.lerp(e, u * 2) if u < .5 else e.lerp(b, u * 2 - 1)
            if abs(u - .5) < .22: q = bez(a.lerp(e, .56), e, e.lerp(b, .44), (u - .28) / .44)
            pts.append(q)
        s.t.set(pts, folds(N, .35, .245, .13, 6)); s.ring.location = pts[14]; s.ring.rotation_euler = (pts[14] - pts[12]).to_track_quat('Z', 'Y').to_euler(); s.b.location = b; s.b.rotation_euler = rot
arms = {-1: Arm(-1), 1: Arm(1)}; legs = {-1: Leg(-1), 1: Leg(1)}

# ---------- light, camera, the desktop that catches the shadow ----------
def area(name, loc, size, power, color, target=(0, 0, 0)):
    l = bpy.data.lights.new(name, 'AREA'); l.size = size; l.energy = power; l.color = hexc(color)[:3]; o = bpy.data.objects.new(name, l); C.objects.link(o); o.location = loc; o.rotation_euler = (V(target) - V(loc)).to_track_quat('-Z', 'Y').to_euler(); return o
area('key', (-4.5, -7.5, 6.5), 3.2, 760, '#fff1dc'); area('fill', (6, -8, .5), 6, 120, '#d9c8ff'); area('rimP', (6.5, 1.2, 3.5), 2.5, 620, '#ff6fb0'); area('rimV', (-6.5, 1.2, 1), 2.5, 480, '#9a6bff'); area('soft', (0, -10, 7), 3, 60, '#ffffff')
w = bpy.data.worlds.new('w'); S.world = w; w.use_nodes = True
bg = next((n for n in w.node_tree.nodes if n.type == 'BACKGROUND'), None)
if bg: bg.inputs[0].default_value = hexc('#cfc4e6'); bg.inputs[1].default_value = .26
me = bpy.data.meshes.new('desk'); me.from_pydata([(-14, 1.75, -9), (14, 1.75, -9), (14, 1.75, 9), (-14, 1.75, 9)], [], [(0, 1, 2, 3)]); desk = ob('desk', me, mat('deskm', '#ffffff', 1)); desk.is_shadow_catcher = True
cam = bpy.data.cameras.new('cam'); co = bpy.data.objects.new('cam', cam); C.objects.link(co); co.location = (0, -14, 0); co.rotation_euler = (pi / 2, 0, 0); cam.sensor_width = 36; cam.lens = 38.71; S.camera = co
S.render.engine = 'CYCLES'; cy = S.cycles; cy.device = 'CPU'; cy.samples = SPP; cy.use_denoising = True; cy.denoiser = 'OPENIMAGEDENOISE'; cy.max_bounces = 5; cy.diffuse_bounces = 2; cy.glossy_bounces = 3; cy.caustics_reflective = False; cy.use_adaptive_sampling = True; cy.adaptive_threshold = .06; cy.sample_clamp_indirect = 4
S.render.film_transparent = True; S.render.resolution_x = W; S.render.resolution_y = round(W * 640 / 1120); S.render.resolution_percentage = 100; S.render.use_persistent_data = True
S.render.image_settings.file_format = 'PNG'; S.render.image_settings.color_mode = 'RGBA'; S.view_settings.view_transform = 'Standard'
try: S.view_settings.look = 'AgX - Medium High Contrast'
except Exception: pass

from bpy_extras.object_utils import world_to_camera_view
from motion import pose
P = sys.modules[__name__]
import time, json
track = {}
for t in TIMES:
    t0 = time.time(); tip = pose(P, t); n = round(t * 24)
    if tip is not None: q = world_to_camera_view(S, co, tip); track[n] = [round(q.x * 1120, 1), round((1 - q.y) * 640, 1)]
    if '--track' not in OUT: S.render.filepath = f'{OUT}/f{n:04d}.png'; bpy.ops.render.render(write_still=True)
    print('DONE', n, round(time.time() - t0, 1), track.get(n), flush=True)
json.dump(track, open(f'{OUT}/track_{round(TIMES[0] * 24):04d}.json', 'w'))
