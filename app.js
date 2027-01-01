
const videoInput = document.querySelector("#video");
const preview = document.querySelector("#preview");
const fileName = document.querySelector("#fileName");
const message = document.querySelector("#message");
const createButton = document.querySelector("#create");
const autoButton = document.querySelector("#autoClips");
const autoResults = document.querySelector("#autoResults");
const formatInput = document.querySelector("#format");

const liveUrl = document.querySelector("#liveUrl");
const openLiveButton = document.querySelector("#openLive");
const startLiveButton = document.querySelector("#startLive");
const stopLiveButton = document.querySelector("#stopLive");
const liveMessage = document.querySelector("#liveMessage");
const liveResults = document.querySelector("#liveResults");

let selectedFile = null;
let previewUrl = null;
let liveStream = null;
let liveRecorder = null;
let liveActive = false;
let liveSegmentNumber = 0;
let liveQueue = Promise.resolve();

videoInput.addEventListener("change", () => {
  selectedFile = videoInput.files[0] || null;

  if (previewUrl) URL.revokeObjectURL(previewUrl);

  autoResults.replaceChildren();

  if (!selectedFile) {
    preview.hidden = true;
    fileName.textContent = "Todavía no has seleccionado un archivo";
    return;
  }

  fileName.textContent = selectedFile.name;
  previewUrl = URL.createObjectURL(selectedFile);
  preview.src = previewUrl;
  preview.hidden = false;
  message.textContent = "Video listo para procesar.";
});

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// CLIP MANUAL
createButton.addEventListener("click", async () => {
  if (!selectedFile) {
    message.textContent = "Primero selecciona un video.";
    return;
  }

  const data = new FormData();
  data.append("video", selectedFile);
  data.append("start", document.querySelector("#start").value);
  data.append("duration", document.querySelector("#duration").value);
  data.append("format", formatInput.value);

  createButton.disabled = true;
  autoButton.disabled = true;
  message.textContent = "Procesando clip manual...";

  try {
    const response = await fetch("/api/clip", {
      method: "POST",
      body: data
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || `Error ${response.status}`);
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `clipper-pro-ai-${formatInput.value}.mp4`;
    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 60000);
    message.textContent = "¡Clip creado y descargado!";

  } catch (error) {
    message.textContent = error.message;
  } finally {
    createButton.disabled = false;
    autoButton.disabled = false;
  }
});

// DESCARGAS AUTO CLIPS
function showDownloads(clips) {
  autoResults.replaceChildren();

  const heading = document.createElement("h3");
  heading.textContent = "¡Tus Auto Clips están listos!";
  autoResults.appendChild(heading);

  clips.forEach((clip, index) => {
    const paragraph = document.createElement("p");
    const link = document.createElement("a");

    link.href = clip.url;
    link.textContent = `Descargar Clip ${index + 1} (60 segundos)`;
    link.download = `clip-${index + 1}.mp4`;

    paragraph.appendChild(link);
    autoResults.appendChild(paragraph);
  });
}

async function getJobStatus(jobId) {
  const response = await fetch(
    `/api/auto-clips/status/${encodeURIComponent(jobId)}`,
    { method: "GET", cache: "no-store" }
  );

  if (!response.ok) {
    throw new Error(`Error temporal ${response.status}`);
  }

  return await response.json();
}

// AUTO CLIPS
autoButton.addEventListener("click", async () => {
  if (!selectedFile) {
    message.textContent = "Primero selecciona un video.";
    return;
  }

  autoButton.disabled = true;
  createButton.disabled = true;
  autoResults.replaceChildren();

  try {
    message.textContent = "Subiendo video al servidor...";

    const data = new FormData();
    data.append("video", selectedFile);
    data.append("format", formatInput.value);

    const response = await fetch("/api/auto-clips", {
      method: "POST",
      body: data
    });

    const result = await response.json().catch(() => ({}));

    if (!response.ok || !result.jobId) {
      throw new Error(
        result.error || `No se pudo iniciar el trabajo (${response.status}).`
      );
    }

    let errors = 0;
    message.textContent = "Analizando video...";

    while (true) {
      await wait(2500);

      try {
        const status = await getJobStatus(result.jobId);
        errors = 0;

        message.textContent =
          `${status.message || "Procesando..."} ${status.progress || 0}%`;

        if (status.status === "completed") {
          if (!Array.isArray(status.clips) || !status.clips.length) {
            throw new Error("El trabajo terminó sin devolver clips.");
          }

          showDownloads(status.clips);
          message.textContent =
            `¡Listo! Se generaron ${status.clips.length} clips.`;
          return;
        }

        if (status.status === "error") {
          throw new Error(status.message || "Error al crear los clips.");
        }

      } catch (error) {
        if (
          error.message.includes("trabajo terminó") ||
          error.message.includes("Error al crear")
        ) {
          throw error;
        }

        errors++;
        message.textContent = `Reconectando con Render... Intento ${errors}`;

        if (errors >= 30) {
          throw new Error("No se pudo recuperar la conexión. Revisa Render Logs.");
        }
      }
    }

  } catch (error) {
    message.textContent = error.message;
  } finally {
    autoButton.disabled = false;
    createButton.disabled = false;
  }
});

// YOUTUBE LIVE
openLiveButton.addEventListener("click", () => {
  const url = liveUrl.value.trim();

  if (!/^https:\/\/(www\.)?youtube\.com\/(watch\?v=|live\/)/i.test(url)) {
    liveMessage.textContent = "Escribe un enlace válido de YouTube.";
    return;
  }

  window.open(url, "_blank", "noopener");
});

function chooseRecorderType() {
  const types = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm"
  ];

  return types.find(type => MediaRecorder.isTypeSupported(type)) || "";
}

function addLiveDownload(clipUrl, number) {
  const paragraph = document.createElement("p");
  const link = document.createElement("a");

  link.href = clipUrl;
  link.textContent = `Descargar clip LIVE ${number}`;
  link.download = `clipper-live-${number}.mp4`;

  paragraph.appendChild(link);
  liveResults.prepend(paragraph);
}

async function uploadLiveSegment(blob, number) {
  if (!blob || blob.size === 0) {
    liveMessage.textContent = "El segmento estaba vacío. Esperando el siguiente.";
    return;
  }

  const data = new FormData();
  data.append("video", blob, `live-${number}.webm`);
  data.append("format", formatInput.value);

  liveMessage.textContent = `Procesando segmento LIVE ${number}...`;

  const response = await fetch("/api/live-clip", {
    method: "POST",
    body: data
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok || !result.clip || !result.clip.url) {
    throw new Error(result.error || `Error procesando segmento ${number}.`);
  }

  addLiveDownload(result.clip.url, number);
  liveMessage.textContent = `Segmento ${number} listo para descargar.`;
}

function queueLiveUpload(blob, number) {
  liveQueue = liveQueue
    .then(() => uploadLiveSegment(blob, number))
    .catch(error => {
      liveMessage.textContent = error.message || "Error procesando un segmento.";
    });

  return liveQueue;
}

function startRecorderSegment() {
  if (!liveActive || !liveStream) return;

  const mimeType = chooseRecorderType();
  const options = mimeType ? { mimeType } : {};

  try {
    liveRecorder = new MediaRecorder(liveStream, options);
  } catch (error) {
    liveMessage.textContent = "Este navegador no puede grabar esta transmisión.";
    stopLiveCapture();
    return;
  }

  const chunks = [];
  const recorder = liveRecorder;

  recorder.addEventListener("dataavailable", event => {
    if (event.data && event.data.size > 0) {
      chunks.push(event.data);
    }
  });

  recorder.addEventListener("stop", () => {
    const blob = new Blob(chunks, {
      type: recorder.mimeType || "video/webm"
    });

    const number = ++liveSegmentNumber;
    queueLiveUpload(blob, number);

    if (liveActive) {
      startRecorderSegment();
    }
  }, { once: true });

  recorder.addEventListener("error", () => {
    liveMessage.textContent = "La grabación tuvo un error.";
    stopLiveCapture();
  }, { once: true });

  recorder.start();

  liveMessage.textContent =
    `Capturando transmisión. Segmento ${liveSegmentNumber + 1} en curso.`;

  setTimeout(() => {
    if (liveActive && liveRecorder === recorder &&
        recorder.state === "recording") {
      recorder.stop();
    }
  }, 60000);
}

function stopLiveCapture() {
  liveActive = false;
  startLiveButton.disabled = false;
  stopLiveButton.disabled = true;

  if (liveRecorder && liveRecorder.state === "recording") {
    liveRecorder.stop();
  }

  if (liveStream) {
    liveStream.getTracks().forEach(track => track.stop());
    liveStream = null;
  }

  liveMessage.textContent = "Captura detenida. Esperando el último segmento...";
}

startLiveButton.addEventListener("click", async () => {
  if (liveActive) return;

  if (!navigator.mediaDevices ||
      !navigator.mediaDevices.getDisplayMedia ||
      typeof MediaRecorder === "undefined") {
    liveMessage.textContent =
      "Tu navegador no admite captura de pantalla o pestañas. Prueba Chrome en una computadora.";
    return;
  }

  try {
    liveMessage.textContent =
      "Selecciona la pestaña de YouTube y activa compartir audio.";

    liveStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: true
    });

    const videoTrack = liveStream.getVideoTracks()[0];

    if (videoTrack) {
      videoTrack.addEventListener("ended", () => {
        if (liveActive) stopLiveCapture();
      });
    }

    liveActive = true;
    liveSegmentNumber = 0;
    liveQueue = Promise.resolve();

    startLiveButton.disabled = true;
    stopLiveButton.disabled = false;

    startRecorderSegment();

  } catch (error) {
    liveStream = null;
    liveActive = false;

    liveMessage.textContent =
      error.name === "NotAllowedError"
        ? "No se concedió permiso para compartir la pestaña."
        : `No se pudo iniciar la captura: ${error.message}`;
  }
});

stopLiveButton.addEventListener("click", async () => {
  stopLiveCapture();
  await liveQueue;
  liveMessage.textContent = "Captura detenida. Tus segmentos están disponibles arriba.";
});
