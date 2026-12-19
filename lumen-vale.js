/* Lumen Vale · Three.js scenic world for R50 Ride
   A dusk-lit valley road with glowing spark collectibles.
   Loaded only when the Lumen Vale route starts. */
(function (global) {
  'use strict';

  const SPARK_GAP = 78;
  const SPARK_START = 42;
  const COLLECT_R = 7.5;
  const ROAD_HALF = 4.3;

  let renderer, scene, camera, clock, raf = 0;
  let curve, roadLen = 1, sparks = [], bursts = [];
  let hemi, sun, fill, rider, sparkGroup;
  let running = false, lastDist = 0, lastT = 0, lap = 0;
  let goalDist = 0, showDist = 0, rideMoving = true, rideCad = 0;
  let onPass = null, container = null, canvas = null;
  let bloom = null, resizeObs = null;
  let mutedLook = false;

  function hash(n) {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  }
  function noise(x, z) {
    const xi = Math.floor(x), zi = Math.floor(z);
    const xf = x - xi, zf = z - zi;
    const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
    const a = hash(xi * 19.1 + zi * 7.3);
    const b = hash((xi + 1) * 19.1 + zi * 7.3);
    const c = hash(xi * 19.1 + (zi + 1) * 7.3);
    const d = hash((xi + 1) * 19.1 + (zi + 1) * 7.3);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, z) {
    return noise(x, z) * 0.55 + noise(x * 2.1, z * 2.1) * 0.28 + noise(x * 4.3, z * 4.3) * 0.17;
  }

  function loadThree() {
    return new Promise((ok, no) => {
      if (global.THREE) return ok(global.THREE);
      const s = document.createElement('script');
      s.src = 'https://unpkg.com/three@0.160.1/build/three.min.js';
      s.onload = () => global.THREE ? ok(global.THREE) : no(new Error('Three.js missing'));
      s.onerror = () => no(new Error('Three.js failed to load'));
      document.head.appendChild(s);
    });
  }

  function makeSky(THREE) {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        top: { value: new THREE.Color('#071428') },
        mid: { value: new THREE.Color('#1a3d6e') },
        hor: { value: new THREE.Color('#e08a3c') },
        glow: { value: new THREE.Color('#ffd27a') }
      },
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: [
        'varying vec3 vP;',
        'uniform vec3 top, mid, hor, glow;',
        'void main(){',
        '  vec3 n = normalize(vP);',
        '  float h = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);',
        '  vec3 col = mix(hor, mid, smoothstep(0.42, 0.62, h));',
        '  col = mix(col, top, smoothstep(0.62, 0.95, h));',
        '  float sun = pow(max(0.0, dot(n, normalize(vec3(-0.35, 0.18, -0.92)))), 18.0);',
        '  col += glow * sun * 0.85;',
        '  float band = smoothstep(0.38, 0.5, h) * (1.0 - smoothstep(0.5, 0.62, h));',
        '  col += vec3(0.55, 0.22, 0.08) * band * 0.35;',
        '  gl_FragColor = vec4(col, 1.0);',
        '}'
      ].join('\n')
    });
    return new THREE.Mesh(new THREE.SphereGeometry(900, 32, 20), mat);
  }

  function makeGround(THREE, curve) {
    const geo = new THREE.PlaneGeometry(720, 1280, 108, 192);
    geo.rotateX(-Math.PI / 2);
    geo.translate(4, 0, -410);
    const pos = geo.attributes.position;
    const colors = [];
    const samples = curve.getSpacedPoints(220);
    const cDeep = new THREE.Color('#245c30');
    const cGrass = new THREE.Color('#3f8a44');
    const cMoss = new THREE.Color('#2f6e38');
    const cDirt = new THREE.Color('#6a4e2c');
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = fbm(x * 0.012, z * 0.012) * 14 + fbm(x * 0.04, z * 0.04) * 3.6;
      const valley = Math.exp(-((x * x) / 22000 + (z + 410) * (z + 410) / 280000));
      let y = h * (1 - valley * 0.62) - 0.6;
      let best = 1e9, ry = 0;
      for (let s = 0; s < samples.length; s++) {
        const dx = samples[s].x - x, dz = samples[s].z - z, d = dx * dx + dz * dz;
        if (d < best) { best = d; ry = samples[s].y; }
      }
      const dist = Math.sqrt(best);
      if (dist < 36) {
        const t = 1 - dist / 36;
        const blend = t * t;
        y = y * (1 - blend) + (ry - 0.75) * blend;
      }
      pos.setY(i, y);
      const n = fbm(x * 0.03 + 8, z * 0.03);
      tmp.copy(cDeep).lerp(cGrass, n);
      tmp.lerp(cMoss, fbm(x * 0.08, z * 0.08) * 0.45);
      if (n < 0.28) tmp.lerp(cDirt, 0.35);
      colors.push(tmp.r, tmp.g, tmp.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.92, metalness: 0.02, flatShading: false
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    return mesh;
  }

  function makeRoad(THREE, curve) {
    const pts = curve.getSpacedPoints(420);
    const left = [], right = [];
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const t = curve.getTangentAt(i / (pts.length - 1)).normalize();
      const side = new THREE.Vector3().crossVectors(up, t).normalize();
      left.push(p.clone().addScaledVector(side, ROAD_HALF).setY(p.y + 0.28));
      right.push(p.clone().addScaledVector(side, -ROAD_HALF).setY(p.y + 0.28));
    }
    const geo = new THREE.BufferGeometry();
    const verts = [], uvs = [], idx = [];
    for (let i = 0; i < pts.length; i++) {
      verts.push(left[i].x, left[i].y, left[i].z, right[i].x, right[i].y, right[i].z);
      uvs.push(0, i / (pts.length - 1) * 40, 1, i / (pts.length - 1) * 40);
      if (i < pts.length - 1) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      color: '#5c6574', roughness: 0.62, metalness: 0.08
    });
    const road = new THREE.Mesh(geo, mat);
    road.receiveShadow = true;

    const edgeGeo = new THREE.BufferGeometry();
    const ev = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const t = curve.getTangentAt(i / (pts.length - 1)).normalize();
      const side = new THREE.Vector3().crossVectors(up, t).normalize();
      const L = p.clone().addScaledVector(side, ROAD_HALF + 0.12).setY(p.y + 0.3);
      const R = p.clone().addScaledVector(side, -(ROAD_HALF + 0.12)).setY(p.y + 0.3);
      ev.push(L.x, L.y, L.z, R.x, R.y, R.z);
    }
    const lineL = [], lineR = [];
    for (let i = 0; i < pts.length; i++) {
      lineL.push(ev[i * 6], ev[i * 6 + 1], ev[i * 6 + 2]);
      lineR.push(ev[i * 6 + 3], ev[i * 6 + 4], ev[i * 6 + 5]);
    }
    const mkLine = (arr, col) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      return new THREE.Line(g, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.85 }));
    };
    const group = new THREE.Group();
    group.add(road, mkLine(lineL, '#d4a24a'), mkLine(lineR, '#d4a24a'));

    const dash = [];
    for (let i = 0; i < pts.length - 1; i += 2) {
      if ((i >> 1) % 2) continue;
      dash.push(pts[i].x, pts[i].y + 0.32, pts[i].z, pts[i + 1].x, pts[i + 1].y + 0.32, pts[i + 1].z);
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.Float32BufferAttribute(dash, 3));
    group.add(new THREE.LineSegments(dg, new THREE.LineBasicMaterial({ color: '#f0d48a', transparent: true, opacity: 0.55 })));
    return group;
  }

  function makeTrees(THREE, curve) {
    const group = new THREE.Group();
    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 2.4, 6);
    const crownGeo = new THREE.ConeGeometry(1.55, 4.2, 7);
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#3a2414', roughness: 0.95 });
    const crownMats = [
      new THREE.MeshStandardMaterial({ color: '#1f6a32', roughness: 0.72 }),
      new THREE.MeshStandardMaterial({ color: '#2d7d3a', roughness: 0.7 }),
      new THREE.MeshStandardMaterial({ color: '#3a8c40', roughness: 0.68 }),
      new THREE.MeshStandardMaterial({ color: '#4a7a28', roughness: 0.74 }),
      new THREE.MeshStandardMaterial({ color: '#8a4a1c', roughness: 0.76 })
    ];
    const n = 280;
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, n);
    const crowns = crownMats.map(m => new THREE.InstancedMesh(crownGeo, m, n));
    const counts = crownMats.map(() => 0);
    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3(0, 1, 0);
    let ti = 0;
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      const p = curve.getPointAt(u);
      const t = curve.getTangentAt(u).normalize();
      const side = new THREE.Vector3().crossVectors(up, t).normalize();
      const sign = i % 2 ? 1 : -1;
      const dist = 7.5 + hash(i * 3.1) * 28;
      const along = (hash(i * 5.7) - 0.5) * 10;
      const x = p.x + side.x * sign * dist + t.x * along;
      const z = p.z + side.z * sign * dist + t.z * along;
      const y = p.y - 0.2 + fbm(x * 0.02, z * 0.02) * 1.4;
      const s = 0.75 + hash(i * 9.2) * 0.9;
      dummy.position.set(x, y + 1.2 * s, z);
      dummy.scale.set(s, s, s);
      dummy.rotation.set(0, hash(i) * 6.28, 0);
      dummy.updateMatrix();
      trunks.setMatrixAt(ti, dummy.matrix);
      dummy.position.y = y + 3.6 * s;
      dummy.scale.set(s * (0.9 + hash(i * 2) * 0.3), s, s * (0.9 + hash(i * 4) * 0.3));
      dummy.updateMatrix();
      const ci = hash(i * 11.4) > 0.88 ? 4 : Math.floor(hash(i * 6.6) * 4);
      crowns[ci].setMatrixAt(counts[ci]++, dummy.matrix);
      ti++;
    }
    trunks.count = ti;
    trunks.castShadow = true;
    trunks.instanceMatrix.needsUpdate = true;
    group.add(trunks);
    crowns.forEach((c, i) => { c.count = counts[i]; c.castShadow = true; c.instanceMatrix.needsUpdate = true; group.add(c); });

    const hillMat = new THREE.MeshStandardMaterial({ color: '#245536', roughness: 1, flatShading: true });
    for (let i = 0; i < 9; i++) {
      const hill = new THREE.Mesh(new THREE.ConeGeometry(40 + hash(i) * 50, 28 + hash(i + 3) * 36, 6), hillMat);
      const a = (i / 9) * Math.PI * 2;
      hill.position.set(Math.cos(a) * 280, 10, Math.sin(a) * 420 - 410);
      hill.rotation.y = hash(i * 2) * 3;
      group.add(hill);
    }
    return group;
  }

  function makeWater(THREE) {
    const geo = new THREE.CircleGeometry(38, 28);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({
      color: '#0c3a4a', roughness: 0.18, metalness: 0.55, transparent: true, opacity: 0.88
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(52, 0.15, -160);
    return m;
  }

  function makeRider(THREE) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.28, 0.7, 4, 8),
      new THREE.MeshStandardMaterial({ color: '#FF8A1F', roughness: 0.45, emissive: '#4a2208', emissiveIntensity: 0.25 })
    );
    body.position.y = 1.15;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.2, 10, 8),
      new THREE.MeshStandardMaterial({ color: '#d8b08a', roughness: 0.6 })
    );
    head.position.y = 1.78;
    const bike = new THREE.Mesh(
      new THREE.TorusGeometry(0.38, 0.045, 6, 14),
      new THREE.MeshStandardMaterial({ color: '#3BA8FF', emissive: '#123a5c', roughness: 0.4 })
    );
    bike.rotation.y = Math.PI / 2;
    bike.position.set(0, 0.4, 0.15);
    const bike2 = bike.clone();
    bike2.position.z = -0.45;
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.08, 0.9),
      new THREE.MeshStandardMaterial({ color: '#FF8A1F', emissive: '#4a2208' })
    );
    frame.position.set(0, 0.62, -0.12);
    g.add(body, head, bike, bike2, frame);
    return g;
  }

  function makeSpark(THREE, dist, curve) {
    const u = Math.min(0.999, dist / roadLen);
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u).normalize();
    const side = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), t).normalize();
    const lane = (hash(dist) - 0.5) * 2.2;
    const pos = p.clone().addScaledVector(side, lane);
    pos.y += 1.35;

    const g = new THREE.Group();
    g.position.copy(pos);
    const core = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.58, 0),
      new THREE.MeshStandardMaterial({
        color: '#ffe08a', emissive: '#ffb020', emissiveIntensity: 1.6, roughness: 0.25, metalness: 0.35
      })
    );
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(1.15, 12, 10),
      new THREE.MeshBasicMaterial({ color: '#ffcc55', transparent: true, opacity: 0.32, depthWrite: false })
    );
    const light = new THREE.PointLight('#ffc14d', 2.2, 18, 2);
    g.add(core, halo, light);
    g.userData = { dist, core, halo, light, taken: false, missed: false, baseY: pos.y, phase: hash(dist * 0.17) * 6.28 };
    return g;
  }

  function spawnBurst(THREE, pos, good) {
    const n = good ? 18 : 8;
    const col = good ? '#ffd56a' : '#8aa0b8';
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(good ? 0.09 : 0.06, 6, 5),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.95 })
      );
      m.position.copy(pos);
      const dir = new THREE.Vector3(hash(i + pos.x) - 0.5, hash(i * 3 + 1) * 0.8 + 0.2, hash(i * 7) - 0.5).normalize();
      bursts.push({ mesh: m, vel: dir.multiplyScalar(good ? 4.5 : 2.2), life: 1 });
      scene.add(m);
    }
  }

  function makeBloom(THREE, renderer) {
    const w = 1, h = 1;
    const rtScene = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType });
    const rtBright = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType });
    const rtBlur = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType });
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quadScene = new THREE.Scene();
    const brightMat = new THREE.ShaderMaterial({
      uniforms: { tD: { value: null }, thresh: { value: 0.72 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy,0.0,1.0); }',
      fragmentShader: 'varying vec2 vUv; uniform sampler2D tD; uniform float thresh; void main(){ vec4 c = texture2D(tD, vUv); float l = dot(c.rgb, vec3(0.2126,0.7152,0.0722)); float k = smoothstep(thresh, thresh+0.28, l); gl_FragColor = vec4(c.rgb * k, 1.0); }'
    });
    const blurMat = new THREE.ShaderMaterial({
      uniforms: { tD: { value: null }, dir: { value: new THREE.Vector2(1, 0) }, res: { value: new THREE.Vector2(1, 1) } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy,0.0,1.0); }',
      fragmentShader: [
        'varying vec2 vUv; uniform sampler2D tD; uniform vec2 dir; uniform vec2 res;',
        'void main(){',
        '  vec2 px = dir / res;',
        '  vec3 c = texture2D(tD, vUv).rgb * 0.227;',
        '  c += texture2D(tD, vUv + px * 1.384).rgb * 0.316;',
        '  c += texture2D(tD, vUv - px * 1.384).rgb * 0.316;',
        '  c += texture2D(tD, vUv + px * 3.230).rgb * 0.070;',
        '  c += texture2D(tD, vUv - px * 3.230).rgb * 0.070;',
        '  gl_FragColor = vec4(c, 1.0);',
        '}'
      ].join('\n')
    });
    const outMat = new THREE.ShaderMaterial({
      uniforms: { tD: { value: null }, tB: { value: null }, strength: { value: 0.42 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy,0.0,1.0); }',
      fragmentShader: 'varying vec2 vUv; uniform sampler2D tD; uniform sampler2D tB; uniform float strength; void main(){ vec3 a = texture2D(tD, vUv).rgb; vec3 b = texture2D(tB, vUv).rgb; vec3 c = a + b * strength; gl_FragColor = vec4(c, 1.0); }'
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), brightMat);
    quadScene.add(quad);

    function setSize(width, height) {
      const bw = Math.max(2, Math.floor(width * 0.5));
      const bh = Math.max(2, Math.floor(height * 0.5));
      rtScene.setSize(width, height);
      rtBright.setSize(bw, bh);
      rtBlur.setSize(bw, bh);
      blurMat.uniforms.res.value.set(bw, bh);
    }
    function render() {
      renderer.setRenderTarget(rtScene);
      renderer.render(scene, camera);
      quad.material = brightMat;
      brightMat.uniforms.tD.value = rtScene.texture;
      renderer.setRenderTarget(rtBright);
      renderer.render(quadScene, cam);
      quad.material = blurMat;
      blurMat.uniforms.tD.value = rtBright.texture;
      blurMat.uniforms.dir.value.set(1, 0);
      renderer.setRenderTarget(rtBlur);
      renderer.render(quadScene, cam);
      blurMat.uniforms.tD.value = rtBlur.texture;
      blurMat.uniforms.dir.value.set(0, 1);
      renderer.setRenderTarget(rtBright);
      renderer.render(quadScene, cam);
      quad.material = outMat;
      outMat.uniforms.tD.value = rtScene.texture;
      outMat.uniforms.tB.value = rtBright.texture;
      renderer.setRenderTarget(null);
      renderer.render(quadScene, cam);
    }
    return { setSize, render, dispose() { rtScene.dispose(); rtBright.dispose(); rtBlur.dispose(); } };
  }

  function placeCamera(dist) {
    const THREE = global.THREE;
    const u = Math.min(0.998, Math.max(0, dist / roadLen));
    const p = curve.getPointAt(u);
    const lookU = Math.min(0.999, u + 22 / roadLen);
    const look = curve.getPointAt(lookU);
    const backU = Math.max(0, u - 9 / roadLen);
    const back = curve.getPointAt(backU);
    camera.position.set(back.x, back.y + 3.45, back.z);
    camera.lookAt(look.x, look.y + 0.9, look.z);
    if (rider) {
      rider.position.set(p.x, p.y + 0.22, p.z);
      rider.lookAt(look.x, p.y + 0.22, look.z);
    }
  }

  function resetSparks() {
    for (const s of sparks) {
      const d = s.userData;
      d.taken = false;
      d.missed = false;
      s.visible = true;
      s.scale.setScalar(1);
      d.core.material.color.set('#ffe08a');
      d.core.material.emissive.set('#ffb020');
      d.core.material.emissiveIntensity = 1.6;
      d.halo.material.opacity = 0.22;
      d.light.intensity = 1.4;
    }
  }

  function checkSparks(dist) {
    for (const s of sparks) {
      const d = s.userData;
      if (d.taken || d.missed) continue;
      const crossed = lastDist < d.dist && dist >= d.dist;
      const near = Math.abs(dist - d.dist) <= COLLECT_R && dist >= lastDist;
      if (crossed || (near && lastDist <= d.dist)) {
        if (onPass) onPass({ dist: d.dist, spark: s });
      }
    }
  }

  function tick() {
    if (!running) return;
    raf = requestAnimationFrame(tick);
    const t = clock.getElapsedTime();
    const dt = Math.min(0.05, t - lastT);
    lastT = t;
    showDist += (goalDist - showDist) * Math.min(1, dt * 6);
    if (Math.abs(goalDist - showDist) < 0.04) showDist = goalDist;
    const raw = Math.max(0, showDist);
    const newLap = roadLen ? Math.floor(raw / roadLen) : 0;
    const dist = roadLen ? raw % roadLen : 0;
    if (newLap !== lap) { lap = newLap; lastDist = 0; resetSparks(); }
    if (rideMoving) checkSparks(dist);
    lastDist = dist;
    placeCamera(dist);
    if (rider && rideCad) rider.position.y += Math.sin(t * 0.012 * Math.max(40, rideCad)) * 0.015;
    for (const s of sparks) {
      const d = s.userData;
      if (d.taken) { s.visible = false; continue; }
      const bob = Math.sin(t * 2.1 + d.phase) * 0.22;
      s.position.y = d.baseY + bob;
      const pulse = 0.92 + Math.sin(t * 3.4 + d.phase) * 0.12;
      s.scale.setScalar(d.missed ? 0.7 : pulse);
      d.core.rotation.y += dt * 1.6;
      d.halo.material.opacity = d.missed ? 0.08 : 0.18 + Math.sin(t * 3.4 + d.phase) * 0.08;
      d.light.intensity = d.missed ? 0.15 : 1.15 + Math.sin(t * 3.4 + d.phase) * 0.45;
      if (d.missed) {
        d.core.material.emissiveIntensity = 0.25;
        d.core.material.color.set('#8aa0b8');
      }
    }
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.life -= dt * 1.6;
      b.mesh.position.addScaledVector(b.vel, dt);
      b.vel.y -= 3.2 * dt;
      b.mesh.material.opacity = Math.max(0, b.life);
      if (b.life <= 0) { scene.remove(b.mesh); b.mesh.geometry.dispose(); b.mesh.material.dispose(); bursts.splice(i, 1); }
    }
    if (bloom) bloom.render();
    else renderer.render(scene, camera);
  }

  function resize() {
    if (!renderer || !container) return;
    const w = Math.max(2, container.clientWidth);
    const h = Math.max(2, container.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (bloom) bloom.setSize(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
  }

  async function start(el, opts) {
    stop();
    container = el;
    onPass = opts && opts.onPass;
    const THREE = await loadThree();
    canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:100%;height:100%';
    container.innerHTML = '';
    container.appendChild(canvas);

    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(2, global.devicePixelRatio || 1));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.autoUpdate = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor('#0a1624', 1);

    scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2('#24384c', 0.0054);
    camera = new THREE.PerspectiveCamera(62, 1, 0.1, 1200);
    clock = new THREE.Clock();

    const pts = [
      new THREE.Vector3(0, 1.2, 80),
      new THREE.Vector3(18, 2.4, 20),
      new THREE.Vector3(-8, 3.6, -40),
      new THREE.Vector3(-42, 2.8, -90),
      new THREE.Vector3(-20, 4.4, -150),
      new THREE.Vector3(24, 3.2, -200),
      new THREE.Vector3(58, 5.1, -250),
      new THREE.Vector3(30, 3.8, -310),
      new THREE.Vector3(-16, 2.6, -360),
      new THREE.Vector3(-50, 4.0, -420),
      new THREE.Vector3(-22, 5.4, -480),
      new THREE.Vector3(28, 3.5, -540),
      new THREE.Vector3(62, 2.8, -600),
      new THREE.Vector3(34, 4.2, -660),
      new THREE.Vector3(-10, 3.0, -720),
      new THREE.Vector3(-46, 4.6, -780),
      new THREE.Vector3(-8, 2.4, -840),
      new THREE.Vector3(22, 3.2, -900)
    ];
    curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.35);
    roadLen = curve.getLength();

    scene.add(makeSky(THREE));
    scene.add(makeGround(THREE, curve));
    scene.add(makeRoad(THREE, curve));
    scene.add(makeTrees(THREE, curve));
    scene.add(makeWater(THREE));

    const amb = new THREE.AmbientLight('#9bb8c8', 0.38);
    hemi = new THREE.HemisphereLight('#c5ddf5', '#3a5a30', 1.05);
    sun = new THREE.DirectionalLight('#ffd2a0', 1.85);
    sun.position.set(-40, 55, 30);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 4;
    sun.shadow.camera.far = 180;
    sun.shadow.camera.left = -60;
    sun.shadow.camera.right = 60;
    sun.shadow.camera.top = 60;
    sun.shadow.camera.bottom = -60;
    fill = new THREE.DirectionalLight('#8eb8e0', 0.45);
    fill.position.set(30, 20, -40);
    scene.add(amb, hemi, sun, fill);

    rider = makeRider(THREE);
    scene.add(rider);

    sparkGroup = new THREE.Group();
    sparks = [];
    for (let d = SPARK_START; d < roadLen - 20; d += SPARK_GAP) {
      const s = makeSpark(THREE, d, curve);
      sparks.push(s);
      sparkGroup.add(s);
    }
    scene.add(sparkGroup);

    try { bloom = makeBloom(THREE, renderer); } catch (e) { bloom = null; }

    resize();
    resizeObs = new ResizeObserver(resize);
    resizeObs.observe(container);
    lastDist = 0;
    lastT = 0;
    lap = 0;
    goalDist = 0;
    showDist = 0;
    placeCamera(0);
    running = true;
    tick();
    return { length: roadLen, sparkCount: sparks.length };
  }

  function update(state) {
    if (!running || !curve) return;
    goalDist = Math.max(0, state.dist || 0);
    rideMoving = state.moving !== false;
    rideCad = state.cadence || 0;
    mutedLook = !!state.muted;
  }

  function resolveSpark(spark, good) {
    if (!spark || !global.THREE) return;
    const d = spark.userData;
    if (good) { d.taken = true; spawnBurst(global.THREE, spark.position, true); }
    else { d.missed = true; spawnBurst(global.THREE, spark.position, false); }
  }

  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (resizeObs) { try { resizeObs.disconnect(); } catch (e) {} resizeObs = null; }
    if (bloom) { try { bloom.dispose(); } catch (e) {} bloom = null; }
    if (renderer) { try { renderer.dispose(); } catch (e) {} renderer = null; }
    if (container) container.innerHTML = '';
    scene = camera = curve = rider = sparkGroup = null;
    sparks = [];
    bursts = [];
    container = canvas = null;
    onPass = null;
  }

  function getState() {
    return {
      running, roadLen, sparkCount: sparks.length,
      remaining: sparks.filter(s => !s.userData.taken && !s.userData.missed).length,
      cam: camera ? { x: camera.position.x, y: camera.position.y, z: camera.position.z } : null,
      rider: rider ? { x: rider.position.x, y: rider.position.y, z: rider.position.z } : null,
      showDist, goalDist
    };
  }

  global.LumenVale = {
    start, update, stop, resolveSpark, getState, SPARK_GAP, SPARK_START,
    sparkDistances() { return sparks.map(s => s.userData.dist); }
  };
})(window);
