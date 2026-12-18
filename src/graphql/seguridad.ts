import {
  GraphQLError,
  Kind,
  type ASTVisitor,
  type DocumentNode,
  type FragmentDefinitionNode,
  type GraphQLFormattedError,
  type OperationDefinitionNode,
  type SelectionSetNode,
  type ValidationContext,
  type ValidationRule,
} from 'graphql';
import type { NextFunction, Request, Response } from 'express';
import { ZodError, z } from 'zod';
import type { Rol as RolBD, UsuarioSesion } from '../tipos';
import { ESTADOS_PEDIDO_PERMITIDOS } from '../validacion';

export type CodigoErrorGraphQL =
  | 'BAD_USER_INPUT'
  | 'NOT_FOUND'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'TOO_MANY_REQUESTS'
  | 'INTERNAL_SERVER_ERROR';

export type RolGraphQL = 'ADMIN' | 'BARISTA' | 'MOZO' | 'CLIENTE';

export type EstadoPedidoBD = (typeof ESTADOS_PEDIDO_PERMITIDOS)[number];

export type EstadoPedidoGraphQL =
  | 'PENDIENTE'
  | 'EN_PREPARACION'
  | 'LISTO'
  | 'ENTREGADO'
  | 'CANCELADO';

export interface ConfiguracionSeguridad {
  readonly maxProfundidad?: number;
  readonly maxAlias?: number;
  readonly maxComplejidad?: number;
  readonly maxPagina?: number;
  readonly camposLista?: ReadonlySet<string>;
}

export interface OpcionesEvaluacionDocumento {
  readonly esProduccion: boolean;
  readonly nombreOperacion?: string | null;
  readonly config?: ConfiguracionSeguridad;
}

export interface ResultadoSeguridadDocumento {
  readonly status: number;
  readonly code: CodigoErrorGraphQL;
  readonly message: string;
}

export const LIMITE_BODY_BYTES = '100kb';
export const LIMITE_PROFUNDIDAD_DEFECTO = 6;
export const LIMITE_ALIAS_DEFECTO = 5;
export const LIMITE_COMPLEJIDAD_DEFECTO = 200;
export const LIMITE_PAGINA_DEFECTO = 50;

const COSTO_BASE_LISTA = 5;
const MULTIPLICADOR_LISTA = 3;
const MAX_VISITAS_AST = 2000;

export const CAMPOS_LISTA_DEFECTO: ReadonlySet<string> = new Set<string>([
  'productos',
  'pedidos',
  'items',
  'resenas',
  'usuarios',
  'reportePorOrigen',
]);

const CODIGOS_PERMITIDOS: ReadonlyMap<string, CodigoErrorGraphQL> = new Map<
  string,
  CodigoErrorGraphQL
>([
  ['BAD_USER_INPUT', 'BAD_USER_INPUT'],
  ['NOT_FOUND', 'NOT_FOUND'],
  ['UNAUTHENTICATED', 'UNAUTHENTICATED'],
  ['FORBIDDEN', 'FORBIDDEN'],
  ['TOO_MANY_REQUESTS', 'TOO_MANY_REQUESTS'],
  ['INTERNAL_SERVER_ERROR', 'INTERNAL_SERVER_ERROR'],
]);

const PARES_ROLES: ReadonlyArray<readonly [RolBD, RolGraphQL]> = [
  ['admin', 'ADMIN'],
  ['barista', 'BARISTA'],
  ['mozo', 'MOZO'],
  ['cliente', 'CLIENTE'],
];

const MAPA_ROL_A_GRAPHQL: ReadonlyMap<string, RolGraphQL> = new Map<string, RolGraphQL>(
  PARES_ROLES,
);

const MAPA_ROL_A_BD: ReadonlyMap<RolGraphQL, RolBD> = new Map<RolGraphQL, RolBD>(
  PARES_ROLES.map(([bd, gql]) => [gql, bd]),
);

const PARES_ESTADOS: ReadonlyArray<readonly [EstadoPedidoBD, EstadoPedidoGraphQL]> = [
  ['abierto', 'PENDIENTE'],
  ['preparando', 'EN_PREPARACION'],
  ['listo', 'LISTO'],
  ['entregado', 'ENTREGADO'],
  ['cancelado', 'CANCELADO'],
];

const MAPA_ESTADO_A_GRAPHQL: ReadonlyMap<string, EstadoPedidoGraphQL> = new Map<
  string,
  EstadoPedidoGraphQL
>(PARES_ESTADOS);

const MAPA_ESTADO_A_BD: ReadonlyMap<EstadoPedidoGraphQL, EstadoPedidoBD> = new Map<
  EstadoPedidoGraphQL,
  EstadoPedidoBD
>(PARES_ESTADOS.map(([bd, gql]) => [gql, bd]));

const TRANSICIONES_VALIDAS: Readonly<Record<EstadoPedidoGraphQL, readonly EstadoPedidoGraphQL[]>> = {
  PENDIENTE: ['EN_PREPARACION', 'CANCELADO'],
  EN_PREPARACION: ['LISTO'],
  LISTO: ['ENTREGADO'],
  ENTREGADO: [],
  CANCELADO: [],
};

const NOMBRES_ARG_PAGINACION: ReadonlySet<string> = new Set<string>([
  'limit',
  'limite',
  'first',
]);

const PATRON_ERROR_INTERNO =
  /\b(SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE)\b|relation\s+"[^"]+"\s+does not exist|column\s+"[^"]+"\s+does not exist|duplicate key value|invalid input syntax for type|password authentication failed|ER_[A-Z_]+|ECONNREFUSED|SQLITE_|Postgres|stack trace|\bat\s+[^\s]+\s*\(/i;

const PATRON_FUGA_ESQUEMA =
  /Did you mean|¿Quisiste decir|Cannot query field|Unknown argument|Unknown type|Unknown fragment|Unknown directive|Syntax Error|Variable "\$/i;

export function aRolGraphQL(rol: string): RolGraphQL | null {
  return MAPA_ROL_A_GRAPHQL.get(rol) ?? null;
}

export function aRolBD(rol: RolGraphQL): RolBD {
  const mapped = MAPA_ROL_A_BD.get(rol);
  if (!mapped) {
    throw crearErrorGraphQL('BAD_USER_INPUT', 'Rol no válido');
  }
  return mapped;
}

export function aEstadoGraphQL(estado: string): EstadoPedidoGraphQL | null {
  return MAPA_ESTADO_A_GRAPHQL.get(estado) ?? null;
}

export function aEstadoBD(estado: EstadoPedidoGraphQL): EstadoPedidoBD {
  const mapped = MAPA_ESTADO_A_BD.get(estado);
  if (!mapped) {
    throw crearErrorGraphQL('BAD_USER_INPUT', 'Estado de pedido no válido');
  }
  return mapped;
}

export function crearErrorGraphQL(
  codigo: CodigoErrorGraphQL,
  mensaje: string,
): GraphQLError {
  return new GraphQLError(mensaje, {
    extensions: { code: codigo },
  });
}

export function convertirErrorZod(error: ZodError): GraphQLError {
  const primerDetalle = error.issues[0];
  const mensaje = primerDetalle?.message ?? 'Los datos enviados no son válidos';
  return crearErrorGraphQL('BAD_USER_INPUT', mensaje);
}

export function validarEntrada<T>(esquema: z.ZodType<T>, datos: unknown): T {
  const resultado = esquema.safeParse(datos);
  if (!resultado.success) {
    throw convertirErrorZod(resultado.error);
  }
  return resultado.data;
}

export const esquemaIdNumerico = z
  .string()
  .trim()
  .regex(/^[1-9]\d*$/, 'El identificador debe ser un número entero positivo');

export const esquemaLogin = z.object({
  usuario: z
    .string()
    .trim()
    .min(1, 'El usuario es obligatorio')
    .max(100, 'El usuario es demasiado largo'),
  contrasena: z
    .string()
    .min(1, 'La contraseña es obligatoria')
    .max(200, 'La contraseña es demasiado larga'),
});

export const esquemaItemPedidoInput = z.object({
  productoId: esquemaIdNumerico,
  cantidad: z
    .number()
    .int('La cantidad debe ser un número entero')
    .min(1, 'La cantidad debe estar entre 1 y 20')
    .max(20, 'La cantidad debe estar entre 1 y 20'),
});

export const esquemaNuevoPedidoInput = z.object({
  mesaId: z
    .number()
    .int('El número de mesa debe ser un número entero')
    .min(1, 'El número de mesa debe ser mayor a 0')
    .max(999, 'El número de mesa no es válido')
    .nullable()
    .optional(),
  items: z
    .array(esquemaItemPedidoInput)
    .min(1, 'El pedido debe tener al menos 1 ítem')
    .max(20, 'El pedido no puede superar los 20 ítems'),
});

export const esquemaCambiarEstadoPedido = z.object({
  id: esquemaIdNumerico,
  estado: z.enum([
    'PENDIENTE',
    'EN_PREPARACION',
    'LISTO',
    'ENTREGADO',
    'CANCELADO',
  ]),
});

export const esquemaCrearResena = z.object({
  texto: z
    .string()
    .max(500, 'La reseña no puede superar los 500 caracteres')
    .refine((valor) => valor.trim().length >= 1, {
      message: 'La reseña no puede estar vacía',
    }),
  puntaje: z
    .number()
    .int('El puntaje debe ser un número entero')
    .min(1, 'El puntaje debe estar entre 1 y 5')
    .max(5, 'El puntaje debe estar entre 1 y 5'),
});

export const esquemaCambiarRol = z.object({
  usuarioId: esquemaIdNumerico,
  rol: z.enum(['ADMIN', 'BARISTA', 'MOZO', 'CLIENTE']),
});

export const esquemaPaginacion = z
  .number()
  .int('El límite de paginación debe ser un número entero')
  .min(1, 'El límite de paginación debe ser al menos 1')
  .max(
    LIMITE_PAGINA_DEFECTO,
    `El límite de paginación no puede superar ${LIMITE_PAGINA_DEFECTO}`,
  );

export function exigirRol(
  usuario: UsuarioSesion | null | undefined,
  rolesPermitidos: readonly RolGraphQL[],
): UsuarioSesion {
  if (!usuario) {
    throw crearErrorGraphQL(
      'UNAUTHENTICATED',
      'Tenés que iniciar sesión para realizar esta operación',
    );
  }
  const rolGraphQL = aRolGraphQL(usuario.rol);
  if (!rolGraphQL || !rolesPermitidos.includes(rolGraphQL)) {
    throw crearErrorGraphQL(
      'FORBIDDEN',
      'No tenés permisos para realizar esta operación',
    );
  }
  return usuario;
}

export function validarTransicionEstado(
  actual: EstadoPedidoGraphQL,
  siguiente: EstadoPedidoGraphQL,
): void {
  const permitidos = TRANSICIONES_VALIDAS[actual];
  if (!permitidos.includes(siguiente)) {
    throw crearErrorGraphQL(
      'BAD_USER_INPUT',
      `Transición de estado inválida: no se puede pasar de ${actual} a ${siguiente}`,
    );
  }
}

export function validarHostPermitido(
  host: string,
  hostsPermitidos: readonly string[],
): string {
  const limpio = host.trim().toLowerCase();
  const normalizados = new Set<string>(
    hostsPermitidos.map((item) => item.trim().toLowerCase()),
  );
  if (!limpio || !normalizados.has(limpio)) {
    throw crearErrorGraphQL('BAD_USER_INPUT', 'Host no permitido');
  }
  return limpio;
}

interface ContadorVisitas {
  visitas: number;
  excedido: boolean;
}

type BuscadorFragmento = (nombre: string) => FragmentDefinitionNode | null | undefined;

function registrarVisita(contador: ContadorVisitas): boolean {
  contador.visitas += 1;
  if (contador.visitas > MAX_VISITAS_AST) {
    contador.excedido = true;
    return false;
  }
  return true;
}

function obtenerOperacionesYFragmentos(
  documento: DocumentNode,
  nombreOperacion?: string | null,
): {
  fragmentos: Map<string, FragmentDefinitionNode>;
  operaciones: OperationDefinitionNode[];
} {
  const fragmentos = new Map<string, FragmentDefinitionNode>();
  const operaciones: OperationDefinitionNode[] = [];

  for (const definicion of documento.definitions) {
    if (definicion.kind === Kind.FRAGMENT_DEFINITION) {
      fragmentos.set(definicion.name.value, definicion);
    } else if (definicion.kind === Kind.OPERATION_DEFINITION) {
      if (!nombreOperacion || definicion.name?.value === nombreOperacion) {
        operaciones.push(definicion);
      }
    }
  }

  return { fragmentos, operaciones };
}

function detectarIntrospeccion(
  selectionSet: SelectionSetNode,
  obtenerFragmento: BuscadorFragmento,
  fragmentosVistos: ReadonlySet<string>,
  contador: ContadorVisitas,
): boolean {
  for (const seleccion of selectionSet.selections) {
    if (!registrarVisita(contador)) {
      return true;
    }

    if (seleccion.kind === Kind.FIELD) {
      if (seleccion.name.value === '__schema' || seleccion.name.value === '__type') {
        return true;
      }
      if (
        seleccion.selectionSet &&
        detectarIntrospeccion(
          seleccion.selectionSet,
          obtenerFragmento,
          fragmentosVistos,
          contador,
        )
      ) {
        return true;
      }
    } else if (seleccion.kind === Kind.INLINE_FRAGMENT) {
      if (
        detectarIntrospeccion(
          seleccion.selectionSet,
          obtenerFragmento,
          fragmentosVistos,
          contador,
        )
      ) {
        return true;
      }
    } else if (seleccion.kind === Kind.FRAGMENT_SPREAD) {
      const nombreFragmento = seleccion.name.value;
      if (fragmentosVistos.has(nombreFragmento)) {
        continue;
      }
      const fragmento = obtenerFragmento(nombreFragmento);
      if (!fragmento) {
        continue;
      }
      const siguientesVistos = new Set<string>(fragmentosVistos);
      siguientesVistos.add(nombreFragmento);
      if (
        detectarIntrospeccion(
          fragmento.selectionSet,
          obtenerFragmento,
          siguientesVistos,
          contador,
        )
      ) {
        return true;
      }
    }
  }

  return false;
}

function calcularProfundidadSeleccion(
  selectionSet: SelectionSetNode,
  profundidadActual: number,
  maxProfundidad: number,
  obtenerFragmento: BuscadorFragmento,
  fragmentosVistos: ReadonlySet<string>,
  contador: ContadorVisitas,
): number {
  let maximo = profundidadActual;

  for (const seleccion of selectionSet.selections) {
    if (!registrarVisita(contador)) {
      return maxProfundidad + 1;
    }

    if (seleccion.kind === Kind.FIELD) {
      if (!seleccion.selectionSet) {
        continue;
      }
      const profundidadRama = calcularProfundidadSeleccion(
        seleccion.selectionSet,
        profundidadActual + 1,
        maxProfundidad,
        obtenerFragmento,
        fragmentosVistos,
        contador,
      );
      if (profundidadRama > maximo) {
        maximo = profundidadRama;
      }
      if (maximo > maxProfundidad) {
        return maximo;
      }
    } else if (seleccion.kind === Kind.INLINE_FRAGMENT) {
      const profundidadRama = calcularProfundidadSeleccion(
        seleccion.selectionSet,
        profundidadActual,
        maxProfundidad,
        obtenerFragmento,
        fragmentosVistos,
        contador,
      );
      if (profundidadRama > maximo) {
        maximo = profundidadRama;
      }
    } else if (seleccion.kind === Kind.FRAGMENT_SPREAD) {
      const nombreFragmento = seleccion.name.value;
      if (fragmentosVistos.has(nombreFragmento)) {
        continue;
      }
      const fragmento = obtenerFragmento(nombreFragmento);
      if (!fragmento) {
        continue;
      }
      const siguientesVistos = new Set<string>(fragmentosVistos);
      siguientesVistos.add(nombreFragmento);
      const profundidadRama = calcularProfundidadSeleccion(
        fragmento.selectionSet,
        profundidadActual,
        maxProfundidad,
        obtenerFragmento,
        siguientesVistos,
        contador,
      );
      if (profundidadRama > maximo) {
        maximo = profundidadRama;
      }
    }
  }

  return maximo;
}

function contarAliasSeleccion(
  selectionSet: SelectionSetNode,
  maxAlias: number,
  obtenerFragmento: BuscadorFragmento,
  fragmentosVistos: ReadonlySet<string>,
  estado: { alias: number; visitas: number; excedido: boolean },
): void {
  for (const seleccion of selectionSet.selections) {
    if (!registrarVisita(estado)) {
      return;
    }

    if (seleccion.kind === Kind.FIELD) {
      if (seleccion.alias !== undefined) {
        estado.alias += 1;
        if (estado.alias > maxAlias) {
          estado.excedido = true;
          return;
        }
      }
      if (seleccion.selectionSet) {
        contarAliasSeleccion(
          seleccion.selectionSet,
          maxAlias,
          obtenerFragmento,
          fragmentosVistos,
          estado,
        );
      }
    } else if (seleccion.kind === Kind.INLINE_FRAGMENT) {
      contarAliasSeleccion(
        seleccion.selectionSet,
        maxAlias,
        obtenerFragmento,
        fragmentosVistos,
        estado,
      );
    } else if (seleccion.kind === Kind.FRAGMENT_SPREAD) {
      const nombreFragmento = seleccion.name.value;
      if (fragmentosVistos.has(nombreFragmento)) {
        continue;
      }
      const fragmento = obtenerFragmento(nombreFragmento);
      if (!fragmento) {
        continue;
      }
      const siguientesVistos = new Set<string>(fragmentosVistos);
      siguientesVistos.add(nombreFragmento);
      contarAliasSeleccion(
        fragmento.selectionSet,
        maxAlias,
        obtenerFragmento,
        siguientesVistos,
        estado,
      );
    }

    if (estado.excedido) {
      return;
    }
  }
}

function calcularCostoSeleccion(
  selectionSet: SelectionSetNode,
  maxComplejidad: number,
  camposLista: ReadonlySet<string>,
  maxPagina: number,
  obtenerFragmento: BuscadorFragmento,
  fragmentosVistos: ReadonlySet<string>,
  contador: ContadorVisitas,
  estadoPagina: { invalida: boolean },
): number {
  let total = 0;

  for (const seleccion of selectionSet.selections) {
    if (!registrarVisita(contador)) {
      return maxComplejidad + 1;
    }

    if (seleccion.kind === Kind.FIELD) {
      if (seleccion.arguments) {
        for (const arg of seleccion.arguments) {
          if (
            NOMBRES_ARG_PAGINACION.has(arg.name.value) &&
            arg.value.kind === Kind.INT
          ) {
            const valor = Number.parseInt(arg.value.value, 10);
            if (!Number.isFinite(valor) || valor < 1 || valor > maxPagina) {
              estadoPagina.invalida = true;
            }
          }
        }
      }

      const costoHijos = seleccion.selectionSet
        ? calcularCostoSeleccion(
            seleccion.selectionSet,
            maxComplejidad,
            camposLista,
            maxPagina,
            obtenerFragmento,
            fragmentosVistos,
            contador,
            estadoPagina,
          )
        : 0;

      if (camposLista.has(seleccion.name.value)) {
        total += COSTO_BASE_LISTA + costoHijos * MULTIPLICADOR_LISTA;
      } else {
        total += 1 + costoHijos;
      }
    } else if (seleccion.kind === Kind.INLINE_FRAGMENT) {
      total += calcularCostoSeleccion(
        seleccion.selectionSet,
        maxComplejidad,
        camposLista,
        maxPagina,
        obtenerFragmento,
        fragmentosVistos,
        contador,
        estadoPagina,
      );
    } else if (seleccion.kind === Kind.FRAGMENT_SPREAD) {
      const nombreFragmento = seleccion.name.value;
      if (fragmentosVistos.has(nombreFragmento)) {
        continue;
      }
      const fragmento = obtenerFragmento(nombreFragmento);
      if (!fragmento) {
        continue;
      }
      const siguientesVistos = new Set<string>(fragmentosVistos);
      siguientesVistos.add(nombreFragmento);
      total += calcularCostoSeleccion(
        fragmento.selectionSet,
        maxComplejidad,
        camposLista,
        maxPagina,
        obtenerFragmento,
        siguientesVistos,
        contador,
        estadoPagina,
      );
    }

    if (total > maxComplejidad) {
      return total;
    }
  }

  return total;
}

export function bloquearIntrospeccion(): ValidationRule {
  return (context: ValidationContext): ASTVisitor => ({
    OperationDefinition(operacion: OperationDefinitionNode): void {
      const contador: ContadorVisitas = { visitas: 0, excedido: false };
      const tieneIntrospeccion = detectarIntrospeccion(
        operacion.selectionSet,
        (nombre) => context.getFragment(nombre),
        new Set<string>(),
        contador,
      );

      if (tieneIntrospeccion) {
        context.reportError(
          new GraphQLError('La consulta no es válida', {
            nodes: operacion,
            extensions: { code: 'BAD_USER_INPUT' },
          }),
        );
      }
    },
  });
}

export function limitarProfundidad(
  maxProfundidad: number = LIMITE_PROFUNDIDAD_DEFECTO,
): ValidationRule {
  return (context: ValidationContext): ASTVisitor => ({
    OperationDefinition(operacion: OperationDefinitionNode): void {
      const contador: ContadorVisitas = { visitas: 0, excedido: false };
      const profundidad = calcularProfundidadSeleccion(
        operacion.selectionSet,
        0,
        maxProfundidad,
        (nombre) => context.getFragment(nombre),
        new Set<string>(),
        contador,
      );

      if (contador.excedido || profundidad > maxProfundidad) {
        context.reportError(
          new GraphQLError(
            `La consulta supera la profundidad máxima permitida (${maxProfundidad})`,
            {
              nodes: operacion,
              extensions: { code: 'TOO_MANY_REQUESTS' },
            },
          ),
        );
      }
    },
  });
}

export function limitarAlias(maxAlias: number = LIMITE_ALIAS_DEFECTO): ValidationRule {
  return (context: ValidationContext): ASTVisitor => ({
    OperationDefinition(operacion: OperationDefinitionNode): void {
      const estado = { alias: 0, visitas: 0, excedido: false };
      contarAliasSeleccion(
        operacion.selectionSet,
        maxAlias,
        (nombre) => context.getFragment(nombre),
        new Set<string>(),
        estado,
      );

      if (estado.excedido || estado.alias > maxAlias) {
        context.reportError(
          new GraphQLError(
            `La consulta supera el máximo de alias permitidos (${maxAlias})`,
            {
              nodes: operacion,
              extensions: { code: 'TOO_MANY_REQUESTS' },
            },
          ),
        );
      }
    },
  });
}

export function limitarComplejidad(
  maxComplejidad: number = LIMITE_COMPLEJIDAD_DEFECTO,
  camposLista: ReadonlySet<string> = CAMPOS_LISTA_DEFECTO,
  maxPagina: number = LIMITE_PAGINA_DEFECTO,
): ValidationRule {
  return (context: ValidationContext): ASTVisitor => ({
    OperationDefinition(operacion: OperationDefinitionNode): void {
      const contador: ContadorVisitas = { visitas: 0, excedido: false };
      const estadoPagina = { invalida: false };

      const costo = calcularCostoSeleccion(
        operacion.selectionSet,
        maxComplejidad,
        camposLista,
        maxPagina,
        (nombre) => context.getFragment(nombre),
        new Set<string>(),
        contador,
        estadoPagina,
      );

      if (estadoPagina.invalida) {
        context.reportError(
          new GraphQLError(
            `El límite de paginación debe estar entre 1 y ${maxPagina}`,
            {
              nodes: operacion,
              extensions: { code: 'BAD_USER_INPUT' },
            },
          ),
        );
      }

      if (contador.excedido || costo > maxComplejidad) {
        context.reportError(
          new GraphQLError(
            `La consulta supera el costo máximo permitido (${maxComplejidad})`,
            {
              nodes: operacion,
              extensions: { code: 'TOO_MANY_REQUESTS' },
            },
          ),
        );
      }
    },
  });
}

export function evaluarSeguridadDocumento(
  documento: DocumentNode,
  opciones: OpcionesEvaluacionDocumento,
): ResultadoSeguridadDocumento | null {
  const config = opciones.config ?? {};
  const maxProfundidad = config.maxProfundidad ?? LIMITE_PROFUNDIDAD_DEFECTO;
  const maxAlias = config.maxAlias ?? LIMITE_ALIAS_DEFECTO;
  const maxComplejidad = config.maxComplejidad ?? LIMITE_COMPLEJIDAD_DEFECTO;
  const maxPagina = config.maxPagina ?? LIMITE_PAGINA_DEFECTO;
  const camposLista = config.camposLista ?? CAMPOS_LISTA_DEFECTO;

  const { fragmentos, operaciones } = obtenerOperacionesYFragmentos(
    documento,
    opciones.nombreOperacion,
  );
  const obtenerFragmento: BuscadorFragmento = (nombre) => fragmentos.get(nombre);

  for (const operacion of operaciones) {
    if (opciones.esProduccion) {
      const contadorIntro: ContadorVisitas = { visitas: 0, excedido: false };
      if (
        detectarIntrospeccion(
          operacion.selectionSet,
          obtenerFragmento,
          new Set<string>(),
          contadorIntro,
        )
      ) {
        return {
          status: 400,
          code: 'BAD_USER_INPUT',
          message: 'La consulta no es válida',
        };
      }
    }

    const estadoAlias = { alias: 0, visitas: 0, excedido: false };
    contarAliasSeleccion(
      operacion.selectionSet,
      maxAlias,
      obtenerFragmento,
      new Set<string>(),
      estadoAlias,
    );
    if (estadoAlias.excedido || estadoAlias.alias > maxAlias) {
      return {
        status: 429,
        code: 'TOO_MANY_REQUESTS',
        message: `La consulta supera el máximo de alias permitidos (${maxAlias})`,
      };
    }

    const contadorProf: ContadorVisitas = { visitas: 0, excedido: false };
    const profundidad = calcularProfundidadSeleccion(
      operacion.selectionSet,
      0,
      maxProfundidad,
      obtenerFragmento,
      new Set<string>(),
      contadorProf,
    );
    if (contadorProf.excedido || profundidad > maxProfundidad) {
      return {
        status: 429,
        code: 'TOO_MANY_REQUESTS',
        message: `La consulta supera la profundidad máxima permitida (${maxProfundidad})`,
      };
    }

    const contadorCosto: ContadorVisitas = { visitas: 0, excedido: false };
    const estadoPagina = { invalida: false };
    const costo = calcularCostoSeleccion(
      operacion.selectionSet,
      maxComplejidad,
      camposLista,
      maxPagina,
      obtenerFragmento,
      new Set<string>(),
      contadorCosto,
      estadoPagina,
    );
    if (estadoPagina.invalida) {
      return {
        status: 400,
        code: 'BAD_USER_INPUT',
        message: `El límite de paginación debe estar entre 1 y ${maxPagina}`,
      };
    }
    if (contadorCosto.excedido || costo > maxComplejidad) {
      return {
        status: 429,
        code: 'TOO_MANY_REQUESTS',
        message: `La consulta supera el costo máximo permitido (${maxComplejidad})`,
      };
    }
  }

  return null;
}

export function contarIntentosLogin(
  documento: DocumentNode,
  nombreOperacion?: string | null,
): number {
  const { fragmentos, operaciones } = obtenerOperacionesYFragmentos(
    documento,
    nombreOperacion,
  );

  const contador: ContadorVisitas = { visitas: 0, excedido: false };
  let intentos = 0;

  function recorrerRaiz(
    selectionSet: SelectionSetNode,
    fragmentosVistos: ReadonlySet<string>,
  ): void {
    for (const seleccion of selectionSet.selections) {
      if (!registrarVisita(contador)) {
        return;
      }

      if (seleccion.kind === Kind.FIELD) {
        if (seleccion.name.value === 'login') {
          intentos += 1;
        }
      } else if (seleccion.kind === Kind.INLINE_FRAGMENT) {
        recorrerRaiz(seleccion.selectionSet, fragmentosVistos);
      } else if (seleccion.kind === Kind.FRAGMENT_SPREAD) {
        const nombreFragmento = seleccion.name.value;
        if (fragmentosVistos.has(nombreFragmento)) {
          continue;
        }
        const fragmento = fragmentos.get(nombreFragmento);
        if (!fragmento) {
          continue;
        }
        const siguientesVistos = new Set<string>(fragmentosVistos);
        siguientesVistos.add(nombreFragmento);
        recorrerRaiz(fragmento.selectionSet, siguientesVistos);
      }
    }
  }

  for (const operacion of operaciones) {
    recorrerRaiz(operacion.selectionSet, new Set<string>());
  }

  return intentos;
}

export function rechazarBatching(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const cuerpo: unknown = req.body;
  if (Array.isArray(cuerpo)) {
    res.status(400).json({
      data: null,
      errors: [
        {
          message: 'No se permite el envío de operaciones en lote (batching)',
          extensions: { code: 'TOO_MANY_REQUESTS' },
        },
      ],
    });
    return;
  }
  next();
}

export function crearReglasSeguridad(
  esProduccion: boolean,
  config: ConfiguracionSeguridad = {},
): ValidationRule[] {
  const reglas: ValidationRule[] = [
    limitarProfundidad(config.maxProfundidad ?? LIMITE_PROFUNDIDAD_DEFECTO),
    limitarAlias(config.maxAlias ?? LIMITE_ALIAS_DEFECTO),
    limitarComplejidad(
      config.maxComplejidad ?? LIMITE_COMPLEJIDAD_DEFECTO,
      config.camposLista ?? CAMPOS_LISTA_DEFECTO,
      config.maxPagina ?? LIMITE_PAGINA_DEFECTO,
    ),
  ];

  if (esProduccion) {
    reglas.push(bloquearIntrospeccion());
  }

  return reglas;
}

function detectarCodigoLimitePropio(mensaje: string): CodigoErrorGraphQL | null {
  if (
    mensaje.startsWith('La consulta supera la profundidad máxima permitida (') ||
    mensaje.startsWith('La consulta supera el máximo de alias permitidos (') ||
    mensaje.startsWith('La consulta supera el costo máximo permitido (')
  ) {
    return 'TOO_MANY_REQUESTS';
  }
  if (mensaje.startsWith('El límite de paginación debe estar entre 1 y ')) {
    return 'BAD_USER_INPUT';
  }
  return null;
}

export function crearFormatError(
  esProduccion: boolean,
  logger?: (error: unknown) => void,
): (formattedError: GraphQLFormattedError, error: unknown) => GraphQLFormattedError {
  return (
    formattedError: GraphQLFormattedError,
    error: unknown,
  ): GraphQLFormattedError => {
    const codigoLimite = detectarCodigoLimitePropio(formattedError.message);
    if (codigoLimite) {
      return {
        message: formattedError.message,
        ...(formattedError.path ? { path: formattedError.path } : {}),
        extensions: { code: codigoLimite },
      };
    }

    const codigoOriginal =
      typeof formattedError.extensions?.code === 'string'
        ? formattedError.extensions.code
        : undefined;

    let codigo: CodigoErrorGraphQL;
    const codigoMapeado = codigoOriginal
      ? CODIGOS_PERMITIDOS.get(codigoOriginal)
      : undefined;

    if (codigoMapeado) {
      codigo = codigoMapeado;
    } else if (
      codigoOriginal === 'GRAPHQL_PARSE_FAILED' ||
      codigoOriginal === 'GRAPHQL_VALIDATION_FAILED'
    ) {
      codigo = 'BAD_USER_INPUT';
    } else {
      codigo = 'INTERNAL_SERVER_ERROR';
    }

    if (
      codigo === 'INTERNAL_SERVER_ERROR' ||
      PATRON_ERROR_INTERNO.test(formattedError.message)
    ) {
      if (logger) {
        logger(error);
      }
      return {
        message: 'Ocurrió un error interno del servidor',
        ...(formattedError.path ? { path: formattedError.path } : {}),
        extensions: { code: 'INTERNAL_SERVER_ERROR' },
      };
    }

    const esErrorDeEsquema =
      codigoOriginal === 'GRAPHQL_PARSE_FAILED' ||
      codigoOriginal === 'GRAPHQL_VALIDATION_FAILED' ||
      PATRON_FUGA_ESQUEMA.test(formattedError.message);

    if (esProduccion && esErrorDeEsquema) {
      return {
        message: 'La consulta no es válida',
        extensions: { code: 'BAD_USER_INPUT' },
      };
    }

    return {
      message: formattedError.message,
      ...(formattedError.path ? { path: formattedError.path } : {}),
      extensions: { code: codigo },
    };
  };
}