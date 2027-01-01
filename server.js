
const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawn } = require("child_process");
const ffmpegPath = require("ffmpeg-static");

const app = express();
const PORT = process.env.PORT || 10000;

const publicDir = __dirname;

app.use(express.static(publicDir));

app.get("/", (_req, res) => {
  res.sendFile(path.join(publicDir, "index.html"));
});

const upload = multer({
  dest: os.tmpdir(),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      "video/mp4",
      "video/quicktime",
      "video/webm",
      "video/x-matroska"
    ];
    if (!allowed.includes(file.mimetype)) {
      return cb(new Error("Formato no compatible."));
    }
    cb(null, true);
  }
});

app.use(express.static(publicDir));

app.get("/", (_req, res) => {
  res.sendFile(path.join(publicDir, "index.html"));
});

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "Clipper Pro AI",
    ffmpegAvailable: Boolean(ffmpegPath)
  });
});

app.post("/api/clip", upload.single("video"), (req, res) => {
  if (!req.file) {
    return res.status(400).json({
      error: "Selecciona un video primero."
    });
  }

  const start = Number(req.body.start);
  const duration = Number(req.body.duration);

  if (
    !Number.isFinite(start) ||
    !Number.isFinite(duration) ||
    start < 0 ||
    duration <= 0 ||
    duration > 300
  ) {
    fs.unlink(req.file.path, () => {});
    return res.status(400).json({
      error: "Revisa el inicio y la duración."
    });
  }

  const output = path.join(
    os.tmpdir(),
    `clipper-${Date.now()}.mp4`
  );

  const args = [
    "-y",
    "-ss", String(start),
    "-i", req.file.path,
    "-t", String(duration),
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-c:a", "aac",
    "-movflags", "+faststart",
    output
  ];

  const child = spawn(ffmpegPath, args);

  child.on("error", () => {
    fs.unlink(req.file.path, () => {});
    res.status(500).json({
      error: "No se pudo iniciar FFmpeg."
    });
  });

  child.on("close", code => {
    fs.unlink(req.file.path, () => {});

    if (code !== 0 || !fs.existsSync(output)) {
      return res.status(500).json({
        error: "No se pudo procesar el video."
      });
    }

    res.download(output, "clipper-pro-ai-clip.mp4", () => {
      fs.unlink(output, () => {});
    });
  });
});

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError &&
      err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({
      error: "El video supera los 100 MB."
    });
  }

  res.status(400).json({
    error: err.message || "Error en la solicitud."
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Clipper Pro AI escuchando en puerto ${PORT}`);
});

