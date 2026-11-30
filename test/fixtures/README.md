# Test fixtures

Synthetic elevation files for `test/terrain.test.js`. They hold a made-up
Gaussian hill on a gentle slope at made-up coordinates (45° N, 10° E). No real
terrain or locations.

All files share one 70 × 50 grid at 1 arc second spacing, with one nodata pixel
in the top left corner.

| File | Encoding |
| --- | --- |
| `plain-f32.tif` | Float32, uncompressed, pixel is area |
| `deflate-pred3-tiled.tif` | Float32, Deflate, floating point predictor, 32 × 32 tiles |
| `lzw-pred2-int16.tif` | Int16, LZW, horizontal predictor, 7 row strips |
| `deflate-bigendian-int16.tif` | Int16, Deflate, big endian |
| `point-f32.tif` | Float32, pixel is point, EPSG:4326 key |
| `projected.tif` | Marked as projected (UTM zone 52N). Must be refused |
| `hill.asc` | ESRI ASCII grid of the same values |
| `expected.json` | Sums, range and peak the tests compare against |

They were written by `make_fixtures.py` (Python, NumPy and tifffile), which builds the hill
with NumPy and writes each encoding with the GeoTIFF tags 33550, 33922, 34735 and
42113. Run `python3 make_fixtures.py .` in this folder to rebuild them.
