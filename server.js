
const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const { spawn } = require("child_process");
const ffmpegPath = require("ffmpeg-static");

const app = express();
const PORT = process.env.PORT || 10000;
const publicDir = __dirname;

const generatedClips = new Map();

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

// Página principal
app.use(express.static(publicDir));

app.get("/", (_req, res) => {
  res.sendFile(path.join(publicDir, "index.html"));
});

// Comprobar servidor
app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "Clipper Pro AI",
    ffmpegAvailable: Boolean(ffmpegPath)
  });
});

// Ejecutar FFmpeg
function runFFmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args);
    let stderr = "";

    child.stderr.on("data", chunk => {
      stderr += chunk.toString();
    });

    child.on("error", reject);

    child.on("close", code => {
      if (code === 0) {
        resolve(stderr);
      } else {
        reject(new Error(
          "FFmpeg no pudo procesar el video."
        ));
      }
    });
  });
}

// Obtener duración del video
function parseDuration(log) {
  const match = log.match(
    /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/
  );

  if (!match) return 0;

  return (
    Number(match[1]) * 3600 +
    Number(match[2]) * 60 +
    Number(match[3])
  );
}

// Crear un clip manual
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
    `clipper-${crypto.randomUUID()}.mp4`
  );

  const child = spawn(ffmpegPath, [
    "-y",
    "-ss", String(start),
    "-i", req.file.path,
    "-t", String(duration),
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-c:a", "aac",
    "-movflags", "+faststart",
    output
  ]);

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

// AUTO CLIPS: hasta 3 clips de 60 segundos
app.post(
  "/api/auto-clips",
  upload.single("video"),
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({
        error: "Selecciona un video primero."
      });
    }

    const input = req.file.path;
    const created = [];

    try {
      // Analizar audio y duración
      const analysis = await runFFmpeg([
        "-hide_banner",
        "-i", input,
        "-af", "silencedetect=noise=-30dB:d=0.8",
        "-f", "null",
        "-"
      ]);

      const totalDuration = parseDuration(analysis);

      if (totalDuration < 60) {
        throw new Error(
          "El video debe durar al menos 60 segundos."
        );
      }

      // Detectar finales de pausas
      const silenceEnds = [
        ...analysis.matchAll(
          /silence_end:\s*([\d.]+)/g
        )
      ].map(match => Number(match[1]));

      const maxStart = totalDuration - 60;

      let candidates = silenceEnds.filter(
        time => time >= 0 && time <= maxStart
      );

      candidates.push(
        0,
        maxStart / 2,
        maxStart
      );

      candidates = [...new Set(candidates)]
        .sort((a, b) => a - b);

      const selected = [];

      for (const start of candidates) {
        if (
          selected.every(
            previous => Math.abs(previous - start) >= 60
          )
        ) {
          selected.push(start);
        }

        if (selected.length === 3) break;
      }

      if (selected.length === 0) {
        selected.push(0);
      }

      // Procesar clips
      for (const start of selected) {
        const id = crypto.randomUUID();

        const output = path.join(
          os.tmpdir(),
          `clipper-auto-${id}.mp4`
        );

        await runFFmpeg([
          "-y",
          "-ss", String(start),
          "-i", input,
          "-t", "60",
          "-c:v", "libx264",
          "-preset", "veryfast",
          "-c:a", "aac",
          "-movflags", "+faststart",
          output
        ]);

        created.push({
          id,
          output,
          start
        });
      }

      // Guardar clips temporalmente
      const clips = created.map(clip => {
        generatedClips.set(clip.id, clip.output);

        const timer = setTimeout(() => {
          fs.unlink(clip.output, () => {});
          generatedClips.delete(clip.id);
        }, 30 * 60 * 1000);

        timer.unref?.();

        return {
          name: `Clip desde ${Math.round(clip.start)} segundos`,
          start: Math.round(clip.start),
          duration: 60,
          url: `/api/auto-clips/download/${clip.id}`
        };
      });

      res.json({
        ok: true,
        message: "Clips automáticos creados.",
        clips
      });

    } catch (error) {
      for (const clip of created) {
        fs.unlink(clip.output, () => {});
      }

      res.status(500).json({
        error: error.message ||
          "No se pudieron crear los clips."
      });

    } finally {
      fs.unlink(input, () => {});
    }
  }
);

// Descargar clips automáticos
app.get("/api/auto-clips/download/:id", (req, res) => {
  const file = generatedClips.get(req.params.id);

  if (!file || !fs.existsSync(file)) {
    return res.status(404).json({
      error: "El clip ya no está disponible."
    });
  }

  res.download(file, "clipper-pro-ai-auto.mp4");
});

// Manejo de errores
app.use((err, _req, res, _next) => {
  if (
    err instanceof multer.MulterError &&
    err.code === "LIMIT_FILE_SIZE"
  ) {
    return res.status(413).json({
      error: "El video supera los 100 MB."
    });
  }

  res.status(400).json({
    error: err.message || "Error en la solicitud."
  });
});

// Iniciar servidor
app.listen(PORT, "0.0.0.0", () => {
  console.log(
    `Clipper Pro AI escuchando en puerto ${PORT}`
  );
});
