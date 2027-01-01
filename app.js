
const videoInput = document.querySelector("#video");
const preview = document.querySelector("#preview");
const fileName = document.querySelector("#fileName");
const message = document.querySelector("#message");
const createButton = document.querySelector("#create");
const autoButton = document.querySelector("#autoClips");
const autoResults = document.querySelector("#autoResults");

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

  message.textContent = "Video listo. Puedes crear un clip manual o automático.";
});

// CREAR CLIP MANUAL
createButton.addEventListener("click", async () => {
  if (!selectedFile) {
    message.textContent = "Primero selecciona un video.";
    return;
  }

  const start = Number(document.querySelector("#start").value);
  const duration = Number(document.querySelector("#duration").value);

  if (!Number.isFinite(start) || start < 0 ||
      !Number.isFinite(duration) || duration < 1 || duration > 300) {
    message.textContent = "Usa un inicio de 0 o más y una duración entre 1 y 300 segundos.";
    return;
  }

  const data = new FormData();
  data.append("video", selectedFile);
  data.append("start", String(start));
  data.append("duration", String(duration));

  createButton.disabled = true;
  message.textContent = "Procesando el clip manual...";

  try {
    const response = await fetch("/api/clip", {
      method: "POST",
      body: data
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || `Error del servidor (${response.status}).`);
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = "clipper-pro-ai-clip.mp4";
    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 60000);
    message.textContent = "¡Clip creado! Revisa tus descargas.";

  } catch (error) {
    message.textContent = error.message || "No se pudo crear el clip.";
  } finally {
    createButton.disabled = false;
  }
});

// GENERAR AUTO CLIPS DE 60 SEGUNDOS
autoButton.addEventListener("click", async () => {
  if (!selectedFile) {
    message.textContent = "Primero selecciona un video.";
    return;
  }

  const data = new FormData();
  data.append("video", selectedFile);

  autoButton.disabled = true;
  createButton.disabled = true;
  autoResults.replaceChildren();

  message.textContent = "Analizando el video y generando hasta 3 clips de 60 segundos. Espera...";

  try {
    const response = await fetch("/api/auto-clips", {
      method: "POST",
      body: data
    });

    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(result.error || `Error del servidor (${response.status}).`);
    }

    if (!Array.isArray(result.clips) || result.clips.length === 0) {
      throw new Error("No se encontraron clips para descargar.");
    }

    const heading = document.createElement("h3");
    heading.textContent = "¡Tus Auto Clips están listos!";
    autoResults.appendChild(heading);

    result.clips.forEach((clip, index) => {
      const container = document.createElement("p");
      const link = document.createElement("a");

      link.href = clip.url;
      link.textContent = `Descargar Clip ${index + 1} (60 segundos)`;
      link.download = clip.name || `auto-clip-${index + 1}.mp4`;

      container.appendChild(link);
      autoResults.appendChild(container);
    });

    message.textContent = `Se generaron ${result.clips.length} clip(s).`;

  } catch (error) {
    message.textContent = error.message || "No se pudieron generar los Auto Clips.";
  } finally {
    autoButton.disabled = false;
    createButton.disabled = false;
  }
});
