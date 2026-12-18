import { GraphQLError } from 'graphql';
import { z } from 'zod';
import { EstadoPedido, type Resolvers } from '../generated/types';
import * as pedidosServiceModule from '../../services/pedidos.service';
import { exigirRol } from './auth-helper';

const nuevoPedidoSchema = z.object({
  mesaId: z.number().int().positive().nullable().optional(),
  items: z
    .array(
      z.object({
        productoId: z.string().trim().min(1),
        cantidad: z.number().int().min(1).max(20),
      })
    )
    .min(1)
    .max(20),
});

type NuevoPedidoPayload = z.infer<typeof nuevoPedidoSchema>;

const TRANSICIONES_VALIDAS: Record<EstadoPedido, EstadoPedido[]> = {
  [EstadoPedido.Pendiente]: [EstadoPedido.EnPreparacion, EstadoPedido.Cancelado],
  [EstadoPedido.EnPreparacion]: [EstadoPedido.Listo],
  [EstadoPedido.Listo]: [EstadoPedido.Entregado],
  [EstadoPedido.Entregado]: [],
  [EstadoPedido.Cancelado]: [],
};

interface ServicioPedidos {
  obtenerPorId?: (id: string) => Promise<Record<string, unknown> | null>;
  listar?: (filtro?: { mesaId?: number; estado?: EstadoPedido }) => Promise<Array<Record<string, unknown>>>;
  crear?: (input: NuevoPedidoPayload, usuarioId?: string) => Promise<Record<string, unknown>>;
  cambiarEstado?: (id: string, estado: EstadoPedido) => Promise<Record<string, unknown>>;
}

function obtenerPedidos(): ServicioPedidos {
  const mod = pedidosServiceModule as unknown as {
    pedidosService?: ServicioPedidos;
    default?: ServicioPedidos;
  };
  return mod.pedidosService ?? mod.default ?? (pedidosServiceModule as unknown as ServicioPedidos);
}

function mapearPedido(raw: Record<string, unknown>) {
  const mesaIdNum =
    raw.mesaId === null || raw.mesaId === undefined
      ? raw.mesa_id === null || raw.mesa_id === undefined
        ? null
        : Number(raw.mesa_id)
      : Number(raw.mesaId);

  const itemsRaw = Array.isArray(raw.items) ? raw.items : [];
  const items = itemsRaw.map((it, idx) => {
    const itemObj = it as Record<string, unknown>;
    const prodId = String(itemObj.productoId ?? itemObj.producto_id ?? '');
    return {
      id: String(itemObj.id ?? `${String(raw.id)}-item-${idx}`),
      productoId: prodId,
      producto: { id: prodId } as never,
      cantidad: Number(itemObj.cantidad ?? 1),
      subtotal: Number(itemObj.subtotal ?? 0),
    };
  });

  return {
    id: String(raw.id),
    mesa: mesaIdNum !== null ? ({ id: String(mesaIdNum), numero: mesaIdNum } as never) : null,
    estado: String(raw.estado ?? EstadoPedido.Pendiente) as EstadoPedido,
    items,
    total: Number(raw.total ?? 0),
    creadoEn: String(raw.creadoEn ?? raw.creado_en ?? new Date().toISOString()),
  };
}

export const pedidoResolvers: Resolvers = {
  Query: {
    pedido: async (_parent, args) => {
      const servicio = obtenerPedidos();
      if (!servicio.obtenerPorId) {
        throw new GraphQLError('Pedido no encontrado', { extensions: { code: 'NOT_FOUND' } });
      }
      const encontrado = await servicio.obtenerPorId(String(args.id));
      if (!encontrado) {
        throw new GraphQLError('Pedido no encontrado', { extensions: { code: 'NOT_FOUND' } });
      }
      return mapearPedido(encontrado);
    },

    pedidos: async (_parent, args, ctx) => {
      exigirRol(ctx, ['BARISTA', 'MOZO', 'ADMIN']);
      const servicio = obtenerPedidos();
      if (!servicio.listar) return [];
      const argsFiltro = args as { mesaId?: number | null; estado?: EstadoPedido | null };
      const rows = await servicio.listar({
        mesaId: argsFiltro.mesaId ?? undefined,
        estado: argsFiltro.estado ?? undefined,
      });
      return rows.map(mapearPedido);
    },
  },

  Mutation: {
    crearPedido: async (_parent, args, ctx) => {
      const rawEntrada = (args as { input?: unknown; entrada?: unknown }).input ??
        (args as { input?: unknown; entrada?: unknown }).entrada;
      const parsed = nuevoPedidoSchema.safeParse(rawEntrada);
      if (!parsed.success) {
        throw new GraphQLError('La cantidad debe estar entre 1 y 20 y los ítems deben ser válidos', {
          extensions: { code: 'BAD_USER_INPUT' },
        });
      }

      const servicio = obtenerPedidos();
      if (!servicio.crear) {
        throw new GraphQLError('Servicio de pedidos no disponible', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }

      const creado = await servicio.crear(parsed.data, ctx.usuario?.id);
      return mapearPedido(creado);
    },

    cambiarEstadoPedido: async (_parent, args, ctx) => {
      exigirRol(ctx, ['BARISTA', 'ADMIN']);
      const servicio = obtenerPedidos();
      if (!servicio.obtenerPorId || !servicio.cambiarEstado) {
        throw new GraphQLError('Servicio de pedidos no disponible', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }

      const actual = await servicio.obtenerPorId(String(args.id));
      if (!actual) {
        throw new GraphQLError('Pedido no encontrado', { extensions: { code: 'NOT_FOUND' } });
      }

      const estadoActual = String(actual.estado) as EstadoPedido;
      const estadoDestino = String(args.estado) as EstadoPedido;
      const permitidos = TRANSICIONES_VALIDAS[estadoActual] ?? [];
      if (!permitidos.includes(estadoDestino)) {
        throw new GraphQLError(
          `Transición de estado inválida de ${estadoActual} a ${estadoDestino}`,
          { extensions: { code: 'BAD_USER_INPUT' } }
        );
      }

      const actualizado = await servicio.cambiarEstado(String(args.id), estadoDestino);
      return mapearPedido(actualizado);
    },
  },

  Pedido: {
    mesa: async (parent, _args, ctx) => {
      const p = parent as unknown as { mesa?: { id?: string } | null; mesaId?: number | null };
      const id = p.mesa?.id ?? (p.mesaId !== null && p.mesaId !== undefined ? String(p.mesaId) : null);
      if (!id) return null;
      return ctx.loaders.mesaPorId.load(id);
    },
  },

  ItemPedido: {
    producto: async (parent, _args, ctx) => {
      const item = parent as unknown as { producto?: { id?: string }; productoId?: string };
      const id = item.producto?.id ?? item.productoId;
      if (!id) {
        throw new GraphQLError('Ítem sin producto asociado', {
          extensions: { code: 'INTERNAL_SERVER_ERROR' },
        });
      }
      const prod = await ctx.loaders.productoPorId.load(String(id));
      if (!prod) {
        throw new GraphQLError('Producto no encontrado', {
          extensions: { code: 'NOT_FOUND' },
        });
      }
      return prod;
    },
  },

  Mesa: {
    pedidos: async (parent, args, ctx) => {
      exigirRol(ctx, ['BARISTA', 'MOZO', 'ADMIN']);
      const mesa = parent as unknown as { id: string };
      const lista = await ctx.loaders.pedidosPorMesaId.load(String(mesa.id));
      const filtroArgs = args as { estado?: EstadoPedido | null };
      if (!filtroArgs.estado) return lista as never;
      return lista.filter((p) => p.estado === filtroArgs.estado) as never;
    },
  },
};