import { describe, expect, it, vi } from 'vitest';
import {
  buildSchema,
  GraphQLError,
  parse,
  validate,
  type GraphQLFormattedError,
} from 'graphql';
import type { NextFunction, Request, Response } from 'express';
import {
  aEstadoBD,
  aEstadoGraphQL,
  aRolBD,
  aRolGraphQL,
  contarIntentosLogin,
  crearFormatError,
  crearReglasSeguridad,
  esquemaCambiarEstadoPedido,
  esquemaCambiarRol,
  esquemaCrearResena,
  esquemaLogin,
  esquemaNuevoPedidoInput,
  esquemaPaginacion,
  exigirRol,
  limitarAlias,
  limitarComplejidad,
  limitarProfundidad,
  rechazarBatching,
  validarEntrada,
  validarHostPermitido,
  validarTransicionEstado,
} from '../src/graphql/seguridad';
import type { UsuarioSesion } from '../src/tipos';

const esquemaPrueba = buildSchema(`
  type Variedad { nombre: String! descripcion: String! }
  type Producto { id: ID! nombre: String! precio: Int! variedad: Variedad }
  type ItemPedido { producto: Producto! cantidad: Int! subtotal: Int! }
  type Mesa { id: ID! numero: Int! pedidos: [Pedido!]! }
  type Pedido { id: ID! estado: String! mesa: Mesa items: [ItemPedido!]! }
  type Usuario { id: ID! usuario: String! rol: String! }
  type Query {
    productos(limit: Int): [Producto!]!
    pedido(id: ID!): Pedido
    pedidos: [Pedido!]!
  }
  type Mutation {
    login(usuario: String!, contrasena: String!): Usuario!
    cambiarRol(usuarioId: ID!, rol: String!): Usuario!
  }
`);

describe('Seguridad GraphQL - unitarios (Sección 1)', () => {
  it('CA-1 (Falla 25): bloquea introspección cuando es producción y la permite en desarrollo', () => {
    const doc = parse('{ __schema { types { name } } }');
    expect(validate(esquemaPrueba, doc, crearReglasSeguridad(true)).length).toBeGreaterThan(0);
    expect(validate(esquemaPrueba, doc, crearReglasSeguridad(false))).toHaveLength(0);
  });

  it('CA-2 (Falla 26): permite hasta 5 alias y rechaza 6 con TOO_MANY_REQUESTS', () => {
    const ok = parse(`
      mutation M {
        a1: login(usuario: "a", contrasena: "1") { id }
        a2: login(usuario: "a", contrasena: "2") { id }
        a3: login(usuario: "a", contrasena: "3") { id }
        a4: login(usuario: "a", contrasena: "4") { id }
        a5: login(usuario: "a", contrasena: "5") { id }
      }
    `);
    expect(validate(esquemaPrueba, ok, [limitarAlias(5)])).toHaveLength(0);

    const exceso = parse(`
      mutation M {
        a1: login(usuario: "a", contrasena: "1") { id }
        a2: login(usuario: "a", contrasena: "2") { id }
        a3: login(usuario: "a", contrasena: "3") { id }
        a4: login(usuario: "a", contrasena: "4") { id }
        a5: login(usuario: "a", contrasena: "5") { id }
        a6: login(usuario: "a", contrasena: "6") { id }
      }
    `);
    const errores = validate(esquemaPrueba, exceso, [limitarAlias(5)]);
    expect(errores).toHaveLength(1);
    expect(errores[0]?.extensions.code).toBe('TOO_MANY_REQUESTS');
  });

  it('CA-3 (Falla 26): detecta alias e intentos de login repetidos con fragmentos', () => {
    const doc = parse(`
      mutation M {
        ...Logins
        ...Logins
        ...Logins
      }
      fragment Logins on Mutation {
        x: login(usuario: "a", contrasena: "1") { id }
        y: login(usuario: "a", contrasena: "2") { id }
      }
    `);
    expect(validate(esquemaPrueba, doc, [limitarAlias(5)])).toHaveLength(1);
    expect(contarIntentosLogin(doc, 'M')).toBe(6);
  });

  it('CA-4 (Falla 27): permite profundidad 6, rechaza profundidad 7 y tolera fragmentos cíclicos', () => {
    const prof6 = parse(`
      query Prof6 {
        pedido(id: "1") {
          mesa {
            pedidos {
              mesa {
                pedidos {
                  mesa { numero }
                }
              }
            }
          }
        }
      }
    `);
    expect(validate(esquemaPrueba, prof6, [limitarProfundidad(6)])).toHaveLength(0);

    const prof7 = parse(`
      query Prof7 {
        pedido(id: "1") {
          mesa {
            pedidos {
              mesa {
                pedidos {
                  mesa {
                    pedidos { id }
                  }
                }
              }
            }
          }
        }
      }
    `);
    const errores = validate(esquemaPrueba, prof7, [limitarProfundidad(6)]);
    expect(errores).toHaveLength(1);
    expect(errores[0]?.extensions.code).toBe('TOO_MANY_REQUESTS');

    const ciclico = parse(`
      query Ciclo { pedido(id: "1") { ...A } }
      fragment A on Pedido { mesa { ...B } }
      fragment B on Mesa { pedidos { ...A } }
    `);
    expect(() => validate(esquemaPrueba, ciclico, [limitarProfundidad(6)])).not.toThrow();
  });

  it('CA-5 (Falla 28): permite cola de barra normal y rechaza costo excesivo o limit fuera de rango', () => {
    const barra = parse(`
      query ColaBarra {
        pedidos {
          id
          estado
          mesa { numero }
          items { cantidad producto { nombre precio } }
        }
      }
    `);
    expect(validate(esquemaPrueba, barra, [limitarComplejidad(200)])).toHaveLength(0);

    const costosa = parse(`
      query Costosa {
        pedidos {
          mesa {
            pedidos {
              mesa {
                pedidos {
                  mesa { pedidos { id } }
                }
              }
            }
          }
        }
      }
    `);
    const errCosto = validate(esquemaPrueba, costosa, [limitarComplejidad(200)]);
    expect(errCosto.length).toBeGreaterThan(0);
    expect(errCosto[0]?.extensions.code).toBe('TOO_MANY_REQUESTS');

    const pagAlta = parse('query P { productos(limit: 500) { id } }');
    const errPagAlta = validate(esquemaPrueba, pagAlta, [limitarComplejidad(200)]);
    expect(errPagAlta).toHaveLength(1);
    expect(errPagAlta[0]?.extensions.code).toBe('BAD_USER_INPUT');

    const pagNegativa = parse('query P { productos(limit: -5) { id } }');
    const errPagNeg = validate(esquemaPrueba, pagNegativa, [limitarComplejidad(200)]);
    expect(errPagNeg).toHaveLength(1);
    expect(errPagNeg[0]?.extensions.code).toBe('BAD_USER_INPUT');
  });

  it('CA-6 (Falla 29): rechaza peticiones en lote (batching) con HTTP 400 y TOO_MANY_REQUESTS', () => {
    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    const next = vi.fn() as unknown as NextFunction;

    rechazarBatching(
      { body: [{ query: '{ pedidos { id } }' }] } as Request,
      { status } as unknown as Response,
      next,
    );
    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith({
      data: null,
      errors: [
        expect.objectContaining({
          extensions: { code: 'TOO_MANY_REQUESTS' },
        }),
      ],
    });
    expect(next).not.toHaveBeenCalled();

    const nextOk = vi.fn() as unknown as NextFunction;
    rechazarBatching(
      { body: { query: '{ pedidos { id } }' } } as Request,
      { status } as unknown as Response,
      nextOk,
    );
    expect(nextOk).toHaveBeenCalledTimes(1);
  });

  it('CA-7 (Fallas 21, 22 y 31): formatError oculta stack/SQL y sugerencias de esquema en producción', () => {
    const logger = vi.fn();
    const formatearProd = crearFormatError(true, logger);

    const errorPg: GraphQLFormattedError = {
      message: 'relation "usuarios" does not exist — SELECT * FROM usuarios',
      path: ['usuarios'],
      extensions: { code: 'INTERNAL_SERVER_ERROR', stacktrace: ['at db.ts:15'] },
    };
    expect(formatearProd(errorPg, new Error('pg boom'))).toEqual({
      message: 'Ocurrió un error interno del servidor',
      path: ['usuarios'],
      extensions: { code: 'INTERNAL_SERVER_ERROR' },
    });
    expect(logger).toHaveBeenCalledTimes(1);

    const errorSugerencia: GraphQLFormattedError = {
      message: 'Cannot query field "cambiarRo" on type "Mutation". Did you mean "cambiarRol"?',
      extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
    };
    const resSugerencia = formatearProd(errorSugerencia, null);
    expect(resSugerencia.message).not.toContain('cambiarRol');
    expect(resSugerencia.extensions?.code).toBe('BAD_USER_INPUT');

    const errorLimite: GraphQLFormattedError = {
      message: 'La consulta supera la profundidad máxima permitida (6)',
      extensions: { code: 'TOO_MANY_REQUESTS' },
    };
    expect(formatearProd(errorLimite, null)).toEqual({
      message: 'La consulta supera la profundidad máxima permitida (6)',
      extensions: { code: 'TOO_MANY_REQUESTS' },
    });
  });

  it('CA-8: exigirRol valida sesión y rol usando UsuarioSesion real de src/tipos.ts', () => {
    const cliente: UsuarioSesion = { id: 1, username: 'cli', rol: 'cliente', nombre: 'Ana' };
    const admin: UsuarioSesion = { id: 2, username: 'admin', rol: 'admin', nombre: 'Valentina' };

    expect(() => exigirRol(null, ['ADMIN'])).toThrowError(GraphQLError);
    try {
      exigirRol(null, ['ADMIN']);
    } catch (err) {
      expect((err as GraphQLError).extensions.code).toBe('UNAUTHENTICATED');
    }

    try {
      exigirRol(cliente, ['ADMIN']);
    } catch (err) {
      expect((err as GraphQLError).extensions.code).toBe('FORBIDDEN');
    }

    expect(exigirRol(admin, ['ADMIN'])).toEqual(admin);
  });

  it('CA-9: mapea roles y estados entre PostgreSQL y GraphQL sin perder exactitud', () => {
    expect(aRolGraphQL('admin')).toBe('ADMIN');
    expect(aRolGraphQL('barista')).toBe('BARISTA');
    expect(aRolBD('MOZO')).toBe('mozo');
    expect(aRolGraphQL('otro')).toBeNull();

    expect(aEstadoGraphQL('abierto')).toBe('PENDIENTE');
    expect(aEstadoGraphQL('preparando')).toBe('EN_PREPARACION');
    expect(aEstadoBD('LISTO')).toBe('listo');
    expect(aEstadoGraphQL('desconocido')).toBeNull();
  });

  it('CA-10: validarTransicionEstado permite solo transiciones válidas del pedido', () => {
    expect(() => validarTransicionEstado('PENDIENTE', 'EN_PREPARACION')).not.toThrow();
    expect(() => validarTransicionEstado('PENDIENTE', 'CANCELADO')).not.toThrow();
    expect(() => validarTransicionEstado('EN_PREPARACION', 'LISTO')).not.toThrow();
    expect(() => validarTransicionEstado('LISTO', 'ENTREGADO')).not.toThrow();

    try {
      validarTransicionEstado('EN_PREPARACION', 'CANCELADO');
      expect.fail('Debía lanzar BAD_USER_INPUT');
    } catch (err) {
      expect((err as GraphQLError).extensions.code).toBe('BAD_USER_INPUT');
    }

    try {
      validarTransicionEstado('ENTREGADO', 'PENDIENTE');
      expect.fail('Debía lanzar BAD_USER_INPUT');
    } catch (err) {
      expect((err as GraphQLError).extensions.code).toBe('BAD_USER_INPUT');
    }
  });

  it('CA-11: esquemas Zod validan mutaciones y convierten errores a BAD_USER_INPUT', () => {
    expect(
      validarEntrada(esquemaLogin, { usuario: '  admin  ', contrasena: 'secreto' }),
    ).toEqual({ usuario: 'admin', contrasena: 'secreto' });

    const pedidoOk = validarEntrada(esquemaNuevoPedidoInput, {
      mesaId: 4,
      items: [{ productoId: '5', cantidad: 2 }],
    });
    expect(pedidoOk.mesaId).toBe(4);

    try {
      validarEntrada(esquemaNuevoPedidoInput, {
        items: [{ productoId: '5', cantidad: 0 }],
      });
      expect.fail('Debía rechazar cantidad 0');
    } catch (err) {
      expect((err as GraphQLError).extensions.code).toBe('BAD_USER_INPUT');
    }

    try {
      validarEntrada(esquemaNuevoPedidoInput, {
        items: [{ productoId: 'abc', cantidad: 1 }],
      });
      expect.fail('Debía rechazar productoId no numérico');
    } catch (err) {
      expect((err as GraphQLError).extensions.code).toBe('BAD_USER_INPUT');
    }

    const resenaTexto = '  Buen café <b>!</b>  ';
    expect(
      validarEntrada(esquemaCrearResena, { texto: resenaTexto, puntaje: 5 }).texto,
    ).toBe(resenaTexto);

    try {
      validarEntrada(esquemaCrearResena, { texto: '   ', puntaje: 5 });
      expect.fail('Debía rechazar reseña vacía');
    } catch (err) {
      expect((err as GraphQLError).extensions.code).toBe('BAD_USER_INPUT');
    }

    expect(
      validarEntrada(esquemaCambiarEstadoPedido, { id: '10', estado: 'LISTO' }),
    ).toEqual({ id: '10', estado: 'LISTO' });

    expect(
      validarEntrada(esquemaCambiarRol, { usuarioId: '2', rol: 'BARISTA' }),
    ).toEqual({ usuarioId: '2', rol: 'BARISTA' });

    expect(validarEntrada(esquemaPaginacion, 50)).toBe(50);
    expect(() => validarEntrada(esquemaPaginacion, 51)).toThrowError(GraphQLError);
  });

  it('CA-12 (Falla 20): validarHostPermitido acepta solo hosts en lista blanca', () => {
    const lista = ['localhost', '127.0.0.1', 'db'] as const;
    expect(validarHostPermitido('  LOCALHOST ', lista)).toBe('localhost');

    try {
      validarHostPermitido('127.0.0.1; rm -rf /', lista);
      expect.fail('Debía rechazar inyección');
    } catch (err) {
      expect((err as GraphQLError).extensions.code).toBe('BAD_USER_INPUT');
    }
  });
});