"""The 3D Egyptian tuk-tuk with a face, who brings the task. usage: python tuktuk.py OUTDIR [--w 1120] [--s 28] t1 t2 ...
Times 0-9 are the film (tukmotion.py), 20-20.5 the drive-in-place loop that the page slides across the desktop."""
from kit import *
def paint(name, stops, d, o=0, rough=.22, coat=1, emit=0): # one colour blend running through the whole car (or sign)
    m = mat(name, stops[0][1], rough, coat); n, l = m.node_tree.nodes, m.node_tree.links; b = next(x for x in n if x.type == 'BSDF_PRINCIPLED'); t = n.new('ShaderNodeTexCoord'); t.object = d[3]; q = n.new('ShaderNodeVectorMath'); q.operation = 'DOT_PRODUCT'; q.inputs[1].default_value = d[:3]; a = n.new('ShaderNodeMath'); a.inputs[1].default_value = o; r = n.new('ShaderNodeValToRGB'); e = r.color_ramp.elements
    while len(e) < len(stops): e.new(.5)
    for x, (p, c) in zip(e, stops): x.position = p; x.color = hexc(c)
    r.color_ramp.interpolation = 'EASE'; l.new(t.outputs['Object'], q.inputs[0]); l.new(q.outputs['Value'], a.inputs[0]); l.new(a.outputs[0], r.inputs[0]); l.new(r.outputs[0], b.inputs['Base Color'])
    if emit: l.new(r.outputs[0], b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value = emit
    return m
car = empty('car') # faces -y
sign = empty('sign')
BODY = paint('body', [(0, '#ff6f61'), (.27, '#ff3590'), (.62, '#9b35f0'), (1, '#4a2be0')], (0, .27, .1, car), .36)
INK = mat('ink', '#0d0a18', .12, coat=1); SOFT = mat('softblack', '#1b1628', .5); RUB = mat('rubber', '#15131b', .7); PEARL = mat('pearl', '#f6f3ff', .22, coat=.8); SEATM = mat('seat', '#ffe9dd', .55, sheen=.3); VISOR = mat('visor', '#0a0716', .22, coat=.25); SCL = mat('scl', '#ffffff', .15, coat=1, emit='#ffffff', power=.35); IRIS = paint('iris', [(0, '#ff3d8b'), (.5, '#8a35f0'), (1, '#4a2be0')], (0, 0, .9, car), -.35, .1); PUP = mat('pup', '#0b0618', .05, coat=1); SPARK = mat('spark', '#ffffff', .1, emit='#ffffff', power=1.6)
LED = mat('led', '#ffffff', .2, emit='#fff4ff', power=2.2); LEDP = mat('ledp', '#ff5fae', .2, emit='#ff3d9a', power=1.8); TAIL = mat('tail', '#ff3355', .2, emit='#ff1f48', power=1.5)
STOPS = [hexc(c)[:3] for c in ('#ff9d2e', '#ff4f6e', '#ff2fa0', '#b23cff', '#5b57ff', '#b23cff', '#ff2fa0', '#ff4f6e')]
SEG = [mat(f'seg{i}', '#050308', .2, emit='#ffffff', power=1) for i in range(24)]
for i, m in enumerate(SEG): next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Emission Color'].default_value = (*[lerp(a, b, i % 3 / 3) for a, b in zip(STOPS[i // 3], STOPS[(i // 3 + 1) % 8])], 1)
def tube(name, m, pts, r, p=car): pts = [V(q) for q in pts]; t = Tube(name, m, len(pts)); t.set(pts, [r] * len(pts) if not hasattr(r, '__len__') else r); t.o.parent = p; return t
def ends(n, r, k=4): return [r * max(.05, 1 - max(0, 1 - min(i, n - 1 - i) / k) ** 2) ** .5 for i in range(n)] # round ends
def solid(name, m, pts, half, bev, p, warp=None, k=10): # a smooth outline (y, z), rounded into a solid of the given half width
    n = len(pts); out = []
    for i in range(n):
        a, b, c, d = (V((*pts[(i + j) % n], 0)) for j in (-1, 0, 1, 2)); out += [.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u ** 3) for u in [j / k for j in range(k)]]
    cu = bpy.data.curves.new(name, 'CURVE'); cu.dimensions = '2D'; cu.fill_mode = 'BOTH'; cu.extrude = half - bev; cu.bevel_depth = bev; cu.bevel_resolution = 8; cu.offset = -bev; sp = cu.splines.new('POLY'); sp.points.add(len(out) - 1); sp.use_cyclic_u = True
    for q, v in zip(sp.points, out): q.co = (v.x, v.y, 0, 1)
    o = bpy.data.objects.new(name, cu); C.objects.link(o); me = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get())); bpy.data.objects.remove(o)
    for v in me.vertices: y, z, x = v.co; v.co = warp(x, y, z) if warp else (x, y, z)
    me.materials.clear(); r = ob(name, me, m, p); smooth(r); md = r.modifiers.new('n', 'WEIGHTED_NORMAL'); md.keep_sharp = False; return r
def rrect(w, h, r, n=10): # a rounded rectangle, from the middle of its top edge, as points on (x, z)
    out = [(0, h / 2)]
    for cx, cz, a0 in ((w / 2 - r, h / 2 - r, pi / 2), (w / 2 - r, r - h / 2, 0), (r - w / 2, r - h / 2, -pi / 2), (r - w / 2, h / 2 - r, -pi)): out += [(cx + r * cos(a0 - i / n * pi / 2), cz + r * sin(a0 - i / n * pi / 2)) for i in range(n + 1)]
    return out
def plate(name, m, w, h, r, y0, y1, p, bow=0, bev=.03): # a rounded plate facing the viewer; bow curves it round the front
    pts = rrect(w, h, r); L = [(y1, 1 - bev * 4 / h)] + [(lerp(y1, y0, 1), 1)] + [(y0 - bev * (1 - cos(a)) * 0 - bev * sin(a), 1 - bev * 2 / h * (1 - cos(a))) for a in [i / 5 * pi / 2 for i in range(1, 6)]] + [(y0 - bev, q) for q in (.85, .7, .55, .4, .25, .1, .001)]; n = len(pts); vs = [(x * q, y + bow * (x * q / (w / 2)) ** 2, z * q) for y, q in L for x, z in pts]
    me = bpy.data.meshes.new(name); me.from_pydata(vs, [], [(j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i) for j in range(len(L) - 1) for i in range(n)]); o = ob(name, me, m, p); smooth(o); return o
wheels = []
def wheel(p, loc, r, side): # an aero disc with a ring of light
    w = empty('wheel', p); w.location = loc; wheels.append(w); ring('tyre', RUB, (0, 0, 0), r - .02, .17, w, (0, pi / 2, 0), (1, 1, 1.15))
    for s in ((side,) if side else (-1, 1)):
        ball('disc', PEARL, (s * .08, 0, 0), (.1, r - .1, r - .1), w, 48); ring('glow', LEDP, (s * .15, 0, 0), r - .13, .022, w, (0, pi / 2, 0)); ball('cap', INK, (s * .17, 0, 0), (.04, .075, .075), w, 24)
        for i in range(5): a = i / 5 * 2 * pi; o = ball('blade', INK, (s * .165, (r * .42) * cos(a), (r * .42) * sin(a)), (.025, r * .2, .045), w, 24); o.rotation_euler.x = a + .5
# the body: one smooth shell with a low open middle
taper = lambda x, y, z: (x * (1 - .3 * max(0, min(1, (-y - .1) / 1.15)) ** 1.5), y + .1 * (abs(x) / .9) ** 2.4 * (y < -.4) * 1.6 * min(1, (-y - .4) / .6), z)
solid('shell', BODY, [(-1.22, -.35), (-1.12, .06), (-.86, .3), (-.58, .3), (-.42, .02), (-.3, -.3), (.1, -.42), (.6, -.4), (.86, -.2), (.98, .2), (1.16, .5), (1.6, .56), (2.06, .5), (2.24, .1), (2.24, -.42), (2.06, -.8), (1.2, -.9), (0, -.92), (-.8, -.86), (-1.14, -.7)], 1.12, .24, car, taper)
solid('base', INK, [(-1.02, -.74), (-.9, -.98), (0, -1.06), (1.2, -1.06), (2.1, -.98), (2.2, -.76), (1.2, -.7), (0, -.72)], 1.02, .1, car, taper)
block('seat', SEATM, (0, .78, -.12), (1.8, .62, .3), .13, car); block('seatb', SEATM, (0, 1.05, .3), (1.8, .26, .72), .12, car, (-.14, 0, 0)); block('cushion', SOFT, (0, .2, -.4), (1.7, 1.1, .06), .03, car)
for s in (-1, 1):
    solid('arch', BODY, [(.56, -.78), (.72, -.36), (1.06, -.16), (1.6, -.16), (1.92, -.36), (2.06, -.78), (1.3, -.7)], .24, .1, car, lambda x, y, z, s=s: (x + s * 1.1, y, z)); wheel(car, (s * 1.13, 1.3, -1.05), .42, s)
    tube('sill', LEDP, [(s * 1.115, y, -.66 - .03 * sin((y + .5) * 1.4)) for y in [lerp(-.42, .5, i / 15) for i in range(16)]], .026)
    # the hoop: windscreen post, roof edge and back post in one line
    hoop = [(s * .94, -.66, .3), (s * .97, -.6, .8), (s * .99, -.5, 1.3), (s * 1.0, -.36, 1.62), (s * 1.02, -.1, 1.78), (s * 1.03, .4, 1.84), (s * 1.03, 1.1, 1.82), (s * 1.03, 1.6, 1.74), (s * 1.02, 1.92, 1.52), (s * 1.01, 2.06, 1.1), (s * .99, 2.1, .4)]
    P = [V(q) for q in hoop]; path = [.5 * (2 * P[i] + (P[i + 1] - P[max(0, i - 1)]) * u + (2 * P[max(0, i - 1)] - 5 * P[i] + 4 * P[i + 1] - P[min(10, i + 2)]) * u * u + (3 * P[i] - P[max(0, i - 1)] - 3 * P[i + 1] + P[min(10, i + 2)]) * u ** 3) for i in range(10) for u in (0, .2, .4, .6, .8)] + [P[-1]]; tube('hoop', PEARL, path, .085)
    # light rings for cheeks, small camera mirrors, tail light
    pill = [(s * lerp(.4, .8, u), lerp(-1.21, -1.03, u ** 1.7), lerp(-.03, .05, u)) for u in [i / 23 for i in range(24)]]; tube('lampb', INK, pill, ends(24, .115, 6)); tube('lamp', LED, [(x * .985, y - .085, z) for x, y, z in pill][3:-3], ends(18, .045, 3))
    tube('tail', TAIL, [(s * .98, 2.26, .3), (s * .98, 2.29, -.2)], .045)
    tube('arm', INK, [(s * .97, -.6, .86), (s * 1.12, -.66, .9), (s * 1.24, -.7, .97)], .035); ball('mirror', BODY, (s * 1.36, -.72, 1.03), (.17, .1, .12), car); ball('mirrorl', LEDP, (s * 1.5, -.75, 1.03), (.035, .06, .05), car, 24)
# the face is a curved screen
face_ = empty('screen', car); face_.location = (0, -.7, .94); face_.rotation_euler = (-.1, 0, 0); plate('visor', VISOR, 1.98, 1.24, .42, 0, .1, face_, .16)
FY = -.77
eyes = {}; lids = {}
for s in (-1, 1): # big eyes that light up
    e = eyes[s] = empty('eye', car); e.location = (s * .42, FY + .03, .9); e.rotation_euler = (0, 0, s * .12); g = empty('gaze', e); ball('white', SCL, (0, 0, 0), (.3, .05, .345), e); ball('iris', IRIS, (0, -.04, 0), (.205, .03, .24), g); ball('pup', PUP, (0, -.062, 0), (.125, .022, .15), g); ball('hi', SPARK, (-.065, -.085, .1), (.062, .015, .068), g, 24); ball('hi2', SPARK, (.075, -.083, -.1), (.03, .012, .03), g, 24)
    lids[s] = tube('lid', LED, [(0, 0, i * .01) for i in range(24)], .05); eyes[s, 'g'] = g
smiles = {s: tube('smile', LED, [(s * .42 + .25 * cos(a), FY - .03 + .03 * abs(cos(a)), .78 + .27 * sin(a)) for a in [pi * (.04 + .92 * i / 23) for i in range(24)]], ends(24, .044, 3)) for s in (-1, 1)}
def face(look=(0, 0), shut=0, angry=0, wide=0, happy=0): # brows and eyes
    laugh = happy > .55; shut = max(shut, min(1, happy * 1.7))
    for s in (-1, 1):
        smiles[s].o.hide_render = not laugh; k = max(.07, (1 - shut) * (1 - .3 * angry) + .06 * wide); eyes[s].scale = (.001,) * 3 if laugh else (1 + .05 * wide, 1, k); eyes[s].location.z = .9 - .06 * angry; eyes[s, 'g'].location = (look[0] * .085, 0, look[1] * .08)
        z = 1.33 + .03 * wide - .1 * angry + .02 * happy; lids[s].set([V((s * (.2 + .46 * u), FY + .02 + .07 * u * u, z + .07 * sin(u * pi) + (.17 * u - .06) * angry - .03 * (1 - angry) * u)) for u in [i / 23 for i in range(24)]], ends(24, .028, 3))
tube('grin', LED, [(x, -1.262 + .3 * x * x, -.25 + .75 * x * x) for x in [i / 14 * .3 for i in range(-14, 15)]], ends(29, .03, 3))
plate('bumper', INK, 1.5, .2, .1, 0, .1, (lambda e: (setattr(e, 'location', (0, -1.13, -.72)), e)[1])(empty('bump', car)), .1)
# front wheel
fork = empty('fork', car); fork.location = (0, -1.0, -1.09); wheel(fork, (0, 0, 0), .38, 0); mg = tube('mud', PEARL, [(0, .62 * cos(a), .62 * sin(a)) for a in [i / 23 * pi * .8 + .42 for i in range(24)]], [.05 + .1 * sin(pi * i / 23) ** .5 for i in range(24)], fork); mg.o.scale = (1.5, 1, 1)
# the roof: a dark glass panel in a pearl frame, with a line of light over the face
solid('roof', PEARL, [(-.72, 1.7), (-.5, 1.84), (.2, 1.96), (1.1, 1.95), (1.8, 1.82), (2.06, 1.64), (1.7, 1.7), (.6, 1.78), (-.2, 1.72)], 1.13, .05, car, lambda x, y, z: (x, y + .14 * (x / 1.1) ** 2 * (y < 0), z - .13 * (abs(x) / 1.1) ** 2.5))
solid('roofg', INK, [(-.36, 1.87), (.2, 1.985), (1.1, 1.975), (1.66, 1.87), (1.1, 1.93), (.2, 1.93)], .86, .02, car, lambda x, y, z: (x, y, z - .13 * (abs(x) / 1.1) ** 2.5))
tassels = []; L = [(x, -.75 + .14 * (x / 1.1) ** 2, 1.7 - .13 * (abs(x) / 1.1) ** 2.5) for x in [i / 48 * 2.04 - 1.02 for i in range(49)]]
for i in range(24): tube('bar', SEG[i], L[i * 2:i * 2 + 3], .042)
# the sign it carries: a thin screen with an edge of light; the task goes here
plate('board', paint('board', [(0, '#2a0f63'), (.5, '#1a0b45'), (1, '#12082f')], (.1, 0, .22, sign), .5, .25, .6, .25), 4.7, 2.3, .42, 0, .12, sign)
edge = rrect(4.74, 2.34, .44, 12); edge = [V((x, -.02, z)) for x, z in edge]; d = [0]
for a, b in zip(edge, edge[1:] + edge[:1]): d.append(d[-1] + (b - a).length)
def along(u): u = u % 1 * d[-1]; i = max(j for j in range(len(edge)) if d[j] <= u); return edge[i].lerp(edge[(i + 1) % len(edge)], (u - d[i]) / ((d[i + 1] - d[i]) or 1))
for i in range(48): tube('neon', SEG[i % 24], [along((i + j / 8) / 48) for j in range(9)], .05, sign)
FLOOR = -3.6; SC = 1.3; PIV = V((0, 1.3, -1.62)); desk.location.y = 3.2
fl = bpy.data.meshes.new('floor'); fl.from_pydata([(-16, -7, FLOOR), (16, -7, FLOOR), (16, 5, FLOOR), (-16, 5, FLOOR)], [], [(0, 1, 2, 3)]); fo = ob('floor', fl, desk.data.materials[0]); fo.is_shadow_catcher = True
def drive(x, y, yaw, pitch=0, roll=0, lift=0, squash=0, spin=0, steer=0): # (x, y): the middle of the car on the ground; pitch lifts the nose, over the back wheels
    P = V((x, y, FLOOR + lift)) + Matrix.Rotation(yaw, 3, 'Z') @ (V((0, PIV.y, 0)) * SC); car.scale = (SC * (1 + .4 * squash), SC * (1 - squash), SC * (1 + .3 * squash)); car.rotation_euler = (-pitch, roll, yaw); R = Euler((-pitch, roll, yaw)).to_matrix(); car.location = P - R @ (PIV * SC)
    for w in wheels: w.rotation_euler.x = spin
    fork.rotation_euler.z = steer
for n, e, c in (('key', 760, '#fff6ee'), ('fill', 240, '#f1ecff'), ('rimP', 420, '#ffb0c8'), ('rimV', 460, '#b0b4ff'), ('soft', 160, '#ffffff')): bpy.data.objects[n].data.energy = e; bpy.data.objects[n].data.color = hexc(c)[:3]
from bpy_extras.object_utils import world_to_camera_view
if __name__ == '__main__':
    from tukmotion import pose
    import time, json
    P = sys.modules[__name__]; track = {}
    def px(p): q = world_to_camera_view(S, co, p); return [round(q.x * 1120), round((1 - q.y) * 640)]
    for t in TIMES:
        t0 = time.time(); n = round(t * 24); pose(P, t); bpy.context.view_layer.update(); M = car.matrix_world; track[n] = px(M @ V((0, -1.2, -.3))) + px(M @ V((0, 1.3, -1.6)))
        if '--track' not in OUT: S.render.filepath = f'{OUT}/f{n:04d}.png'; bpy.ops.render.render(write_still=True)
        print('DONE', n, round(time.time() - t0, 1), track[n], flush=True)
    json.dump(track, open(f'{OUT}/track_{round(TIMES[0] * 24):04d}.json', 'w'))
