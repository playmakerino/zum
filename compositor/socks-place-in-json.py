# socks-place-in-json.py - put the place of the print file on each sock into the json of the compression-socks photos.
#   python socks-place-in-json.py <measure.json> [name ...]        (no names: every photo in the measure file)
# The two socks of a pair are the same piece seen twice, so the engine must not keep them apart (placeFile). Each json gets
# start 'mesh' (engine: meshStart, the file lies where the mesh puts it) and its meshes are moved so that the middle of the
# file sits on the middle of the sock. A sock seen from its other side (FACE_R below: the toe points right when the cuff is
# up) takes the next strip of the file: moved on by the width of a sock, so the two faces meet at the back of the leg.
# measure.json: { name: { panel: { mid:[u,v], width, height } } } in px of the mesh box, from the middle of the box
# (the engine's own tables, read per pixel of the map).
# move() is also used alone (import it) for a json kept outside the repo: the Scrubloom socks on ssshub, 2026-12-31.
# Run once on the json as committed: a second run moves the meshes again from the new measures (which are then ~0).
import json, sys

FACE_R = {'compression-socks-7': ['2'], 'compression-socks-8': ['2'], 'compression-socks-9': ['3'],
          'compression-socks-10': ['2', '3'], 'compression-socks-14': ['2', '3']}

def move(L, dx, dy):
    q = L.get('quiltWarp')
    if q and q.get('warpStyle') != 'warpNone':   # Split Warp: the cuts say which part of the file each patch carries
        e = q['customEnvelopeWarp']
        e['quiltSliceX']['quiltSliceX'] = [round(v + dx, 1) for v in e['quiltSliceX']['quiltSliceX']]
        e['quiltSliceY']['quiltSliceY'] = [round(v + dy, 1) for v in e['quiltSliceY']['quiltSliceY']]
        return 'cuts'
    w = L['warp']
    if w.get('warpStyle') != 'warpNone': raise SystemExit('custom warp without cuts: not handled')
    B = w['bounds']; bw, bh = B['Rght'] - B['Left'], B['Btom'] - B['Top']
    for key in ('Trnf', 'nonAffineTransform'):   # Free Transform only: the layer is dragged along its own axes
        T = L.get(key)
        if not T: continue
        ux, uy, vx, vy = (T[2] - T[0]) / bw, (T[3] - T[1]) / bw, (T[6] - T[0]) / bh, (T[7] - T[1]) / bh
        L[key] = [round(T[i] - dx * (ux, uy)[i % 2] - dy * (vx, vy)[i % 2], 1) for i in range(8)]
    return 'transform'

if __name__ == '__main__':
    M = json.load(open(sys.argv[1]))
    for name in sys.argv[2:] or sorted(M):
        path = 'mock-json/%s.json' % name
        J = json.load(open(path)); m = M[name]
        if J.get('start') == 'mesh': print(name, 'already placed, skipped'); continue
        wide = sum(p['width'] for p in m.values()) / len(m)
        out = {'canvas': J['canvas'], 'start': 'mesh'}; out.update({k: v for k, v in J.items() if k != 'canvas'})
        for k, L in out['panels'].items():
            right = k in FACE_R.get(name, [])
            dx, dy = -m[k]['mid'][0] + (wide if right else 0), -m[k]['mid'][1]
            print(name, k, 'R' if right else 'L', move(L, dx, dy), round(dx), round(dy))
        json.dump(out, open(path, 'w'), separators=(',', ':'))
