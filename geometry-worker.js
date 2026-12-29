self.onmessage = async ({data: metadata}) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);
  try {
    const response = await fetch("geometry.gz", {signal: controller.signal});
    if (!response.ok || !response.body) throw new Error("Geometry HTTP " + response.status);
    const raw = await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    const meshes = metadata.m.map(mesh => prepareMesh(raw,mesh));
    const volumes = metadata.v.map(volume => raw.slice(volume.o, volume.o + volume.n.reduce((a,b) => a*b,1)));
    const sectionIndex = volumes.map((buffer, index) =>
      indexSections(new Uint8Array(buffer), metadata.v[index].n, metadata.labels));
    const tissueTexture = makeTissueTexture();
    const buffers = meshes.flatMap(mesh => Object.values(mesh).map(array => array.buffer))
      .concat(volumes, sectionIndex.flat().map(axis => axis.buffer), tissueTexture.pixels.buffer);
    self.postMessage({meshes, volumes, sectionIndex, tissueTexture}, buffers);
  } catch (error) {
    self.postMessage({error:String(error)});
  } finally {
    clearTimeout(timeout);
  }
};

// Periodic, object-space material: height, mottling and roughness in separate channels.
function makeTissueTexture() {
  const size = 256;
  const pixels = new Uint8Array(size * size * 4);
  const patches = periodicNoise(8, 8, 3601);
  const folds = periodicNoise(19, 23, 1671);
  const pores = periodicNoise(47, 47, 8481);
  const fibers = periodicNoise(33, 72, 179);
  const fine = periodicNoise(93, 93, 695);
  const warp = periodicNoise(13, 13, 643);
  const byte = value => Math.round(Math.max(0, Math.min(1, value)) * 255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const shift = (warp(u, v) - .5) * .075;
      const mottling = patches(u + shift, v - shift);
      const fold = folds(u + shift, v - shift);
      const surface = pores(u - shift, v + shift);
      const grain = fibers(u + shift, v + shift);
      const fineDetail = fine(u, v);
      const pixel = (y * size + x) * 4;
      pixels[pixel] = byte(.57 * fold + .28 * surface + .10 * grain + .05 * fineDetail);
      pixels[pixel + 1] = byte(.66 * mottling + .24 * surface + .10 * grain);
      pixels[pixel + 2] = byte(.55 * surface + .45 * grain);
      pixels[pixel + 3] = 255;
    }
  }
  return {size, pixels};
}

function periodicNoise(columns, rows, seed) {
  const values = new Float32Array(columns * rows);
  let state = seed;
  for (let i = 0; i < values.length; i++) {
    state = Math.imul(1664525, state) + 1013904223 >>> 0;
    values[i] = state / 4294967296;
  }

  return (u, v) => {
    const x = (u - Math.floor(u)) * columns;
    const y = (v - Math.floor(v)) * rows;
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const x1 = (x0 + 1) % columns, y1 = (y0 + 1) % rows;
    const dx = x - x0, dy = y - y0;
    const tx = dx * dx * (3 - 2 * dx), ty = dy * dy * (3 - 2 * dy);
    const a = values[y0 * columns + x0];
    const b = values[y0 * columns + x1];
    const c = values[y1 * columns + x0];
    const d = values[y1 * columns + x1];
    const top = a + (b - a) * tx;
    const bottom = c + (d - c) * tx;
    return top + (bottom - top) * ty;
  };
}

function indexSections(voxels, [width, height, depth], labels) {
  const xCounts = new Uint32Array(256 * width);
  const yCounts = new Uint32Array(256 * height);
  const zCounts = new Uint32Array(256 * depth);
  let offset = 0;
  for (let z = 0; z < depth; z++) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++, offset++) {
        const label = labels[voxels[offset]];
        if (!label) continue;
        xCounts[label * width + x]++;
        yCounts[label * height + y]++;
        zCounts[label * depth + z]++;
      }
    }
  }
  return [xCounts, yCounts, zCounts];
}

function prepareMesh(raw, mesh) {
  const count = mesh.nv;
  const source = new Int16Array(raw,mesh.vo,count*3);
  const position = new Float32Array(count*3);
  for (let i=0; i<count; i++) {
    position[i*3] = source[i]/200;
    position[i*3+1] = source[i+count]/200;
    position[i*3+2] = source[i+count*2]/200;
  }
  const index = new Uint16Array(raw,mesh.fo,mesh.nf*3).slice();
  const normal = new Float32Array(position.length);
  for (let i=0; i<index.length; i+=3) {
    const a = index[i]*3, b = index[i+1]*3, c = index[i+2]*3;
    const abx = position[b]-position[a], aby = position[b+1]-position[a+1], abz = position[b+2]-position[a+2];
    const acx = position[c]-position[a], acy = position[c+1]-position[a+1], acz = position[c+2]-position[a+2];
    const x = aby*acz-abz*acy, y = abz*acx-abx*acz, z = abx*acy-aby*acx;
    normal[a] += x; normal[a+1] += y; normal[a+2] += z;
    normal[b] += x; normal[b+1] += y; normal[b+2] += z;
    normal[c] += x; normal[c+1] += y; normal[c+2] += z;
  }
  for (let i=0; i<normal.length; i+=3) {
    const length = Math.hypot(normal[i],normal[i+1],normal[i+2]) || 1;
    normal[i] /= length;
    normal[i+1] /= length;
    normal[i+2] /= length;
  }

  const scale = mesh.t === "c" || mesh.id === 100 ? 1.5 :
    mesh.t === "s" || mesh.t === "hs" ? 1.6 :
    mesh.t.startsWith("pt") ? 0 : mesh.t === "w" ? .3 : .4;
  const curvature = new Float32Array(count);
  if (!scale) return {position,index,normal,curvature};

  const laplacian = new Float32Array(position.length);
  const weights = new Uint16Array(count);
  for (let i=0; i<index.length; i+=3) {
    for (let step=0; step<3; step++) {
      const a = index[i+step], b = index[i+(step+1)%3];
      for (let dim=0; dim<3; dim++) {
        const delta = position[b*3+dim]-position[a*3+dim];
        laplacian[a*3+dim] += delta;
        laplacian[b*3+dim] -= delta;
      }
      weights[a]++;
      weights[b]++;
    }
  }
  for (let i=0; i<count; i++) {
    const p = i*3;
    if (weights[i]) curvature[i] = 2.6*scale*(laplacian[p]*normal[p]+laplacian[p+1]*normal[p+1]+laplacian[p+2]*normal[p+2])/weights[i];
  }
  const sum = new Float32Array(count);
  for (let pass=0; pass<3; pass++) {
    sum.fill(0);
    for (let i=0; i<index.length; i+=3) {
      for (let step=0; step<3; step++) {
        const a = index[i+step], b = index[i+(step+1)%3];
        sum[a] += curvature[b];
        sum[b] += curvature[a];
      }
    }
    for (let i=0; i<count; i++) {
      if (weights[i]) curvature[i] = (curvature[i]+sum[i]/weights[i])*.5;
    }
  }
  return {position,index,normal,curvature};
}
