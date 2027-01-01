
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

const jobs = new Map();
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

function getVideoFilter(format) {
  const formats = {
    vertical: "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920",
    square: "scale=1080:1080:force_original_aspect_ratio=increase,crop=1080:1080",
    horizontal: "scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080"
  };

  return formats[format] || formats.vertical;
}

function runFFmpeg(args, timeout = 15 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args);
    let stderr = "";
    let finished = false;

    const timer = setTimeout(() => {
      if (!finished) {
        finished = true;
        child.kill("SIGKILL");
        reject(new Error("FFmpeg tardó demasiado. Prueba con un video más corto."));
      }
    }, timeout);

    child.stderr.on("data", chunk => {
      stderr += chunk.toString();

      if (stderr.length > 20000) {
        stderr = stderr.slice(-20000);
      }
    });

    child.on("error", error => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(new Error(`No se pudo iniciar FFmpeg: ${error.message}`));
    });

    child.on("close", code => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);

      if (code === 0) {
        resolve(stderr);
      } else {
        console.error("FFmpeg:", stderr);
        reject(new Error(`FFmpeg falló (código ${code}): ${stderr.slice(-1200)}`));
      }
    });
  });
}

function inspectVideo(input) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, ["-hide_banner", "-i", input]);
    let stderr = "";

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("No se pudo analizar la información del video."));
    }, 30000);

    child.stderr.on("data", chunk => {
      stderr += chunk.toString();
    });

    child.on("error", error => {
      clearTimeout(timer);
      reject(error);
    });

    child.on("close", () => {
      clearTimeout(timer);

      const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);

      if (!match) {
        return reject(new Error("No se pudo leer la duración del video."));
      }

      const duration =
        Number(match[1]) * 3600 +
        Number(match[2]) * 60 +
        Number(match[3]);

      resolve({
        duration,
        hasAudio: /Audio:/i.test(stderr)
      });
    });
  });
}

async function detectSilences(input, job) {
  job.message = "Analizando las pausas del audio...";

  const log = await runFFmpeg([
    "-hide_banner",
    "-nostats",
    "-i", input,
    "-af", "silencedetect=noise=-30dB:d=0.8",
    "-f", "null",
    "-"
  ]);

  const pauses = [
    ...log.matchAll(/silence_end:\s*([\d.]+)/g)
  ].map(match => Number(match[1]));

  console.log(`Pausas detectadas: ${pauses.length}`);

  return pauses;
}

async function processAutoJob(jobId, input) {
  const job = jobs.get(jobId);

  if (!job) {
    fs.unlink(input, () => {});
    return;
  }

  const created = [];

  try {
    job.status = "processing";
    job.progress = 2;
    job.message = "Analizando video...";

    const info = await inspectVideo(input);

    if (info.duration < 60) {
      throw new Error("El video debe durar al menos 60 segundos.");
    }

    const maxStart = info.duration - 60;
    let candidates = [];

    if (info.hasAudio) {
      candidates = await detectSilences(input, job);
    }

    candidates = candidates.filter(time =>
      Number.isFinite(time) && time >= 0 && time <= maxStart
    );

    candidates.push(0, maxStart / 2, maxStart);

    candidates = [...new Set(candidates)].sort((a, b) => a - b);

    const selected = [];

    for (const start of candidates) {
      if (selected.every(previous => Math.abs(previous - start) >= 60)) {
        selected.push(start);
      }

      if (selected.length === 3) break;
    }

    if (!selected.length) selected.push(0);

    for (let i = 0; i < selected.length; i++) {
      job.message = `Creando clip ${i + 1} de ${selected.length}...`;
      job.progress = Math.round(10 + (i / selected.length) * 85);

      const id = crypto.randomUUID();
      const output = path.join(os.tmpdir(), `clipper-auto-${id}.mp4`);

      await runFFmpeg([
        "-y",
        "-ss", String(selected[i]),
        "-i", input,
        "-t", "60",
        "-vf", getVideoFilter(job.format),
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        "-movflags", "+faststart",
        output
      ]);

      if (!fs.existsSync(output) || fs.statSync(output).size === 0) {
        throw new Error("No se pudo guardar uno de los clips.");
      }

      created.push({ id, output, start: selected[i] });
    }

    const clips = created.map((clip, index) => {
      generatedClips.set(clip.id, clip.output);

      const timer = setTimeout(() => {
        fs.unlink(clip.output, () => {});
        generatedClips.delete(clip.id);
      }, 30 * 60 * 1000);

      timer.unref?.();

      return {
        name: `Clip ${index + 1}`,
        start: Math.round(clip.start),
        duration: 60,
        url: `/api/auto-clips/download/${clip.id}`
      };
    });

    job.status = "completed";
    job.progress = 100;
    job.message = "¡Tus clips están listos!";
    job.clips = clips;
    job.updatedAt = Date.now();

  } catch (error) {
    console.error("Error Auto Clips:", error);

    for (const clip of created) {
      fs.unlink(clip.output, () => {});
      generatedClips.delete(clip.id);
    }

    job.status = "error";
    job.message = error.message || "No se pudieron crear los clips.";
    job.updatedAt = Date.now();

  } finally {
    fs.unlink(input, () => {});
  }
}

// CLIP MANUAL
app.post("/api/clip", upload.single("video"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: "Selecciona un video primero." });
  }

  const input = req.file.path;

  try {
    const start = Number(req.body.start);
    const duration = Number(req.body.duration);
    const format = req.body.format || "vertical";

    if (
      !Number.isFinite(start) || start < 0 ||
      !Number.isFinite(duration) || duration < 1 || duration > 300
    ) {
      throw new Error("Inicio o duración no válidos.");
    }

    const output = path.join(os.tmpdir(), `clipper-manual-${crypto.randomUUID()}.mp4`);

    await runFFmpeg([
      "-y",
      "-ss", String(start),
      "-i", input,
      "-t", String(duration),
      "-vf", getVideoFilter(format),
      "-c:v", "libx264",
      "-preset", "veryfast",
      "-pix_fmt", "yuv420p",
      "-c:a", "aac",
      "-movflags", "+faststart",
      output
    ]);

    res.download(output, "clipper-pro-ai-clip.mp4", () => {
      fs.unlink(output, () => {});
    });

  } catch (error) {
    console.error("Error clip manual:", error);

    if (!res.headersSent) {
      res.status(500).json({ error: error.message });
    }
  } finally {
    fs.unlink(input, () => {});
  }
});

// AUTO CLIPS
app.post("/api/auto-clips", upload.single("video"), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: "Selecciona un video primero." });
  }

  const jobId = crypto.randomUUID();
  const format = req.body.format || "vertical";

  jobs.set(jobId, {
    status: "queued",
    progress: 0,
    message: "Trabajo recibido.",
    clips: [],
    format,
    updatedAt: Date.now()
  });

  res.status(202).json({ ok: true, jobId, status: "queued" });

  setImmediate(() => processAutoJob(jobId, req.file.path));
});

app.get("/api/auto-clips/status/:id", (req, res) => {
  const job = jobs.get(req.params.id);

  if (!job) {
    return res.status(404).json({ error: "No se encontró este trabajo." });
  }

  job.updatedAt = Date.now();

  res.json({
    status: job.status,
    progress: job.progress,
    message: job.message,
    clips: job.clips
  });
});

app.get("/api/auto-clips/download/:id", (req, res) => {
  const file = generatedClips.get(req.params.id);

  if (!file || !fs.existsSync(file)) {
    return res.status(404).json({ error: "El clip ya no está disponible." });
  }

  res.download(file, `clipper-pro-ai-${req.params.id}.mp4`);
});

// YOUTUBE LIVE: PROCESAR UN SEGMENTO
app.post("/api/live-clip", upload.single("video"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: "No se recibió el segmento LIVE." });
  }

  const input = req.file.path;
  const id = crypto.randomUUID();
  const output = path.join(os.tmpdir(), `clipper-live-${id}.mp4`);

  try {
    const info = await inspectVideo(input);

    if (info.duration < 1) {
      throw new Error("El segmento recibido está vacío o no es válido.");
    }

    const duration = Math.min(info.duration, 60);

    await runFFmpeg([
      "-y",
      "-i", input,
      "-t", String(duration),
      "-vf", getVideoFilter(req.body.format),
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-pix_fmt", "yuv420p",
      "-c:a", "aac",
      "-b:a", "128k",
      "-movflags", "+faststart",
      output
    ], 5 * 60 * 1000);

    if (!fs.existsSync(output) || fs.statSync(output).size === 0) {
      throw new Error("No se pudo crear el clip LIVE.");
    }

    generatedClips.set(id, output);

    const timer = setTimeout(() => {
      fs.unlink(output, () => {});
      generatedClips.delete(id);
    }, 30 * 60 * 1000);

    timer.unref?.();

    res.json({
      ok: true,
      clip: {
        name: "Clip LIVE",
        duration: Math.round(duration),
        url: `/api/live-clip/download/${id}`
      }
    });

  } catch (error) {
    console.error("Error procesando LIVE:", error);
    fs.unlink(output, () => {});

    if (!res.headersSent) {
      res.status(500).json({ error: error.message });
    }
  } finally {
    fs.unlink(input, () => {});
  }
});

app.get("/api/live-clip/download/:id", (req, res) => {
  const file = generatedClips.get(req.params.id);

  if (!file || !fs.existsSync(file)) {
    return res.status(404).json({ error: "El clip LIVE ya no está disponible." });
  }

  res.download(file, `clipper-pro-ai-live-${req.params.id}.mp4`);
});

// LIMPIAR TRABAJOS ANTIGUOS
setInterval(() => {
  for (const [id, job] of jobs) {
    if (job.updatedAt && Date.now() - job.updatedAt > 60 * 60 * 1000) {
      jobs.delete(id);
    }
  }
}, 10 * 60 * 1000).unref?.();

// ERRORES
app.use((err, _req, res, _next) => {
  console.error("Error del servidor:", err);

  if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: "El video supera los 100 MB." });
  }

  res.status(400).json({
    error: err.message || "Error en la solicitud."
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Clipper Pro AI escuchando en puerto ${PORT}`);
});
