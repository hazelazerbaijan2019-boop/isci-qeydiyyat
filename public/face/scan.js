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
  return { load, open, capture, mean };
})();
