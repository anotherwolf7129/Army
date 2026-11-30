import json, numpy as np, tifffile, sys
out = sys.argv[1]
W, H = 70, 50
d = 1/3600            # 1 arc-second, like GLO-30
lon_w, lat_n = 10.0, 45.0   # synthetic hill, made-up coordinates
cols, rows = np.meshgrid(np.arange(W), np.arange(H))
z = (100 + 400*np.exp(-(((cols-40)/12.0)**2 + ((rows-20)/9.0)**2)) + 0.25*cols).astype(np.float32)
z[0, 0] = -32767     # one nodata pixel

def geokeys(model=2, raster=1, extra=()):
    keys = [(1024, model), (1025, raster)] + list(extra)
    out = [1, 1, 0, len(keys)]
    for k, v in keys: out += [k, 0, 1, v]
    return out

def write(name, arr, raster=1, model=2, extra=(), **kw):
    tie = (0.0, 0.0, 0.0, lon_w, lat_n, 0.0) if raster == 1 else (0.0, 0.0, 0.0, lon_w + d/2, lat_n - d/2, 0.0)
    tags = [(33550, 12, 3, (d, d, 0.0), True), (33922, 12, 6, tie, True), (34735, 3, len(geokeys(model, raster, extra)), geokeys(model, raster, extra), True), (42113, 2, 0, '-32767', True)]
    tifffile.imwrite(f'{out}/{name}', arr, extratags=tags, photometric='minisblack', **kw)

write('plain-f32.tif', z)
write('deflate-pred3-tiled.tif', z, compression='zlib', predictor=3, tile=(32, 32))
write('lzw-pred2-int16.tif', np.round(z).astype(np.int16), compression='lzw', predictor=2, rowsperstrip=7)
write('deflate-bigendian-int16.tif', np.round(z).astype(np.int16), compression='zlib', byteorder='>', rowsperstrip=16)
write('point-f32.tif', z, raster=2, extra=[(2048, 4326)])
write('projected.tif', z, model=1, extra=[(3072, 32652)])

# ESRI ASCII grid, lower left corner
with open(f'{out}/hill.asc', 'w') as f:
    f.write(f'ncols {W}\nnrows {H}\nxllcorner {lon_w}\nyllcorner {lat_n - H*d}\ncellsize {d}\nNODATA_value -32767\n')
    for r in range(H): f.write(' '.join(f'{v:.3f}' for v in z[r]) + '\n')

valid = z[z > -1000].astype(np.float64)
zi = np.round(z).astype(np.int16).astype(np.float64); zi = zi[zi > -1000]
json.dump({'width': W, 'height': H, 'd': d, 'lon_w': lon_w, 'lat_n': lat_n,
           'sum_f32': float(valid.sum()), 'sum_i16': float(zi.sum()),
           'min': float(valid.min()), 'max': float(valid.max()),
           'peak': {'row': 20, 'col': 40, 'z': float(z[20, 40])}}, open(f'{out}/expected.json', 'w'), indent=1)
print('ok', float(valid.min()), float(valid.max()))
