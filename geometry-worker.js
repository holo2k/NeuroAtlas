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
    const buffers = meshes.flatMap(mesh => Object.values(mesh).map(array => array.buffer))
      .concat(volumes, sectionIndex.flat().map(axis => axis.buffer));
    self.postMessage({meshes, volumes, sectionIndex}, buffers);
  } catch (error) {
    self.postMessage({error:String(error)});
  } finally {
    clearTimeout(timeout);
  }
};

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
