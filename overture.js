// Reads places from Overture Maps: one huge free file (PMTiles format) that is downloaded a few small squares at a time.
const OVERTURE = "https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/";
const FIRST_READ = 16384; // The file format keeps its header and first index in the first 16 KB.
const MERGE_GAP = 65536; // Squares this close together in the file are fetched as one piece.

// The PMTiles number of a map square: its position along a Hilbert curve, after all smaller zooms.
function tileId(z, x, y) {
  const n = 2 ** z;
  let id = (4 ** z - 1) / 3;
  for (let s = n / 2; s >= 1; s /= 2) {
    const right = x & s ? 1 : 0;
    const down = y & s ? 1 : 0;
    id += s * s * ((3 * right) ^ down);
    if (down) continue;
    if (right) [x, y] = [n - 1 - x, n - 1 - y];
    [x, y] = [y, x];
  }
  return id;
}

function reader(bytes) {
  let at = 0;
  const number = () => {
    let value = 0;
    for (let scale = 1; ; scale *= 128) {
      const byte = bytes[at++];
      value += (byte & 127) * scale;
      if (byte < 128) return value;
    }
  };
  const take = (length) => bytes.subarray(at, (at += length));
  return { number, take, more: () => at < bytes.length };
}

function decodeIndex(bytes) {
  const { number } = reader(bytes);
  const entries = Array.from({ length: number() }, () => ({}));
  let id = 0;
  for (const e of entries) e.id = id += number();
  for (const e of entries) e.run = number();
  for (const e of entries) e.length = number();
  entries.forEach((e, i) => {
    const at = number();
    e.at = at ? at - 1 : entries[i - 1].at + entries[i - 1].length;
  });
  return entries;
}

// A map square (Mapbox Vector Tile) -> its points, as { lat, lon, get(field) }.
// get reads a text field only when asked: most points aren't restaurants and are skipped.
function decodeTile(bytes, z, x, y) {
  const text = new TextDecoder();
  const each = (part, use) => {
    const r = reader(part);
    while (r.more()) {
      const tag = r.number();
      const type = tag & 7;
      use(tag >> 3, type === 0 ? r.number() : r.take(type === 2 ? r.number() : type === 1 ? 8 : 4));
    }
  };
  const read = (part) => {
    let value;
    each(part, (field, v) => {
      if (field === 1) value = text.decode(v);
      else if (field === 2) value = new DataView(v.buffer, v.byteOffset).getFloat32(0, true);
      else if (field === 3) value = new DataView(v.buffer, v.byteOffset).getFloat64(0, true);
      else value = v;
    });
    return value;
  };
  const signed = (n) => (n >>> 1) ^ -(n & 1);
  const points = [];
  each(bytes, (field, layer) => {
    if (field !== 3) return;
    const features = [], keys = [], values = [];
    let size = 4096;
    each(layer, (f, v) => {
      if (f === 2) features.push(v);
      if (f === 3) keys.push(text.decode(v));
      if (f === 4) values.push(v);
      if (f === 5) size = v;
    });
    for (const feature of features) {
      const fields = {}, shape = [];
      each(feature, (f, v) => {
        if (f !== 2 && f !== 4) return;
        const r = reader(v);
        while (r.more()) {
          if (f === 2) fields[keys[r.number()]] = r.number();
          else shape.push(r.number());
        }
      });
      const across = (x + signed(shape[1]) / size) / 2 ** z;
      const down = (y + signed(shape[2]) / size) / 2 ** z;
      points.push({
        lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * down))) * 180) / Math.PI,
        lon: across * 360 - 180,
        get: (name) => (name in fields ? read(values[fields[name]]) : undefined),
      });
    }
  });
  return points;
}

// The map squares that cover a circle.
function tilesAround({ lat, lon }, miles, z) {
  const n = 2 ** z;
  const column = (l) => Math.floor(((l + 180) / 360) * n);
  const row = (l) => Math.floor(((1 - Math.asinh(Math.tan((l * Math.PI) / 180)) / Math.PI) / 2) * n);
  const high = miles / 69;
  const wide = high / Math.cos((lat * Math.PI) / 180);
  const tiles = [];
  for (let x = column(lon - wide); x <= column(lon + wide); x++) {
    for (let y = row(lat + high); y <= row(lat - high); y++) tiles.push({ x, y, id: tileId(z, x, y) });
  }
  return tiles;
}

// Opens the newest monthly file. Old ones are deleted after 60 days, so its name has to be looked up.
async function openOverture(signal) {
  const list = await (await fetch(`${OVERTURE}?list-type=2&delimiter=/&prefix=tiles/`, { signal })).text();
  const releases = [...list.matchAll(/<Prefix>tiles\/(\d[\d.-]*)\/<\/Prefix>/g)].map((m) => m[1]).sort().reverse();
  const get = async (url, at, length) => {
    // no-store: some browsers mix up saved pieces of one large file.
    const res = await fetch(url, { signal, cache: "no-store", headers: { Range: `bytes=${at}-${at + length - 1}` } });
    if (res.status !== 206) throw new Error(`Map file answered ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  };
  const unzip = async (bytes) =>
    new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());

  let url, start;
  for (const release of releases.slice(0, 2)) {
    url = `${OVERTURE}tiles/${release}/places.pmtiles`;
    start = await get(url, 0, FIRST_READ).catch(() => null);
    if (start) break;
  }
  if (!start) throw new Error("No map file found");
  const header = new DataView(start.buffer);
  const long = (at) => Number(header.getBigUint64(at, true));
  const [rootAt, rootLength, leavesAt, tilesAt, zoom] = [long(8), long(16), long(40), long(56), start[101]];

  const indexes = new Map([[0, unzip(start.subarray(rootAt, rootAt + rootLength)).then(decodeIndex)]]);
  const index = (at, length) => {
    if (!indexes.has(at)) indexes.set(at, get(url, at, length).then(unzip).then(decodeIndex));
    return indexes.get(at);
  };
  const find = async (tile) => {
    for (let at = 0, length = 0; ; ) {
      const entry = (await index(at, length)).findLast((e) => e.id <= tile.id);
      if (!entry) return null;
      if (entry.run) return tile.id < entry.id + entry.run ? { ...tile, at: tilesAt + entry.at, length: entry.length } : null;
      [at, length] = [leavesAt + entry.at, entry.length];
    }
  };

  return {
    // Finds the squares and their size without downloading them.
    async plan(here, miles) {
      const tiles = (await Promise.all(tilesAround(here, miles, zoom).map(find))).filter(Boolean).sort((a, b) => a.at - b.at);
      return { tiles, bytes: tiles.reduce((sum, t) => sum + t.length, 0) };
    },
    async read({ tiles }) {
      const pieces = [];
      for (const tile of tiles) {
        const last = pieces.at(-1);
        if (last && tile.at - last.end <= MERGE_GAP) {
          last.tiles.push(tile);
          last.end = Math.max(last.end, tile.at + tile.length);
        } else pieces.push({ at: tile.at, end: tile.at + tile.length, tiles: [tile] });
      }
      const points = await Promise.all(pieces.map(async (piece) => {
        const bytes = await get(url, piece.at, piece.end - piece.at);
        return Promise.all(piece.tiles.map(async (t) =>
          decodeTile(await unzip(bytes.subarray(t.at - piece.at, t.at - piece.at + t.length)), zoom, t.x, t.y)));
      }));
      return points.flat(2);
    },
  };
}

if (typeof module !== "undefined") module.exports = { tileId, decodeTile, tilesAround, openOverture };
