"""What the tuk-tuk does (seconds). 0.167-1 races in (before that the page slides the drive-in-place loop up to X0) from the left and slides round to face you | 1.48, 1.86 bumps the glass | 2.72 smashes it |
3.3-4.2 backs off, the sign flies out | 4.5-7.5 loop | 7.5-9 the sign goes back and it races off to the right. 20-20.5: driving on the spot"""
from math import sin, cos, pi, exp
from motion import keys, seg, ease
KNOCKS = (1.48, 1.86, 2.72); LOOP = (4.5, 7.5); END = 9.0; SPEED = 10; X0 = -2.6 - SPEED * 4 / 24; YAW = 1.27; STOP = X0 + .45 * SPEED + 1.35; REST = (2.75, -1.15, -.42)
def pose(A, t):
    V = A.V; T4 = 2 * pi * 2 # everything that shakes while driving repeats twice a second
    if t >= 20: A.sign.scale = (.001,) * 3; ride(A, t - 20, -2.6); return
    # where it is
    x = X0 + SPEED * t if t < .45 else STOP - 1.35 * exp(-(t - .45) * SPEED / 1.35); x += keys(t, (1.0, 0), (1.3, -.2), (2.72, -.2), (3.12, -.2), (3.7, REST[0] - STOP), (4, REST[0] - STOP))
    yaw = keys(t, (0, YAW), (.38, YAW), (.62, .62), (.82, -.28), (1.0, .06), (1.15, .05), (2.72, .05), (3.1, .1), (3.7, REST[2]), (7.5, REST[2]), (7.75, -.45), (8.1, .75), (8.35, YAW), (END, YAW))
    if t < .4: A.sign.scale = (.001,) * 3; ride(A, t, x); return
    y = keys(t, (.4, 0), (1.02, 0), (1.3, 1.0), (1.36, 1.0), (1.48, -2.3), (1.62, -.5), (1.72, -.3), (1.86, -2.6), (2.05, .4), (2.3, 1.5), (2.52, 1.6), (2.72, -3.7), (2.86, -3.3), (3.15, -3.1), (3.75, REST[1]), (7.5, REST[1]), (8.1, 0), (END, 0))
    pitch = keys(t, (.4, 0), (.6, -.05), (.9, .05), (1.1, 0), (1.3, .05), (1.4, .09), (1.48, -.05), (1.62, .03), (1.8, .1), (1.86, -.07), (2.05, .03), (2.3, -.04), (2.52, .04), (2.62, .22), (2.72, .3), (2.88, .2), (3.02, -.03), (3.12, .035), (3.22, 0), (3.7, .05), (7.5, .05), (8.2, 0), (8.36, .26), (8.7, .2), (END, .05))
    roll = keys(t, (.4, 0), (.6, .2), (.78, .15), (.98, -.05), (1.1, .02), (1.2, 0), (2.72, 0), (2.8, .04), (2.95, -.05), (3.1, .03), (3.25, 0), (3.45, .13), (3.7, .035), (7.5, .035), (7.8, -.04), (8.15, -.12), (8.35, 0), (END, 0))
    rev = max(seg(t, 1.1, 1.2) * (1 - seg(t, 1.36, 1.42)), seg(t, 2.1, 2.25) * (1 - seg(t, 2.52, 2.58))); idle = .35 * seg(t, 3.2, 3.5) * (1 - seg(t, 7.5, 7.7)); lift = .35 * sin(pi * seg(t, 3.2, 3.6)) + .035 * abs(sin(t * 2 * pi * 6)) * rev + .03 * abs(sin(2 * pi * (t - 4.5) * 4)) * idle * 2; pitch += .012 * sin(2 * pi * (t - 4.5) * 4) * idle; roll += .02 * sin(t * 2 * pi * 9) * rev + .012 * sin(2 * pi * (t - 4.5) * 2) * idle
    W3 = 2 * pi / 3; hop = max(0, sin(2 * pi * (t - 6.3) / .5)) * (6.3 <= t <= 7.3); lift += .13 * hop; roll += .05 * sin(2 * pi * (t - 6.3) / 1.0) * (6.3 <= t <= 7.3) # a happy little dance
    if t > 8.1: x = REST[0] + keys(t, (8.1, 0), (8.4, 1.6), (END, 9.5))
    sq = keys(t, (1.42, 0), (1.48, .13), (1.58, -.05), (1.68, 0), (1.8, 0), (1.86, .15), (1.96, -.05), (2.1, 0), (2.66, -.06), (2.72, .2), (2.86, -.05), (3.0, 0)) + .03 * hop
    dist = x if t < 1.2 else STOP - y + (x - REST[0] if t > 8.1 else 0); A.drive(x, y, yaw, pitch, roll, lift, max(-.1, sq), dist / .5, steer=keys(t, (.38, 0), (.6, -.5), (.95, .2), (1.15, 0), (7.5, 0), (7.8, .4), (8.3, 0)))
    # the face
    blinks = max([max(0, 1 - abs(t - b) / .08) for b in (1.08, 3.3, 5.75, 7.42)] + [0]); angry = keys(t, (.4, .2), (.9, .2), (1.15, 1), (2.7, 1), (2.76, 0)); wide = keys(t, (.45, 0), (.6, .8), (.95, .8), (1.1, 0), (2.7, 0), (2.76, 1.4), (3.15, 1.2), (3.4, 0)); happy = keys(t, (6.15, 0), (6.3, 1), (7.25, 1), (7.4, 0), (8.0, 0), (8.2, .2))
    look = keys(t, (.4, (0, 0)), (.7, (-.5, 0)), (1.0, (0, 0)), (2.72, (0, 0)), (2.85, (.4, .3)), (3.0, (-.4, .3)), (3.15, (.2, -.2)), (3.35, (0, 0)), (3.55, (-1, .35)), (5.6, (-1, .3)), (5.8, (-.05, 0)), (7.5, (-1, .33)), (7.7, (-1, .2)), (8.0, (.6, 0))) if t < 4.5 or t > 7.5 else keys(t, (4.5, (-1, .33)), (5.6, (-1, .3)), (5.8, (-.05, 0)), (7.25, (-.05, 0)), (7.5, (-1, .33)))
    A.face(look, blinks, min(1, max(0, angry)), max(0, wide), min(1, max(0, happy)))
    for i, q in enumerate(A.tassels): q.rotation_euler = (keys(t, (.4, .5), (.8, .3), (1.1, -.2), (1.3, .3), (1.48, -.8), (1.6, .3), (1.86, -.9), (2.0, .4), (2.3, 0), (2.6, .5), (2.72, -1.1), (2.85, .6), (3.0, -.4), (3.2, .15), (3.5, 0), (8.0, 0), (8.3, .2)) + .07 * sin(2 * pi * (t - 4.5) * 2 + i * .7), (keys(t, (.4, 0), (.65, -.6), (.95, .5), (1.15, -.15), (1.3, 0), (8.0, 0), (8.3, .5)) if t < 4.5 or t > 7.5 else 0) + .1 * hop * (1 if i % 2 else -1), 0)
    # the sign spins out of the car and lands beside it
    k = keys(t, (3.3, 0), (3.85, 1.12), (4.02, .96), (4.15, 1.01), (4.25, 1)) if t < 4.5 else 1 - ease(seg(t, 7.5, 7.88)); k = max(.001, k); u = ease(seg(t, 3.3, 3.95)) if t < 4.5 else 1 - ease(seg(t, 7.5, 7.88)); a, b = V((2.4, .6, -.3)), V((-2.85, .5, .85)); p = a.lerp(b, u); p.z += 1.7 * sin(u * pi)
    A.sign.location = p; A.sign.scale = (k,) * 3; A.sign.rotation_euler = (0, keys(t, (3.3, -.9), (3.95, .14), (4.12, -.03), (4.25, .03)) if t < 4.5 else .03 + .9 * (1 - u), (1 - u) * 2 * pi)
    lights(A, t)
def ride(A, t, x):
    s = 2 * pi * 2 * t; A.drive(x, 0, YAW, .045 * sin(s), .025 * sin(s + 1), .13 * max(0, sin(s)) + .04 * abs(sin(2 * s + .6)), .025 * -sin(s), (t % .5) / .5 * 2 * pi * 2, 0); A.face((.35, 0), 0, .2, .15, 0)
    for i, q in enumerate(A.tassels): q.rotation_euler = (.5 + .22 * sin(s + i * .5), .18 * sin(2 * s + i), 0)
    lights(A, t)
def lights(A, t):
    on = lambda ph: 1 if ((t + 40) * 4 + ph) % 2 < 1 else 0
    for m, ph, lo, hi in ((A.BA, 0, .25, 2.6), (A.BB, 1, .15, 2.4), (A.RA, 0, .15, 2.2), (A.RB, 1, .15, 2.0)): next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Emission Strength'].default_value = hi if on(ph) else lo
