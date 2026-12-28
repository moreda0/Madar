"""What the astronaut does at each moment (seconds). Returns the writing fingertip, in world units.
0-1.3 swoops in | 1.5-2.5 knocks on the glass | 2.5-3.8 breathes on it | 3.9-5.9 writes | 5.9-6.6 floats back | 6.6-9.6 loop | 9.6-11 leaves"""
from math import sin, cos, pi, exp
OPEN = [.15, .1, .12, .2, .15]; FIST = [2.1, 2.15, 2.15, 2.1, 1.2]; POINT = [2.05, 2.15, 2.0, .05, 1.3]; REST = [.7, .75, .7, .6, .5]; THUMB = [2.1, 2.15, 2.15, 2.1, -.25]
LOOP = (6.6, 9.6); END = 11.0; KNOCKS = (1.72, 2.02, 2.32); WRITE = (3.95, 5.8)
def ease(k): k = min(1, max(0, k)); return k * k * (3 - 2 * k)
def seg(t, a, b): return min(1, max(0, (t - a) / (b - a)))
def keys(t, *ks):
    """smooth (Catmull-Rom) path through (time, value) keys; values are numbers or tuples"""
    many = hasattr(ks[0][1], '__len__')
    if t <= ks[0][0]: return ks[0][1]
    if t >= ks[-1][0]: return ks[-1][1]
    i = max(j for j, k in enumerate(ks) if k[0] <= t); a, b = ks[i], ks[i + 1]; h = b[0] - a[0]; u = (t - a[0]) / h; p = ks[i - 1] if i else a; n = ks[i + 2] if i + 2 < len(ks) else b
    def one(P, A, B, N):
        m0 = (B - P) / (b[0] - p[0]) * h if i else 0; m1 = (N - A) / (n[0] - a[0]) * h if i + 2 < len(ks) else 0
        if A == B: m0 = m1 = 0 # holds stay still
        return (2 * u ** 3 - 3 * u * u + 1) * A + (u ** 3 - 2 * u * u + u) * m0 + (3 * u * u - 2 * u ** 3) * B + (u ** 3 - u * u) * m1
    return tuple(one(*q) for q in zip(p[1], a[1], b[1], n[1])) if many else one(p[1], a[1], b[1], n[1])
def mixl(a, b, k): return [x + (y - x) * k for x, y in zip(a, b)]

def pose(A, t):
    V = A.V; import bpy; W3 = 2 * pi / 3 # the loop is 3s long, so every idle motion repeats in it
    x, y, z = keys(t, (0, (8.6, 1.0, 3.6)), (.55, (4.3, .5, .9)), (.95, (2.5, .2, -.85)), (1.35, (2.75, .3, -.3)), (1.64, (2.2, -3.0, -.45)), (2.42, (2.2, -3.0, -.45)), (2.98, (2.5, -1.6, -.3)), (3.42, (1.7, -2.5, -.5)), (3.76, (1.8, -2.3, -.5)), (4.1, (1.35, .15, -.55)), (5.75, (-2.35, .15, -.6)), (6.0, (-2.2, .2, -.55)), (6.6, (3.0, .25, -.3)), (9.6, (3.0, .25, -.3)), (9.95, (2.95, .15, -.75)), (10.35, (3.6, .3, .9)), (END, (8.8, .9, 6.6)))
    bob = seg(t, .9, 1.3) * (1 - seg(t, 9.6, 9.8)); z += .085 * sin(W3 * (t - 6.6)) * bob; A.root.location = (x, y, z)
    # lean of the whole body: (pitch towards the glass, turn, roll)
    p, tw, ro = keys(t, (0, (.5, -.6, -.9)), (.55, (.45, -.5, -.55)), (.95, (.0, -.1, .22)), (1.35, (.05, 0, -.05)), (1.62, (.2, -.08, -.1)), (2.45, (.2, -.08, -.1)), (3.0, (-.17, .05, .06)), (3.45, (.3, -.28, -.16)), (3.8, (.26, -.28, -.16)), (4.1, (.1, -.2, -.22)), (5.6, (.1, -.2, -.26)), (6.0, (.05, .1, .1)), (6.32, (.08, .35, .32)), (6.6, (.03, -.12, 0)), (9.6, (.03, -.12, 0)), (9.95, (.16, 0, 0)), (10.35, (-.05, .2, .3)), (END, (-.1, .4, .75)))
    ro += .035 * sin(W3 * (t - 6.6) + 1) * bob; A.body.rotation_euler = (p, -ro, tw) if False else (p, ro, tw)
    slam = keys(t, (2.1, 0), (2.21, -2.1), (2.245, -2.1), (2.32, 2.1), (2.42, 1.3), (2.6, 0)); kn = sum(max(0, 1 - abs(t - k) / .085) for k in KNOCKS[:2]) + slam; # the third is a real blow: it cracks the screen
    A.root.location.y -= .16 * max(0, slam); wr = ease(seg(t, *[WRITE[0], WRITE[0] + .1])) * (1 - ease(seg(t, WRITE[1] - .05, WRITE[1] + .1)))
    inhale = keys(t, (2.5, 0), (3.02, 1), (3.2, 1), (3.75, -.15), (3.95, 0)); idle = 6.6 <= t <= 9.6
    hx, hy, hz = keys(t, (0, (.1, .2, .1)), (.95, (-.1, 0, -.1)), (1.35, (-.05, .1, .12)), (1.62, (-.1, .12, .1)), (2.45, (-.1, .12, .1)), (3.0, (-.26, 0, 0)), (3.45, (.12, 0, -.12)), (3.8, (.1, 0, -.15)), (4.1, (.0, -.05, -.32)), (5.7, (.0, -.1, -.38)), (6.05, (0, .1, .1)), (6.6, (-.03, -.08, -.32)), (7.5, (-.03, -.08, -.32)), (7.9, (-.03, .12, .16)), (9.2, (-.03, .12, .16)), (9.6, (-.03, -.08, -.32)), (9.95, (.05, .1, .15)), (10.35, (-.2, 0, .1)), (END, (-.25, 0, -.2)))
    A.head.rotation_euler = (hx + (.1 if kn > 0 else .05) * kn, hy, hz); A.head.scale = (1 + .035 * inhale,) * 3; A.body.scale = (1 + .06 * max(0, inhale), 1 + .08 * max(0, inhale), 1)
    look = keys(t, (0, (-.6, -.3)), (.95, (-.4, 0)), (1.25, (0, .1)), (2.45, (0, .1)), (3.0, (0, .3)), (3.4, (-.5, .1)), (3.95, (-.9, .3)), (5.7, (-.9, .3)), (6.1, (.2, 0)), (6.6, (-.9, .25)), (7.55, (-.9, .25)), (7.8, (.1, .05)), (9.25, (.1, .05)), (9.6, (-.9, .25)), (9.9, (0, 0)), (END, (.6, .6)))
    blinks = max([max(0, 1 - abs(t - b) / .075) for b in (1.28, 4.7, 7.72, 9.1)] + [0]); happy = keys(t, (0, 1), (.85, 1), (.98, 0), (2.4, 0), (5.85, 0), (6.0, 1), (6.5, 1), (6.62, 0), (7.85, 0), (7.97, 1), (8.95, 1), (9.05, 0), (9.65, 0), (9.8, 1), (END, 1))
    shut = keys(t, (2.68, 0), (2.8, 1), (3.12, 1), (3.24, 0)); A.face(look=look, happy=min(1, max(0, happy)), wide=keys(t, (.95, 0), (1.1, 1), (2.3, .3), (2.42, 1.3), (2.62, 1), (2.76, 0), (3.2, 0), (3.4, .5), (3.9, .1)), blink=max(blinks, min(1, max(0, shut))), smile=keys(t, (2.4, 1), (2.7, .3), (3.9, .7), (5.8, 1)), oh=min(1, max(0, keys(t, (.93, 0), (1.05, .9), (1.4, .9), (1.5, 0), (2.34, 0), (2.42, 1), (2.62, .9), (2.76, 0), (3.14, 0), (3.26, 1), (3.76, 1), (3.9, 0)))))
    A.bulb.scale = (.1 * (1 + .25 * max(0, sin(W3 * 2 * (t - 6.6)))),) * 3
    bpy.context.view_layer.update(); R = A.body.matrix_world.copy(); B = lambda *q: R @ V(q); D = lambda *q: (R.to_3x3() @ V(q))
    sw = sin(W3 * (t - 6.6)); sw2 = sin(W3 * (t - 6.6) - 1.1)
    # the arm on the left of the screen: waves, knocks, writes, points
    waving = 1 - seg(t, .9, 1.2); wv = sin(t * 17) * .32
    hold = B(-1.1, -.75, .35); wave = B(-1.42 + wv * .5, -.55, 1.15); point = V((x - 2.25, y - .75, z + .75 + .06 * sw))
    u = seg(t, *WRITE); wx = -.35 - 4.42 * (u + .018 * sin(u * 60)); scr = V((wx, -.32, .92 + .17 * sin(u * 64) * (1 - u ** 8)))
    knockp = V((x - 1.02, y - 1.35 - .4 * kn, z + 1.1 - .06 * kn)); hello = B(-1.35, -.7, 1.12)
    names = [(0, wave), (.95, wave), (1.3, hold), (1.56, knockp), (2.42, knockp), (2.8, B(-1.25, .1, -.5)), (3.3, B(-1.2, -.5, .1)), (3.7, B(-1.3, -.7, .3)), (WRITE[0], scr), (WRITE[1], scr), (6.05, B(-1.3, -.6, .6)), (6.32, B(-1.35, -.3, .1)), (6.6, point), (7.6, point), (7.95, hello), (9.2, hello), (9.6, point), (9.9, B(-1.05, -.3, -1.0)), (10.2, B(-1.1, 0, 1.4)), (END, B(-1.0, 0, 1.6))]
    def track(names):
        i = max([j for j, k in enumerate(names) if k[0] <= t] or [0]); a = names[i]; b = names[min(i + 1, len(names) - 1)]; return a[1].lerp(b[1], ease((t - a[0]) / (b[0] - a[0])) if b[0] > a[0] else 0)
    target = track(names); 
    def shape(ks): i = max([j for j, k in enumerate(ks) if k[0] <= t] or [0]); a = ks[i]; b = ks[min(i + 1, len(ks) - 1)]; return a[1], b[1], ease((t - a[0]) / (b[0] - a[0])) if b[0] > a[0] else 0
    a, b, k = shape([(0, OPEN), (1.2, OPEN), (1.45, FIST), (2.45, FIST), (2.7, REST), (3.75, REST), (3.92, POINT), (5.85, POINT), (6.1, OPEN), (6.4, OPEN), (6.6, POINT), (7.6, POINT), (7.9, OPEN), (9.25, OPEN), (9.55, POINT), (9.75, FIST), (END, FIST)]); curls = mixl(a, b, k)
    a, b, k = shape([(0, (0, 1)), (1.2, (0, 1)), (1.45, (1, 0)), (2.45, (1, 0)), (2.75, (3, 0)), (3.7, (3, 0)), (3.9, (2, 0)), (5.85, (2, 0)), (6.1, (0, 1)), (6.4, (3, 0)), (6.6, (4, 0)), (7.6, (4, 0)), (7.95, (0, 1)), (9.2, (0, 1)), (9.6, (4, 0)), (9.9, (3, 0)), (10.2, (5, 0)), (END, (5, 0))])
    sway = wv if t < 1.2 else .34 * sin(2 * pi * (t - 7.6) / .5) * seg(t, 7.8, 8.0) * (1 - seg(t, 9.1, 9.25))
    kinds = {0: A.aim((-.25 + sway, -.12, 1), (0, 1, .1)), 1: A.aim((-.25, -.35, 1), (-.25, -1, -.15)), 2: A.aim((-.42, -.8, .62), (-.2, .5, 1)), 3: A.aim(D(-.35, -.35, -.9), D(-1, .2, .2)), 4: A.aim((-1, -.25, .32), (.2, .2, 1)), 5: A.aim(D(0, 0, 1), D(0, 1, 0))}
    q = kinds[a[0]].to_quaternion().slerp(kinds[b[0]].to_quaternion(), k)
    A.arms[-1].pose(B(-.6, 0, .2), target, D(-.7, .5, -1), q.to_euler(), curls, .9)
    # the other arm balances
    ks = [(0, B(1.5, -.3, .4)), (.6, B(1.5, .2, .6)), (1.35, B(1.35, -.3, -.6)), (2.45, B(1.35, -.35, -.55)), (3.0, B(1.55, .15, -.2)), (3.45, B(1.0, -.85, .45)), (3.8, B(1.0, -.85, .45)), (4.2, B(1.5, .1, -.45)), (5.8, B(1.5, .15, -.3)), (6.32, B(1.6, -.1, .5)), (6.6, B(1.3, -.5, -.62)), (9.6, B(1.3, -.5, -.62)), (9.9, B(1.05, -.3, -1.0)), (10.2, B(1.15, .1, -1.1)), (END, B(1.1, .2, -1.15))]
    tr = track(ks) + V((.05 * sw2, 0, .07 * sw2)) * bob; a, b, k = shape([(0, OPEN), (1.3, OPEN), (1.6, REST), (3.1, REST), (3.4, OPEN), (3.9, OPEN), (4.2, REST), (9.6, REST), (9.9, FIST), (END, FIST)])
    sh = B(.6, 0, .2); d = (tr - sh).normalized(); A.arms[1].pose(sh, tr, D(.7, .6, -.6), A.aim(d + V((0, -.25, -.1)), D(.6, .5, .6)), mixl(a, b, k), .5)
    # legs trail behind the movement
    fl = keys(t, (0, 1), (.7, 1), (1.1, -.5), (1.5, 0), (4.0, 0), (4.4, .8), (5.6, .8), (6.0, -.9), (6.35, -.7), (6.75, 0), (9.6, 0), (9.9, .1), (10.3, .6), (END, 1)); cr = keys(t, (9.6, 0), (9.92, 1), (10.2, 0))
    for sx in (-1, 1):
        s = (sw if sx < 0 else sw2) * bob; o = fl * .55
        A.legs[sx].pose(B(sx * .33, 0, -.75), B(sx * (.42 + .12 * cr) + o * .4, -.35 - .1 * s - .35 * cr, -1.42 + .22 * cr), B(sx * .5 + o, .28 + .16 * s + .25 * abs(fl), -1.98 + .4 * cr + .05 * s), (R @ A.Matrix.Rotation(.45 + .15 * s + .2 * sx, 4, 'X') @ A.Matrix.Rotation(sx * .25 - o * .3, 4, 'Z')).to_euler())
    if hasattr(A, 'bag'): A.bag.rotation_euler = (-p * .7, max(-.04, -ro * .75 + .09 * sw2 * bob + keys(t, (0, 0), (.55, .3), (.95, -.35), (1.3, .16), (1.6, -.05), (2.3, 0), (2.42, .22), (2.65, -.12), (3.9, 0), (4.2, .3), (4.7, .12), (5.75, .15), (6.0, -.4), (6.3, .12), (6.6, 0))), 0) # her bag hangs and swings, never into her
    bpy.context.view_layer.update(); hand = A.arms[-1].hand
    return hand.matrix_world @ A.arms[-1].tips[3]
