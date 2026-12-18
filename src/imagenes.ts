import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, {
  type ErrorRequestHandler,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import { requiereRol, requiereSesion } from './middleware/auth';
import { leerCookies } from './middleware/sesion';

const EXTENSIONES_PERMITIDAS = ['.png', '.jpg', '.jpeg', '.webp'] as const;
const TAMANO_MAX_ARCHIVO = 2 * 1024 * 1024;
const LIMITE_JSON_IMAGEN = '8mb';

const MIME_POR_EXTENSION = new Map<string, string>([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
]);

function detectarMimeReal(buffer: Buffer): string | null {
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

function tokensCoinciden(primero: string, segundo: string): boolean {
  const bufA = Buffer.from(primero);
  const bufB = Buffer.from(segundo);
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

const verificarCsrfImagen: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  const cookies = leerCookies(req);
  const tokenCookie = cookies.csrf;
  const tokenEnviado = req.get('x-csrf-token');

  if (!tokenCookie || !tokenEnviado || !tokensCoinciden(tokenCookie, tokenEnviado)) {
    res.status(403).json({ error: 'Token anti-CSRF inválido o ausente.' });
    return;
  }

  next();
};

const manejarErrorJsonImagen: ErrorRequestHandler = (
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
) => {
  if (typeof err === 'object' && err !== null && 'type' in err) {
    if (err.type === 'entity.too.large') {
      res.status(413).json({ error: 'El archivo excede el tamaño máximo permitido (2 MB).' });
      return;
    }
    if (err.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'El cuerpo JSON de la petición no es válido.' });
      return;
    }
  }
  next(err);
};

export function crearRouterImagenes(
  uploadsDir: string,
  verificarOrigen: RequestHandler,
): express.Router {
  const router = express.Router();

  const subirImagenHandler: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    try {
      const cuerpo: unknown = req.body;
      if (!cuerpo || typeof cuerpo !== 'object' || Array.isArray(cuerpo)) {
        res.status(400).json({ error: 'Falta el archivo.' });
        return;
      }

      const nombre = 'nombre' in cuerpo ? cuerpo.nombre : undefined;
      const contenidoBase64 = 'contenidoBase64' in cuerpo ? cuerpo.contenidoBase64 : undefined;

      if (
        typeof nombre !== 'string' ||
        typeof contenidoBase64 !== 'string' ||
        !nombre ||
        !contenidoBase64
      ) {
        res.status(400).json({ error: 'Falta el archivo.' });
        return;
      }

      const extension = path.extname(path.basename(nombre)).toLowerCase();
      const mimeEsperado = MIME_POR_EXTENSION.get(extension);
      if (
        !mimeEsperado ||
        !EXTENSIONES_PERMITIDAS.some((ext) => ext === extension)
      ) {
        res.status(400).json({ error: 'Extensión de archivo no permitida.' });
        return;
      }

      const buffer = Buffer.from(contenidoBase64, 'base64');
      if (buffer.length === 0 || buffer.length > TAMANO_MAX_ARCHIVO) {
        res
          .status(400)
          .json({ error: 'El archivo excede el tamaño máximo permitido (2 MB) o está vacío.' });
        return;
      }

      const mimeReal = detectarMimeReal(buffer);
      if (!mimeReal || mimeReal !== mimeEsperado) {
        res
          .status(400)
          .json({ error: 'El contenido del archivo no coincide con una imagen válida.' });
        return;
      }

      const carpetaUploads = path.resolve(uploadsDir);
      fs.mkdirSync(carpetaUploads, { recursive: true });

      const nombreSeguro = `${crypto.randomUUID()}${extension}`;
      const destino = path.resolve(carpetaUploads, nombreSeguro);
      if (!destino.startsWith(`${carpetaUploads}${path.sep}`)) {
        res.status(400).json({ error: 'Ruta de destino inválida.' });
        return;
      }

      fs.writeFileSync(destino, buffer);

      res.json({
        mensaje: 'Archivo subido.',
        url: `/uploads/${nombreSeguro}`,
        bytes: buffer.length,
      });
    } catch (err) {
      next(err);
    }
  };

  router.post(
    '/',
    verificarOrigen,
    requiereSesion,
    requiereRol('admin'),
    verificarCsrfImagen,
    express.json({ limit: LIMITE_JSON_IMAGEN }),
    manejarErrorJsonImagen,
    subirImagenHandler,
  );

  return router;
}