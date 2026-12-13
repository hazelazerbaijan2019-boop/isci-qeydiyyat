// Üz tanıma köməkçisi (face-api.js qlobal `faceapi`). Modellər /face/ qovluğundadır, ilk dəfə ~7 MB yüklənir, sonra brauzer keşindədir.
window.Face = (() => {
  let ready;
  const load = () => ready ??= Promise.all([
    faceapi.nets.tinyFaceDetector.loadFromUri('/face'),
    faceapi.nets.faceLandmark68Net.loadFromUri('/face'),
    faceapi.nets.faceRecognitionNet.loadFromUri('/face'),
  ]).catch((e) => { ready = null; throw e; });

  async function open(video) {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    video.srcObject = s; video.setAttribute('playsinline', ''); video.muted = true;
    await video.play();
    return () => { s.getTracks().forEach((t) => t.stop()); video.srcObject = null; };
  }

  // n kadrda üz tutur; üz kadrın ən azı 25%-i olmalıdır (kameraya yaxın). Hər kadrın deskriptorunu qaytarır.
  async function capture(video, n, onStep, timeout = 20000) {
    await load();
    const opt = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.6 });
    const out = [], end = Date.now() + timeout;
    while (out.length < n && Date.now() < end && video.srcObject) { // kamera bağlanıbsa (ləğv) dayanır
      const r = await faceapi.detectSingleFace(video, opt).withFaceLandmarks().withFaceDescriptor();
      const near = r && r.detection.box.width >= video.videoWidth * 0.25;
      if (near) out.push(Array.from(r.descriptor));
      onStep?.(out.length, r ? (near ? 'ok' : 'far') : 'none');
      await new Promise((res) => setTimeout(res, near ? 250 : 120));
    }
    return out;
  }

  const mean = (arr) => arr[0].map((_, i) => arr.reduce((s, d) => s + d[i], 0) / arr.length);

  // ---- Canlılıq yoxlaması: 68 nöqtədən baş dönməsi, ağız və göz ölçüləri (kameranın xam kadrında)
  const d2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const avg = (pts) => ({ x: pts.reduce((s, q) => s + q.x, 0) / pts.length, y: pts.reduce((s, q) => s + q.y, 0) / pts.length });
  function metrics(p) {
    const L = avg(p.slice(36, 42)), R = avg(p.slice(42, 48)), mid = avg([L, R]), ed = d2(L, R);
    const ear = (a) => (d2(p[a + 1], p[a + 5]) + d2(p[a + 2], p[a + 4])) / (2 * d2(p[a], p[a + 3]));
    // yaw > 0: işçi başını öz SOLUNA çevirib (ön kamerada burun kadrın sağına keçir)
    return { yaw: (p[30].x - mid.x) / ed, mar: d2(p[62], p[66]) / d2(p[60], p[64]), ear: (ear(36) + ear(42)) / 2 };
  }
  async function look(video) {
    const r = await faceapi.detectSingleFace(video, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 })).withFaceLandmarks();
    return r ? metrics(r.landmarks.positions) : null;
  }
  // Düz baxışın ölçüləri (müqayisə üçün əsas)
  async function baseline(video, timeout = 6000) {
    const out = [], end = Date.now() + timeout;
    while (out.length < 4 && Date.now() < end && video.srcObject) { const m = await look(video); if (m) out.push(m); }
    if (out.length < 4) return null;
    const k = (f) => out.map((m) => m[f]).sort((a, b) => a - b)[Math.floor(out.length / 2)];
    return { yaw: k('yaw'), mar: k('mar'), ear: k('ear') };
  }
  // Bir hərəkəti gözləyir: left | right | mouth | blink. Üz 2 saniyədən çox itərsə uğursuz sayılır.
  async function act(video, kind, base, timeout = 9000) {
    const end = Date.now() + timeout; let lost = Date.now(), closed = false;
    while (Date.now() < end && video.srcObject) {
      const m = await look(video);
      if (!m) { if (Date.now() - lost > 2000) return 'lost'; continue; }
      lost = Date.now();
      if (kind === 'left' && m.yaw > base.yaw + 0.2) return 'ok';
      if (kind === 'right' && m.yaw < base.yaw - 0.2) return 'ok';
      if (kind === 'mouth' && m.mar > Math.max(0.3, base.mar + 0.22)) return 'ok';
      if (kind === 'blink') { if (m.ear < base.ear * 0.65) closed = true; else if (closed && m.ear > base.ear * 0.85) return 'ok'; }
    }
    return 'timeout';
  }
  // Kadrdan kiçik JPEG (rəhbər yoxlaması üçün): 240px en, ~10-20 KB
  function snap(video, w = 240) {
    const c = document.createElement('canvas'); c.width = w; c.height = Math.round(w * video.videoHeight / video.videoWidth) || w;
    c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.6);
  }
  return { load, open, capture, mean, baseline, act, snap };
})();
