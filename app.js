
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

// CONSULTAR ESTADO CON RECONEXIÓN
async function getJobStatus(jobId) {
  const response = await fetch(
    `/api/auto-clips/status/${encodeURIComponent(jobId)}`,
    {
      method: "GET",
      cache: "no-store"
    }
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

    const jobId = result.jobId;
    let errors = 0;
    let lastStatus = null;

    message.textContent = "Analizando video...";

    while (true) {
      await wait(2500);

      try {
        const status = await getJobStatus(jobId);
        errors = 0;
        lastStatus = status;

        message.textContent =
          `${status.message || "Procesando..."} ${status.progress || 0}%`;

        if (status.status === "completed") {
          if (!Array.isArray(status.clips) || status.clips.length === 0) {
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

        message.textContent =
          `Reconectando con Render... Intento ${errors}`;

        // No abandonar el trabajo por errores temporales.
        // Si el servidor sigue activo, volverá a responder.
        if (errors >= 30) {
          throw new Error(
            "No se pudo recuperar la conexión. Revisa Render Logs."
          );
        }
      }
    }

  } catch (error) {
    message.textContent =
      error.message || "No se pudieron generar los Auto Clips.";
  } finally {
    autoButton.disabled = false;
    createButton.disabled = false;
  }
});
