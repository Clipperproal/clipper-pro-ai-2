
const videoInput = document.querySelector("#video");
const preview = document.querySelector("#preview");
const fileName = document.querySelector("#fileName");
const message = document.querySelector("#message");
const createButton = document.querySelector("#create");
const autoButton = document.querySelector("#autoClips");
const autoResults = document.querySelector("#autoResults");
const formatInput = document.querySelector("#format");

let selectedFile = null;
let previewUrl = null;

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

// CLIP MANUAL
createButton.addEventListener("click", async () => {
  if (!selectedFile) {
    message.textContent = "Primero selecciona un video.";
    return;
  }

  const start = Number(document.querySelector("#start").value);
  const duration = Number(document.querySelector("#duration").value);
  const format = formatInput.value;

  if (
    !Number.isFinite(start) ||
    start < 0 ||
    !Number.isFinite(duration) ||
    duration < 1 ||
    duration > 300
  ) {
    message.textContent = "Revisa el inicio y la duración.";
    return;
  }

  const data = new FormData();
  data.append("video", selectedFile);
  data.append("start", String(start));
  data.append("duration", String(duration));
  data.append("format", format);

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
    link.download = `clipper-pro-ai-${format}.mp4`;
    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 60000);
    message.textContent = "¡Clip manual creado y descargado!";

  } catch (error) {
    message.textContent = error.message;
  } finally {
    createButton.disabled = false;
    autoButton.disabled = false;
  }
});

// DESCARGAS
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

// ESPERA
function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// CONSULTAR PROGRESO
async function getJobStatus(jobId) {
  let lastError = null;

  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const response = await fetch(
        `/api/auto-clips/status/${encodeURIComponent(jobId)}`,
        {
          method: "GET",
          cache: "no-store"
        }
      );

      const status = await response.json().catch(() => ({}));

      if (response.ok) return status;

      if (response.status === 404) {
        throw new Error(status.error || "No se encontró el trabajo.");
      }

      throw new Error(
        status.error || `Error temporal del servidor (${response.status}).`
      );

    } catch (error) {
      lastError = error;

      if (error.message.includes("No se encontró el trabajo")) {
        throw error;
      }

      if (attempt < 5) await wait(2000);
    }
  }

  throw lastError || new Error("No se pudo consultar el progreso.");
}

// AUTO CLIPS
autoButton.addEventListener("click", async () => {
  if (!selectedFile) {
    message.textContent = "Primero selecciona un video.";
    return;
  }

  const format = formatInput.value;

  autoButton.disabled = true;
  createButton.disabled = true;
  autoResults.replaceChildren();

  try {
    message.textContent = "Subiendo video al servidor...";

    const data = new FormData();
    data.append("video", selectedFile);
    data.append("format", format);

    const response = await fetch("/api/auto-clips", {
      method: "POST",
      body: data
    });

    const result = await response.json().catch(() => ({}));

    if (!response.ok || !result.jobId) {
      throw new Error(
        result.error || `Error del servidor (${response.status}).`
      );
    }

    const jobId = result.jobId;

    message.textContent = "Video recibido. Comenzando análisis...";

    let attempts = 0;
    const maxAttempts = 900;

    while (attempts < maxAttempts) {
      await wait(2000);
      attempts++;

      let status;

      try {
        status = await getJobStatus(jobId);
      } catch (error) {
        message.textContent =
          `Reconectando con el servidor... (${attempts})`;

        if (error.message.includes("No se encontró el trabajo")) {
          throw error;
        }

        continue;
      }

      message.textContent =
        `${status.message || "Procesando..."} ${status.progress || 0}%`;

      if (status.status === "completed") {
        if (!Array.isArray(status.clips) || status.clips.length === 0) {
          throw new Error("El servidor terminó, pero no devolvió clips.");
        }

        showDownloads(status.clips);

        message.textContent =
          `¡Listo! Se generaron ${status.clips.length} clips en formato ${format}.`;

        return;
      }

      if (status.status === "error") {
        throw new Error(status.message || "No se pudieron crear los clips.");
      }
    }

    throw new Error(
      "El procesamiento está tardando demasiado. Revisa el servidor."
    );

  } catch (error) {
    message.textContent = error.message || "Error al generar Auto Clips.";
  } finally {
    autoButton.disabled = false;
    createButton.disabled = false;
  }
});
