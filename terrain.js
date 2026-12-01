/*
 * terrain.js
 *
 * Reads elevation data for the simulator and maps it onto the local grid.
 * No dependencies. Loads as a plain <script> (window.Terrain) or with
 * require() in Node for the tests.
 *
 * Supported input
 *   GeoTIFF in WGS84 latitude and longitude (EPSG:4326), one band, 8 to 64 bit
 *   integer or float, uncompressed, LZW or Deflate, predictor 1, 2 or 3, strips
 *   or tiles. This covers the Copernicus DEM GLO-30 and GLO-90 tiles.
 *   ESRI ASCII grid (.asc) in latitude and longitude.
 *
 * Projected rasters (for example UTM or Korea 2000) are refused with a message
 * explaining how to convert them, because getting a projection wrong would put
 * every hill in the wrong place.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Terrain = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const EARTH_RADIUS = 6371008.8; // metres, mean radius

  // ---------------------------------------------------------------------------
  // Decompression
  // ---------------------------------------------------------------------------

  // zlib-wrapped Deflate. Uses the browser's DecompressionStream, or Node's zlib.
  async function inflate(bytes) {
    if (typeof DecompressionStream !== 'undefined') {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    // Node
    const zlib = require('node:zlib');
    return new Uint8Array(zlib.inflateSync(bytes));
  }

  // TIFF LZW (MSB first, early change).
  function lzwDecode(input, expectedLength) {
    const out = new Uint8Array(expectedLength);
    let outPos = 0;
    let dict = [];
    const reset = () => {
      dict = [];
      for (let i = 0; i < 256; i++) dict.push(Uint8Array.of(i));
      dict.push(null, null); // 256 clear, 257 end
    };
    reset();
    let bitPos = 0;
    let width = 9;
    let prev = null;
    const totalBits = input.length * 8;
    const read = () => {
      if (bitPos + width > totalBits) return 257;
      let v = 0;
      for (let i = 0; i < width; i++) {
        const bit = (input[(bitPos + i) >> 3] >> (7 - ((bitPos + i) & 7))) & 1;
        v = (v << 1) | bit;
      }
      bitPos += width;
      return v;
    };
    const emit = (seq) => {
      const n = Math.min(seq.length, out.length - outPos);
      out.set(n === seq.length ? seq : seq.subarray(0, n), outPos);
      outPos += n;
    };
    for (;;) {
      const code = read();
      if (code === 257) break;
      if (code === 256) {
        reset();
        width = 9;
        prev = null;
        continue;
      }
      let entry;
      if (code < dict.length && dict[code]) {
        entry = dict[code];
        if (prev) {
          const add = new Uint8Array(prev.length + 1);
          add.set(prev);
          add[prev.length] = entry[0];
          dict.push(add);
        }
      } else if (prev) {
        entry = new Uint8Array(prev.length + 1);
        entry.set(prev);
        entry[prev.length] = prev[0];
        dict.push(entry);
      } else {
        throw new Error('Corrupt LZW data');
      }
      emit(entry);
      prev = entry;
      if (dict.length + 1 >= 1 << width && width < 12) width++;
      if (outPos >= out.length) break;
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // TIFF structure
  // ---------------------------------------------------------------------------

  const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8 };

  function readIfd(view, offset, little, big) {
    const tags = {};
    const count = big ? Number(view.getBigUint64(offset, little)) : view.getUint16(offset, little);
    let p = offset + (big ? 8 : 2);
    const entrySize = big ? 20 : 12;
    for (let i = 0; i < count; i++, p += entrySize) {
      const tag = view.getUint16(p, little);
      const type = view.getUint16(p + 2, little);
      const n = big ? Number(view.getBigUint64(p + 4, little)) : view.getUint32(p + 4, little);
      const size = (TYPE_SIZE[type] || 1) * n;
      const inline = size <= (big ? 8 : 4);
      const valueOffset = inline ? p + (big ? 12 : 8) : big ? Number(view.getBigUint64(p + 12, little)) : view.getUint32(p + 8, little);
      tags[tag] = readValues(view, type, n, valueOffset, little);
    }
    return tags;
  }

  function readValues(view, type, n, off, little) {
    if (type === 2) {
      let s = '';
      for (let i = 0; i < n; i++) {
        const c = view.getUint8(off + i);
        if (c === 0) break;
        s += String.fromCharCode(c);
      }
      return s;
    }
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
      switch (type) {
        case 1: case 7: out[i] = view.getUint8(off + i); break;
        case 6: out[i] = view.getInt8(off + i); break;
        case 3: out[i] = view.getUint16(off + i * 2, little); break;
        case 8: out[i] = view.getInt16(off + i * 2, little); break;
        case 4: case 13: out[i] = view.getUint32(off + i * 4, little); break;
        case 9: out[i] = view.getInt32(off + i * 4, little); break;
        case 11: out[i] = view.getFloat32(off + i * 4, little); break;
        case 12: out[i] = view.getFloat64(off + i * 8, little); break;
        case 16: case 18: out[i] = Number(view.getBigUint64(off + i * 8, little)); break;
        case 17: out[i] = Number(view.getBigInt64(off + i * 8, little)); break;
        case 5: out[i] = view.getUint32(off + i * 8, little) / view.getUint32(off + i * 8 + 4, little); break;
        case 10: out[i] = view.getInt32(off + i * 8, little) / view.getInt32(off + i * 8 + 4, little); break;
        default: throw new Error('Unsupported TIFF field type ' + type);
      }
    }
    return out;
  }

  const first = (v, d) => (v === undefined ? d : Array.isArray(v) ? v[0] : v);

  function parseGeoKeys(dir) {
    const keys = {};
    if (!dir || dir.length < 4) return keys;
    const n = dir[3];
    for (let i = 0; i < n; i++) {
      const [id, loc, , value] = dir.slice(4 + i * 4, 8 + i * 4);
      if (loc === 0) keys[id] = value; // only short values are needed here
    }
    return keys;
  }

  // ---------------------------------------------------------------------------
  // GeoTIFF reader
  // ---------------------------------------------------------------------------

  async function readGeoTIFF(buffer) {
    const view = new DataView(buffer);
    const order = view.getUint16(0, false);
    if (order !== 0x4949 && order !== 0x4d4d) throw new Error('Not a TIFF file');
    const little = order === 0x4949;
    const magic = view.getUint16(2, little);
    const big = magic === 43;
    if (magic !== 42 && !big) throw new Error('Not a TIFF file');
    const ifdOffset = big ? Number(view.getBigUint64(8, little)) : view.getUint32(4, little);
    const t = readIfd(view, ifdOffset, little, big);

    const width = first(t[256]);
    const height = first(t[257]);
    const bits = first(t[258], 1);
    const compression = first(t[259], 1);
    const spp = first(t[277], 1);
    const predictor = first(t[317], 1);
    const format = first(t[339], 1);
    if (spp !== 1) throw new Error('Elevation file must have one band, this one has ' + spp);
    if (![1, 5, 8, 32946].includes(compression)) {
      throw new Error('Unsupported compression (code ' + compression + '). Re-save as Deflate, LZW or uncompressed.');
    }
    if (![1, 2, 3].includes(predictor)) throw new Error('Unsupported predictor ' + predictor);

    // Georeferencing
    const geo = parseGeoKeys(t[34735]);
    const modelType = geo[1024];
    if (modelType === 1) {
      throw new Error(
        'This file uses a projected coordinate system. Convert it to latitude and longitude first, for example: gdalwarp -t_srs EPSG:4326 in.tif out.tif',
      );
    }
    const geographicType = geo[2048];
    const notes = [];
    if (geographicType !== undefined && geographicType !== 4326) {
      notes.push('Geographic system ' + geographicType + ' read as WGS84.');
    }
    const scale = t[33550];
    const tie = t[33922];
    if (!scale || !tie) {
      throw new Error('No georeferencing found. The file needs a GeoTIFF tie point and pixel scale.');
    }
    const pointRaster = geo[1025] === 2; // PixelIsPoint: tie point is the centre of the pixel
    const [ti, tj, , tx, ty] = tie;
    const dLon = scale[0];
    const dLat = scale[1];
    const half = pointRaster ? 0 : 0.5;
    const lon0 = tx + (half - ti) * dLon; // centre of column 0
    const lat0 = ty - (half - tj) * dLat; // centre of row 0
    if (Math.abs(lon0) > 360 || Math.abs(lat0) > 90 || dLon <= 0 || dLat <= 0 || dLon > 1 || dLat > 1) {
      throw new Error('The coordinates in this file do not look like latitude and longitude.');
    }

    const nodataTag = t[42113];
    const nodata = nodataTag !== undefined && String(nodataTag).trim() !== '' ? Number(String(nodataTag).trim()) : null;

    // Blocks (tiles or strips)
    const tiled = t[322] !== undefined;
    const bw = tiled ? first(t[322]) : width;
    const bh = tiled ? first(t[323]) : first(t[278], height);
    const offsets = tiled ? t[324] : t[273];
    const counts = tiled ? t[325] : t[279];
    const across = Math.ceil(width / bw);
    const bytesPer = bits / 8;
    const data = new Float32Array(width * height);

    for (let b = 0; b < offsets.length; b++) {
      const raw = new Uint8Array(buffer, offsets[b], counts[b]);
      const rowsHere = tiled ? bh : Math.min(bh, height - b * bh);
      const expected = bw * rowsHere * bytesPer;
      let bytes;
      if (compression === 1) bytes = raw.slice();
      else if (compression === 5) bytes = lzwDecode(raw, expected);
      else bytes = await inflate(raw);
      if (bytes.length < expected) {
        const padded = new Uint8Array(expected);
        padded.set(bytes);
        bytes = padded;
      }
      const values = decodeBlock(bytes, bw, rowsHere, bits, format, predictor, little);
      const bx = tiled ? (b % across) * bw : 0;
      const by = tiled ? Math.floor(b / across) * bh : b * bh;
      for (let r = 0; r < rowsHere; r++) {
        const y = by + r;
        if (y >= height) break;
        const n = Math.min(bw, width - bx);
        for (let c = 0; c < n; c++) data[y * width + bx + c] = values[r * bw + c];
      }
    }

    return finish({ width, height, data, nodata, lon0, lat0, dLon, dLat, notes });
  }

  function decodeBlock(bytes, w, h, bits, format, predictor, little) {
    const bps = bits / 8;
    const out = new Float64Array(w * h);
    if (predictor === 3) {
      // Floating point predictor: per row, bytes are differenced, then stored
      // as byte planes, most significant byte first.
      const rowLen = w * bps;
      const tmp = new Uint8Array(bps);
      const tv = new DataView(tmp.buffer);
      for (let r = 0; r < h; r++) {
        const row = bytes.subarray(r * rowLen, (r + 1) * rowLen);
        for (let i = 1; i < rowLen; i++) row[i] = (row[i] + row[i - 1]) & 0xff;
        for (let c = 0; c < w; c++) {
          for (let k = 0; k < bps; k++) tmp[k] = row[k * w + c];
          out[r * w + c] = bps === 4 ? tv.getFloat32(0, false) : tv.getFloat64(0, false);
        }
      }
      return out;
    }
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const get = (i) => {
      const o = i * bps;
      if (format === 3) return bps === 4 ? v.getFloat32(o, little) : v.getFloat64(o, little);
      if (format === 2) return bps === 1 ? v.getInt8(o) : bps === 2 ? v.getInt16(o, little) : v.getInt32(o, little);
      return bps === 1 ? v.getUint8(o) : bps === 2 ? v.getUint16(o, little) : v.getUint32(o, little);
    };
    for (let i = 0; i < w * h; i++) out[i] = get(i);
    if (predictor === 2) {
      // Horizontal differencing on integer samples, wrapping at the sample size.
      const mod = 2 ** bits;
      const signed = format === 2;
      for (let r = 0; r < h; r++) {
        for (let c = 1; c < w; c++) {
          let x = (out[r * w + c] + out[r * w + c - 1]) % mod;
          if (x < 0) x += mod;
          if (signed && x >= mod / 2) x -= mod;
          if (!signed && x >= mod) x -= mod;
          out[r * w + c] = x;
        }
      }
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // ESRI ASCII grid
  // ---------------------------------------------------------------------------

  function readAsciiGrid(text) {
    const lines = text.split(/\r?\n/);
    const head = {};
    let i = 0;
    for (; i < lines.length; i++) {
      const m = lines[i].trim().match(/^([a-zA-Z_]+)\s+(-?[\d.eE+-]+)$/);
      if (!m) break;
      head[m[1].toLowerCase()] = Number(m[2]);
    }
    const width = head.ncols;
    const height = head.nrows;
    const cell = head.cellsize;
    if (!width || !height || !cell) throw new Error('Not an ESRI ASCII grid (missing ncols, nrows or cellsize).');
    const corner = head.xllcorner !== undefined;
    const lon0 = (corner ? head.xllcorner : head.xllcenter) + (corner ? cell / 2 : 0);
    const latBottom = (corner ? head.yllcorner : head.yllcenter) + (corner ? cell / 2 : 0);
    const lat0 = latBottom + (height - 1) * cell;
    if (Math.abs(lon0) > 360 || Math.abs(lat0) > 90 || cell > 1) {
      throw new Error('The coordinates in this grid do not look like latitude and longitude. Convert it to EPSG:4326 first.');
    }
    const data = new Float32Array(width * height);
    const nums = lines.slice(i).join(' ').trim().split(/\s+/);
    if (nums.length < width * height) throw new Error('Grid has fewer values than ncols × nrows.');
    for (let k = 0; k < width * height; k++) data[k] = Number(nums[k]);
    const nodata = head.nodata_value !== undefined ? head.nodata_value : null;
    return finish({ width, height, data, nodata, lon0, lat0, dLon: cell, dLat: cell, notes: [] });
  }

  function finish(dem) {
    let min = Infinity;
    let max = -Infinity;
    let missing = 0;
    for (let k = 0; k < dem.data.length; k++) {
      const z = dem.data[k];
      if (!Number.isFinite(z) || (dem.nodata !== null && z === dem.nodata) || z < -1000) {
        dem.data[k] = NaN;
        missing++;
        continue;
      }
      if (z < min) min = z;
      if (z > max) max = z;
    }
    dem.min = min;
    dem.max = max;
    dem.missing = missing;
    dem.bounds = {
      west: dem.lon0 - dem.dLon / 2,
      east: dem.lon0 + (dem.width - 0.5) * dem.dLon,
      north: dem.lat0 + dem.dLat / 2,
      south: dem.lat0 - (dem.height - 0.5) * dem.dLat,
    };
    dem.center = {
      lat: (dem.bounds.north + dem.bounds.south) / 2,
      lon: (dem.bounds.east + dem.bounds.west) / 2,
    };
    return dem;
  }

  async function readElevation(name, buffer) {
    if (/\.(asc|txt)$/i.test(name)) return readAsciiGrid(new TextDecoder().decode(buffer));
    return readGeoTIFF(buffer);
  }

  // ---------------------------------------------------------------------------
  // Compact grids for fetching elevation over the network
  // ---------------------------------------------------------------------------

  // Average k × k blocks of cells (missing cells are skipped). Copernicus
  // 30 m tiles become about 90 m, ample for the terrain wind (64 cells over the
  // map) and a ninth of the size.
  function downsample(dem, k) {
    const w = Math.floor(dem.width / k);
    const h = Math.floor(dem.height / k);
    const data = new Float32Array(w * h);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        let s = 0;
        let n = 0;
        for (let b = 0; b < k; b++) {
          const row = (j * k + b) * dem.width + i * k;
          for (let a = 0; a < k; a++) {
            const z = dem.data[row + a];
            if (Number.isFinite(z)) {
              s += z;
              n++;
            }
          }
        }
        data[j * w + i] = n ? s / n : NaN;
      }
    }
    return {
      width: w,
      height: h,
      data,
      nodata: null,
      lon0: dem.lon0 + ((k - 1) / 2) * dem.dLon,
      lat0: dem.lat0 - ((k - 1) / 2) * dem.dLat,
      dLon: dem.dLon * k,
      dLat: dem.dLat * k,
      notes: dem.notes || [],
    };
  }

  // Whole metres in 16 bits, -32768 for missing.
  function packGrid(dem) {
    const out = new Int16Array(dem.width * dem.height);
    for (let k = 0; k < out.length; k++) {
      const z = dem.data[k];
      out[k] = Number.isFinite(z) ? Math.max(-32767, Math.min(32767, Math.round(z))) : -32768;
    }
    return { meta: { width: dem.width, height: dem.height, lon0: dem.lon0, lat0: dem.lat0, dLon: dem.dLon, dLat: dem.dLat }, data: out };
  }

  function unpackGrid(meta, int16) {
    const data = new Float32Array(int16.length);
    for (let k = 0; k < data.length; k++) data[k] = int16[k] === -32768 ? NaN : int16[k];
    return finish({ ...meta, data, nodata: null, notes: [] });
  }

  // Sea or no data: a flat grid at sea level over a whole 1° square, used
  // where the Copernicus collection has no tile because it is all sea.
  function seaTile(south, west, cellsPerDegree) {
    const n = cellsPerDegree;
    const d = 1 / n;
    return finish({ width: n, height: n, data: new Float32Array(n * n), nodata: null, lon0: west + d / 2, lat0: south + 1 - d / 2, dLon: d, dLat: d, notes: [] });
  }

  // Join neighbouring grids into one, on the finest grid spacing among them.
  function mergeElevation(parts) {
    if (parts.length === 1) return parts[0];
    const dLon = Math.min(...parts.map((p) => p.dLon));
    const dLat = Math.min(...parts.map((p) => p.dLat));
    const west = Math.min(...parts.map((p) => p.bounds.west));
    const east = Math.max(...parts.map((p) => p.bounds.east));
    const south = Math.min(...parts.map((p) => p.bounds.south));
    const north = Math.max(...parts.map((p) => p.bounds.north));
    const width = Math.round((east - west) / dLon);
    const height = Math.round((north - south) / dLat);
    const data = new Float32Array(width * height);
    const lon0 = west + dLon / 2;
    const lat0 = north - dLat / 2;
    for (let j = 0; j < height; j++) {
      const lat = lat0 - j * dLat;
      for (let i = 0; i < width; i++) {
        const lon = lon0 + i * dLon;
        let z = NaN;
        for (const p of parts) {
          if (lat >= p.bounds.south && lat <= p.bounds.north && lon >= p.bounds.west && lon <= p.bounds.east) {
            z = sample(p, lat, lon);
            if (Number.isFinite(z)) break;
          }
        }
        data[j * width + i] = z;
      }
    }
    return finish({ width, height, data, nodata: null, lon0, lat0, dLon, dLat, notes: [] });
  }

  // The 1° squares (south west corners) that a map frame covers.
  function tilesCovering(frame) {
    const sw = frame.toLatLon(0, 0);
    const ne = frame.toLatLon(frame.size, frame.size);
    const out = [];
    for (let lat = Math.floor(sw.lat); lat <= Math.floor(ne.lat); lat++) {
      for (let lon = Math.floor(sw.lon); lon <= Math.floor(ne.lon); lon++) out.push({ lat, lon });
    }
    return out;
  }

  // Name of a Copernicus GLO-30 tile, as in the public AWS collection.
  function copernicusName(lat, lon) {
    const ns = lat >= 0 ? `N${String(lat).padStart(2, '0')}` : `S${String(-lat).padStart(2, '0')}`;
    const ew = lon >= 0 ? `E${String(lon).padStart(3, '0')}` : `W${String(-lon).padStart(3, '0')}`;
    return `Copernicus_DSM_COG_10_${ns}_00_${ew}_00_DEM`;
  }

  // Bilinear elevation at a latitude and longitude, or NaN outside the data.
  function sample(dem, lat, lon) {
    const fx = (lon - dem.lon0) / dem.dLon;
    const fy = (dem.lat0 - lat) / dem.dLat;
    if (fx < -0.5 || fy < -0.5 || fx > dem.width - 0.5 || fy > dem.height - 0.5) return NaN;
    const x0 = Math.max(0, Math.min(dem.width - 1, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(dem.height - 1, Math.floor(fy)));
    const x1 = Math.min(dem.width - 1, x0 + 1);
    const y1 = Math.min(dem.height - 1, y0 + 1);
    const ax = Math.max(0, Math.min(1, fx - x0));
    const ay = Math.max(0, Math.min(1, fy - y0));
    const z = (x, y) => dem.data[y * dem.width + x];
    const top = z(x0, y0) * (1 - ax) + z(x1, y0) * ax;
    const bot = z(x0, y1) * (1 - ax) + z(x1, y1) * ax;
    return top * (1 - ay) + bot * ay;
  }

  // ---------------------------------------------------------------------------
  // Local frame: metres east and north of the map's south west corner
  // ---------------------------------------------------------------------------

  // Equirectangular about the map centre. Over a 16 km map the scale error is
  // far below the 30 m resolution of the elevation data.
  function makeFrame(centerLat, centerLon, size) {
    const k = (Math.PI / 180) * EARTH_RADIUS;
    const kx = k * Math.cos((centerLat * Math.PI) / 180);
    return {
      centerLat,
      centerLon,
      size,
      toLocal: (lat, lon) => ({ x: (lon - centerLon) * kx + size / 2, y: (lat - centerLat) * k + size / 2 }),
      toLatLon: (x, y) => ({ lat: centerLat + (y - size / 2) / k, lon: centerLon + (x - size / 2) / kx }),
    };
  }

  // Elevations at the centres of an n × n grid over the frame. Row 0 is south.
  function gridElevation(dem, frame, n) {
    const out = new Float32Array(n * n);
    const cell = frame.size / n;
    let missing = 0;
    for (let iy = 0; iy < n; iy++) {
      for (let ix = 0; ix < n; ix++) {
        const ll = frame.toLatLon((ix + 0.5) * cell, (iy + 0.5) * cell);
        const z = sample(dem, ll.lat, ll.lon);
        out[iy * n + ix] = z;
        if (!Number.isFinite(z)) missing++;
      }
    }
    return { n, cell, z: out, missing };
  }

  // Shaded relief in 0..1 for a grid from gridElevation, light from the north west.
  // zFactor exaggerates relief for display only, as is usual for shaded relief.
  function hillshade(grid, azimuthDeg = 315, altitudeDeg = 45, zFactor = 1) {
    const { n, cell, z } = grid;
    const out = new Float32Array(n * n);
    const az = ((360 - azimuthDeg + 90) * Math.PI) / 180;
    const alt = (altitudeDeg * Math.PI) / 180;
    const at = (x, y) => {
      const v = z[Math.max(0, Math.min(n - 1, y)) * n + Math.max(0, Math.min(n - 1, x))];
      return Number.isFinite(v) ? v : NaN;
    };
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const dzdx = (zFactor * (at(x + 1, y) - at(x - 1, y))) / (2 * cell);
        const dzdy = (zFactor * (at(x, y + 1) - at(x, y - 1))) / (2 * cell);
        if (!Number.isFinite(dzdx) || !Number.isFinite(dzdy)) {
          out[y * n + x] = NaN;
          continue;
        }
        const slope = Math.atan(Math.hypot(dzdx, dzdy));
        const aspect = Math.atan2(dzdy, -dzdx);
        const v = Math.sin(alt) * Math.cos(slope) + Math.cos(alt) * Math.sin(slope) * Math.cos(az - aspect);
        out[y * n + x] = Math.max(0, Math.min(1, v));
      }
    }
    return out;
  }

  // A made-up landscape for the built-in example: a winding valley between
  // ridges about 450 m higher, and a hill to the north east. Not a real place.
  // Elevation is defined in metres east and north of the centre.
  function exampleElevation(ex, ny) {
    const axis = 400 * Math.sin(ex / 1800);
    const off = Math.abs(ny - axis);
    const ridge = 450 * Math.min(1, Math.max(0, (off - 600) / 1200));
    const hill = 250 * Math.exp(-(((ex - 2500) / 700) ** 2 + ((ny - 2300) / 700) ** 2));
    return 120 + ridge + hill;
  }

  function syntheticDem({ centerLat = 0, centerLon = 0, size = 12000 } = {}) {
    const d = 1 / 3600;
    const k = (Math.PI / 180) * EARTH_RADIUS;
    const kx = k * Math.cos((centerLat * Math.PI) / 180);
    const width = Math.ceil(size / (d * kx));
    const height = Math.ceil(size / (d * k));
    const lon0 = centerLon - ((width - 1) / 2) * d;
    const lat0 = centerLat + ((height - 1) / 2) * d;
    const data = new Float32Array(width * height);
    for (let r = 0; r < height; r++) {
      for (let c = 0; c < width; c++) {
        const ex = (lon0 + c * d - centerLon) * kx;
        const ny = (lat0 - r * d - centerLat) * k;
        data[r * width + c] = exampleElevation(ex, ny);
      }
    }
    const dem = finish({ width, height, data, nodata: null, lon0, lat0, dLon: d, dLat: d, notes: ['Synthetic example, not a real place.'] });
    dem.name = 'example terrain';
    return dem;
  }

  function formatLatLon(lat, lon, digits = 5) {
    const ns = lat >= 0 ? 'N' : 'S';
    const ew = lon >= 0 ? 'E' : 'W';
    return `${Math.abs(lat).toFixed(digits)}° ${ns}, ${Math.abs(lon).toFixed(digits)}° ${ew}`;
  }

  return {
    downsample,
    packGrid,
    unpackGrid,
    seaTile,
    mergeElevation,
    tilesCovering,
    copernicusName,
    finish,
    readGeoTIFF,
    readAsciiGrid,
    readElevation,
    lzwDecode,
    sample,
    makeFrame,
    gridElevation,
    hillshade,
    formatLatLon,
    exampleElevation,
    syntheticDem,
    EARTH_RADIUS,
  };
});
