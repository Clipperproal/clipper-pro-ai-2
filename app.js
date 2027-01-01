const videoInput = document.querySelector("#video");
const preview = document.querySelector("#preview");
const fileName = document.querySelector("#fileName");
const message = document.querySelector("#message");
const createButton = document.querySelector("#create");
let selectedFile = null;
let previewUrl = null;

videoInput.addEventListener("change", () => {
  selectedFile = videoInput.files[0] || null;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  if (!selectedFile) {
    preview.hidden = true;
    fileName.textContent = "Todavía no has seleccionado un archivo";
    return;
  }
  fileName.textContent = selectedFile.name;
  previewUrl = URL.createObjectURL(selectedFile);
  preview.src = previewUrl;
  preview.hidden = false;
  message.textContent = "Video listo. Configura el inicio y la duración.";
});

createButton.addEventListener("click", async () => {
  if (!selectedFile) {
    message.textContent = "Primero selecciona un video.";
    return;
  }
  const start = Number(document.querySelector("#start").value);
  const duration = Number(document.querySelector("#duration").value);
  if (!Number.isFinite(start) || start < 0 || !Number.isFinite(duration) || duration < 1 || duration > 300) {
    message.textContent = "Usa un inicio de 0 o más y una duración entre 1 y 300 segundos.";
    return;
  }
  const data = new FormData();
  data.append("video", selectedFile);
  data.append("start", String(start));
  data.append("duration", String(duration));
  createButton.disabled = true;
  message.textContent = "Procesando el video. Puede tardar un poco...";
  try {
    const response = await fetch("/api/clip", { method: "POST", body: data });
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
    URL.revokeObjectURL(url);
    message.textContent = "¡Clip creado! Revisa tus descargas.";
  } catch (error) {
    message.textContent = error.message || "No se pudo crear el clip.";
  } finally {
    createButton.disabled = false;
  }
});