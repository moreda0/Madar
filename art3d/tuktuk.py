"""The 3D Egyptian tuk-tuk with a face, who brings the task. usage: python tuktuk.py OUTDIR [--w 1120] [--s 28] t1 t2 ...
Times 0-9 are the film (tukmotion.py), 20-20.5 the drive-in-place loop that the page slides across the desktop."""
from kit import *
BLACK = mat('blackp', '#1a1424', .16, coat=1); YEL = mat('yel', '#ffc21f', .3, coat=.7); PINKB = mat('pinkb', '#f0408f', .25, coat=.9); VIOB = mat('viob', '#7b3aa6', .25, coat=.9); CHROME = mat('chrome', '#f2f0f6', .1, metal=1); RUB = mat('rubber', '#19161d', .75); LAMPW = mat('lampw', '#fff6d8', .08, coat=1, emit='#ffe9a8', power=.9); BA = mat('ba', '#fff1c0', .1, coat=1, emit='#ffd76a', power=1); BB = mat('bb', '#ffc93a', .1, coat=1, emit='#ffa51f', power=1); RA = mat('ra', '#ff4f6a', .2, coat=1, emit='#ff2f52', power=.4); RB = mat('rb', '#38d6cc', .2, coat=1, emit='#17c9bd', power=.4); GLASS = mat('glassw', '#fbfdff', .06, coat=1); IRIS = mat('iris', '#7b3aa6', .1, coat=1); PUP = mat('pup', '#12081c', .05, coat=1); SPARK = mat('spark', '#ffffff', .1, emit='#ffffff', power=1.6); CANVAS = mat('canvas', '#ffbe1a', .75, sheen=.4, bump=(40, .15)); TEAL = mat('teal', '#1fb6ae', .3, coat=.6); RED = mat('red', '#e23b4e', .3, coat=.6); WOOD = mat('sign', '#fff7e6', .5); TONGUE = mat('mouth', '#6a1636', .4); TEETH = mat('teeth', '#ffffff', .2, coat=.8)
car = empty('car') # faces -y
def tube(name, m, pts, r, p=car): pts = [V(q) for q in pts]; t = Tube(name, m, len(pts)); t.set(pts, [r] * len(pts) if not hasattr(r, '__len__') else r); t.o.parent = p; return t
def arc(a, b, h, n=24, y=0): return [(lerp(a[0], b[0], i / (n - 1)), lerp(a[1], b[1], i / (n - 1)) + y * sin(i / (n - 1) * pi), lerp(a[2], b[2], i / (n - 1)) + h * sin(i / (n - 1) * pi)) for i in range(n)]
wheels = []
def wheel(p, loc, r, side):
    w = empty('wheel', p); w.location = loc; wheels.append(w); ring('tyre', RUB, (0, 0, 0), r, .17, w, (0, pi / 2, 0))
    for s in ((side,) if side else (-1, 1)):
        ball('hub', CHROME, (s * .07, 0, 0), (.09, .25, .25), w, 32); ball('cap', PINKB, (s * .15, 0, 0), (.05, .09, .09), w, 24)
        for i in range(5): a = i / 5 * 2 * pi; ball('bolt', YEL, (s * .13, .17 * cos(a), .17 * sin(a)), (.035, .05, .05), w, 16)
# body: rounded front, two tones
block('floor', BLACK, (0, .75, -.72), (2.35, 2.9, .5), .2, car); block('front', BLACK, (0, -.62, -.28), (1.9, .62, 1.3), .28, car); block('nose', YEL, (0, -.82, -.32), (1.42, .5, 1.02), .24, car); ball('hood', YEL, (0, -.86, .06), (.78, .42, .42), car); block('back', YEL, (0, 1.5, 0), (2.3, 1.2, 1.2), .25, car); block('seat', PINKB, (0, .95, .05), (1.9, .5, .6), .16, car)
for s in (-1, 1):
    block('fender', YEL, (s * 1.12, 1.3, -.62), (.4, 1.3, .62), .18, car); wheel(car, (s * 1.12, 1.3, -1.05), .4, s)
    tube('pillar', BLACK, [(s * .98, -.62, .25), (s * 1.0, -.52, .9), (s * .98, -.4, 1.62)], .07); tube('pillarb', BLACK, [(s * 1.05, 1.9, .2), (s * 1.05, 1.9, 1.62)], .07)
    # headlights are cheeks; the windscreen carries the eyes
    ring('lampr', CHROME, (s * .73, -1.02, -.28), .24, .055, car, (pi / 2, 0, s * .12)); ball('lamp', LAMPW, (s * .73, -1.02, -.28), (.225, .1, .225), car); ball('ind', RED, (s * .98, -.86, .06), (.09, .07, .07), car)
    tube('arm', CHROME, [(s * .98, -.6, .75), (s * 1.3, -.72, .85), (s * 1.42, -.74, .98)], .03); ball('mirror', PINKB, (s * 1.46, -.76, 1.12), (.2, .07, .15), car); ball('mirrorg', CHROME, (s * 1.46, -.82, 1.12), (.16, .03, .115), car)
block('glass', GLASS, (0, -.56, .95), (1.86, .06, 1.16), .02, car, (-.1, 0, 0)); tube('wframe', BLACK, [(-.95, -.68, .38), (.95, -.68, .38)], .06); tube('wframet', BLACK, [(-.97, -.5, 1.55), (.97, -.5, 1.55)], .06)
eyes = {}; lids = {}
for s in (-1, 1): # big cartoon eyes on the windscreen
    e = eyes[s] = empty('eye', car); e.location = (s * .43, -.63, .93); g = empty('gaze', e); e['g'] = 0; ball('iris', IRIS, (0, -.03, 0), (.29, .05, .31), g); ball('pup', PUP, (0, -.075, 0), (.18, .03, .2), g); ball('hi', SPARK, (-.08, -.11, .13), (.075, .02, .08), g, 24); ball('hi2', SPARK, (.09, -.11, -.11), (.035, .02, .035), g, 24)
    lids[s] = tube('lid', BLACK, [(0, 0, i * .01) for i in range(24)], .05); eyes[s, 'g'] = g
smiles = {s: tube('smile', BLACK, [(s * .43 + .27 * cos(a), -.68, .8 + .3 * sin(a)) for a in [pi * (.06 + .88 * i / 23) for i in range(24)]], [.03 + .045 * sin(pi * i / 23) for i in range(24)]) for s in (-1, 1)}
def face(look=(0, 0), shut=0, angry=0, wide=0, happy=0): # brows and eyes
    laugh = happy > .55; shut = max(shut, min(1, happy * 1.7))
    for s in (-1, 1):
        smiles[s].o.hide_render = not laugh; k = max(.07, (1 - shut) * (1 - .3 * angry) + .1 * wide); eyes[s].scale = (1 + .06 * wide + .05 * happy, 1, k); eyes[s].location.z = .93 - .07 * angry + .04 * happy; eyes[s].scale = (.001,) * 3 if laugh else eyes[s].scale; eyes[s, 'g'].location = (look[0] * .13, 0, look[1] * .1)
        z = 1.33 + .05 * wide - .1 * angry + .04 * happy; lids[s].set([V((s * (.12 + .68 * u), -.69, z + (.13 - .05 * angry) * sin(u * pi) + (.16 * u - .05) * angry - .04 * (1 - angry) * u)) for u in [i / 23 for i in range(24)]], [.018 + .042 * sin(min(1, .12 + i / 23 * .85) * pi) for i in range(24)])
tube('grin', CHROME, [(x, -1.09 + .16 * x * x, -.62 + .3 * x * x) for x in [i / 12 * .62 for i in range(-12, 13)]], .05); block('teeth', TEETH, (0, -1.07, -.5), (.78, .1, .17), .04, car); tube('grint', CHROME, [(x, -1.09 + .16 * x * x, -.4 + .02 * x * x) for x in [i / 12 * .6 for i in range(-12, 13)]], .035)
for x in (-.26, -.13, 0, .13, .26): tube('tooth', TONGUE, [(x, -1.125, -.57), (x, -1.125, -.43)], .008)
for s in (-1, 1):
    block('door', YEL, (s * 1.02, .1, -.4), (.16, 1.25, .62), .07, car); tube('stripe', PINKB, [(s * 1.12, -.45, -.4), (s * 1.12, .66, -.4)], .045); tube('rail', CHROME, [(s * 1.05, -.45, .0), (s * 1.05, .75, .0)], .035)
    for i in range(5): ball('gem', (TEAL, VIOB)[i % 2], (s * 1.13, -.36 + i * .23, -.55), (.03, .06, .06), car, 20)
    tube('skirtp', VIOB, [(s * 1.17, .8, .55), (s * 1.17, 2.0, .55)], .05)
# front wheel
fork = empty('fork', car); fork.location = (0, -1.0, -1.09); wheel(fork, (0, 0, 0), .36, 0); tube('mud', YEL, [(0, .6 * cos(a), .6 * sin(a)) for a in [i / 15 * pi * .9 + .2 for i in range(16)]], .12, fork)
# canopy with a fringe of tassels, lamps on the roof
import bmesh
me = bpy.data.meshes.new('roof'); vs = []; nx, ny = 25, 21
for j in range(ny):
    for i in range(nx): u, v = i / (nx - 1) * 2 - 1, j / (ny - 1) * 2 - 1; vs.append((1.18 * u, .72 + 1.5 * v, 1.62 + .42 * (1 - abs(u) ** 2.6) * (1 - .35 * abs(v) ** 3)))
me.from_pydata(vs, [], [(j * nx + i, j * nx + i + 1, (j + 1) * nx + i + 1, (j + 1) * nx + i) for j in range(ny - 1) for i in range(nx - 1)]); rf = ob('roof', me, CANVAS, car); smooth(rf); rf.modifiers.new('s', 'SOLIDIFY').thickness = .07
tassels = []; edge = [(1.18 * (i / 12 - 1), -.8, 1.62 + .42 * (1 - abs(i / 12 - 1) ** 2.6) * .65) for i in range(25)]; tube('piping', PINKB, edge, .05); tube('piping2', VIOB, [(-1.2, -.8, 1.6), (-1.2, 2.2, 1.6)], .05); tube('piping3', VIOB, [(1.2, -.8, 1.6), (1.2, 2.2, 1.6)], .05)
for i in range(1, 24): x, y, z = edge[i]; m = (PINKB, YEL, TEAL, VIOB)[i % 4]; tp = empty('tp', car); tp.location = (x, y - .03, z - .06); tassels.append(tp); tube('tassel', m, [(0, 0, 0), (0, 0, -.18)], [.022, .05], tp); ball('bob', m, (0, 0, -.02), .04, tp, 16)
for i in range(7): x = (i - 3) * .3; ball('bulb', (BA, RA, RB)[i % 3], (x, -.72, 1.9 + .16 * (1 - (x / 1.1) ** 2)), .07, car, 24)
# blue-eye charm, plate
ball('charm', TEAL, (0, -.72, 1.34), (.12, .04, .12), car); ball('charm2', TEETH, (0, -.76, 1.34), (.075, .02, .075), car); ball('charm3', PUP, (0, -.78, 1.34), (.035, .015, .035), car)
# the sign it carries: the task goes here
sign = empty('sign'); block('board', WOOD, (0, 0, 0), (4.7, .14, 2.3), .06, sign); 
for z in (-1.16, 1.16): tube('sf', PINKB, [(-2.36, -.02, z), (2.36, -.02, z)], .085, sign)
for x in (-2.36, 2.36): tube('sf', PINKB, [(x, -.02, -1.16), (x, -.02, 1.16)], .085, sign)
for i in range(34): u = i / 34 * 14.08; x, z = ((-2.36 + u, 1.16) if u < 4.72 else (2.36, 1.16 - (u - 4.72)) if u < 7.04 else (2.36 - (u - 7.04), -1.16) if u < 11.76 else (-2.36, -1.16 + u - 11.76)); ball('sb', BA if i % 2 else BB, (x, -.13, z), .06, sign, 20)
FLOOR = -3.6; SC = 1.3; PIV = V((0, 1.3, -1.62)); desk.location.y = 3.2
fl = bpy.data.meshes.new('floor'); fl.from_pydata([(-16, -7, FLOOR), (16, -7, FLOOR), (16, 5, FLOOR), (-16, 5, FLOOR)], [], [(0, 1, 2, 3)]); fo = ob('floor', fl, desk.data.materials[0]); fo.is_shadow_catcher = True
def drive(x, y, yaw, pitch=0, roll=0, lift=0, squash=0, spin=0, steer=0): # (x, y): the middle of the car on the ground; pitch lifts the nose, over the back wheels
    P = V((x, y, FLOOR + lift)) + Matrix.Rotation(yaw, 3, 'Z') @ (V((0, PIV.y, 0)) * SC); car.scale = (SC * (1 + .4 * squash), SC * (1 - squash), SC * (1 + .3 * squash)); car.rotation_euler = (-pitch, roll, yaw); R = Euler((-pitch, roll, yaw)).to_matrix(); car.location = P - R @ (PIV * SC)
    for w in wheels: w.rotation_euler.x = spin
    fork.rotation_euler.z = steer
for n, e, c in (('key', 820, '#fff1dc'), ('fill', 260, '#f3e4ff'), ('rimP', 420, '#ff9cc8'), ('rimV', 460, '#b79bff'), ('soft', 160, '#ffffff')): bpy.data.objects[n].data.energy = e; bpy.data.objects[n].data.color = hexc(c)[:3]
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
