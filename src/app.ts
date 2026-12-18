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
import helmet from 'helmet';
import { ApolloServer } from '@apollo/server';
import { expressMiddleware } from '@apollo/server/express4';
import { visit } from 'graphql';
import { ApolloServerPluginLandingPageDisabled } from '@apollo/server/plugin/disabled';
import { parse } from 'graphql';

import config from './config';
import { leerCookies } from './middleware/sesion';
import { rutaNoEncontrada, manejadorErrores } from './middleware/errores';
import { crearRouterImagenes } from './imagenes';
import { resolvers } from './graphql/resolvers';
import { crearContexto, type GraphqlContext } from './graphql/contexto';
import {
  crearReglasSeguridad,
  formatearErrorGraphql,
  rechazarBatching,
  validarDocumentoGraphql,
  LIMITE_BODY_BYTES,
  contarIntentosLogin,
  crearFormatError,
  evaluarSeguridadDocumento,
} from './graphql/seguridad';

export interface OpcionesApp {
  readonly esProduccion?: boolean;
  readonly maxIntentosLogin?: number;
  readonly ventanaLoginMs?: number;
  readonly uploadsDir?: string;
}

const schemaPath = path.join(__dirname, 'graphql', 'schema.graphql');
const typeDefs = fs.readFileSync(schemaPath, 'utf8');

const MAX_INTENTOS_LOGIN_DEFECTO = Number(process.env.LOGIN_RATE_LIMIT_MAX || 5);
const VENTANA_LOGIN_MS_DEFECTO = Number(
  process.env.LOGIN_RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000,
);

function origenPermitido(req: Request): boolean {
  const hostEsperado = (req.get('host') || '').trim().toLowerCase();
  if (!hostEsperado) {
    return false;
  }

  const originHeader = req.get('origin');
  if (originHeader) {
    try {
      return new URL(originHeader).host.toLowerCase() === hostEsperado;
    } catch {
      return false;
    }
  }

  const refererHeader = req.get('referer');
  if (refererHeader) {
    try {
      return new URL(refererHeader).host.toLowerCase() === hostEsperado;
    } catch {
      return false;
    }
  }

  return true;
}

function esOperacionMutacion(queryText: string | undefined): boolean {
  if (!queryText) return false;
  return /\bmutation\b/i.test(queryText);
const verificarOrigen: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  if (!origenPermitido(req)) {
    res.status(403).json({ error: 'Origen de la petición no permitido (CSRF).' });
    return;
  }
  next();
};

const soloPostGraphql: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  if (req.method !== 'POST') {
    res.status(405).json({
      data: null,
      errors: [
        {
          message: 'Método no permitido. Usá POST /graphql',
          extensions: { code: 'BAD_USER_INPUT' },
        },
      ],
    });
    return;
  }
  next();
};

const manejarErrorJsonGraphql: ErrorRequestHandler = (
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
) => {
  if (typeof err === 'object' && err !== null && 'type' in err) {
    if (err.type === 'entity.too.large') {
      res.status(413).json({
        data: null,
        errors: [
          {
            message: 'La petición supera el tamaño máximo permitido (100 KB)',
            extensions: { code: 'TOO_MANY_REQUESTS' },
          },
        ],
      });
      return;
    }
    if (err.type === 'entity.parse.failed') {
      res.status(400).json({
        data: null,
        errors: [
          {
            message: 'JSON inválido en la petición',
            extensions: { code: 'BAD_USER_INPUT' },
          },
        ],
      });
      return;
    }
  }
  next(err);
};

function crearLimitadorLogin(maxIntentos: number, ventanaMs: number): RequestHandler {
  const registros = new Map<string, { intentos: number; expiraEn: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const cuerpo: unknown = req.body;
    if (!cuerpo || typeof cuerpo !== 'object' || Array.isArray(cuerpo)) {
      next();
      return;
    }

    const query = 'query' in cuerpo && typeof cuerpo.query === 'string' ? cuerpo.query : null;
    if (!query || !query.includes('login')) {
      next();
      return;
    }

    const nombreOperacion =
      'operationName' in cuerpo && typeof cuerpo.operationName === 'string'
        ? cuerpo.operationName
        : null;

    let intentos = 0;
    try {
      const documento = parse(query);
      intentos = contarIntentosLogin(documento, nombreOperacion);
    } catch {
      next();
      return;
    }

    if (intentos === 0) {
      next();
      return;
    }

    const ahora = Date.now();
    if (registros.size > 500) {
      for (const [ip, entrada] of registros) {
        if (ahora > entrada.expiraEn) {
          registros.delete(ip);
        }
      }
    }

    const clave = req.ip || req.socket.remoteAddress || 'desconocido';
    const actual = registros.get(clave);

    if (!actual || ahora > actual.expiraEn) {
      if (intentos > maxIntentos) {
        res.status(429).json({
          data: null,
          errors: [
            {
              message:
                'Demasiados intentos de inicio de sesión. Esperá unos minutos antes de volver a intentar.',
              extensions: { code: 'TOO_MANY_REQUESTS' },
            },
          ],
        });
        return;
      }
      registros.set(clave, { intentos, expiraEn: ahora + ventanaMs });
      next();
      return;
    }

    if (actual.intentos + intentos > maxIntentos) {
      res.status(429).json({
        data: null,
        errors: [
          {
            message:
              'Demasiados intentos de inicio de sesión. Esperá unos minutos antes de volver a intentar.',
            extensions: { code: 'TOO_MANY_REQUESTS' },
          },
        ],
      });
      return;
    }

    actual.intentos += intentos;
    next();
  };
}

function crearValidadorSeguridadGraphql(esProduccion: boolean): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const cuerpo: unknown = req.body;
    if (!cuerpo || typeof cuerpo !== 'object' || Array.isArray(cuerpo)) {
      next();
      return;
    }

    const query = 'query' in cuerpo && typeof cuerpo.query === 'string' ? cuerpo.query : null;
    if (!query) {
      next();
      return;
    }

    const nombreOperacion =
      'operationName' in cuerpo && typeof cuerpo.operationName === 'string'
        ? cuerpo.operationName
        : null;

    let documento: ReturnType<typeof parse>;
    try {
      documento = parse(query);
    } catch {
      next();
      return;
    }

    const rechazo = evaluarSeguridadDocumento(documento, {
      esProduccion,
      nombreOperacion,
    });

    if (rechazo) {
      res.status(rechazo.status).json({
        data: null,
        errors: [
          {
            message: rechazo.message,
            extensions: { code: rechazo.code },
          },
        ],
      });
      return;
    }

    next();
  };
}

export async function crearApp(opciones: OpcionesApp = {}): Promise<express.Express> {
  const esProduccion = opciones.esProduccion ?? process.env.NODE_ENV === 'production';
  const maxIntentosLogin = opciones.maxIntentosLogin ?? MAX_INTENTOS_LOGIN_DEFECTO;
  const ventanaLoginMs = opciones.ventanaLoginMs ?? VENTANA_LOGIN_MS_DEFECTO;
  const uploadsDir = opciones.uploadsDir ?? config.uploadsDir;

  const app = express();
  const esProduccion = process.env.NODE_ENV === 'production';

  const apolloServer = new ApolloServer<GraphqlContext>({
    typeDefs,
    resolvers,
    introspection: !esProduccion,
    csrfPrevention: true,
    allowBatchedHttpRequests: false,
    includeStacktraceInErrorResponses: false,
    validationRules: crearReglasSeguridad(esProduccion),
    formatError: crearFormatError(esProduccion, (error) => {
      if (process.env.NODE_ENV !== 'test') {
        console.error('Error interno en GraphQL:', error);
      }
    }),
    plugins: esProduccion ? [ApolloServerPluginLandingPageDisabled()] : [],
  });

  await apolloServer.start();

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
    }),
  );

  app.use('/uploads', express.static(uploadsDir));
  app.use(express.static(path.join(__dirname, 'public')));

  app.get('/api/csrf-token', (req, res) => {
    const cookies = leerCookies(req);
    const token = cookies.csrf || crypto.randomBytes(24).toString('hex');

    res.cookie('csrf', token, {
      path: '/',
      httpOnly: false,
      secure: esProduccion,
      sameSite: 'lax',
    });

    res.json({ token, csrfToken: token });
  });

  app.use('/api', express.json({ limit: '100kb' }), (req, res, next) => {
    if (!METODOS_MUTACION.has(req.method)) return next();

    if (!origenPermitido(req)) {
      return res.status(403).json({ error: 'Origen de la petición no permitido (CSRF).' });
    }

    if (req.path === '/auth/login') return next();

    const cookies = leerCookies(req);
    const tokenCookie = cookies.csrf;
    const tokenEnviado =
      req.get('x-csrf-token') ||
      (req.body && typeof req.body._csrf === 'string' ? req.body._csrf : undefined) ||
      (typeof req.query._csrf === 'string' ? req.query._csrf : undefined);

    if (!tokenCookie || !tokenEnviado || tokenCookie !== tokenEnviado) {
      return res.status(403).json({ error: 'Token anti-CSRF inválido o ausente.' });
    }

    return next();
  });

  app.get('/api/salud', (_req, res) => {
    res.json({ ok: true, servicio: 'cafeteria-origen', hora: new Date().toISOString() });
  });

  app.use('/api/admin/imagenes', crearRouterImagenes(uploadsDir, verificarOrigen));

  app.use(
    '/graphql',
    soloPostGraphql,
    verificarOrigen,
    express.json({ limit: LIMITE_BODY_BYTES }),
    manejarErrorJsonGraphql,
    rechazarBatching,
    crearLimitadorLogin(maxIntentosLogin, ventanaLoginMs),
    crearValidadorSeguridadGraphql(esProduccion),
    expressMiddleware(apolloServer, {
      context: async ({ req, res }) => crearContexto({ req, res }),
    }),
  );

  app.use('/api', rutaNoEncontrada);
  app.use(manejadorErrores);

  return app;
}

export default crearApp;