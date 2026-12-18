import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { Request, Response } from 'express';
import crearApp from '../src/app';
import { crearContexto } from '../src/graphql/contexto';
import { crearSesion, destruirSesion, sesiones } from '../src/middleware/sesion';
import type { UsuarioSesion } from '../src/tipos';

const directorioUploadsTest = fs.mkdtempSync(path.join(os.tmpdir(), 'origen-uploads-'));

function crearCookieSesion(usuario: UsuarioSesion): { cookieHeader: string; req: Request } {
  const cookiesGeneradas: string[] = [];
  const reqSimulado = { headers: {} } as Request;
  const resSimulado = {
    cookie(nombre: string, valor: string) {
      cookiesGeneradas.push(`${nombre}=${encodeURIComponent(valor)}`);
      return resSimulado;
    },
  } as unknown as Response;

  crearSesion(reqSimulado, resSimulado, usuario);
  const cookieHeader = cookiesGeneradas[0] ?? '';
  reqSimulado.headers.cookie = cookieHeader;
  return { cookieHeader, req: reqSimulado };
}

async function obtenerCsrf(app: Awaited<ReturnType<typeof crearApp>>) {
  const res = await request(app).get('/api/csrf-token');
  const setCookie = res.headers['set-cookie'];
  const lista = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const csrfCookie = lista.find((item) => item.startsWith('csrf='))?.split(';')[0] ?? '';
  const token = typeof res.body?.csrfToken === 'string' ? res.body.csrfToken : '';
  return { csrfCookie, token };
}

function generarPngBase64(bytesExtra: number): string {
  const cabecera = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const relleno = Buffer.alloc(bytesExtra, 0);
  return Buffer.concat([cabecera, relleno]).toString('base64');
}

describe('Seguridad HTTP, GraphQL e imágenes (Sección 2)', () => {
  afterEach(() => {
    sesiones.clear();
  });

  afterAll(() => {
    fs.rmSync(directorioUploadsTest, { recursive: true, force: true });
  });

  it('CA-1 (Falla 25): GET /graphql responde 405 y no expone Sandbox ni mutaciones por GET', async () => {
    const app = await crearApp({ esProduccion: true, uploadsDir: directorioUploadsTest });

    const resMutacion = await request(app).get('/graphql?query=mutation{logout}');
    expect(resMutacion.status).toBe(405);
    expect(resMutacion.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');

    const resHtml = await request(app).get('/graphql').set('Accept', 'text/html');
    expect(resHtml.status).toBe(405);
    expect(resHtml.text).not.toContain('Sandbox');
  });

  it('CA-2 (Falla 25): POST /graphql en producción bloquea introspección', async () => {
    const app = await crearApp({ esProduccion: true, uploadsDir: directorioUploadsTest });

    const res = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: '{ __schema { types { name } } }' });

    expect(Array.isArray(res.body.errors)).toBe(true);
    expect(res.body.errors.length).toBeGreaterThan(0);
    expect(JSON.stringify(res.body)).not.toContain('Producto');
  });

  it('CA-3 (Falla 31): POST /graphql en producción oculta sugerencias del esquema', async () => {
    const app = await crearApp({ esProduccion: true, uploadsDir: directorioUploadsTest });

    const res = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: '{ saludGraphq }' });

    expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    expect(res.body.errors[0].message).toBe('La consulta no es válida');
    expect(res.body.errors[0].message).not.toContain('saludGraphql');
    expect(res.body.errors[0].message).not.toContain('Did you mean');
  });

  it('CA-4 (TP4 Falla 8): POST /graphql exige Content-Type JSON y bloquea Origin cruzado', async () => {
    const app = await crearApp({ esProduccion: true, uploadsDir: directorioUploadsTest });

    const resTextoPlano = await request(app)
      .post('/graphql')
      .set('Content-Type', 'text/plain')
      .send('{"query":"{ saludGraphql }"}');
    expect(resTextoPlano.status).toBe(400);

    const resOtroOrigen = await request(app)
      .post('/graphql')
      .set('Origin', 'http://sitio-malicioso.example')
      .set('Content-Type', 'application/json')
      .send({ query: '{ saludGraphql }' });
    expect(resOtroOrigen.status).toBe(403);
  });

  it('CA-5 (Falla 29): POST /graphql rechaza batching con 400 y TOO_MANY_REQUESTS', async () => {
    const app = await crearApp({ esProduccion: true, uploadsDir: directorioUploadsTest });

    const res = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send([{ query: '{ saludGraphql }' }, { query: '{ saludGraphql }' }]);

    expect(res.status).toBe(400);
    expect(res.body.errors[0].extensions.code).toBe('TOO_MANY_REQUESTS');
  });

  it('CA-6 (Falla 32): POST /graphql rechaza payload mayor a 100 KB con 413 y TOO_MANY_REQUESTS', async () => {
    const app = await crearApp({ esProduccion: true, uploadsDir: directorioUploadsTest });
    const consultaGigante = `{ ${'a'.repeat(110 * 1024)} }`;

    const res = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: consultaGigante });

    expect(res.status).toBe(413);
    expect(res.body.errors[0].extensions.code).toBe('TOO_MANY_REQUESTS');
  });

  it('CA-7 (Falla 26 y TP4 Falla 12): cuenta intentos de login por alias y bloquea con 429', async () => {
    const app = await crearApp({
      esProduccion: true,
      maxIntentosLogin: 5,
      ventanaLoginMs: 60000,
      uploadsDir: directorioUploadsTest,
    });

    const queryTresLogins = `
      mutation Intentos {
        a1: login(usuario: "admin", contrasena: "1") { id }
        a2: login(usuario: "admin", contrasena: "2") { id }
        a3: login(usuario: "admin", contrasena: "3") { id }
      }
    `;

    const primero = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: queryTresLogins, operationName: 'Intentos' });
    expect(primero.status).not.toBe(429);

    const segundo = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: queryTresLogins, operationName: 'Intentos' });
    expect(segundo.status).toBe(429);
    expect(segundo.body.errors[0].extensions.code).toBe('TOO_MANY_REQUESTS');
  });

  it('CA-8 (Fallas 26 y 27): POST /graphql rechaza profundidad mayor a 6 y más de 5 alias', async () => {
    const app = await crearApp({ esProduccion: true, uploadsDir: directorioUploadsTest });

    const resProfunda = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: '{ a { b { c { d { e { f { g { h } } } } } } } }' });
    expect(
      resProfunda.body.errors.some(
        (err: { extensions?: { code?: string } }) => err.extensions?.code === 'TOO_MANY_REQUESTS',
      ),
    ).toBe(true);

    const resAlias = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: '{ a1: saludGraphql a2: saludGraphql a3: saludGraphql a4: saludGraphql a5: saludGraphql a6: saludGraphql }',
      });
    expect(
      resAlias.body.errors.some(
        (err: { extensions?: { code?: string } }) => err.extensions?.code === 'TOO_MANY_REQUESTS',
      ),
    ).toBe(true);
  });

  it('CA-9: crearContexto carga el usuario desde la cookie sid y devuelve null sin sesión', async () => {
    const usuario: UsuarioSesion = {
      id: 7,
      username: 'valentina',
      rol: 'admin',
      nombre: 'Valentina',
    };
    const { req } = crearCookieSesion(usuario);

    const ctxConSesion = await crearContexto({ req });
    expect(ctxConSesion.usuario).toEqual(usuario);
    expect(ctxConSesion.loaders.productoPorId).toBeDefined();

    destruirSesion(req);
    const ctxSinSesion = await crearContexto({ req });
    expect(ctxSinSesion.usuario).toBeNull();
  });

  it('CA-10: POST /api/admin/imagenes valida sesión, rol, origen, CSRF, tipo real y acepta PNG mayor a 100 KB', async () => {
    const app = await crearApp({ esProduccion: false, uploadsDir: directorioUploadsTest });
    const admin: UsuarioSesion = { id: 1, username: 'admin', rol: 'admin', nombre: 'Admin' };
    const cliente: UsuarioSesion = { id: 2, username: 'cli', rol: 'cliente', nombre: 'Cliente' };

    const { cookieHeader: cookieAdmin } = crearCookieSesion(admin);
    const { cookieHeader: cookieCliente } = crearCookieSesion(cliente);
    const { csrfCookie, token } = await obtenerCsrf(app);

    const resAnon = await request(app)
      .post('/api/admin/imagenes')
      .send({ nombre: 'foto.png', contenidoBase64: generarPngBase64(32) });
    expect(resAnon.status).toBe(401);

    const resCliente = await request(app)
      .post('/api/admin/imagenes')
      .set('Cookie', `${cookieCliente}; ${csrfCookie}`)
      .set('x-csrf-token', token)
      .send({ nombre: 'foto.png', contenidoBase64: generarPngBase64(32) });
    expect(resCliente.status).toBe(403);

    const resOrigen = await request(app)
      .post('/api/admin/imagenes')
      .set('Origin', 'http://atacante.example')
      .set('Cookie', `${cookieAdmin}; ${csrfCookie}`)
      .set('x-csrf-token', token)
      .send({ nombre: 'foto.png', contenidoBase64: generarPngBase64(32) });
    expect(resOrigen.status).toBe(403);

    const resSinCsrf = await request(app)
      .post('/api/admin/imagenes')
      .set('Cookie', cookieAdmin)
      .send({ nombre: 'foto.png', contenidoBase64: generarPngBase64(32) });
    expect(resSinCsrf.status).toBe(403);

    const resSvg = await request(app)
      .post('/api/admin/imagenes')
      .set('Cookie', `${cookieAdmin}; ${csrfCookie}`)
      .set('x-csrf-token', token)
      .send({ nombre: 'xss.svg', contenidoBase64: Buffer.from('<svg></svg>').toString('base64') });
    expect(resSvg.status).toBe(400);

    const resFalsoPng = await request(app)
      .post('/api/admin/imagenes')
      .set('Cookie', `${cookieAdmin}; ${csrfCookie}`)
      .set('x-csrf-token', token)
      .send({ nombre: 'falso.png', contenidoBase64: Buffer.from('no soy png').toString('base64') });
    expect(resFalsoPng.status).toBe(400);

    const resOk = await request(app)
      .post('/api/admin/imagenes')
      .set('Cookie', `${cookieAdmin}; ${csrfCookie}`)
      .set('x-csrf-token', token)
      .send({ nombre: '../../cafe.png', contenidoBase64: generarPngBase64(120 * 1024) });
    expect(resOk.status).toBe(200);
    expect(resOk.body.url).toMatch(/^\/uploads\/[0-9a-f-]+\.png$/);

    const archivoGuardado = path.join(directorioUploadsTest, path.basename(resOk.body.url));
    expect(fs.existsSync(archivoGuardado)).toBe(true);
  });

  it('CA-11: GET /api/salud responde ok y no existen rutas REST antiguas de admin', async () => {
    const app = await crearApp({ esProduccion: true, uploadsDir: directorioUploadsTest });

    const resSalud = await request(app).get('/api/salud');
    expect(resSalud.status).toBe(200);
    expect(resSalud.body.ok).toBe(true);

    const resUsuarios = await request(app).get('/api/admin/usuarios');
    expect(resUsuarios.status).toBe(404);

    const resViejaSubida = await request(app).post('/api/admin/subir-archivo').send({});
    expect(resViejaSubida.status).toBe(404);
  });
});