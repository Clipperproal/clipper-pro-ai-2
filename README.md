# Clipper Pro AI

Primera versión limpia y funcional del editor web.

## Funciones incluidas
- Selección y vista previa de videos en el navegador.
- Recorte de un fragmento por tiempo de inicio y duración.
- Exportación del fragmento a MP4 con FFmpeg en el servidor.
- Endpoint de salud: `/api/health`.

## Requisitos
- Node.js 20 o superior.
- FFmpeg se instala mediante `ffmpeg-static`.

## Ejecutar localmente
```bash
npm install
npm start
```
Abre `http://localhost:10000`.

## Render
- Root Directory: dejar vacío.
- Build Command: `npm install`
- Start Command: `npm start`
- Health Check Path: `/api/health`

Esta versión no incluye todavía detección automática con IA, procesamiento de transmisiones en vivo ni publicación automática en redes sociales. Esas funciones se añadirán por etapas, con sus respectivas integraciones y permisos. Usa videos propios o con autorización.
